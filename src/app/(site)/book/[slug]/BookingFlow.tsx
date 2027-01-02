"use client";

import { notifyError, useFormError } from "@/lib/formErrors";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import "./booking.css";
import TravelCoinPicker, { redeemableCoins } from "@/components/TravelCoinPicker";
import { createDraft, authenticateBooking, finalizeAsCurrentUser, startPayment, verifyRazorpayPayment } from "../actions";
import { createClient } from "@/utils/supabase/client";
import { resolveCharge } from "@/domain/booking/pricing";
import type { CheckoutOrder } from "@/domain/booking/razorpayPayment";
import { noticeText, type PaymentNotice } from "@/domain/booking/paymentNotice";
import { bookingTotal, gstAmount, roomRate, type TripCost, type RoomCounts } from "@/lib/tripCost";
import { currentRoomCounts, hasRoomDefault, nextRoomChoice } from "@/lib/roomSelection";
import { site } from "@/data/site";

type Trek = { id: string; slug: string; title: string; summary: string | null; base_price: number | null; child_price: number | null; place: string; deposit_type: "none" | "percent" | "flat"; deposit_value: number; balance_due_offset_days: number };
type Departure = { id: string; start_date: string; end_date: string | null; capacity: number; booked_seats: number; price_override: number | null };
type Addon = { id: string; name: string; price: number };
type Gender = "male" | "female" | "other" | "prefer_not_to_say";
type Traveller = { full_name: string; age: string; gender: Gender | ""; emergency_contact_phone?: string };
type TeamMember = { id: string; name: string };
type Boarding = { id: string; name: string; subtext: string | null; price: number; is_default: boolean };
type Pay = "auth" | "pay";

const rupees = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0 });
const GENDERS: { v: Gender; label: string }[] = [
  { v: "male", label: "Male" }, { v: "female", label: "Female" }, { v: "other", label: "Other" }, { v: "prefer_not_to_say", label: "Prefer not to say" },
];
const STEPS = [
  { key: "Departure", sub: "Pick a date" },
  { key: "Boarding", sub: "Pickup point" },
  { key: "Travellers", sub: "Who's coming?" },
  { key: "Details", sub: "Traveller info" },
  { key: "Extras", sub: "Add-ons" },
  { key: "Pay", sub: "Confirm & pay" },
];
const Arrow = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6}><path d="M9 6l6 6-6 6" /></svg>);
const Chevron = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}><path d="M15 18l-6-6 6-6" /></svg>);

// Razorpay Checkout global (loaded on demand from checkout.razorpay.com).
type RzpResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RzpInstance = { open: () => void; on: (ev: "payment.failed", cb: (r: { error?: { description?: string } }) => void) => void };
declare global { interface Window { Razorpay?: new (opts: Record<string, unknown>) => RzpInstance } }

function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("checkout script failed"));
    document.body.appendChild(s);
  });
}

export type PayMode = { mockInstallments?: boolean; provider: "razorpay" | "phonepe" | "mock"; testMode: boolean };

