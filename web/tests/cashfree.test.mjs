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
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 999, order_currency: "INR" }, 999), true);
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 299, order_currency: "INR" }, 299), true, "an order created at the old price still verifies");
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 399, order_currency: "INR" }, 999), false, "a yearly order paid at the quarterly price is rejected");
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 398, order_currency: "INR" }, 399), false);
assert.equal(cashfree.validPaidOrder({ order_status: "PAID", order_amount: 399, order_currency: "INR" }), false, "no stored amount, no activation");
assert.equal(cashfree.validPaidOrder({ order_status: "ACTIVE", order_amount: 399, order_currency: "INR" }, 399), false);

const plans = await import("../lib/plans.js");
await cashfree.createCashfreeOrder({
  orderId: "mt_124_abcdef123456",
  email: "reader@example.com",
  phone: "+919876543210",
  appBaseUrl: "http://localhost:3000",
  plan: plans.PAID_PLANS.premium_12_months,
});
const yearly = JSON.parse(calls[1].init.body);
assert.equal(yearly.order_amount, 999);
assert.equal(yearly.order_tags.plan_id, "premium_12_months");
assert.equal(plans.planById("premium_12_months").months, 12);
assert.equal(plans.planById("premium_3_months").price, 399);
assert.equal(plans.planById("premium_free"), null, "unknown plan ids are refused");
assert.equal(plans.planById("__proto__"), null, "prototype keys are not plans");
assert.equal(plans.monthsForOrder({ planId: "premium_3_months", amount: 299 }), 3, "legacy order keeps three months");
assert.equal(plans.monthsForOrder({ planId: "premium_12_months" }), 12);
assert.equal(plans.monthsForOrder({ months: 12, planId: "premium_3_months" }), 12, "stored months win");
assert.equal(plans.monthsForOrder({}), 3);
assert.equal(plans.YEARLY_SAVING, 597);

console.log("Cashfree payment safeguards: all checks pass");
