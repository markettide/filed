"use client";

import { useEffect, useState } from "react";
import { useSiteAuth } from "../SiteAuth";
import { DEFAULT_PLAN_ID, PAID_PLANS, PLAN_LIST, YEARLY_SAVING } from "../../lib/plans";

let sdkPromise;

const formatDate = (value) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));

function PlanPicker({ planId, onChange, disabled }) {
  return (
    <div className="plan-picker" role="radiogroup" aria-label="Choose a Premium plan">
      {PLAN_LIST.map((plan) => (
        <button
          key={plan.id}
          type="button"
          role="radio"
          aria-checked={planId === plan.id}
          className={`plan-option${planId === plan.id ? " is-selected" : ""}`}
          disabled={disabled}
          onClick={() => onChange(plan.id)}
        >
          <span className="plan-option-label">{plan.label}</span>
          <b>₹{plan.price}</b>
          {plan.months === 12 && <span className="plan-option-save">Save ₹{YEARLY_SAVING}</span>}
        </button>
      ))}
    </div>
  );
}

function loadCashfreeSdk() {
  if (typeof window === "undefined") return Promise.reject(new Error("Checkout is unavailable."));
  if (window.Cashfree) return Promise.resolve(window.Cashfree);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const existing = document.getElementById("cashfree-js-v3");
      if (existing) {
        existing.addEventListener("load", () => resolve(window.Cashfree), { once: true });
        existing.addEventListener("error", () => reject(new Error("Could not load Cashfree checkout.")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.id = "cashfree-js-v3";
      script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
      script.async = true;
      script.onload = () => resolve(window.Cashfree);
      script.onerror = () => reject(new Error("Could not load Cashfree checkout."));
      document.head.appendChild(script);
    });
  }
  return sdkPromise;
}