export default function BookingFlow({ trek, departures, addons, tripCost, payMode, user, teamMembers, boardingLocations, boardingDisclaimer, paymentNotice = null }: { paymentNotice?: PaymentNotice | null; trek: Trek; departures: Departure[]; addons: Addon[]; tripCost: TripCost; payMode: PayMode; user: { email: string } | null; teamMembers: TeamMember[]; boardingLocations: Boarding[]; boardingDisclaimer: string | null }) {
  const boardingNotice = boardingDisclaimer?.trim();
  const [step, setStep] = useState(0);
  const [departureId, setDepartureId] = useState("");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [travellers, setTravellers] = useState<Traveller[]>([{ full_name: "", age: "", gender: "" }]);
  const [tIndex, setTIndex] = useState(0);
  // The guest's own room choice; null follows the trek's default for the current group size.
  const [chosenRooms, setChosenRooms] = useState<RoomCounts | null>(null);
  const [addonOn, setAddonOn] = useState<Record<string, boolean>>({});
  const [pay, setPay] = useState<Pay>("auth");
  const [payChoice, setPayChoice] = useState<"full" | "deposit">("full");
  const [paidAsDeposit, setPaidAsDeposit] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "register">("register");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState(user?.email ?? "");
  const [managerId, setManagerId] = useState("");
  const [selectedBoardingId, setSelectedBoardingId] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [token, setToken] = useState("");
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  const [finalRates, setFinalRates] = useState<{ adult?: number; child?: number; tax?: number } | null>(null);
  const [reference, setReference] = useState("");
  const [useCoins, setUseCoins] = useState(false);
  const [coinBalance,setCoinBalance] = useState(0);
  const [payToken, setPayToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useFormError();
  useEffect(() => {
    if (paymentNotice && paymentNotice !== "pending") notifyError(noticeText(paymentNotice, "booking"));
  }, [paymentNotice]);
  const [authTried, setAuthTried] = useState(false);
  const router = useRouter();
  // PhonePe is a full-page redirect: if the customer hits Back from its hosted page
  // the browser may restore this page frozen on "Processing…". Mirror Razorpay's
  // ondismiss so it's never a dead end (the callback route handles real failures).
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(false);
      setError("Payment window closed. Your seats are still held for a few minutes. Tap Pay to try again.");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [setError]);

  // A short step can inherit the scroll position of a much taller previous one.
  useEffect(() => {
    if (window.matchMedia("(max-width: 900px)").matches) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [step, pay, tIndex, authMode]);

  const departure = useMemo(() => departures.find((d) => d.id === departureId), [departures, departureId]);
  const pax = adults + children;
  const roomDefault = hasRoomDefault(tripCost);
  const roomCounts = currentRoomCounts(tripCost, chosenRooms, pax);
  // Cap the steppers at the seats actually left on the chosen date, so nobody
  // fills six traveller forms only to hit "not enough seats" at the pay step.
  const seatsLeft = departure ? Math.max(0, departure.capacity - departure.booked_seats) : Infinity;
  const hasRoomRates = tripCost.rooms.some((room) => roomRate(room) !== null);
  const roomLines = tripCost.rooms.flatMap((room) => {
    const unit = roomRate(room);
    const quantity = roomCounts[room.id];
    return unit == null || quantity === 0 ? [] : [{ id: room.id, label: room.name, unit, listed: room.selling ?? unit, quantity }];
  });
  const roomTravellers = roomLines.reduce((sum, line) => sum + line.quantity, 0);
  const adultRate = finalRates?.adult ?? departure?.price_override ?? trek.base_price;
  const adultUnit = adultRate ?? 0;
  const childUnit = finalRates?.child ?? trek.child_price ?? adultUnit;
  // Step numbers are fixed (0 Departure, 1 Boarding, 2 Travellers, 3 Details, 4 Extras, 5 Pay, 6 done);
  // Keep internal IDs stable while numbering only the steps shown for this trek.
  const hasB = boardingLocations.length > 0;
  // The guest's pick, else the trek's default, else the only point there is. Otherwise they must choose.
  const boarding = boardingLocations.find((b) => b.id === selectedBoardingId)
    ?? boardingLocations.find((b) => b.is_default)
    ?? (boardingLocations.length === 1 ? boardingLocations[0] : undefined);
  const boardingId = boarding?.id;
  const pickupCharge = boarding ? boarding.price * pax : 0;
  const hasExtras = hasRoomRates || addons.length > 0;
  const visibleSteps = STEPS.map((_, i) => i).filter(i => (i !== 1 || hasB) && (i !== 4 || hasExtras));
  const stepNo = (i: number) => visibleSteps.indexOf(i) + 1;
  const stepTotal = visibleSteps.length;
  const addonsTotal = addons.reduce((s, a) => s + (addonOn[a.id] ? a.price * pax : 0), 0);
  // Room-sharing rates are charged on top of the trek price (mirrors price_booking, migration 0042).
  const estimate = bookingTotal({ adults, children, adultUnit, childUnit, roomLines, addonsTotal, boardingTotal: pickupCharge });
  // GST never applies to the boarding charge (mirrors price_booking, migration 0049).
  const estimatedGst = gstAmount(estimate - pickupCharge, tripCost.gst);
  // Once the booking is reserved, the server's own figures replace the estimates.
  const gst = finalRates?.tax ?? estimatedGst;
  const total = serverTotal ?? estimate + estimatedGst;
  const taxable = total - gst - pickupCharge;
  // Listed after GST when GST is charged, so the subtotal above it is exactly what was taxed.
  const boardingLine = boarding && <PriceLine label={`Boarding: ${boarding.name}`} detail={pickupCharge === 0 ? undefined : `${pax} × ${rupees(boarding.price)}`} value={pickupCharge === 0 ? "Included" : rupees(pickupCharge)} />;
  const roomDiscount = roomLines.reduce((sum, line) => sum + (line.listed - line.unit) * line.quantity, 0);
  // Deposit option — mirrors the server's resolveCharge exactly, so the split
  // shown here is the split that will be charged. Only a real partial qualifies.
  const depositCharge = resolveCharge(total, "deposit", { type: trek.deposit_type, value: trek.deposit_value });
  const allowsDeposit = (payMode.provider !== "mock" || payMode.mockInstallments) && depositCharge.kind === "deposit";
  const depositAmount = depositCharge.amount;
  const balanceAmount = total - depositAmount;
  const payingDeposit = allowsDeposit && payChoice === "deposit";
  const coins = useCoins ? redeemableCoins(coinBalance, payingDeposit ? depositAmount : total) : 0;
  const balanceDueDate = departure ? addDays(departure.start_date, -trek.balance_due_offset_days) : "";

  function syncTravellers(n: number) {
    setTravellers((prev) => { const next = prev.slice(0, n); while (next.length < n) next.push({ full_name: "", age: "", gender: "" }); return next; });
  }
  function resetDraft() { if (bookingId) { setBookingId(""); setToken(""); setServerTotal(null); setFinalRates(null); } }
  function setPaxCount(k: "adults" | "children", v: number) {
    const val = Math.max(k === "adults" ? 1 : 0, v);
    if (val === (k === "adults" ? adults : children)) return;
    if (val + (k === "adults" ? children : adults) > seatsLeft) return;
    if (k === "adults") { setAdults(val); syncTravellers(val + children); } else { setChildren(val); syncTravellers(adults + val); }
    setChosenRooms(nextRoomChoice(tripCost, chosenRooms, val + (k === "adults" ? children : adults)));
    resetDraft();
  }
  function changeRoomCount(sharing: string, change: number) {
    const count = roomCounts[sharing] + change;
    if (count < 0 || roomTravellers + change > pax) return;
    setChosenRooms({ ...roomCounts, [sharing]: count });
    resetDraft();
  }
  function go(i: number) { setError(null); if (i <= 4) resetDraft(); setStep(i); }

  async function ensureDraft(): Promise<{ id: string; token: string } | null> {
    if (bookingId) return { id: bookingId, token };
    const r = await createDraft({
      trek_id: trek.id, departure_id: departure!.id, adults, children,
      contact_name: travellers[0]?.full_name || "Guest", contact_phone: travellers[0]?.emergency_contact_phone || "",
      travellers: travellers.map((t, i) => ({ full_name: t.full_name, age: t.age ? Number(t.age) : null, gender: t.gender || null, emergency_contact_phone: i === 0 ? t.emergency_contact_phone || "" : "", is_lead: i === 0 })),
      addons: addons.filter((a) => addonOn[a.id]).map((a) => ({ addon_id: a.id, quantity: pax })),
      account_manager_id: managerId || null,
      boarding_location_id: boardingId || null,
      room_selection: hasRoomRates ? { quantities: roomCounts } : null,
    });
    if (!r.ok) { setError(r.error); router.refresh(); return null; } // refresh seat counts
    setBookingId(r.bookingId); setToken(r.token); setServerTotal(r.total);
    return { id: r.bookingId, token: r.token };
  }
  function reserveFailed(message: string) {
    setError(message);
    const roomsChanged = /room sharing/i.test(message);
    if (roomsChanged) resetDraft(); // the draft holds the old room prices; retry with a new one
    if (roomsChanged || /seat/i.test(message)) router.refresh();
  }
  async function authenticate() {
    setError(null); setAuthTried(true);
    if (authMode === "register" && name.trim().length < 2) return setError("Enter your name.");
    if (!/.+@.+\..+/.test(email)) return setError("Enter a valid email address.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      const d = await ensureDraft();
      if (!d) return;
      const r = await authenticateBooking(d.id, { name, email, password, mode: authMode }, d.token);
      if (!r.ok) return reserveFailed(r.error);
      // Best-effort: establish the browser session so the user is signed in after
      // booking (the pay step itself authorises off the payToken, not the session).
      try { await createClient().auth.signInWithPassword({ email, password }); } catch { /* non-fatal */ }
      setServerTotal(r.total);
      setFinalRates({ adult: r.priceAdult, child: r.priceChild, tax: r.tax });
      setReference(r.reference); setPayToken(r.payToken); setCoinBalance(r.coinBalance); setUseCoins(false); setPay("pay");
    } catch {
      setError("Network problem — your details are kept. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  function proceedToPayment() {
    if (user) return continueSignedIn();
    go(5);
  }

  // Signed in: no auth form - reserve seats for the session user, straight to pay.
  async function continueSignedIn() {
    setError(null); setBusy(true);
    try {
      const d = await ensureDraft();
      if (!d) return;
      const r = await finalizeAsCurrentUser(d.id, d.token);
      if (!r.ok) return reserveFailed(r.error);
      setServerTotal(r.total);
      setFinalRates({ adult: r.priceAdult, child: r.priceChild, tax: r.tax });
      setReference(r.reference); setPayToken(r.payToken); setCoinBalance(r.coinBalance); setUseCoins(false); setPay("pay"); setStep(5);
    } catch {
      setError("Network problem — your details are kept. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function doPay(mode: "full" | "deposit" = "full") {
    setError(null); setBusy(true);
    setPaidAsDeposit(mode === "deposit");
    try {
      const r = await startPayment(bookingId, payToken, mode, coins);
      if (r.ok && r.redirectUrl) { window.location.href = r.redirectUrl; return; } // to PhonePe; stay busy
      if (r.ok && r.razorpay) return openRazorpay(r.razorpay); // modal owns busy from here
      setBusy(false);
      if (!r.ok) return setError(r.error);
      setReference(r.reference!); setStep(6); // mock path: confirmed by the server
    } catch {
      // Outcome unknown (request may have reached the server) - never claim success.
      setBusy(false);
      setError("We couldn't confirm your payment. Check My bookings before trying again.");
    }
  }

  // Razorpay Checkout modal. The success callback only hands us IDs + a
  // signature; the server re-verifies with Razorpay before anything is confirmed.
  async function openRazorpay(o: CheckoutOrder) {
    try {
      await loadRazorpay();
    } catch {
      setBusy(false);
      return setError("Couldn't open the payment window. Check your connection and try again.");
    }
    let handled = false;
    const rzp = new window.Razorpay!({
      key: o.keyId,
      order_id: o.orderId,
      amount: o.amount,
      currency: "INR",
      name: "Alpha Adventures",
      description: `${o.trekTitle} · ${o.reference}`,
      prefill: { name: o.name || name, email: o.email || email },
      notes: { reference: o.reference },
      theme: { color: "#fe5100" },
      timeout: Math.max(60, o.secondsLeft - 30), // close before the seat hold ends
      modal: {
        confirm_close: true,
        ondismiss: () => {
          if (handled) return;
          setBusy(false);
          setError("Payment window closed. Your seats are still held for a few minutes. Tap Pay to try again.");
        },
      },
      handler: async (resp: RzpResponse) => {
        handled = true;
        setVerifying(true);
        try {
          const v = await verifyRazorpayPayment(bookingId, payToken, resp);
          if (!v.ok) return setError(v.error);
          if (v.reference) setReference(v.reference);
          setStep(6);
        } catch {
          setError("We couldn't confirm your payment yet. If money was taken, your booking will be confirmed by email shortly.");
        } finally {
          setVerifying(false);
          setBusy(false);
        }
      },
    });
    rzp.on("payment.failed", (r) => {
      setError(`Payment failed${r.error?.description ? `: ${r.error.description}` : ""}. You can try again.`);
    });
    rzp.open();
  }

  if (step >= 6)
    return (
      <div className="bk-root"><div className="bk-wrap">
        <div className="bk-card bk-confirm" style={{ maxWidth: 620, margin: "40px auto" }}>
          <div className="bk-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}><path d="M20 6L9 17l-5-5" /></svg></div>
          <h2 style={{ margin: "0 0 6px", fontSize: 26 }}>{paidAsDeposit ? "Deposit received — seats held" : "You're booked! 🎉"}</h2>
          <p className="bk-desc" style={{ maxWidth: 420, margin: "0 auto 14px" }}>{paidAsDeposit
            ? payMode.provider === "mock"
              ? "Test advance received. Pay the balance below to confirm your seats. No money was charged."
              : `Your booking is confirmed once the remaining ${rupees(balanceAmount)} is paid${balanceDueDate ? ` by ${balanceDueDate}` : ""}. We've emailed a pay link to ${email}. The deposit is non-refundable.`
            : payMode.provider === "mock" ? "Test payment successful. No money was charged."
            : `A confirmation is on its way to ${email}. See you on the trail.`}</p>
          <p>Reference <span className="bk-ref">{reference}</span></p>
          <div style={{ maxWidth: 340, margin: "20px auto 0" }}>
            <div className="bk-pl"><span>{trek.title}</span><b>{departure ? label(departure) : ""}</b></div>
            <div className="bk-pl"><span>{pax} {pax === 1 ? "traveller" : "travellers"}</span><b>{rupees(total)} {paidAsDeposit ? "total" : "paid in full"}</b></div>
            {paidAsDeposit && (
              <>
                <div className="bk-pl"><span>Advance paid</span><b>{rupees(depositAmount)}</b></div>
                <div className="bk-pl"><span>Balance due{balanceDueDate && ` by ${balanceDueDate}`}</span><b>{rupees(balanceAmount)}</b></div>
              </>
            )}
          </div>
          {paidAsDeposit && <Link className="bk-btn bk-btn-primary bk-btn-block" href={`/pay-balance/${reference}`}>Pay balance {rupees(balanceAmount)}</Link>}
          <div style={{ marginTop: 24 }}><Link className="bk-btn bk-btn-primary" href="/user-dashboard?tab=bookings">View my bookings <Arrow /></Link></div>
        </div>
      </div></div>
    );

  // Optional commission attribution. Shown on the last step before the draft is created
  // (Details or Extras for signed-in users, the auth panel for guests).
  const managerField = teamMembers.length > 0 && (<>
    <label className="bk-fld" htmlFor="bk-manager">Account manager <span className="bk-tiny">(optional)</span></label>
    <select id="bk-manager" className="bk-inp" value={managerId} onChange={(e) => { setManagerId(e.target.value); resetDraft(); }}>
      <option value="">None</option>
      {teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
  </>);
  const stateOf = (i: number) => (step === i ? "active" : i < step ? "done" : "todo");
  const doneSub = (i: number) => [departure ? shortLabel(departure) : "", boarding?.name ?? "", `${pax} ${pax > 1 ? "people" : "person"}`, "", ""][i] || "";

  const roomPicker = hasRoomRates && (
    <fieldset className="mb-5 min-w-0">
      <legend className="bk-lead">Room sharing</legend>
      <p className="bk-tiny">Added to the trek cost, per traveller.</p>
      {roomDefault && !chosenRooms && <p className="bk-tiny">Suggested for your group. To change it, remove a traveller from one room type, then add them to another.</p>}
      {roomDefault && chosenRooms && <button type="button" className="bk-linkbtn" onClick={() => { setChosenRooms(null); resetDraft(); }}>Use suggested rooms</button>}
      <div className="bk-room-list">
        {tripCost.rooms.map((room) => {
          const { id: key, name: label } = room;
          const rate = roomRate(room);
          if (rate == null) return null;
          const rooms = Math.ceil(roomCounts[key] / room.sleeps);
          return (
            <div className="bk-room-row" key={key}>
              <span className="bk-lead">{label}{rooms > 0 && <span className="bk-tiny bk-room-count">{rooms} {rooms === 1 ? "room" : "rooms"}</span>}</span>
              <span className="bk-price">{rate === 0 ? "Included" : <>{rupees(rate)} <span className="bk-tiny">/ person</span></>}</span>
              <div className="bk-stepc">
                <button type="button" aria-label={`Remove traveller from ${label}`} disabled={!roomCounts[key]} onClick={() => changeRoomCount(key, -1)}>−</button>
                <span className="bk-n">{roomCounts[key]}</span>
                <button type="button" aria-label={`Add traveller to ${label}`} disabled={roomTravellers >= pax} onClick={() => changeRoomCount(key, 1)}>+</button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="bk-tiny" aria-live="polite">{roomTravellers} of {pax} travellers assigned</p>
      {tripCost.notes && <p className="bk-tiny whitespace-pre-line">{tripCost.notes}</p>}
    </fieldset>
  );

  return (
    <div className="bk-root">
      <div className="bk-wrap">
        <div className="bk-deco">Mountains<br />call different.</div>
        <div className="bk-top"><a className="bk-back" href={`/treks/${trek.slug}`}><Chevron /> Back to trek</a></div>
        <div className="bk-brand">
          <span className="bk-ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M3 20L9 8l4 7 2-3 6 8z" fill="#fe5100" /><path d="M9 8l4 7-2.4 5H3z" fill="#ff8a4d" /><circle cx="17" cy="6" r="2.2" fill="#FFB52A" /></svg></span>
          <div><h1>{trek.title}</h1>{trek.summary ? <p>{trek.summary}</p> : null}</div>
          <div className="bk-help">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth={2}><path d="M4 5h4l2 5-3 2a12 12 0 006 6l2-3 5 2v4a2 2 0 01-2 2A18 18 0 013 7a2 2 0 012-2z" /></svg>
            <div>
              Need help?
              <div className="bk-help-phones">
                <a href={`tel:${site.phone.replace(/[^+\d]/g, "")}`}>{site.phone}</a>
                <span aria-hidden="true">|</span>
                <a href={`tel:${site.secondaryPhone.replace(/[^+\d]/g, "")}`}>{site.secondaryPhone}</a>
              </div>
            </div>
          </div>
        </div>

        <div className="bk-stepper">
          {STEPS.map((s, i) => !visibleSteps.includes(i) ? null : (
            <div className="bk-node" key={s.key} data-on={stateOf(i)}>
              <div className="bk-circle">{i < step ? "✓" : stepNo(i)}</div>
              <div className="bk-lbl">{s.key}</div>
              <div className="bk-nsub">{i < step && doneSub(i) ? doneSub(i) : i === 4 && hasRoomRates ? "Room sharing" : s.sub}</div>
            </div>
          ))}
        </div>

        <div className="bk-split" data-review={step === 5 && pay === "pay"}>
          <div className="bk-card bk-panel">
            {step === 0 && (
              <Panel eyebrow={`Step ${stepNo(0)} of ${stepTotal}`} title="Choose your departure" desc="Pick the date that works for you. You can change it anytime.">
                {departures.length === 0 && <p>No upcoming departures right now.</p>}
                {departures.map((d) => { const left = d.capacity - d.booked_seats; const sold = left <= 0; return (
                  <button key={d.id} type="button" className="bk-opt bk-departure" aria-pressed={departureId === d.id} disabled={sold} onClick={() => { setDepartureId(d.id); resetDraft(); }}>
                    <span className="bk-radio" />
                    <span className="bk-m"><div className="bk-lead">{label(d)}</div><div className="bk-tiny">Seats {sold ? "sold out" : `available · ${left}`}</div></span>
                    <span style={{ textAlign: "right" }}>{sold ? <div className="bk-full">Sold out</div> : left <= 3 ? <div className="bk-left">Only {left} left</div> : null}<div className="bk-price">{rupees(d.price_override ?? trek.base_price ?? 0)}<span className="bk-tiny"> /adult</span></div></span>
                  </button>
                ); })}
                {departures.length > 0 && <Foot next={{ label: "Continue", onClick: () => go(hasB ? 1 : 2), disabled: !departure }} />}
              </Panel>
            )}

            {step === 1 && hasB && (
              <Panel eyebrow={`Step ${stepNo(1)} of ${stepTotal}`} title="Choose your boarding point" desc="Where would you like to join the trek? Priced per traveller.">
                {/* ponytail: display-only; add an ack checkbox only if the client later asks */}
                <div className="bk-boarding-notices">
                  {boardingNotice && !/^lorem ipsum\b/i.test(boardingNotice) && <div className="bk-note"><InfoIcon /> <span>{boardingNotice}</span></div>}
                  <div className="bk-note"><InfoIcon /> <span>Pickup charges are non-refundable under our <a href="/cancellation-policy" target="_blank" rel="noreferrer">cancellation policy</a>. {!boarding ? "Select a boarding point to see your group’s pickup charge." : boarding.price === 0 ? "This boarding point is included in the trek cost." : `Total pickup charge for your group: ${rupees(boarding.price * pax)}.`}</span></div>
                </div>
                {boardingLocations.map((b) => (
                  <button key={b.id} type="button" className="bk-opt" aria-checked={boardingId === b.id} onClick={() => { setSelectedBoardingId(b.id); resetDraft(); }}>
                    <span className="bk-radio" /><span className="bk-m"><div className="bk-lead">{b.name}</div>{b.subtext?.trim() && b.subtext.trim().toLowerCase() !== b.name.trim().toLowerCase() && <div className="bk-tiny">{b.subtext}</div>}</span><span className="bk-price">{b.price === 0 ? "Included" : rupees(b.price)}</span>
                  </button>
                ))}
                <Foot back={{ onClick: () => go(0) }} next={{ label: "Continue", onClick: () => go(2), disabled: !boardingId }} />
              </Panel>
            )}

            {step === 2 && (
              <Panel eyebrow={`Step ${stepNo(2)} of ${stepTotal}`} title="How many travellers?" desc="Add the number of people joining this trek.">
                <div className="bk-crow"><span className="bk-av a"><PersonIcon /></span>
                  <div className="bk-m"><div className="bk-lead">Adults</div><div className="bk-tiny">Age 13+ · {rupees(adultUnit)} each</div></div>
                  <div className="bk-stepc"><button onClick={() => setPaxCount("adults", adults - 1)} aria-label="Remove adult">−</button><span className="bk-n">{adults}</span><button onClick={() => setPaxCount("adults", adults + 1)} disabled={pax >= seatsLeft} aria-label="Add adult">+</button></div></div>
                <div className="bk-crow"><span className="bk-av c"><KidsIcon /></span>
                  <div className="bk-m"><div className="bk-lead">Children</div><div className="bk-tiny">Age 5–12 · {rupees(childUnit)} each</div></div>
                  <div className="bk-stepc"><button onClick={() => setPaxCount("children", children - 1)} aria-label="Remove child">−</button><span className="bk-n">{children}</span><button onClick={() => setPaxCount("children", children + 1)} disabled={pax >= seatsLeft} aria-label="Add child">+</button></div></div>
                {pax > seatsLeft && <p role="alert" className="bk-fielderr">Only {seatsLeft} seats left. Reduce the group size or choose another date.</p>}
                <div className="bk-note"><InfoIcon /> Infants below 5 years can join for free.</div>
                <Foot back={{ onClick: () => go(hasB ? 1 : 0) }} next={{ label: "Continue", disabled: pax > seatsLeft, onClick: () => { setTIndex(0); go(3); } }} />
              </Panel>
            )}

            {step === 3 && (
              <Panel eyebrow={`Step ${stepNo(3)} of ${stepTotal}`} title="Traveller details" desc={tIndex === 0 ? "We'll use the lead trekker's details for updates." : "Just a few details for each trekker."}>
                <div className="bk-tiny" style={{ margin: "-8px 0 16px" }}>Traveller {tIndex + 1} of {pax}{tIndex === 0 ? " · lead trekker" : ""}</div>
                <TravellerForm
                  key={tIndex}
                  manager={user && !hasExtras && tIndex + 1 === pax ? managerField : null}
                  value={travellers[tIndex]} isLead={tIndex === 0}
                  onChange={(t) => setTravellers((prev) => prev.map((x, i) => (i === tIndex ? t : x)))}
                  back={{ label: tIndex === 0 ? "Back" : "Previous", onClick: () => { if (tIndex === 0) go(2); else setTIndex(tIndex - 1); } }}
                  next={{
                    label: busy ? "Please wait…" : tIndex + 1 < pax ? "Save & next" : "Continue",
                    disabled: busy,
                    onClick: () => {
                      setError(null);
                      if (tIndex + 1 < pax) return setTIndex(tIndex + 1);
                      if (!hasExtras) return proceedToPayment();
                      setTIndex(0);
                      go(4);
                    },
                  }}
                />
              </Panel>
            )}

            {step === 4 && hasExtras && (
              <Panel eyebrow={`Step ${stepNo(4)} of ${stepTotal}`} title="Extras" desc={roomDefault ? "Check the rooms for your group." : hasRoomRates ? "Assign each traveller to a room type." : "Review trek prices and choose any optional add-ons."}>
                {adultRate != null && (
                  <section className="mb-5" aria-labelledby="checkout-trek-cost">
                    <h3 id="checkout-trek-cost" className="bk-lead">Trek cost</h3>
                    <p className="bk-tiny">Adults {rupees(adultRate)} per person{children > 0 && ` · Children ${rupees(childUnit)} per person`}</p>
                  </section>
                )}
                {roomPicker}
                {addons.length > 0 && <h3 className="bk-lead">Optional add-ons</h3>}
                {addons.map((a) => (
                  <button key={a.id} type="button" className="bk-opt" aria-pressed={!!addonOn[a.id]} onClick={() => { setAddonOn((s) => ({ ...s, [a.id]: !s[a.id] })); resetDraft(); }}>
                    <span className="bk-radio sq" /><span className="bk-m"><div className="bk-lead">{a.name}</div><div className="bk-tiny">{rupees(a.price)} / person</div></span><span className="bk-price">{rupees(a.price * pax)}</span>
                  </button>
                ))}
                {addons.length > 0 && <div className="bk-tiny" style={{ marginTop: 4 }}>Optional — priced per traveller (×{pax}).</div>}
                {user && managerField}
                <Foot back={{ onClick: () => go(3) }} next={{ label: busy ? "Please wait…" : "Continue", onClick: proceedToPayment, disabled: busy || (hasRoomRates && roomTravellers !== pax) }} />
              </Panel>
            )}

            {step === 5 && pay === "auth" && (
              <Panel eyebrow={`Step ${stepNo(5)} of ${stepTotal}`} title={authMode === "register" ? "Create your account" : "Sign in to book"} desc={authMode === "register" ? "Set a password — you'll use it to manage your bookings." : "Welcome back — sign in to confirm your booking."}>
                {authMode === "register" && (<>
                  <label className="bk-fld">Full name <span className="bk-req">*</span></label>
                  <input className={"bk-inp" + (authTried && name.trim().length < 2 ? " err" : "")} aria-invalid={authTried && name.trim().length < 2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
                  {authTried && name.trim().length < 2 && <span className="bk-fielderr">Please enter your name.</span>}
                </>)}
                <label className="bk-fld">Email address <span className="bk-req">*</span></label>
                <input className={"bk-inp" + (authTried && !/.+@.+\..+/.test(email) ? " err" : "")} aria-invalid={authTried && !/.+@.+\..+/.test(email)} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                {authTried && !/.+@.+\..+/.test(email) && <span className="bk-fielderr">Enter a valid email address.</span>}
                <label className="bk-fld">Password <span className="bk-req">*</span></label>
                <input className={"bk-inp" + (authTried && !password ? " err" : "")} aria-invalid={authTried && !password} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={authMode === "register" ? "8+ chars, 1 capital, 1 number, 1 symbol" : "Your password"} />
                {authTried && !password && <span className="bk-fielderr">Enter your password.</span>}
                {authMode === "register" && <div className="bk-tiny" style={{ marginTop: 6 }}>At least 8 characters, one capital, one number, one special character.</div>}
                {managerField}
                <div style={{ display: "flex", gap: 16, marginTop: 10 }}>
                  <button type="button" className="bk-linkbtn" onClick={() => { setError(null); setAuthMode(authMode === "register" ? "signin" : "register"); }}>
                    {authMode === "register" ? "Already have an account? Sign in" : "New here? Create an account"}
                  </button>
                </div>
                <Foot back={{ onClick: () => go(hasExtras ? 4 : 3) }} next={{ label: busy ? "Please wait…" : (authMode === "register" ? "Create & continue" : "Sign in & continue"), onClick: authenticate, disabled: busy }} />
              </Panel>
            )}
            {step === 5 && pay === "pay" && (
              <Panel eyebrow={`Step ${stepNo(5)} of ${stepTotal}`} title="Confirm & pay" desc="Your seats are held for 30 minutes.">
                {payMode.testMode && <p className="bk-tiny">Test mode — no real money is charged</p>}
                <TravelCoinPicker balance={coinBalance} amount={(payingDeposit ? depositAmount : total)} coins={coins} change={setUseCoins} disabled={busy || verifying}/>
                {allowsDeposit && (<>
                  <button type="button" className="bk-opt" disabled={busy || verifying} aria-pressed={payChoice === "full"} onClick={() => {setPayChoice("full")}}>
                    <span className="bk-radio" /><span className="bk-m"><div className="bk-lead">Pay full amount now</div></span><span className="bk-price">{rupees(total)}</span>
                  </button>
                  <button type="button" className="bk-opt bk-opt-col" disabled={busy || verifying} aria-pressed={payChoice === "deposit"} onClick={() => {setPayChoice("deposit")}}>
                    <span className="bk-opt-head"><span className="bk-radio" /><span className="bk-m"><div className="bk-lead">Pay an advance</div></span></span>
                    <span className="bk-breakdown">
                      <span className="bk-srow"><span>Advance today</span><span>{rupees(depositAmount)}</span></span>
                      <span className="bk-srow"><span>Balance{balanceDueDate ? ` by ${balanceDueDate}` : ""}</span><span>{rupees(balanceAmount)}</span></span>
                    </span>
                  </button>
                </>)}
                {(payingDeposit || pickupCharge > 0) && <div className="bk-note"><InfoIcon /> <span>Non-refundable as per our <a href="/cancellation-policy" target="_blank" rel="noreferrer">cancellation policy</a>: {[payingDeposit && `your ${rupees(depositAmount)} deposit`, pickupCharge > 0 && `the ${rupees(pickupCharge)} pickup charge`].filter(Boolean).join(" and ")}.{payingDeposit ? ` The ${rupees(balanceAmount)} balance is due${balanceDueDate ? ` by ${balanceDueDate}` : ""}.` : ""}</span></div>}
                <button className="bk-btn bk-btn-primary bk-btn-block" disabled={busy || verifying} aria-busy={busy} onClick={() => doPay(allowsDeposit ? payChoice : "full")}>{verifying ? "Confirming payment…" : busy ? "Processing…" : coins === (payingDeposit ? depositAmount : total) ? "Confirm with Travel Coins" : `Pay ${payingDeposit ? "advance " : ""}${rupees((payingDeposit ? depositAmount : total) - coins)}`}</button>
              </Panel>
            )}

            {paymentNotice && !error && <div className="bk-note" role={paymentNotice === "pending" ? "status" : undefined}><InfoIcon /> <span>{noticeText(paymentNotice, "booking")}</span></div>}
          </div>

          <aside className="bk-aside"><div className="bk-card bk-panel bk-book">
            <h3>Your booking</h3><div className="bk-dd">Double-check your details</div>
            <div className="bk-hero"><Hero /></div>
            <div className="bk-bt">{trek.title}</div>
            <div className="bk-meta"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 9h18M8 3v4M16 3v4" /></svg>{departure ? label(departure) : "Select a date"}</div>
            <div className="bk-meta"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z" /><circle cx="12" cy="10" r="2.4" /></svg>{trek.place}</div>
            <div className="bk-hr" />
            <h4 className="bk-bd-title">Price breakdown</h4>
            <PriceLine label="Trek cost, adults" detail={`${adults} × ${rupees(adultUnit)}`} value={rupees(adults * adultUnit)} />
            {children > 0 && <PriceLine label="Trek cost, children" detail={`${children} × ${rupees(childUnit)}`} value={rupees(children * childUnit)} />}
            {roomLines.map(({ id, label, quantity, listed }) => (
              <PriceLine key={id} label={label} detail={listed === 0 ? `× ${quantity}` : `${quantity} × ${rupees(listed)}`} value={listed === 0 ? "Included" : rupees(listed * quantity)} />
            ))}
            {addons.filter((a) => addonOn[a.id]).map((a) => <PriceLine key={a.id} label={a.name} detail={`${pax} × ${rupees(a.price)}`} value={rupees(a.price * pax)} />)}
            {gst === 0 && boardingLine}
            {roomDiscount > 0 && <div className="bk-pl bk-save"><span>Room discount</span><b>−{rupees(roomDiscount)}</b></div>}
            <div className="bk-hr" />
            {gst > 0 && <>
              <PriceLine label="Subtotal" value={rupees(taxable)} />
              <PriceLine label={gst === gstAmount(taxable, tripCost.gst) ? `GST @ ${tripCost.gst}%` : "GST"} value={rupees(gst)} />
              {boardingLine}
              <div className="bk-hr" />
            </>}
            <div className="bk-total"><span className="bk-t">Total</span><span className="bk-v">{rupees(total)}</span></div>
            {step === 5 && pay === "pay" && (payingDeposit || coins > 0) && <>
              {payingDeposit && <PriceLine label="Advance" value={rupees(depositAmount)} />}
              {coins > 0 && <PriceLine label="Travel Coins" value={`−${rupees(coins)}`} />}
              <PriceLine label="Pay now" value={rupees((payingDeposit ? depositAmount : total) - coins)} />
              {payingDeposit && <PriceLine label={`Balance${balanceDueDate ? ` by ${balanceDueDate}` : " later"}`} value={rupees(balanceAmount)} />}
            </>}
            <div className="bk-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M20 6L9 17l-5-5" /></svg>If you cancel, redeemed coins return automatically. Eligible payments receive Travel Coins only. No cash refunds.</div>
          </div></aside>
        </div>

        <div className="bk-foot">
          <span><b style={{ color: "var(--bk-ink)" }}>Explore More.</b> Live Wilder.</span>
          <div className="bk-trust">
            <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7z" /></svg>Safe Travel</span>
            <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0112 0M17 6a3 3 0 010 6M21 20a6 6 0 00-4-5.6" /></svg>Trusted Organisers</span>
            <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><rect x="4" y="10" width="16" height="10" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /></svg>Secure Payments</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function PriceLine({ label, detail, value }: { label: string; detail?: string; value: string }) {
  return <div className="bk-pl"><span>{label}{detail && <small>{detail}</small>}</span><b>{value}</b></div>;
}

function label(d: Departure) {
  const start = addDays(d.start_date, 0);
  if (!d.end_date || d.end_date === d.start_date) return start;
  const end = addDays(d.end_date, 0);
  return d.start_date.slice(0, 7) === d.end_date.slice(0, 7)
    ? `${Number(d.start_date.slice(-2))}–${end}`
    : `${start} – ${end}`;
}
function shortLabel(d: Departure) { return d.start_date; }
// Balance-due date = departure date minus the trek's offset days. Mirrors the
// server (settle_gateway_payment sets departure_date - balance_due_offset_days).
function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function Panel({ eyebrow, title, desc, children }: { eyebrow: string; title: string; desc: string; children: React.ReactNode }) {
  return (<><div className="bk-eyebrow">{eyebrow}</div><h2>{title}</h2><p className="bk-desc">{desc}</p>{children}</>);
}
function Foot({ back, next }: { back?: { label?: string; onClick: () => void }; next?: { label: string; onClick: () => void; disabled?: boolean } }) {
  return (
    <div className="bk-pfoot">
      {back ? <button className="bk-btn bk-btn-back" onClick={back.onClick}><Chevron /> {back.label ?? "Back"}</button> : <span />}
      {next ? <button className="bk-btn bk-btn-primary" onClick={next.onClick} disabled={next.disabled}>{next.label} <Arrow /></button> : <span />}
    </div>
  );
}
function TravellerForm({ value, isLead, onChange, back, next, manager }: { manager: React.ReactNode; value: Traveller; isLead: boolean; onChange: (t: Traveller) => void; back: { label: string; onClick: () => void }; next: { label: string; onClick: () => void; disabled?: boolean } }) {
  const [touched, setTouched] = useState(false);
  const nameInvalid = touched && !value.full_name.trim();
  const guardedNext = () => { if (!value.full_name.trim()) { setTouched(true); notifyError("Please enter this traveller’s full name."); return; } next.onClick(); };
  return (
    <div>
      <label className="bk-fld">Full name <span className="bk-req">*</span></label>
      <input
        className={"bk-inp" + (nameInvalid ? " err" : "")}
        aria-invalid={nameInvalid}
        value={value.full_name}
        onChange={(e) => onChange({ ...value, full_name: e.target.value })}
        onBlur={() => setTouched(true)}
        placeholder="As on ID"
      />
      {nameInvalid && <span className="bk-fielderr">Please enter this traveller&apos;s full name.</span>}
      <div className="bk-two">
        <div><label className="bk-fld">Age</label><input className="bk-inp" inputMode="numeric" value={value.age} onChange={(e) => onChange({ ...value, age: e.target.value.replace(/\D/g, "").slice(0, 3) })} placeholder="e.g. 28" /></div>
        <div><label className="bk-fld">Gender</label><select className="bk-inp" value={value.gender} onChange={(e) => onChange({ ...value, gender: e.target.value as Gender })}><option value="">Select</option>{GENDERS.map((g) => <option key={g.v} value={g.v}>{g.label}</option>)}</select></div>
      </div>
      {isLead && (<><label className="bk-fld">Emergency contact phone</label><input className="bk-inp" value={value.emergency_contact_phone ?? ""} onChange={(e) => onChange({ ...value, emergency_contact_phone: e.target.value })} type="tel" placeholder="+91…" /></>)}
      {manager}
      <Foot back={back} next={{ ...next, onClick: guardedNext }} />
    </div>
  );
}
const PersonIcon = () => (<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0116 0z" /></svg>);
const KidsIcon = () => (<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="8" r="3" /><circle cx="16" cy="9" r="2.4" /><path d="M2 20a6 6 0 0112 0zM13 20a5 5 0 019-3" /></svg>);
const InfoIcon = () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="9" /><path d="M12 8v.5M12 11v5" /></svg>);
const Hero = () => (
  <svg viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="bksky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffd9a8" /><stop offset="1" stopColor="#ffb98a" /></linearGradient>
      <linearGradient id="bkm1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7c9a86" /><stop offset="1" stopColor="#4e6b58" /></linearGradient></defs>
    <rect width="400" height="200" fill="url(#bksky)" /><circle cx="300" cy="60" r="30" fill="#fff2d6" />
    <path d="M0 150 L70 80 L120 130 L180 70 L250 140 L320 90 L400 150 V200 H0 Z" fill="url(#bkm1)" />
    <path d="M0 175 L90 120 L160 165 L240 115 L320 170 L400 130 V200 H0Z" fill="#3c5646" />
    <path d="M0 200 L120 165 L250 195 L400 168 V200Z" fill="#2c3f34" />
  </svg>
);
