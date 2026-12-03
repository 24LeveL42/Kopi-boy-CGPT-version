import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { OrderRealtimeRefresher } from "@/components/OrderRealtimeRefresher";
import { CancelOrderButton } from "@/components/CancelOrderButton";
import { OrderProgress, type ProgressPosition } from "@/components/OrderProgress";
import { RiderCard, type RiderInfo } from "@/components/RiderCard";
import { OrderChat } from "@/components/OrderChat";
import { ProofOfDeliveryCard } from "@/components/ProofOfDeliveryCard";
import { RiderLocationMap } from "@/components/RiderLocationMap";
import { pickLineTarget } from "@/lib/rider-line";
import { ORDER_CHAT_PHOTO_BUCKET, ORDER_CHAT_PHOTO_URL_TTL_SECONDS, type MessageRow } from "@/lib/messages";
import { SupportChatToggle } from "@/components/SupportChat";
import { OrderRating, RateOrder } from "@/components/RateOrder";
import { PaymentProofCard } from "@/components/PaymentProofCard";
import { PushPrompt } from "@/components/PushNotifications";
import {
  NOT_PAID_IN_TIME,
  PAYMENT_PROOF_BUCKET,
  PAYMENT_PROOF_URL_TTL_SECONDS,
  getPaymentProofState,
} from "@/lib/payment-proof";
import { DELIVERY_TYPE_LABEL, isDeliveryType } from "@/lib/delivery-types";
import { asapArrivalEstimate } from "@/lib/delivery-time";
import { formatDealAmount, orderDiscount, orderFoodTotal } from "@/lib/order-pricing";
import { describeOptions } from "@/lib/cart-lines";
import { formatKitchenArea, loadOrderPaynow, loadPickupAddress, type PickupAddress } from "@/lib/kitchens";
import { PICKUP_COLLECT_TEXT, PICKUP_NOT_COLLECTED, PICKUP_NOT_COLLECTED_MESSAGE, PICKUP_PAYMENT_TEXT, isPickup } from "@/lib/fulfilment";

export interface OrderRow {
  id: string;
  kitchen_id: string;
  subtotal: number;
  /** Kitchen deal (docs/supabase-promotions.sql PART 2); absent before it runs, 0 when there was no deal. */
  discount_total?: number | null;
  /** subtotal - discount_total: what the customer pays for the food. */
  food_total?: number | null;
  promotion_label?: string | null;
  /** Absent on projects where schema section 18 hasn't run; null on older orders placed without a location. */
  delivery_fee_estimate?: number | null;
  /** Postal-code delivery quote (src/lib/delivery-quote.ts); null on orders placed before it. */
  customer_postal_code?: string | null;
  /** The customer's drop-off point, captured at checkout; null on older orders. Postgres numeric may arrive as a string. */
  customer_lat?: number | string | null;
  customer_lng?: number | string | null;
  delivery_type?: string | null;
  delivery_distance_km?: number | null;
  /** Address snapshot taken at checkout (docs/supabase-customer-addresses.sql); absent/null on older orders. */
  delivery_address_line?: string | null;
  delivery_unit?: string | null;
  delivery_notes?: string | null;
  /** Chosen delivery slot; null = As soon as possible. Absent where the column doesn't exist. */
  scheduled_for?: string | null;
  order_status: string;
  payment_status: string;
  preparation_status: string;
  created_at: string;
  decided_at: string | null;
  ready_at: string | null;
  /** Payment proof (src/lib/payment-proof.ts); absent where that migration hasn't run. */
  payment_proof_path?: string | null;
  payment_proof_uploaded_at?: string | null;
  payment_proof_rejected_at?: string | null;
  /** Payment deadline and why an order was cancelled (docs/supabase-order-timers.sql); absent before it runs. */
  payment_due_at?: string | null;
  cancel_reason?: string | null;
  /** Set when the screenshot was deleted after the retention period. */
  payment_proof_removed_at?: string | null;
  /** Self collect: 'delivery' (default) or 'pickup'. Absent/unknown = delivery (src/lib/fulfilment.ts). */
  fulfilment?: string | null;
  /** Set by the cook when a pickup order is handed over (and paid). */
  collected_at?: string | null;
}

