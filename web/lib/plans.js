/**
 * The paid Premium plans. One place for prices, so the checkout, the server,
 * the order records and every page that quotes a price agree.
 *
 * Safe to import from client components: no Node APIs here.
 *
 * Orders created before December 2026 were ₹299 for three months under the
 * plan id "premium_3_months". They keep the terms they were bought on: an
 * order's months come from its stored planId, and its amount is checked
 * against the amount stored on the order, never against today's price.
 */

export const PAID_PLANS = {
  premium_3_months: {
    id: "premium_3_months",
    label: "3 months",
    price: 399,
    months: 3,
    note: "Market Tide Premium access for three months",
  },
  premium_12_months: {
    id: "premium_12_months",
    label: "1 year",
    price: 999,
    months: 12,
    note: "Market Tide Premium access for one year",
  },
};

export const DEFAULT_PLAN_ID = "premium_3_months";
export const PLAN_LIST = [PAID_PLANS.premium_3_months, PAID_PLANS.premium_12_months];

/** The plan for an id from a request, or null if it is not one we sell. */
export function planById(id) {
  return Object.prototype.hasOwnProperty.call(PAID_PLANS, id) ? PAID_PLANS[id] : null;
}

/** How many months a stored order grants. Older orders without a planId were three months. */
export function monthsForOrder(order) {
  const stored = Number(order?.months);
  if (Number.isInteger(stored) && stored > 0) return stored;
  return planById(order?.planId)?.months || 3;
}

/** What the yearly plan saves against four three-month purchases. */
export const YEARLY_SAVING =
  PAID_PLANS.premium_3_months.price * 4 - PAID_PLANS.premium_12_months.price;
