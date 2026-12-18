import assert from "node:assert/strict";

const r = await import("../lib/renewal-reminders.js");
const { PAID_PLANS } = await import("../lib/plans.js");

const DAY = 24 * 60 * 60 * 1000;
// Plan ends 20 March 2027 at 17:30 IST (12:00 UTC). The job runs at 09:00 IST (03:30 UTC).
const END = new Date("2027-03-20T12:00:00.000Z");
const runOn = (istDate) => new Date(`${istDate}T03:30:00.000Z`);
const member = (extra = {}) => ({
  email: "reader@example.com", name: "Asha Rao", subscriptionPlan: "premium",
  subscriptionStatus: "active", subscriptionEndsAt: END, ...extra,
});
const stageOn = (istDate, extra) => r.renewalStageForProfile(member(extra), runOn(istDate));

// ---- schedule
assert.equal(stageOn("2027-03-04"), null, "16 days left: nothing yet");
assert.equal(stageOn("2027-03-05"), "15d-left");
assert.equal(stageOn("2027-03-10"), "10d-left");
assert.equal(stageOn("2027-03-15"), "5d-left");
assert.equal(stageOn("2027-03-19"), "1d-left", "the day before the end date, whatever time it ends");
assert.equal(stageOn("2027-03-20"), "ended", "on the end date itself");
assert.equal(stageOn("2027-03-25"), "5d-after");
assert.equal(stageOn("2027-03-30"), "10d-after");
assert.equal(stageOn("2027-04-04"), "15d-after");
assert.equal(stageOn("2027-04-20"), "1m-after");
assert.equal(stageOn("2027-05-20"), "2m-after");
assert.equal(stageOn("2027-06-20"), "3m-after");
assert.equal(stageOn("2027-07-25"), null, "nothing after the 3-month email goes stale");

// ---- only the current stage, never a backlog, never twice
assert.equal(stageOn("2027-03-12"), "10d-left", "between stages: the latest one that came due");
const sentKey = `e${END.getTime()}_10d-left`;
assert.equal(stageOn("2027-03-12", { renewalReminders: { [sentKey]: { sentAt: new Date() } } }), null, "already sent");
assert.equal(stageOn("2027-03-05", { subscriptionPlan: "free" }), null, "not a paid member");
assert.equal(stageOn("2027-03-05", { subscriptionStatus: "refunded" }), null, "refunded members get nothing");

// ---- renewing resets the schedule to the new end date
const renewed = new Date("2027-06-20T12:00:00.000Z");
assert.equal(r.renewalStageForProfile(member({ subscriptionEndsAt: renewed }), runOn("2027-03-25")), null,
  "after renewing, no 'your plan ended' emails");

// ---- prices come from the plan list
const before = r.renewalReminderMessage(member(), "5d-left", { now: runOn("2027-03-15") });
assert.match(before.text, /Renew for ₹399 for 3 months/);
assert.match(before.subject, /ends in 5 days/);
assert.match(before.text, /20 March 2027/);
assert.match(before.text, /Hi Asha,/);
assert.match(before.html, /href="https:\/\/markettide\.in\/pricing"/);
assert.doesNotMatch(before.text, /₹299|₹999/);
assert.equal(r.renewalReminderMessage(member(), "1d-left", { now: runOn("2027-03-19") }).subject,
  "Your Market Tide Premium ends tomorrow");
assert.match(r.renewalReminderMessage(member(), "ended", { now: runOn("2027-03-20") }).text,
  /ends today, 20 March 2027/, "the 9 AM email before a 5:30 PM expiry says 'ends today'");
assert.match(r.renewalReminderMessage(member(), "1m-after", { now: runOn("2027-04-20") }).subject, /a month since/);
assert.match(r.renewalReminderMessage(member(), "3m-after", { now: runOn("2027-06-20") }).text, /last reminder/);

const twoPlans = { ...PAID_PLANS, premium_12_months: { id: "premium_12_months", label: "1 year", price: 999, months: 12 } };
assert.equal(r.priceText(twoPlans), "₹399 for 3 months or ₹999 for 1 year", "more plans are listed automatically");
assert.match(r.renewalReminderMessage(member(), "5d-left", { plans: twoPlans }).text, /Renew from ₹399 for 3 months or ₹999 for 1 year/);
const raised = { premium_3_months: { ...PAID_PLANS.premium_3_months, price: 449 } };
assert.match(r.renewalReminderMessage(member(), "5d-left", { plans: raised }).text, /₹449 for 3 months/, "a price change flows into the email");

// ---- owner is told when drafts change, and why
const now = r.currentDrafts();
assert.equal(r.currentDrafts().hash, now.hash, "drafts are stable from run to run");
assert.equal(Object.keys(now.drafts).length, 11);
assert.deepEqual(r.draftChangeReasons(null, now), ["These are the first renewal reminder drafts."]);
assert.deepEqual(r.draftChangeReasons(now, now).length, 0);
const priceReasons = r.draftChangeReasons(now, r.currentDrafts(raised));
assert.ok(priceReasons.includes("Price changed for 3 months: ₹399 → ₹449."), priceReasons.join(" | "));
assert.ok(priceReasons.some((x) => x.startsWith("Emails affected:")));
assert.ok(r.draftChangeReasons(now, r.currentDrafts(twoPlans)).includes("New plan added: ₹999 for 1 year."));
assert.ok(r.draftChangeReasons(r.currentDrafts(twoPlans), now).includes("Plan removed: ₹999 for 1 year."));

let stored = null;
const sentNotices = [];
const fakes = (accepted = true) => ({
  readState: async () => stored,
  saveState: async (_id, value) => { stored = value; },
  notify: async (message) => { sentNotices.push(message); return { sent: accepted }; },
});
assert.equal((await r.notifyOwnerIfDraftsChanged({ services: fakes(false) })).notified, false);
assert.equal(stored, null, "a failed notice is retried next run, not marked as done");
const first = await r.notifyOwnerIfDraftsChanged({ services: fakes() });
assert.equal(first.notified, true);
assert.match(sentNotices.at(-1).text, /These are the first renewal reminder drafts/);
assert.match(sentNotices.at(-1).text, /==== 15d-left ====/);
assert.match(sentNotices.at(-1).text, /==== 3m-after ====/);
assert.equal((await r.notifyOwnerIfDraftsChanged({ services: fakes() })).changed, false, "no email when nothing changed");
const afterRaise = await r.notifyOwnerIfDraftsChanged({ services: fakes(), plans: raised });
assert.equal(afterRaise.notified, true);
assert.match(sentNotices.at(-1).text, /Price changed for 3 months: ₹399 → ₹449/);
assert.match(sentNotices.at(-1).text, /₹449 for 3 months/);

// ---- the daily run sends each due email once
const log = [];
const result = await r.processRenewalReminders({
  now: runOn("2027-03-15"),
  services: {
    list: async () => [member(), member({ email: "b@example.com", subscriptionEndsAt: new Date("2027-05-01T12:00:00Z") })],
    claim: async () => true,
    send: async (m) => { log.push(m); return { sent: true, id: "k1" }; },
    complete: async () => {},
    release: async () => {},
  },
});
assert.equal(result.sent, 1);
assert.equal(result.skipped, 1);
assert.deepEqual(result.stages, { "5d-left": 1 });
assert.equal(log[0].to, "reader@example.com");
assert.match(log[0].idempotencyKey, /^market-tide\/renewal-5d-left\//);
assert.ok(log[0].previewText);

console.log("Renewal reminders: all checks pass");