interface OrderItemRow {
  id: string;
  name: string;
  /** The dish price only; add-ons are in options_price (per unit). */
  price: number;
  quantity: number;
  /** docs/supabase-addons.sql; absent where that query fell back. */
  options_price?: number | string | null;
  order_item_options?: { group_name: string; name: string; price: number | string; sort_order: number | null }[] | null;
}

/**
 * The order's lines with their add-on snapshot (order_item_options, readable
 * by the customer on their own orders). If that query fails, the plain
 * select is used, so the page still shows every line as before.
 */
async function loadOrderItems(supabase: Awaited<ReturnType<typeof createClient>>, orderId: string) {
  const withOptions = await supabase
    .from("order_items")
    .select("id, name, price, quantity, options_price, order_item_options(group_name, name, price, sort_order)")
    .eq("order_id", orderId)
    .order("id")
    .returns<OrderItemRow[]>();
  if (!withOptions.error) return withOptions;
  return supabase.from("order_items").select("id, name, price, quantity").eq("order_id", orderId).order("id").returns<OrderItemRow[]>();
}

const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** One line's amount: (dish + add-ons) × quantity. */
function lineAmount(item: OrderItemRow): number {
  return Math.round((Number(item.price) + money(item.options_price)) * item.quantity * 100) / 100;
}

/** The line's picks in the order the customer saw them. */
function lineOptions(item: OrderItemRow) {
  return [...(item.order_item_options ?? [])]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((o) => ({ name: o.name, price: money(o.price) }));
}

export interface DeliveryRequestRow {
  status: string;
  accepted_at: string | null;
  completed_at: string | null;
  /**
   * Set by the Partner app when the rider taps "I've collected the food"
   * (its docs/supabase-delivery-pickup.sql). status stays 'accepted', so
   * "picked up" = accepted + this set. Absent where that column doesn't exist.
   */
  picked_up_at?: string | null;
}

export interface Stage {
  message: string;
  at: string | null;
  tone: "warning" | "success" | "danger";
  /** Place on the progress bar (see ProgressPosition); null = cancelled/rejected. */
  position: ProgressPosition;
}

/**
 * Picks the delivery_requests row that represents visible progress to the
 * customer. A cook-ready order can have zero, one, or several requests over
 * time (e.g. a rider releases it back to open — `release_requested` — and a
 * different rider accepts next), but the customer only ever needs to know
 * about the one that got completed, or failing that the one currently
 * accepted. Anything else (open/cancelled/release_requested) still reads as
 * "looking for a rider" from the customer's side.
 */
export function pickActiveDelivery(deliveries: DeliveryRequestRow[]): DeliveryRequestRow | null {
  return deliveries.find((d) => d.status === "completed") ?? deliveries.find((d) => d.status === "accepted") ?? null;
}

/**
 * Finished = cancelled, rejected, or delivered (a completed delivery_request;
 * order_status stays 'accepted'). The same rule as hide_my_order /
 * hide_all_my_past_orders (docs/supabase-clear-orders.sql) and the archive
 * cap (schema section 27): only these may be removed from the order list.
 * A self collect order is finished once collected (orders.collected_at); it
 * never has a delivery_request.
 */
export function isOrderFinished(
  order: Pick<OrderRow, "order_status" | "fulfilment" | "collected_at">,
  deliveries: DeliveryRequestRow[]
): boolean {
  if (order.order_status === "cancelled" || order.order_status === "rejected") return true;
  if (isPickup(order)) return Boolean(order.collected_at);
  return deliveries.some((d) => d.status === "completed");
}

/** The red line for a cancelled order, by orders.cancel_reason. */
function cancelledMessage(cancelReason: string | null | undefined): string {
  if (cancelReason === NOT_PAID_IN_TIME) return "Cancelled — payment not received in time";
  if (cancelReason === PICKUP_NOT_COLLECTED) return PICKUP_NOT_COLLECTED_MESSAGE;
  return "Order was cancelled";
}

