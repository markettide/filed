/**
 * The paid Premium plan, and when a paid member may renew it. One place for
 * the price and the rules, so the checkout, the server and every page agree.
 *
 * Safe to import from client components: no Node APIs here.
 *
 * There is one plan: ₹399 for three months, for new and paid members alike.
 * Orders created before December 2026 were ₹299 under the same plan id. They
 * keep the terms they were bought on: an order's months come from the order,
 * and its amount is checked against the amount stored on the order, never
 * against today's price.
 */

export const PAID_PLANS = {
  premium_3_months: {
    id: "premium_3_months",
    label: "3 months",
    price: 399,
    months: 3,
    note: "Market Tide Premium access for three months",
  },
};

export const DEFAULT_PLAN_ID = "premium_3_months";

/** The plan for an id from a request, or null if it is not one we sell. */
export function planById(id) {
  return Object.prototype.hasOwnProperty.call(PAID_PLANS, id) ? PAID_PLANS[id] : null;
}

/** How many months a stored order grants. Older orders without months were three. */
export function monthsForOrder(order) {
  const stored = Number(order?.months);
  if (Number.isInteger(stored) && stored > 0) return stored;
  return planById(order?.planId)?.months || 3;
}

/**
 * A paid member may renew only in the last RENEWAL_WINDOW_DAYS of their plan.
 *
 * This also means one renewal per period: renewing adds three months after
 * the current end date, which puts the end more than 30 days away again, so
 * Renew stays closed until the member is near the new end date.
 */
export const RENEWAL_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The moment Renew opens for a plan ending at paidEndsAt, or null. */
export function renewalOpensAt(paidEndsAt) {
  const end = paidEndsAt ? new Date(paidEndsAt) : null;
  if (!end || Number.isNaN(end.valueOf())) return null;
  return new Date(end.getTime() - RENEWAL_WINDOW_DAYS * DAY_MS);
}

/** Whether a member whose paid plan ends at paidEndsAt may renew now. */
export function renewalOpen(paidEndsAt, now = new Date()) {
  const opens = renewalOpensAt(paidEndsAt);
  const end = paidEndsAt ? new Date(paidEndsAt) : null;
  return Boolean(opens && end > now && now >= opens);
}
