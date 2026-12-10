import { createCashfreeOrder, cashfreeConfigured, cashfreeMode } from "../../../../lib/cashfree";
import {
  createPendingOrder,
  hasOpenRenewalOrder,
  markOrderCreated,
  markOrderCreationFailed,
  newOrderId,
} from "../../../../lib/payments";
import { normalisePhone } from "../../../../lib/phone";
import { currentUser } from "../../../../lib/session";
import { findByEmail, saveDirectUser } from "../../../../lib/users";
import { accessForProfile } from "../../../../lib/entitlements";
import { rateLimit } from "../../../../lib/rate-limit";
import { DEFAULT_PLAN_ID, planById } from "../../../../lib/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function emailFromSession(request) {
  const user = currentUser(request);
  if (!user || user.channel !== "email") return null;
  return user.id.slice(user.id.indexOf(":") + 1).trim().toLowerCase();
}

export async function POST(request) {
  const email = emailFromSession(request);
  if (!email) return Response.json({ error: "Please sign in before purchasing Premium." }, { status: 401 });
  if (!cashfreeConfigured()) {
    return Response.json({ error: "Payments are not configured yet." }, { status: 503 });
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    // A saved profile phone is enough, so an empty request body is valid.
  }

  try {
    let allowance;
    try {
      allowance = await rateLimit({
        scope: "checkout",
        identifier: email,
        maximum: 5,
        windowSeconds: 15 * 60,
      });
    } catch (error) {
      console.error("[payments] checkout rate limit unavailable:", error.message || error);
      return Response.json({ error: "Checkout is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }
    if (!allowance.allowed) {
      return Response.json(
        { code: "rate_limited", error: "Too many checkout attempts. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(allowance.retryInSeconds) } }
      );
    }

    // The plan is chosen by id; its price always comes from our own list.
    const plan = planById(body.planId || DEFAULT_PLAN_ID);
    if (!plan) {
      return Response.json(
        { code: "invalid_plan", error: "Please choose a valid Premium plan." },
        { status: 422 }
      );
    }

    const profile = await findByEmail(email);
    const access = accessForProfile(profile);
    // An active paid member may renew only in the last 30 days of the plan.
    // The new period starts when the current one ends (activatePaidOrder), so
    // no paid day is lost, and renewing pushes the end date beyond 30 days
    // again, so a member can renew once per period.
    const renewal = access.paidActive;
    if (renewal && !access.renewalOpen) {
      return Response.json(
        {
          code: "renewal_not_open",
          error: "Renewal opens 30 days before your plan ends.",
          access,
        },
        { status: 409 }
      );
    }
    // A second renewal checkout (another tab, a double click) while one is
    // still open would let both be paid. Only one at a time.
    if (renewal && await hasOpenRenewalOrder(email)) {
      return Response.json(
        {
          code: "renewal_in_progress",
          error: "A renewal payment is already in progress. Finish it, or try again in 30 minutes.",
          access,
        },
        { status: 409 }
      );
    }
    if (access.trialAvailable) {
      return Response.json(
        { code: "trial_required", error: "Start your free seven-day trial before purchasing Premium.", access },
        { status: 409 }
      );
    }
    const phone = normalisePhone(body.phone) || normalisePhone(profile?.phone);
    if (!phone) {
      return Response.json(
        { code: "phone_required", error: "Enter a valid 10-digit Indian mobile number." },
        { status: 422 }
      );
    }
    if (phone !== profile?.phone) await saveDirectUser({ email, phone });

    const orderId = newOrderId();
    await createPendingOrder({ orderId, email, phone, plan, renewal });
    const configuredBase = String(process.env.APP_BASE_URL || "").replace(/\/$/, "");
    const appBaseUrl = configuredBase || new URL(request.url).origin;

    try {
      const cashfreeOrder = await createCashfreeOrder({
        orderId,
        email,
        phone,
        name: profile?.name || "",
        appBaseUrl,
        plan,
      });
      await markOrderCreated(orderId, cashfreeOrder);
      return Response.json({
        orderId,
        paymentSessionId: cashfreeOrder.payment_session_id,
        mode: cashfreeMode(),
      });
    } catch (error) {
      await markOrderCreationFailed(orderId, error.message);
      console.error("[payments] Cashfree order creation failed:", error.code || error.message);
      return Response.json(
        { error: error.message || "Could not start Cashfree checkout." },
        { status: error.status >= 400 && error.status < 500 ? 400 : 502 }
      );
    }
  } catch (error) {
    console.error("[payments] order setup failed:", error.message || error);
    return Response.json({ error: "Could not start checkout. Please try again." }, { status: 500 });
  }
}