/**
 * Self collect stages: Waiting for kitchen -> Accepted -> Preparing -> Ready
 * for pickup -> Collected. No rider: delivery_requests are ignored.
 */
function getPickupStage(order: OrderRow): Stage {
  if (order.collected_at) return { message: "Collected", at: order.collected_at, tone: "success", position: 3 };
  if (order.order_status === "accepted") {
    if (order.preparation_status === "ready") return { message: "Ready for pickup", at: order.ready_at, tone: "success", position: 2 };
    if (order.preparation_status === "preparing") return { message: "Preparing", at: order.decided_at, tone: "warning", position: 1 };
    // 0.5: Accepted is done, Preparing isn't reached yet.
    return { message: "Accepted", at: order.decided_at, tone: "warning", position: 0.5 };
  }
  return { message: "Waiting for kitchen to accept", at: order.created_at, tone: "warning", position: -1 };
}

/**
 * Maps order_status/preparation_status/delivery_requests to the single-line
 * stage message + timestamp the customer sees, per the locked stage list:
 * placed -> accepted+preparing -> ready -> rider assigned -> food collected
 * -> delivered, with
 * cancelled/rejected as terminal branches off of "placed". These stay
 * separate DB columns (locked business rule, docs/feature-001.md) but the
 * customer just wants one clear sentence and a "since when".
 */
export function getStage(order: OrderRow, activeDelivery: DeliveryRequestRow | null): Stage {
  if (order.order_status === "cancelled") {
    return { message: cancelledMessage(order.cancel_reason), at: order.decided_at, tone: "danger", position: null };
  }
  if (order.order_status === "rejected") {
    return { message: "Order was rejected", at: order.decided_at, tone: "danger", position: null };
  }
  if (isPickup(order)) return getPickupStage(order);
  if (activeDelivery?.status === "completed") {
    return { message: "Delivered", at: activeDelivery.completed_at, tone: "success", position: 4 };
  }
  if (activeDelivery?.status === "accepted" && activeDelivery.picked_up_at) {
    return {
      message: "Rider has collected your food and is on the way to you",
      at: activeDelivery.picked_up_at,
      tone: "success",
      position: 3,
    };
  }
  if (activeDelivery?.status === "accepted") {
    return {
      message: "Rider is on the way to pick up your food",
      at: activeDelivery.accepted_at,
      tone: "success",
      position: 2,
    };
  }
  if (order.preparation_status === "ready") {
    // 1.5: Preparing is finished, the rider stage isn't reached yet.
    return { message: "Ready — looking for a rider", at: order.ready_at, tone: "success", position: 1.5 };
  }
  if (order.order_status === "accepted") {
    return { message: "Order confirmed — cook is preparing your food", at: order.decided_at, tone: "warning", position: 1 };
  }
  return { message: "Waiting for kitchen to accept", at: order.created_at, tone: "warning", position: -1 };
}

/**
 * Card header for the order's final state. Only active or successfully
 * completed orders get the green "Order placed!" check — a cancelled or
 * rejected order leads with a red X and says so, instead of celebrating an
 * order that will never be made.
 */
export function getHeader(
  orderStatus: string,
  kitchenName: string,
  cancelReason?: string | null
): { title: string; subtitle: string; failed: boolean } {
  if (orderStatus === "cancelled" && cancelReason === NOT_PAID_IN_TIME) {
    return {
      title: "Order cancelled",
      subtitle: "Your payment wasn't received in time, so this order was cancelled.",
      failed: true,
    };
  }
  if (orderStatus === "cancelled" && cancelReason === PICKUP_NOT_COLLECTED) {
    return { title: "Order cancelled", subtitle: PICKUP_NOT_COLLECTED_MESSAGE, failed: true };
  }
  if (orderStatus === "cancelled") {
    return { title: "Order cancelled", subtitle: "The kitchen won't prepare this order.", failed: true };
  }
  if (orderStatus === "rejected") {
    return { title: "Order declined", subtitle: `${kitchenName} couldn't take this order.`, failed: true };
  }
  return { title: "Order placed!", subtitle: `${kitchenName} has received your order.`, failed: false };
}

