"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { useCart } from "@/lib/cart-context";
import { checkoutAttemptKey, describeOptions, lineKey, toLineInput, unitPrice } from "@/lib/cart-lines";
import { placeOrder } from "@/lib/order-actions";
import { quoteOrderPricing } from "@/lib/pricing-actions";
import { formatDealAmount, pricingChangedPrompt, type CartQuote } from "@/lib/order-pricing";
import { isKitchenBlocked } from "@/lib/kitchen-actions";
import { PAUSED_ORDER_MESSAGE, UNAVAILABLE_ORDER_MESSAGE } from "@/lib/kitchen-availability";
import { quoteDelivery, type DeliveryQuoteResult } from "@/lib/delivery-actions";
import { DELIVERY_FEE_UNAVAILABLE_MESSAGE, DELIVERY_TYPES, deliveryQuoteMessage, isTransientQuoteFailure, type DeliveryType } from "@/lib/delivery-types";
import { useDeliveryPostalCode } from "@/lib/use-delivery-postal-code";
import { canAddAddress, initialDeliverySelection, type SavedAddress } from "@/lib/addresses";
import { ASAP_ETA_MINUTES, formatSgTime, groupSlotsByDay, scheduleSlots } from "@/lib/delivery-time";
import { DELIVERY_PAYMENT_TEXT, PICKUP_PAYMENT_TEXT } from "@/lib/fulfilment";
import { DeliverTo, type NewAddressDraft } from "@/components/DeliverTo";
import { Spinner } from "@/components/Spinner";
import { BottomNav } from "@/components/BottomNav";

const DELIVERY_OPTION_TEXT: Record<DeliveryType, { title: string; note: string }> = {
 normal: { title: "🛵 Normal", note: `${ASAP_ETA_MINUTES.min}–${ASAP_ETA_MINUTES.max} min` },
 express: { title: "⚡ Express", note: "Faster priority, higher fee" },
};

