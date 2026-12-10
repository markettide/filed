import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.CASHFREE_CLIENT_ID = "TEST_client_id";
process.env.CASHFREE_CLIENT_SECRET = "TEST_secret_key";
process.env.CASHFREE_ENV = "sandbox";

const calls = [];
global.fetch = async (url, init) => {
  calls.push({ url, init });
  return Response.json({
    cf_order_id: "cf_123",
    order_id: "mt_123_abcdef123456",
    order_status: "ACTIVE",
    payment_session_id: "session_123",
  });
};

const cashfree = await import("../lib/cashfree.js");

assert.equal(cashfree.cashfreeConfigured(), true);
assert.equal(cashfree.cashfreeMode(), "sandbox");

await cashfree.createCashfreeOrder({
  orderId: "mt_123_abcdef123456",
  email: "reader@example.com",
  phone: "+919876543210",
  name: "Market Tide Reader",
  appBaseUrl: "http://localhost:3000",
});

assert.equal(calls[0].url, "https://sandbox.cashfree.com/pg/orders");
assert.equal(calls[0].init.headers["x-client-id"], "TEST_client_id");
assert.equal(calls[0].init.headers["x-client-secret"], "TEST_secret_key");
assert.ok(calls[0].init.headers["x-idempotency-key"]);
const order = JSON.parse(calls[0].init.body);
assert.equal(order.order_amount, 399);
assert.equal(order.order_tags.plan_id, "premium_3_months");
assert.equal(order.order_currency, "INR");
assert.equal(order.customer_details.customer_email, "reader@example.com");
assert.equal(order.customer_details.customer_phone, "+919876543210");
assert.equal(order.order_meta.return_url, "http://localhost:3000/payment/return?order_id={order_id}");

const rawBody = JSON.stringify({ data: { order: { order_id: "mt_123" } } });
// Cashfree rejects old webhook timestamps, so keep this safeguard test current.
const timestamp = String(Date.now());
const signature = crypto
  .createHmac("sha256", process.env.CASHFREE_CLIENT_SECRET)
  .update(`${timestamp}${rawBody}`)
  .digest("base64");
assert.equal(cashfree.verifyCashfreeWebhook({ rawBody, timestamp, signature }), true);
assert.equal(cashfree.verifyCashfreeWebhook({ rawBody: `${rawBody} `, timestamp, signature }), false);
// The paid amount must equal the amount stored on OUR order record.
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 399, order_currency: "INR" }, 399), true);
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 299, order_currency: "INR" }, 299), true, "an order created at the old price still verifies");
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 299, order_currency: "INR" }, 399), false, "a new order paid at the old price is rejected");
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 398, order_currency: "INR" }, 399), false);
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 399, order_currency: "INR" }), false, "no stored amount, no activation");
assert.equal(cashfree.validPaidOrder({ order_status: "ACTIVE", order_amount: 399, order_currency: "INR" }, 399), false);

const plans = await import("../lib/plans.js");
assert.deepEqual(Object.keys(plans.PAID_PLANS), ["premium_3_months"], "only the three-month plan is sold");
assert.equal(plans.planById("premium_3_months").price, 399);
assert.equal(plans.planById("premium_12_months"), null, "the one-year plan is not sold");
assert.equal(plans.planById("__proto__"), null, "prototype keys are not plans");
assert.equal(plans.monthsForOrder({ planId: "premium_3_months", amount: 299 }), 3, "legacy order keeps three months");
assert.equal(plans.monthsForOrder({}), 3);

// Renew opens only in the last 30 days of an active plan.
const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-11T10:00:00Z");
const ends = (days) => new Date(now.getTime() + days * day);
assert.equal(plans.renewalOpen(ends(45), now), false, "45 days left: renewal closed");
assert.equal(plans.renewalOpen(ends(31), now), false, "31 days left: renewal closed");
assert.equal(plans.renewalOpen(ends(30), now), true, "exactly 30 days left: renewal open");
assert.equal(plans.renewalOpen(ends(5), now), true, "5 days left: renewal open");
assert.equal(plans.renewalOpen(ends(-1), now), false, "expired plan: not a renewal");
assert.equal(plans.renewalOpen(null, now), false);
assert.equal(plans.renewalOpensAt(ends(45)).toISOString(), ends(15).toISOString());
// After renewing with 20 days left, the plan ends ~3 months + 20 days away,
// so Renew is closed again: one renewal per period.
assert.equal(plans.renewalOpen(ends(20 + 90), now), false, "renewed plan cannot renew again");

const { accessForProfile } = await import("../lib/entitlements.js");
const paidProfile = (days) => ({ subscriptionPlan: "premium", subscriptionStatus: "active", subscriptionEndsAt: ends(days) });
assert.equal(accessForProfile(paidProfile(10), now).renewalOpen, true);
assert.equal(accessForProfile(paidProfile(60), now).renewalOpen, false);
assert.equal(accessForProfile(paidProfile(60), now).renewalOpensAt, ends(30).toISOString());
assert.equal(accessForProfile({ trialEndsAt: ends(3), trialStartedAt: now }, now).renewalOpen, false, "trial users never renew");

console.log("Cashfree payment safeguards: all checks pass");