export function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  // Pin the zone: this renders on the server, whose local zone is UTC in production.
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const STAGE_STYLE: Record<Stage["tone"], { background: string; color: string }> = {
  danger: { background: "rgba(239,68,68,0.12)", color: "var(--kb-danger)" },
  success: { background: "rgba(4,120,87,0.12)", color: "var(--kb-green-deep)" },
  warning: { background: "rgba(245,158,11,0.15)", color: "#92640A" },
};

function getPaynowInstruction(paynowType: string | null, paynowValue: string | null): string | null {
  if (!paynowType || !paynowValue) return null;
  return paynowType === "mobile" ? `Pay via PayNow to +65 ${paynowValue}` : `Pay via PayNow to UEN ${paynowValue}`;
}

function getPaymentMessage(
  paymentStatus: string,
  paynowType: string | null,
  paynowValue: string | null
): string {
  if (paymentStatus === "paid") return "Payment received";
  const paynowInstruction = getPaynowInstruction(paynowType, paynowValue);
  return paynowInstruction
    ? `Payment pending — ${paynowInstruction} once accepted`
    : "Payment pending — pay the cook via PayNow once accepted";
}

/**
 * Order confirmation — Feature #005, extended for cancellation + the full
 * status timeline. RLS on `orders` only lets a customer read their own rows,
 * so someone else's order id here just 404s rather than leaking that the
 * order exists.
 */