export default function CashfreeCheckout() {
  const { checking, ready, user, openAuth } = useSiteAuth();
  const [planId, setPlanId] = useState(DEFAULT_PLAN_ID);
  const plan = PAID_PLANS[planId];
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [phoneNeeded, setPhoneNeeded] = useState(false);
  const [phone, setPhone] = useState("");
  const [access, setAccess] = useState(null);
  const [accessLoading, setAccessLoading] = useState(false);

  useEffect(() => {
    if (!user) {
      setAccess(null);
      return;
    }
    let active = true;
    setAccessLoading(true);
    fetch("/api/access", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check your plan.");
        if (active) setAccess(data.access);
      })
      .catch((error) => active && setNotice({ type: "error", text: error.message }))
      .finally(() => active && setAccessLoading(false));
    return () => { active = false; };
  }, [user]);

  async function startTrial() {
    if (!user) {
      openAuth({ clear: true, returnTo: "/pricing" });
      return;
    }
    setBusy(true);
    setNotice(null);
    fetch("/api/trial/funnel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "cta_click", path: "/pricing" }),
      keepalive: true,
    }).catch(() => {});
    try {
      const response = await fetch("/api/trial/start", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start your trial.");
      setAccess(data.access);
      window.dispatchEvent(new CustomEvent("market-tide-auth", {
        detail: { signedIn: true, user: { ...user, plan: data.access.level, access: data.access } },
      }));
      setNotice({ type: "success", text: "Your seven-day Premium trial is active. No card was charged." });
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Could not start your trial." });
    } finally {
      setBusy(false);
    }
  }

  async function startCheckout(phoneOverride = "") {
    if (!user) {
      openAuth({
        clear: true,
        returnTo: "/pricing",
        onAuthenticated: () => setNotice({ type: "success", text: "Signed in. Select checkout once more to continue." }),
      });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: phoneOverride, planId }),
      });
      const data = await response.json();
      if (data.code === "phone_required") {
        setPhoneNeeded(true);
        throw new Error(data.error);
      }
      if (!response.ok) throw new Error(data.error || "Could not start checkout.");

      const Cashfree = await loadCashfreeSdk();
      if (!Cashfree) throw new Error("Cashfree checkout did not load.");
      const cashfree = Cashfree({ mode: data.mode || "sandbox" });
      await cashfree.checkout({
        paymentSessionId: data.paymentSessionId,
        redirectTarget: "_self",
      });
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Could not start checkout." });
      setBusy(false);
    }
  }

  function submitPhone(event) {
    event.preventDefault();
    startCheckout(phone);
  }

  function primaryAction() {
    if (!user) {
      openAuth({ clear: true, returnTo: "/pricing" });
      return;
    }
    if (access?.trialAvailable) {
      startTrial();
      return;
    }
    if (access?.premium) {
      window.location.href = "/dashboard";
      return;
    }
    startCheckout();
  }

  const paid = Boolean(access?.paidActive);
  const canBuy = Boolean(user && access && !access.trialAvailable);

  const buttonText = busy && !paid
    ? access?.trialAvailable ? "Starting your trial…" : "Opening secure checkout…"
    : !user
      ? "Sign in to start free trial"
      : accessLoading || !access
        ? "Checking your access…"
        : access.paidActive || access.trialActive
          ? "Open Premium dashboard"
          : access.trialAvailable
            ? "Start free 7-day trial"
            : `Get Premium — ₹${plan.price} for ${plan.label}`;

  return (
    <div className="checkout-box">
      {canBuy && !access.trialActive && !paid && (
        <PlanPicker planId={planId} onChange={setPlanId} disabled={busy} />
      )}

      <button
        className="btn-lg btn-grad plan-action checkout-button"
        type="button"
        disabled={checking || busy || !ready || Boolean(user && accessLoading)}
        onClick={primaryAction}
      >
        {buttonText}
      </button>

      {access?.trialActive && !paid && (
        <div className="checkout-extra">
          <p className="checkout-extra-title">Buy Premium now</p>
          <PlanPicker planId={planId} onChange={setPlanId} disabled={busy} />
          <button
            className="btn-lg btn-ghost plan-action checkout-early-payment"
            type="button"
            disabled={busy}
            onClick={() => startCheckout()}
          >
            {busy ? "Opening secure checkout…" : `Buy ${plan.label} — ₹${plan.price}`}
          </button>
        </div>
      )}

      {/* Renewal is offered only to members whose paid plan is active. */}
      {paid && (
        <div className="checkout-extra checkout-renew" id="renew">
          <p className="checkout-extra-title">Renew your Premium plan</p>
          <PlanPicker planId={planId} onChange={setPlanId} disabled={busy} />
          <button
            className="btn-lg btn-ghost plan-action checkout-renew-button"
            type="button"
            disabled={busy}
            onClick={() => startCheckout()}
          >
            {busy ? "Opening secure checkout…" : `Renew for ${plan.label} — ₹${plan.price}`}
          </button>
          {access.paidEndsAt && (
            <p className="plan-fine">
              Renewing adds {plan.label} after your current plan ends on {formatDate(access.paidEndsAt)}.
            </p>
          )}
        </div>
      )}

      {phoneNeeded && (
        <form className="checkout-phone" onSubmit={submitPhone}>
          <label htmlFor="checkout-phone">Mobile number required for payment</label>
          <div>
            <span>+91</span>
            <input
              id="checkout-phone"
              value={phone}
              onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
              inputMode="numeric"
              autoComplete="tel"
              placeholder="9876543210"
              minLength={10}
              maxLength={10}
              required
            />
            <button type="submit" disabled={busy || phone.length !== 10}>Continue</button>
          </div>
        </form>
      )}

      {notice && <p className={`checkout-notice ${notice.type}`} role="status">{notice.text}</p>}
      <p className="plan-fine">
        {paid
          ? `Plan active until ${formatDate(access.paidEndsAt)}.`
          : access?.trialActive
            ? `Free trial active until ${formatDate(access.trialEndsAt)}. Pay now only if you want paid access to begin immediately.`
            : access?.trialAvailable
              ? "No card required. No automatic charge after seven days."
              : "One-time payment. No automatic renewal."}
      </p>
    </div>
  );
}