export function CartView({ isSignedIn, savedAddresses = [] }: { isSignedIn: boolean; savedAddresses?: SavedAddress[] }) {
 const {cart,setQuantity,removeItem,subtotal,clearCart}=useCart(); const [checkout,setCheckout]=useState(false); const [pending,startTransition]=useTransition(); const [error,setError]=useState<string|null>(null); const router=useRouter();
 // Self collect (default off): no address, no OneMap lookup, no quote_delivery, no delivery fee — total = food total.
 const [selfCollect,setSelfCollect]=useState(false); const [pickupNote,setPickupNote]=useState("");
 const {postalCode,setPostalCode,remember}=useDeliveryPostalCode(); const [deliveryType,setDeliveryType]=useState<DeliveryType>("normal"); const [recheck,setRecheck]=useState(0); const [showInvalid,setShowInvalid]=useState(false); const [quote,setQuote]=useState<{key:string;result:DeliveryQuoteResult}|null>(null);
 // "Deliver to": a saved address (default preselected) or NEW_ADDRESS. A new
 // address is saved by default only when there are no saved ones yet.
 const [selection,setSelection]=useState(()=>initialDeliverySelection(savedAddresses)); const selectedAddress=savedAddresses.find(a=>a.id===selection)??null; const isNewAddress=!selectedAddress;
 const [draft,setDraft]=useState<NewAddressDraft>(()=>({unit:"",notes:"",save:savedAddresses.length===0,label:"Home"})); const canSaveAddress=canAddAddress(savedAddresses.length);
 // The fee comes only from the server (geocoded postal code -> quote_delivery
 // RPC), keyed on kitchen + chosen address + Normal/Express — never on the
 // items, so changing quantities doesn't re-quote or change it.
 const kitchenId=cart?.kitchenId; const quotePostal=selectedAddress?selectedAddress.postal_code:postalCode; const postalValid=/^\d{6}$/.test(quotePostal); const canQuote=!selfCollect&&isSignedIn&&!!kitchenId&&postalValid; const quoteKey=canQuote?`${kitchenId}|${selection}|${quotePostal}|${deliveryType}|${recheck}`:null;
 useEffect(()=>{if(!canQuote||!kitchenId)return;let cancelled=false;const key=`${kitchenId}|${selection}|${quotePostal}|${deliveryType}|${recheck}`;quoteDelivery(kitchenId,quotePostal,deliveryType).then(result=>{if(cancelled)return;setQuote({key,result});if(result.ok&&isNewAddress)remember(quotePostal)},()=>{if(!cancelled)setQuote({key,result:{ok:false,reason:"error"}})});return()=>{cancelled=true}},[canQuote,kitchenId,selection,quotePostal,isNewAddress,deliveryType,recheck,remember]);
 // Deal preview, display only: the kitchen's best running deal, priced on the
 // server from menu_items (quote_order_pricing). Null = no deal, or deals not
 // set up yet, and the cart looks exactly as it always has. placeOrder()
 // prices the order again in the database either way.
 // With add-ons the quote's totals are shown whenever there is one (the
 // server prices add-ons; the cart's own prices are a snapshot), and an
 // add-on the server refuses holds checkout until that line is removed.
 const [pricingRecheck,setPricingRecheck]=useState(0); const [pricing,setPricing]=useState<{key:string;result:CartQuote}|null>(null);
 const lineInputs=cart?.items.map(toLineInput)??[]; const pricingItemsJson=JSON.stringify(lineInputs); const pricingKey=kitchenId&&cart&&cart.items.length>0?`${kitchenId}|${pricingItemsJson}|${pricingRecheck}`:null;
 useEffect(()=>{if(!pricingKey||!kitchenId)return;let cancelled=false;const key=pricingKey;quoteOrderPricing(kitchenId,JSON.parse(pricingItemsJson)).then(result=>{if(!cancelled)setPricing({key,result})},()=>{if(!cancelled)setPricing({key,result:null})});return()=>{cancelled=true}},[pricingKey,kitchenId,pricingItemsJson]);
 const quoteResult=pricing&&pricing.key===pricingKey?pricing.result:null; const addOnProblem=quoteResult&&"addOnProblem" in quoteResult?quoteResult.addOnProblem:null; const quoted=quoteResult&&!("addOnProblem" in quoteResult)?quoteResult:null;
 const hasAddOns=!!cart?.items.some(i=>i.options?.length); const deal=quoted&&quoted.discountTotal>0?quoted:null; const serverTotals=deal??(hasAddOns?quoted:null);
 const shownSubtotal=serverTotals?serverTotals.subtotal:subtotal; const foodTotal=serverTotals?serverTotals.foodTotal:subtotal;
 // One id per checkout attempt. A retry of the same attempt (say the response
 // got lost) sends it again, so place_order hands back the order already made
 // instead of a second one; any change to the cart or delivery starts afresh.
 const attempt=useRef<{key:string;id:string}|null>(null);
 // Warn early if HQ has blocked the cart's kitchen, or its cook has paused
 // orders. placeOrder() re-checks on the server either way; this only
 // explains why Confirm Order is disabled.
 const [closedKitchen,setClosedKitchen]=useState<{id:string;paused:boolean}|null>(null);
 useEffect(()=>{if(!kitchenId)return;let cancelled=false;isKitchenBlocked(kitchenId).then(b=>{if(!cancelled)setClosedKitchen(b?{id:kitchenId,paused:b==="paused"}:null)},()=>{});return()=>{cancelled=true}},[kitchenId]);
 const kitchenBlocked=!!kitchenId&&closedKitchen?.id===kitchenId;
 const kitchenPaused=kitchenBlocked&&closedKitchen?.paused===true;
 // "When": "" = As soon as possible, otherwise an ISO slot time. The slot list
 // is only for picking — placeOrder() re-checks the time on the server.
 const [scheduling,setScheduling]=useState(false); const [scheduledFor,setScheduledFor]=useState(""); const [slotsFrom,setSlotsFrom]=useState<number|null>(null);
 const slotGroups=scheduling&&slotsFrom!=null?groupSlotsByDay(scheduleSlots(new Date(slotsFrom)),new Date(slotsFrom)):[]; const timeMissing=scheduling&&!slotGroups.some(g=>g.slots.some(s=>s.toISOString()===scheduledFor));
 function chooseSchedule(){setScheduling(true);setSlotsFrom(Date.now());setScheduledFor("")}
 const blockedNotice=kitchenPaused?<p role="alert" data-testid="kitchen-paused" className="mt-4 rounded-2xl bg-slate-200 p-3 text-sm font-semibold text-slate-700">{PAUSED_ORDER_MESSAGE}</p>
  :kitchenBlocked&&<p role="alert" data-testid="kitchen-unavailable" className="mt-4 rounded-2xl bg-slate-200 p-3 text-sm font-semibold text-slate-700">{UNAVAILABLE_ORDER_MESSAGE} You can&apos;t place this order. Clear your cart to order from another kitchen.</p>;
 const addOnNotice=addOnProblem&&<p role="alert" data-testid="addon-problem" className="mt-4 rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">{addOnProblem} Remove the dish from your cart, then add it again from the menu.</p>;
 const currentQuote=quote&&quote.key===quoteKey?quote.result:null; const checking=quoteKey!=null&&currentQuote==null; const deliveryFee=currentQuote?.ok?currentQuote.fee:null; const total=foodTotal+(deliveryFee??0);
 const postalStatus=!isSignedIn?deliveryQuoteMessage("signed_out"):showInvalid&&isNewAddress&&!postalValid?deliveryQuoteMessage("invalid"):checking?"Checking postal code…":currentQuote?.ok?`Found: ${currentQuote.address}`:currentQuote&&!isTransientQuoteFailure(currentQuote.reason)?deliveryQuoteMessage(currentQuote.reason):null;
 const addressMissing=!selfCollect&&isNewAddress&&!postalValid;
 // OneMap or the quote failed for a reason that isn't the address: say so plainly, offer a retry, and keep Confirm Order disabled.
 const feeUnavailable=!!currentQuote&&!currentQuote.ok&&isTransientQuoteFailure(currentQuote.reason);
 if(!cart||cart.items.length===0)return <div className="kb-app-shell min-h-screen pb-28"><div className="mx-auto max-w-md px-5 py-16 text-center"><div className="kb-empty-illustration">🛍️</div><h1 className="mt-5 text-2xl font-black">Your cart is waiting</h1><p className="mt-2 text-sm leading-6 text-slate-500">Add something delicious from a neighbourhood cook or hawker.</p><Link href="/" className="kb-primary-button mt-6 inline-flex">Explore local food</Link></div><BottomNav/></div>;
 function handleCheckPostalCode(){setShowInvalid(true);if(postalValid)setRecheck(n=>n+1)}
 function handlePlaceOrder(){if(!cart)return;setError(null);const when={scheduledFor:scheduling?scheduledFor:null};const delivery=selfCollect?{fulfilment:"pickup" as const,...when,notes:pickupNote.trim()||null}:selectedAddress?{deliveryType,...when,addressId:selectedAddress.id}:{deliveryType,...when,postalCode,unit:draft.unit,notes:draft.notes,saveAddress:draft.save&&canSaveAddress,saveLabel:draft.label};const items=cart.items.map(toLineInput);const attemptKey=checkoutAttemptKey(cart.kitchenId,items,delivery);if(attempt.current?.key!==attemptKey)attempt.current={key:attemptKey,id:crypto.randomUUID()};const requestId=attempt.current.id;const expected={foodTotal,deliveryFee:deliveryFee??0};startTransition(async()=>{try{let result=await placeOrder(cart.kitchenId,items,delivery,{requestId,expected});
   // The price moved since this screen was shown (a deal ended or sold out, a
   // menu price changed): place the order only once the customer agrees.
   if(!result.ok&&result.pricingChanged){const change=result.pricingChanged;setPricingRecheck(n=>n+1);if(!window.confirm(pricingChangedPrompt(change))){setError(result.message);return}result=await placeOrder(cart.kitchenId,items,delivery,{requestId,expected:{foodTotal:change.foodTotal,deliveryFee:change.deliveryFee}})}
   if(!result.ok){setError(result.message);if(scheduling)setSlotsFrom(Date.now());return}clearCart();
   // The order is placed either way; the order page gently says the address wasn't saved.
   router.push(result.addressSaved===false?`/orders/${result.orderId}?address=not-saved`:`/orders/${result.orderId}`)}catch{setError("Something went wrong — please try again.")}})}
 return <div className="kb-app-shell min-h-screen pb-32"><main className="mx-auto max-w-md px-4 py-5 sm:px-6">
  {!checkout?<>
   <div className="kb-checkout-title"><div><p className="kb-eyebrow">YOUR BAG</p><h1>Your Cart</h1><p>{cart.kitchenName}</p></div><button onClick={()=>{if(window.confirm("Remove everything from your cart?"))clearCart()}} className="kb-text-button">Clear All</button></div>
   <section className="kb-cart-card mt-5"><div className="flex items-center justify-between border-b border-slate-100 pb-3"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-purple-600">Your order</p><p className="mt-1 text-sm font-bold text-slate-900">{cart.items.reduce((s,i)=>s+i.quantity,0)} items from {cart.kitchenName}</p></div><span className="kb-mini-pill">Direct to cook</span></div><div className="divide-y divide-slate-100">{cart.items.map(item=>{const key=lineKey(item);const picks=describeOptions(item.options);const label=picks?`${item.name} (${picks})`:item.name;return <div key={key} data-testid="cart-line" className="flex items-center gap-3 py-4"><div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-gradient-to-br from-[#f0e9ff] via-white to-[#e4f7ef] ring-1 ring-black/5">
              {item.photoUrl ? (
                <Image
                  src={item.photoUrl}
                  alt=""
                  fill
                  sizes="64px"
                  className="object-cover"
                />
              ) : (
                <div className="grid h-full place-items-center">
                  <Image
                    src="/brand/logo-icon.png"
                    alt="Kopi Boy"
                    width={34}
                    height={34}
                    className="object-contain opacity-80"
                  />
                </div>
              )}
            </div><div className="min-w-0 flex-1"><p className="truncate text-sm font-extrabold text-slate-900">{item.name}</p>{picks&&<p data-testid="cart-line-options" className="mt-0.5 text-xs leading-5 text-slate-600">{picks}</p>}<p className="mt-0.5 text-xs text-slate-500">${unitPrice(item).toFixed(2)}{picks?" each":""}</p></div><div className="kb-quantity"><button aria-label={`Decrease ${label} quantity`} onClick={()=>setQuantity(key,item.quantity-1)}>−</button><b>{item.quantity}</b><button aria-label={`Increase ${label} quantity`} onClick={()=>setQuantity(key,item.quantity+1)}>+</button></div><button aria-label={`Remove ${label} from cart`} onClick={()=>removeItem(key)} className="text-lg text-slate-300 hover:text-red-500">⌫</button></div>})}</div></section>
   <section className="kb-cart-card mt-4"><div className="flex justify-between text-sm text-slate-600"><span>Subtotal</span><b className="text-slate-900">${shownSubtotal.toFixed(2)}</b></div>{deal&&<div data-testid="cart-deal" className="mt-3 flex justify-between text-sm text-slate-600"><span>Deal</span><span>{formatDealAmount(deal.discountTotal)}</span></div>}{deal?.minSpendDeal&&<p data-testid="min-spend-note" className="mt-1 text-xs text-slate-500">Minimum spend counts dishes only, not add-ons.</p>}{!selfCollect&&<div data-testid="cart-delivery-fee" className="mt-3 flex justify-between text-sm text-slate-600"><span>Delivery Fee</span><span>{deliveryFee!=null?`$${deliveryFee.toFixed(2)}`:"Calculated at checkout"}</span></div>}<div className="mt-4 border-t border-slate-100 pt-4 flex justify-between"><span className="text-base font-black">Total</span><span className="text-xl font-black">${total.toFixed(2)}</span></div><div className="kb-no-fee mt-4"><span>🏷️</span><div><b>No Platform Fee</b><small>100% of the food payment goes to our home cooks and hawkers.</small></div></div></section>
   {blockedNotice}{addOnNotice}
   <button onClick={()=>setCheckout(true)} disabled={!!addOnProblem} className="kb-primary-button mt-5 w-full disabled:cursor-not-allowed disabled:opacity-50">Proceed to Checkout <span>${total.toFixed(2)}</span></button>
  </>:<>
   <div className="kb-checkout-title"><button onClick={()=>setCheckout(false)} className="kb-outline-button">← Back</button><div className="text-right"><p className="kb-eyebrow">FINAL STEP</p><h1>Checkout</h1></div></div>
   <section data-testid="self-collect" className="kb-cart-card mt-4"><div className="flex items-center justify-between gap-3"><div><p id="self-collect-label" className="text-xs font-black uppercase tracking-[.14em] text-purple-600">Self collect</p><p className="mt-1 text-sm text-slate-600">{selfCollect?"You'll pick it up at the kitchen. No delivery fee.":"Pick it up at the kitchen yourself instead of delivery."}</p></div><button type="button" role="switch" aria-checked={selfCollect} aria-labelledby="self-collect-label" onClick={()=>setSelfCollect(v=>!v)} className={selfCollect?"kb-switch is-on":"kb-switch"}><span aria-hidden="true"/></button></div>{selfCollect&&<><p data-testid="pickup-address-note" className="mt-3 text-xs leading-5 text-slate-500">The kitchen&apos;s pickup address appears on your order page once it accepts your order.</p><label htmlFor="pickup-note" className="mt-3 block text-sm font-bold">Note for the kitchen <span className="font-normal text-slate-500">(optional)</span></label><input id="pickup-note" value={pickupNote} onChange={e=>setPickupNote(e.target.value)} maxLength={200} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"/></>}</section>
   {!selfCollect&&<><DeliverTo addresses={savedAddresses} selection={selection} onSelect={id=>{setSelection(id);setShowInvalid(false)}} postalCode={postalCode} onPostalCodeChange={code=>{setPostalCode(code);setShowInvalid(false)}} onCheckPostalCode={handleCheckPostalCode} checking={checking} postalStatus={postalStatus} postalFound={!!currentQuote?.ok} draft={draft} onDraftChange={setDraft} canSave={canSaveAddress}/>
   <section className="kb-cart-card mt-4"><p className="text-xs font-black uppercase tracking-[.14em] text-purple-600">Delivery Option</p><div className="mt-3 grid grid-cols-2 gap-2">{DELIVERY_TYPES.map(t=>{const selected=deliveryType===t;return <button key={t} type="button" aria-pressed={selected} onClick={()=>setDeliveryType(t)} className={selected?"rounded-2xl border-2 border-purple-500 bg-purple-50 p-3 text-left":"rounded-2xl border border-slate-200 bg-white p-3 text-left"}><b className={`block text-sm ${selected?"text-purple-700":""}`}>{DELIVERY_OPTION_TEXT[t].title}</b><span className="text-xs text-slate-500">{DELIVERY_OPTION_TEXT[t].note}</span></button>})}</div>{feeUnavailable?<div role="alert" data-testid="delivery-fee-unavailable" className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800"><p>{DELIVERY_FEE_UNAVAILABLE_MESSAGE}</p><button type="button" onClick={()=>setRecheck(n=>n+1)} className="kb-text-button mt-2">Try again</button></div>:<p data-testid="delivery-fee-estimate" className="mt-3 text-sm font-semibold text-slate-700">{currentQuote?.ok?`Estimated delivery fee S$${currentQuote.fee.toFixed(2)} (about ${currentQuote.distanceKm.toFixed(1)} km)`:checking?"Working out the delivery fee…":"Enter your postal code to see the delivery fee."}</p>}</section></>}
   <section className="kb-cart-card mt-4"><p className="text-xs font-black uppercase tracking-[.14em] text-purple-600">When</p><div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="When">{[{key:"asap",selected:!scheduling,onClick:()=>{setScheduling(false);setScheduledFor("")},title:"As soon as possible",note:"After the kitchen accepts"},{key:"later",selected:scheduling,onClick:chooseSchedule,title:"Schedule",note:"Pick a time"}].map(o=><button key={o.key} type="button" aria-pressed={o.selected} onClick={o.onClick} className={o.selected?"rounded-2xl border-2 border-purple-500 bg-purple-50 p-3 text-left":"rounded-2xl border border-slate-200 bg-white p-3 text-left"}><b className={`block text-sm ${o.selected?"text-purple-700":""}`}>{o.title}</b><span className="text-xs text-slate-500">{o.note}</span></button>)}</div>{scheduling&&<><label htmlFor="delivery-time" className="mt-3 block text-sm font-bold">{selfCollect?"Pickup time":"Delivery time"}</label><select id="delivery-time" value={scheduledFor} onChange={e=>setScheduledFor(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"><option value="">Choose a time</option>{slotGroups.map(g=><optgroup key={g.day} label={g.day}>{g.slots.map(slot=><option key={slot.toISOString()} value={slot.toISOString()}>{g.day}, {formatSgTime(slot)}</option>)}</optgroup>)}</select></>}</section>
   <section className="kb-cart-card mt-4"><p className="text-xs font-black uppercase tracking-[.14em] text-purple-600">Payment Method</p><div className="mt-3 flex items-center gap-3 rounded-2xl border border-slate-200 p-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-purple-100 text-purple-700">▣</span><div><b className="block text-sm">{selfCollect?"Pay at the shop":"Pay to Cook Directly"}</b><small data-testid="payment-method-text" className="text-xs text-slate-500">{selfCollect?PICKUP_PAYMENT_TEXT:DELIVERY_PAYMENT_TEXT}</small></div><span className="ml-auto text-purple-600">✓</span></div></section>
   <section className="kb-cart-card mt-4"><div className="flex justify-between text-sm"><span>Subtotal</span><b>${shownSubtotal.toFixed(2)}</b></div>{deal&&<div data-testid="checkout-deal" className="mt-2 flex justify-between text-sm text-slate-600"><span>Deal</span><span>{formatDealAmount(deal.discountTotal)}</span></div>}{deliveryFee!=null&&!selfCollect&&<div data-testid="checkout-delivery-fee" className="mt-2 flex justify-between text-sm text-slate-600"><span>Delivery Fee</span><span>${deliveryFee.toFixed(2)}</span></div>}<div className="mt-3 flex justify-between border-t border-slate-100 pt-3"><b>Total</b><strong className="text-xl">${total.toFixed(2)}</strong></div></section>
   {blockedNotice}{addOnNotice}
   {isSignedIn?<><button onClick={handlePlaceOrder} disabled={pending||(!selfCollect&&!currentQuote?.ok)||kitchenBlocked||addressMissing||timeMissing||!!addOnProblem} className="kb-primary-button mt-5 w-full">{pending&&<Spinner/>}{pending?"Confirming order…":<>Confirm Order <span>${total.toFixed(2)}</span></>}</button>{addressMissing&&!kitchenBlocked&&<p data-testid="address-required" className="mt-3 text-center text-sm font-semibold text-slate-600">{savedAddresses.length===0?"Add a delivery address to place your order: enter your postal code above.":"Enter the delivery postal code above, or pick a saved address."}</p>}{timeMissing&&!addressMissing&&!kitchenBlocked&&<p data-testid="time-required" className="mt-3 text-center text-sm font-semibold text-slate-600">{selfCollect?"Choose a pickup time above, or pick As soon as possible.":"Choose a delivery time above, or pick As soon as possible."}</p>}{error&&<p className="mt-3 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-600">{error}</p>}</>:<div className="kb-signin-card mt-5"><p className="font-extrabold">Almost there</p><p className="mt-1 text-sm text-slate-500">Sign in to place your order.</p><Link href="/login" className="kb-primary-button mt-4 w-full">Sign in & continue</Link></div>}
  </>}
  <p className="mt-4 text-center text-[11px] leading-5 text-slate-400">{selfCollect?"Kopi Boy charges no platform fee.":"Kopi Boy charges no platform fee. Delivery fee is an estimate until the cook and rider confirm it."}</p>
 </main><BottomNav/></div>;
}