export default async function OrderConfirmationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  // Set by checkout when the order went through but "Save this address" didn't.
  const addressNotSaved = (await searchParams)?.address === "not-saved";
  const supabase = await createClient();

  // select("*") rather than an explicit column list: `ready_at` is new (this
  // feature) and, on a project where docs/supabase-schema.sql's migration
  // hasn't been run yet, doesn't exist as a column at all — naming a
  // nonexistent column in an explicit select fails the whole query, whereas
  // `*` just omits it, so the page still works (minus that one timestamp)
  // until the migration is applied. Same pattern CookOrdersPanel already
  // uses in the Partner app.
  const [{ data: order }, { data: { user } }] = await Promise.all([
    supabase.from("orders").select("*").eq("id", id).maybeSingle<OrderRow>(),
    supabase.auth.getUser(),
  ]);

  if (!order) notFound();
  const pickup = isPickup(order);

  const [{ data: kitchen }, { data: items }, { data: deliveries }, { count: supportMessageCount }] = await Promise.all([
    pickup ? loadPickupKitchen(supabase, order.kitchen_id) : supabase
      .from("kitchens")
      .select("business_name")
      .eq("id", order.kitchen_id)
      .maybeSingle<{ business_name: string; postal_sector?: string | null }>(),
    loadOrderItems(supabase, id),
    // "*" (same reason as the orders query above): picked_up_at only exists
    // once the Partner's pickup migration has run, and naming it would fail
    // the whole query on a project without it. The existing "Customers can
    // read delivery requests for their own orders" policy (schema §20)
    // scopes these rows to this customer's order; nothing here goes to the
    // browser except the stage it renders.
    supabase
      .from("delivery_requests")
      .select("*")
      .eq("order_id", id)
      .order("created_at", { ascending: false })
      .returns<DeliveryRequestRow[]>(),
    // Only to decide whether the support chat starts open. If the
    // complaint_messages migration (schema §25) hasn't run, this errors ->
    // null -> "Report an issue" starts collapsed, same graceful degrade as
    // the rider card.
    supabase.from("complaint_messages").select("id", { count: "exact", head: true }).eq("order_id", id),
  ]);

  // PayNow is only handed out once the cook accepts (get_order_paynow); before
  // that the page just says "pay the cook via PayNow once accepted".
  // Self collect is paid at the shop: no PayNow details are fetched for it.
  const paynow = user && !pickup && order.order_status === "accepted" ? await loadOrderPaynow(supabase, id, order.kitchen_id) : null;
  // The kitchen's street address, for self collect only, and only once the
  // order is accepted (get_pickup_address enforces both; zero rows otherwise).
  const pickupAddress: PickupAddress | null =
    user && pickup && order.order_status === "accepted" ? await loadPickupAddress(supabase, id) : null;
  const kitchenArea = formatKitchenArea(kitchen?.postal_sector);

  // A self collect order never has a rider: no delivery_request counts for it,
  // so the rider card, live map, chat and proof photo all stay hidden.
  const activeDelivery = pickup ? null : pickActiveDelivery(deliveries ?? []);
  const stage = getStage(order, activeDelivery);
  const stageTimestamp = formatTimestamp(stage.at);
  const header = getHeader(order.order_status, kitchen?.business_name ?? "The kitchen", order.cancel_reason);

  // Rider name + photo, once a rider has accepted (or finished) the delivery.
  // profiles RLS hides other users' rows from customers, so this goes through
  // the get_order_rider() SECURITY DEFINER function, which the Partner app's
  // schema owns (its docs/supabase-schema.sql section 24; contract noted in
  // this repo's schema 20a). It returns name + photo only, only for this
  // customer's own order. If it isn't installed yet the call just errors ->
  // no rider card, and the rest of the page is unaffected.
  let rider: RiderInfo | null = null;
  if (activeDelivery && !header.failed) {
    const { data } = await supabase.rpc("get_order_rider", { p_order_id: id });
    // A set-returning function comes back as an array (supabase-js's untyped
    // rpc() doesn't know that, hence the cast).
    rider = (data as RiderInfo[] | null)?.[0] ?? null;
  }

  // Live rider map, while a rider is on the way. get_order_active_delivery()
  // only returns the delivery_request id for the signed-in customer's own
  // order (null otherwise), and rider_live_locations RLS is scoped the same
  // way — so the map never renders for anyone else's order. If the RPC isn't
  // installed yet it errors -> null -> no map, rest of the page unaffected.
  let liveDeliveryRequestId: string | null = null;
  if (user && activeDelivery?.status === "accepted" && !header.failed) {
    const { data } = await supabase.rpc("get_order_active_delivery", { p_order_id: id });
    liveDeliveryRequestId = typeof data === "string" ? data : null;
  }
  // The map's dashed line: only after pickup, only to the customer's own
  // drop-off. No kitchen coordinates are ever passed to the map.
  const liveDropoff = liveDeliveryRequestId
    ? pickLineTarget(Boolean(activeDelivery?.picked_up_at), { lat: order.customer_lat, lng: order.customer_lng })
    : null;

  // Proof-of-delivery photo, once delivered. The chat is closed by then; RLS
  // still lets the customer read just this message and sign its photo (Partner
  // app's docs/supabase-messages.sql §7). If that migration hasn't run, the
  // is_delivery_proof filter errors -> no card, rest of the page unaffected.
  let proofPhotoUrl: string | null = null;
  if (activeDelivery?.status === "completed" && !header.failed) {
    const { data: proof } = await supabase
      .from("messages")
      .select("photo_path")
      .eq("order_id", id)
      .eq("is_delivery_proof", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<Pick<MessageRow, "photo_path">>();
    if (proof?.photo_path) {
      const { data: signed } = await supabase.storage
        .from(ORDER_CHAT_PHOTO_BUCKET)
        .createSignedUrl(proof.photo_path, ORDER_CHAT_PHOTO_URL_TTL_SECONDS);
      proofPhotoUrl = signed?.signedUrl ?? null;
    }
  }

  // Rating (schema §31): only for a delivered order. `ratingLoaded` is false
  // if the ratings table doesn't exist yet — then show neither the picker
  // (it could only fail) nor a rating.
  // A self collect order can be rated once collected, like a delivered one.
  const isDelivered = !header.failed && (pickup ? Boolean(order.collected_at) : activeDelivery?.status === "completed");
  let ratingLoaded = false;
  let myStars: number | null = null;
  if (isDelivered && user) {
    const { data, error } = await supabase.from("ratings").select("stars").eq("order_id", id).maybeSingle<{ stars: number }>();
    ratingLoaded = !error;
    myStars = data?.stars ?? null;
  }

  const deliveryFee = pickup ? null : (order.delivery_fee_estimate ?? null);
  const discount = orderDiscount(order);
  const total = orderFoodTotal(order) + (deliveryFee ?? 0);
  const deliveryTypeLabel = !pickup && isDeliveryType(order.delivery_type) ? DELIVERY_TYPE_LABEL[order.delivery_type] : null;
  const deliveryDistanceKm = !pickup && order.delivery_distance_km != null ? Number(order.delivery_distance_km) : null;
  const scheduledFor = formatTimestamp(order.scheduled_for ?? null);
  const arrival = header.failed || pickup ? null : asapArrivalEstimate(order, activeDelivery?.status === "completed");

  // Pay-and-upload card once the cook accepts. Uploading needs a signed-in
  // customer; without one the old one-line payment message stays. Never for
  // self collect: it is paid at the shop, with no screenshot and no deadline.
  const paymentState = pickup ? null : getPaymentProofState(order);
  const showPaymentCard = paymentState === "paid" || (paymentState !== null && Boolean(user));
  let paymentProofUrl: string | null = null;
  if (showPaymentCard && paymentState === "sent" && order.payment_proof_path) {
    const { data: signed } = await supabase.storage
      .from(PAYMENT_PROOF_BUCKET)
      .createSignedUrl(order.payment_proof_path, PAYMENT_PROOF_URL_TTL_SECONDS);
    paymentProofUrl = signed?.signedUrl ?? null;
  }

  const isSettled = isOrderFinished(order, deliveries ?? []);

  // Same window the messages table's order_chat_participant() RLS check
  // enforces (accepted delivery, order not cancelled/rejected) — see
  // docs/messages.md. Mirroring it here just controls whether the chat box
  // renders at all; RLS is what actually protects the rows.
  const chatVisible = Boolean(user) && activeDelivery?.status === "accepted" && !header.failed;

  return (
    <div className="kb-app-shell min-h-screen pb-28">
      <OrderRealtimeRefresher orderId={order.id} isSettled={isSettled} />
      <div className="mx-auto max-w-md px-4 py-5 sm:px-6">
        <div className="kb-order-detail-card">
          <div
            data-testid="order-header-icon"
            data-failed={header.failed}
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-full"
            style={{ background: header.failed ? "var(--kb-danger)" : "var(--kb-green-deep)" }}
          >
            {header.failed ? <CrossIcon /> : <CheckIcon />}
          </div>
          <h1 className="mt-4 font-display text-xl font-bold">{header.title}</h1>
          <p className="mt-1 text-sm" style={{ color: "var(--kb-ink-soft)" }}>
            {header.subtitle}
          </p>

          <OrderProgress position={stage.position} variant={pickup ? "pickup" : "delivery"} />

          <p
            className="mt-4 inline-block rounded-full px-3 py-1 text-xs font-semibold"
            style={STAGE_STYLE[stage.tone]}
          >
            {stage.message}
          </p>
          {stageTimestamp && (
            <p className="mt-1 text-[11px]" style={{ color: "var(--kb-ink-soft)" }}>
              {stageTimestamp}
            </p>
          )}
          {!header.failed && scheduledFor && (
            <p data-testid="order-scheduled-for" className="mt-3 text-sm font-semibold">
              Scheduled for {scheduledFor}
            </p>
          )}
          {arrival && (
            <p data-testid="order-eta" className="mt-3 text-sm">
              <span className="font-semibold">Estimated arrival: {arrival.text}</span>{" "}
              <span className="text-xs" style={{ color: "var(--kb-ink-soft)" }}>
                (estimate)
              </span>
            </p>
          )}
          {addressNotSaved && (
            <p data-testid="address-not-saved" role="status" className="mt-3 rounded-xl p-3 text-left text-xs" style={{ background: "var(--kb-cream)" }}>
              Your order is placed. We just couldn&apos;t save this address to{" "}
              <Link href="/account/addresses" className="font-semibold" style={{ color: "var(--kb-green-deep)" }}>
                My Addresses
              </Link>
              , so you can add it there any time.
            </p>
          )}
          {pickup && !header.failed && !order.collected_at && (
            <PickupDetails
              address={pickupAddress}
              accepted={order.order_status === "accepted"}
              kitchenName={kitchen?.business_name ?? "the kitchen"}
              area={kitchenArea}
            />
          )}
          {/* After the first order, never on a first visit: this page only exists once one is placed. */}
          {user && !header.failed && <PushPrompt />}
          {rider && <RiderCard rider={rider} />}
          {liveDeliveryRequestId && <RiderLocationMap deliveryRequestId={liveDeliveryRequestId} dropoff={liveDropoff} />}
          {proofPhotoUrl && (
            <ProofOfDeliveryCard photoUrl={proofPhotoUrl} deliveredAt={formatTimestamp(activeDelivery?.completed_at ?? null)} />
          )}
          {ratingLoaded && (myStars != null ? <OrderRating stars={myStars} /> : <RateOrder orderId={order.id} />)}
          {chatVisible && <OrderChat orderId={order.id} currentUserId={user!.id} riderName={rider?.full_name ?? null} />}
          {/* A cancelled/rejected order will never be accepted or paid for, so
              "pay via PayNow once accepted" would be wrong — hide the line. */}
          {showPaymentCard && paymentState ? (
            <PaymentProofCard
              orderId={order.id}
              userId={user?.id ?? ""}
              state={paymentState}
              paynowLine={
                getPaynowInstruction(paynow?.paynow_type ?? null, paynow?.paynow_value ?? null) ?? "Pay the cook via PayNow"
              }
              amount={total}
              paymentDueAt={order.payment_due_at ?? null}
              proofUrl={paymentProofUrl}
              proofRemoved={Boolean(order.payment_proof_removed_at)}
            />
          ) : !header.failed && (
            <p data-testid="order-payment-line" className="mt-1.5 text-xs" style={{ color: "var(--kb-ink-soft)" }}>
              {pickup
                ? order.payment_status === "paid" ? "Payment received" : PICKUP_PAYMENT_TEXT
                : getPaymentMessage(order.payment_status, paynow?.paynow_type ?? null, paynow?.paynow_value ?? null)}
            </p>
          )}

          {order.order_status === "placed" && <CancelOrderButton orderId={order.id} />}

          <div className="mt-5 space-y-2 text-left">
            {(items ?? []).map((item) => {
              const picks = describeOptions(lineOptions(item));
              return (
                <div key={item.id} data-testid="order-line" className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    {item.quantity}&times; {item.name}
                    {picks && (
                      <span data-testid="order-line-options" className="block text-xs" style={{ color: "var(--kb-ink-soft)" }}>
                        {picks}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0">${lineAmount(item).toFixed(2)}</span>
                </div>
              );
            })}
          </div>

          {/* Same labels/styling as the cart page (CartView). */}
          <div className="mt-4 space-y-2 border-t pt-3 text-left" style={{ borderColor: "var(--kb-cream)" }}>
            <div className="flex items-center justify-between">
              <span className="font-semibold">Subtotal</span>
              <span className="font-semibold">${order.subtotal.toFixed(2)}</span>
            </div>
            {discount > 0 && (
              <div data-testid="order-deal" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Deal</span>
                <span>{formatDealAmount(discount)}</span>
              </div>
            )}
            {pickup && (
              <div data-testid="order-fulfilment" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Fulfilment</span>
                <span>Self collect</span>
              </div>
            )}
            {deliveryTypeLabel && (
              <div data-testid="order-delivery-type" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Delivery</span>
                <span>{deliveryTypeLabel}</span>
              </div>
            )}
            <div data-testid="order-when" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
              <span>When</span>
              <span>{scheduledFor ? `Scheduled · ${scheduledFor}` : "As soon as possible"}</span>
            </div>
            {!pickup && order.delivery_address_line && (
              <div data-testid="order-delivery-address" className="text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <div className="flex justify-between gap-4">
                  <span className="shrink-0">Deliver to</span>
                  <span className="text-right">
                    {order.delivery_address_line}
                    {order.delivery_unit && <span className="block">{order.delivery_unit}</span>}
                  </span>
                </div>
                {order.delivery_notes && <p className="mt-1 text-right text-xs">Note: {order.delivery_notes}</p>}
              </div>
            )}
            {!pickup && order.customer_postal_code && (
              <div data-testid="order-postal-code" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Delivery postal code</span>
                <span>{order.customer_postal_code}</span>
              </div>
            )}
            {deliveryDistanceKm != null && Number.isFinite(deliveryDistanceKm) && (
              <div data-testid="order-distance" className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Distance</span>
                <span>about {deliveryDistanceKm.toFixed(1)} km</span>
              </div>
            )}
            {deliveryFee != null && (
              <div className="flex items-center justify-between text-sm" style={{ color: "var(--kb-ink-soft)" }}>
                <span>Estimated delivery fee</span>
                <span>${deliveryFee.toFixed(2)}</span>
              </div>
            )}
            <div
              data-testid="order-total"
              className="flex items-center justify-between border-t pt-2 font-bold"
              style={{ borderColor: "var(--kb-cream)" }}
            >
              <span>Total</span>
              <span>${total.toFixed(2)}</span>
            </div>
          </div>

          {/* Unlike the rider chat there's no window: a complaint can be
              raised at any stage and the thread stays as the record. */}
          {user && <SupportChatToggle orderId={order.id} currentUserId={user.id} hasThread={(supportMessageCount ?? 0) > 0} />}

          <Link
            href="/"
            className="mt-3 inline-block w-full rounded-xl py-2.5 text-sm font-semibold text-white"
            style={{ background: "linear-gradient(90deg, var(--kb-purple) 0%, var(--kb-green) 100%)" }}
          >
            Back to marketplace
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * The kitchen's postal sector for a self collect order. A failure (or no
 * postal_sector column yet) falls back to the name alone, as before.
 */
async function loadPickupKitchen(supabase: Awaited<ReturnType<typeof createClient>>, kitchenId: string) {
  const withSector = await supabase
    .from("kitchens")
    .select("business_name, postal_sector")
    .eq("id", kitchenId)
    .maybeSingle<{ business_name: string; postal_sector?: string | null }>();
  if (!withSector.error) return withSector;
  return supabase.from("kitchens").select("business_name").eq("id", kitchenId).maybeSingle<{ business_name: string; postal_sector?: string | null }>();
}

/**
 * Where to collect a self collect order. Before the kitchen accepts: only its
 * postal sector. Once accepted: the street address from get_pickup_address.
 */
export function PickupDetails({
  address,
  accepted,
  kitchenName,
  area,
}: {
  address: PickupAddress | null;
  accepted: boolean;
  kitchenName: string;
  area: string | null;
}) {
  return (
    <div data-testid="pickup-details" className="mt-4 rounded-xl p-3 text-left text-sm" style={{ background: "var(--kb-cream)" }}>
      <p className="font-semibold">Self collect from {kitchenName}</p>
      {address ? (
        <p data-testid="pickup-address" className="mt-1">
          {address.business_address}
          {address.postal_code && <span className="block">Postal code {address.postal_code}</span>}
        </p>
      ) : (
        area && (
          <p data-testid="pickup-area" className="mt-1">
            {area}
          </p>
        )
      )}
      {accepted ? (
        <p data-testid="pickup-collect" className="mt-2 font-semibold">
          {PICKUP_COLLECT_TEXT}
        </p>
      ) : (
        <p className="mt-2 text-xs" style={{ color: "var(--kb-ink-soft)" }}>
          The pickup address appears here once the kitchen accepts your order.
        </p>
      )}
    </div>
  );
}

function CrossIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="4 12 9 17 20 6" />
    </svg>
  );
}
