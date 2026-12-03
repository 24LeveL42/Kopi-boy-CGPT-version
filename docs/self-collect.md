# Self collect (pickup) — Customer app

The database side (orders.fulfilment, orders.collected_at, place_order's
pickup branch, get_pickup_address, cancel_reason 'pickup_not_collected') is
installed separately; this app only reads and calls it.

## Contract the app relies on

- `orders.fulfilment`: `'delivery'` (default) or `'pickup'`. Missing or any
  other value is treated as delivery (`isPickup`, src/lib/fulfilment.ts).
- `place_order`, same signature. Pickup sends `p_delivery = {"fulfilment":
  "pickup"}` plus optional `scheduled_for` and `notes`. Never a delivery type,
  coordinates, postal code or address. `p_expected = {"food_total": n}`.
  Without place_order (no service role, or PGRST202) a pickup is refused,
  never placed through the old insert path.
- Pickup orders have no payment deadline and the unpaid auto-cancel skips
  them. The customer pays cash or PayNow at the shop; the cook sets
  `collected_at` and `payment_status = 'paid'` on handover.
- `get_pickup_address(p_order_id)` returns `{business_address, postal_code}`
  only to the order's own customer, only once accepted, only for pickup. It
  is the only place the app shows a kitchen's street address
  (`loadPickupAddress`, src/lib/kitchens.ts). Otherwise "Postal sector NN".
- `cancel_reason = 'pickup_not_collected'`: "Your order was cancelled because
  it wasn't collected."

## Customer-facing behaviour

- Checkout (CartView): "Self collect" switch, default off. On: no address,
  no Normal/Express, no OneMap lookup or quote_delivery, no delivery fee,
  total = food total, scheduling = pickup time, optional note.
- Order page and list: Waiting for kitchen -> Accepted -> Preparing -> Ready
  for pickup -> Collected. No rider UI, arrival estimate, delivery address,
  delivery fee, PayNow upload or countdown.
- Finished (isOrderFinished): pickup once `collected_at` is set, or
  cancelled/rejected. Finished pickup orders get Remove / Clear past orders
  and the rating picker, like delivered orders.

## Database rules that still assume delivery

These copies in this repo only treat an order as finished when a
delivery_request is 'completed', so a collected pickup order is refused:

- `public.hide_my_order` and `public.hide_all_my_past_orders`
  (docs/supabase-clear-orders.sql): "Remove" answers "Only finished orders
  can be removed."; "Clear all" silently skips collected pickup orders.
- `public.order_ratable` (docs/supabase-schema.sql section 31), used by the
  ratings insert policy "Customers can rate their own delivered orders":
  rating a collected pickup order is refused.
- `public.archive_old_customer_orders` (schema section 27): collected
  pickup orders are never archived by the 10-order cap.

Each needs `or (o.fulfilment = 'pickup' and o.collected_at is not null)`
next to the completed-delivery check, if the live versions don't have it yet.
