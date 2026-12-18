/**
 * Renewal reminder emails for paid Premium members.
 *
 * Before the plan ends:  15, 10, 5 and 1 days left.
 * On the day it ends:    "Your Premium has ended, renew now".
 * After it ended:        5, 10 and 15 days, then 1, 2 and 3 months.
 *
 * Days are counted on Indian calendar dates, not 24-hour blocks, so "ends
 * tomorrow" goes out the day before the end date whatever time it ends.
 *
 * Prices and plans are never written into the drafts. They are read from
 * lib/plans.js when each email is built, so a price change or a new plan
 * appears in the next email on its own.
 *
 * Whenever the drafts change - a price, a plan, or the wording - the owner is
 * emailed the reason and the new drafts (see notifyOwnerIfDraftsChanged).
 * When you edit the wording, also update DRAFT_CHANGE_NOTE to say why.
 */

import crypto from "node:crypto";
import { PAID_PLANS } from "./plans.js";
import { sendKitTrialReminder } from "./kit-trial-reminders.js";
import { emailConfigured, sendOwnerNotice } from "./notify.js";
import {
  claimRenewalReminder,
  completeRenewalReminder,
  listRenewalReminderCandidates,
  readEmailDraftState,
  releaseRenewalReminder,
  saveEmailDraftState,
} from "./users.js";

/** Why the drafts last changed. Update this whenever you change the wording. */
export const DRAFT_CHANGE_NOTE =
  "First version of the renewal reminder emails: 15, 10, 5 and 1 days before the plan ends, "
  + "on the day it ends, and 5, 10, 15 days and 1, 2, 3 months after.";

const PRICING_URL = "https://markettide.in/pricing";
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;
// A stage that became due more than this long ago is skipped rather than sent
// late (it only matters if the daily job stops for a while).
const STALE_AFTER_DAYS = 31;

export const RENEWAL_STAGES = [
  { id: "15d-left", before: 15 },
  { id: "10d-left", before: 10 },
  { id: "5d-left", before: 5 },
  { id: "1d-left", before: 1 },
  { id: "ended", after: 0 },
  { id: "5d-after", after: 5 },
  { id: "10d-after", after: 10 },
  { id: "15d-after", after: 15 },
  { id: "1m-after", afterMonths: 1 },
  { id: "2m-after", afterMonths: 2 },
  { id: "3m-after", afterMonths: 3 },
];

// ------------------------------------------------------------ dates

/** Days since 1970 for the Indian calendar date of a moment. */
function istDay(value) {
  return Math.floor((new Date(value).getTime() + IST_OFFSET_MS) / DAY_MS);
}

function istDayPlusMonths(value, months) {
  const shifted = new Date(new Date(value).getTime() + IST_OFFSET_MS);
  const day = shifted.getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  const last = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)).getUTCDate();
  shifted.setUTCDate(Math.min(day, last));
  return Math.floor(shifted.getTime() / DAY_MS);
}

function stageDueDay(stage, endsAt) {
  const end = istDay(endsAt);
  if (stage.before) return end - stage.before;
  if (stage.afterMonths) return istDayPlusMonths(endsAt, stage.afterMonths);
  return end + stage.after;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

/**
 * The reminder due today for this member, or null.
 *
 * Only the latest stage that has come due is ever sent: if the job missed a
 * day, the member gets the current message, not a backlog of old ones. A stage
 * already sent for this end date is never sent again.
 */
export function renewalStageForProfile(profile, now = new Date()) {
  if (profile?.subscriptionPlan !== "premium") return null;
  if (!["active", "expired"].includes(profile?.subscriptionStatus)) return null;
  const endsAt = profile?.subscriptionEndsAt ? new Date(profile.subscriptionEndsAt) : null;
  if (!endsAt || Number.isNaN(endsAt.valueOf())) return null;

  const today = istDay(now);
  let due = null;
  for (const stage of RENEWAL_STAGES) {
    if (stageDueDay(stage, endsAt) <= today) due = stage;
  }
  if (!due) return null;
  // "Before" stages only while the plan is still running.
  if (due.before && endsAt <= now) return null;
  if (today - stageDueDay(due, endsAt) > STALE_AFTER_DAYS) return null;

  const key = `e${endsAt.getTime()}_${due.id}`;
  if (profile?.renewalReminders?.[key]?.sentAt) return null;
  return due.id;
}

// ------------------------------------------------------------ drafts

/** "₹399 for 3 months", or "₹399 for 3 months or ₹999 for 1 year". */
export function priceText(plans = PAID_PLANS) {
  const list = Object.values(plans).sort((a, b) => a.months - b.months);
  const parts = list.map((plan) => `₹${plan.price} for ${plan.label}`);
  if (parts.length <= 1) return parts[0] || "";
  return `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

const FEATURES = [
  "The complete NSE and BSE announcement dashboard",
  "A Watchlist of up to 50 companies",
  "Instant Telegram filing alerts",
  "Insider trading and bulk/block deal trackers",
  "Plain-English summaries, filters, Excel exports and original PDFs",
];

function firstName(value) {
  return (String(value || "").trim().split(/\s+/)[0] || "there").slice(0, 50);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function afterLabel(stage) {
  if (stage.afterMonths) return stage.afterMonths === 1 ? "a month" : `${stage.afterMonths} months`;
  return `${stage.after} days`;
}

/** Subject, preview line and paragraphs for one stage. Plain text; HTML is built from it. */
function draftParts(stageId, { endsAt, plans, now }) {
  const stage = RENEWAL_STAGES.find((s) => s.id === stageId);
  if (!stage) throw new Error(`Unknown renewal reminder stage: ${stageId}`);
  const date = formatDate(endsAt);
  const prices = priceText(plans);
  const single = Object.keys(plans).length === 1;
  const renewWord = single ? `Renew for ${prices}` : `Renew from ${prices}`;

  if (stage.before) {
    const when = stage.before === 1 ? "tomorrow" : `in ${stage.before} days`;
    return {
      subject: stage.before === 1
        ? "Your Market Tide Premium ends tomorrow"
        : `Your Market Tide Premium ends in ${stage.before} days`,
      preview: `Your plan ends on ${date}. Renew now and lose no paid days.`,
      lead: `Your Premium plan ends ${when}, on ${date}.`,
      paragraphs: [
        `${renewWord} and keep everything running without a break. Renewing now does not cut your current plan short: the new period starts on ${date}, when this one ends.`,
        "With Premium you keep:",
      ],
      cta: "Renew Premium",
      closing: stage.before === 1
        ? "If you renew today, nothing changes tomorrow. Your dashboard and alerts simply carry on."
        : "It is a one-time payment with no automatic renewal.",
    };
  }

  if (stage.after === 0) {
    return {
      subject: "Your Market Tide Premium ends today — renew now",
      preview: "Renew now to keep your dashboard and Telegram alerts switched on.",
      lead: endsAt > now
        ? `Your Premium plan ends today, ${date}.`
        : `Your Premium plan ended today, ${date}.`,
      paragraphs: [
        "Once it ends, your dashboard and Telegram filing alerts pause, and your Watchlist goes back to the free limit of five companies. Your free morning newsletter continues as usual.",
        `${renewWord} to switch everything back on straight away:`,
      ],
      cta: "Renew Premium now",
      closing: "It is a one-time payment with no automatic renewal.",
    };
  }

  const since = afterLabel(stage);
  return {
    subject: `It has been ${since} since your Market Tide Premium ended`,
    preview: `Companies kept filing while your Premium was off. ${renewWord}.`,
    lead: `Your Premium plan ended on ${date}, ${since} ago.`,
    paragraphs: [
      "Since then, NSE and BSE companies have kept filing results, orders, acquisitions and management changes every day. Without Premium you have not been getting the summaries or the Telegram alerts for the companies you follow.",
      `${renewWord} to pick up where you left off:`,
    ],
    cta: "Renew Premium",
    closing: stage.afterMonths === 3
      ? "This is our last reminder. Your free morning newsletter will keep coming either way."
      : "It is a one-time payment with no automatic renewal.",
  };
}

const FOOTER_TEXT = "Regards,\nMarket Tide Team\nmarket.tide27@gmail.com\n+91 82004 40146\nhttps://markettide.in\n\n"
  + "Market Tide summarises public filings and does not provide investment advice. "
  + "Reply with Unsubscribe if you do not want to receive these emails.\n";

export function renewalReminderMessage(profile, stageId, { plans = PAID_PLANS, now = new Date() } = {}) {
  const endsAt = new Date(profile.subscriptionEndsAt);
  const parts = draftParts(stageId, { endsAt, plans, now });
  const name = firstName(profile?.name);

  const text = `Hi ${name},\n\n${parts.lead}\n\n`
    + parts.paragraphs.join("\n\n") + "\n\n"
    + FEATURES.map((f) => `• ${f}`).join("\n") + "\n\n"
    + `${parts.cta}: ${PRICING_URL}\n\n${parts.closing}\n\n${FOOTER_TEXT}`;

  const html = '<div style="max-width:620px;margin:0 auto;padding:24px;font-family:Arial,sans-serif;color:#17191d;line-height:1.65">'
    + `<p>Hi ${escapeHtml(name)},</p><p><strong>${escapeHtml(parts.lead)}</strong></p>`
    + parts.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")
    + `<ul style="padding-left:22px;margin:16px 0">${FEATURES.map((f) => `<li style="margin:0 0 8px">${escapeHtml(f)}</li>`).join("")}</ul>`
    + `<p style="margin:26px 0"><a href="${PRICING_URL}" style="display:inline-block;padding:13px 20px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">${escapeHtml(parts.cta)}</a></p>`
    + `<p>${escapeHtml(parts.closing)}</p>`
    + '<p>Regards,<br><strong>Market Tide Team</strong><br><a href="mailto:market.tide27@gmail.com">market.tide27@gmail.com</a><br><a href="tel:+918200440146">+91 82004 40146</a><br><a href="https://markettide.in">markettide.in</a></p>'
    + '<p style="font-size:12px;color:#68707c">Market Tide summarises public filings and does not provide investment advice. Reply with “Unsubscribe” if you do not want to receive these emails.</p></div>';

  const fingerprint = crypto.createHash("sha256")
    .update(`${String(profile.email || "").toLowerCase()}|${endsAt.toISOString()}|${stageId}`)
    .digest("hex").slice(0, 40);

  return {
    subject: parts.subject,
    previewText: parts.preview,
    text,
    html,
    idempotencyKey: `market-tide/renewal-${stageId}/${fingerprint}`,
  };
}

// ------------------------------------------------------------ owner notice

const DRAFT_STATE_ID = "renewal-reminders";
const SAMPLE = { name: "Asha", email: "sample@example.com", subscriptionEndsAt: "2027-03-20T12:00:00.000Z" };

/** Every draft as it would go out today, with a sample reader and end date. */
export function currentDrafts(plans = PAID_PLANS) {
  const drafts = {};
  for (const stage of RENEWAL_STAGES) {
    // A fixed "now" keeps the sample drafts identical from run to run.
    const m = renewalReminderMessage(SAMPLE, stage.id, { plans, now: new Date(SAMPLE.subscriptionEndsAt) });
    drafts[stage.id] = { subject: m.subject, text: m.text };
  }
  const planList = Object.values(plans)
    .map(({ id, label, price, months }) => ({ id, label, price, months }))
    .sort((a, b) => a.months - b.months);
  const hash = crypto.createHash("sha256")
    .update(JSON.stringify({ planList, drafts, note: DRAFT_CHANGE_NOTE }))
    .digest("hex");
  return { hash, plans: planList, drafts, note: DRAFT_CHANGE_NOTE };
}

/** Plain-English reasons the drafts differ from what the owner last saw. */
export function draftChangeReasons(previous, current) {
  if (!previous?.hash) return ["These are the first renewal reminder drafts."];
  const reasons = [];
  const before = new Map((previous.plans || []).map((p) => [p.id, p]));
  const after = new Map(current.plans.map((p) => [p.id, p]));
  for (const [id, plan] of after) {
    const old = before.get(id);
    if (!old) reasons.push(`New plan added: ₹${plan.price} for ${plan.label}.`);
    else if (old.price !== plan.price) reasons.push(`Price changed for ${plan.label}: ₹${old.price} → ₹${plan.price}.`);
    else if (old.months !== plan.months || old.label !== plan.label) {
      reasons.push(`Plan length changed: ${old.label} → ${plan.label}.`);
    }
  }
  for (const [id, old] of before) {
    if (!after.has(id)) reasons.push(`Plan removed: ₹${old.price} for ${old.label}.`);
  }
  if (previous.note !== current.note) reasons.push(`Wording updated: ${current.note}`);
  const changed = RENEWAL_STAGES
    .filter((s) => JSON.stringify(previous.drafts?.[s.id]) !== JSON.stringify(current.drafts[s.id]))
    .map((s) => s.id);
  if (changed.length && !reasons.length) reasons.push("The wording of the emails changed.");
  if (changed.length) reasons.push(`Emails affected: ${changed.join(", ")}.`);
  return reasons;
}

function ownerNoticeText(reasons, current) {
  const drafts = RENEWAL_STAGES.map((s) => {
    const d = current.drafts[s.id];
    return `==== ${s.id} ====\nSubject: ${d.subject}\n\n${d.text}`;
  }).join("\n\n");
  return "The Market Tide renewal reminder emails have changed.\n\n"
    + "Why:\n" + reasons.map((r) => `- ${r}`).join("\n") + "\n\n"
    + `Plans now: ${priceText(Object.fromEntries(current.plans.map((p) => [p.id, p])))}\n\n`
    + "The new drafts are below, shown for a sample reader (Asha) whose plan ends on 20 March 2027.\n\n"
    + drafts + "\n";
}

/**
 * Email the owner when the drafts differ from the last version they were sent.
 * The new version is saved only after that email is accepted, so a failed
 * send is retried on the next run.
 */
export async function notifyOwnerIfDraftsChanged({ services = {}, plans = PAID_PLANS } = {}) {
  const read = services.readState || readEmailDraftState;
  const save = services.saveState || saveEmailDraftState;
  const send = services.notify || sendOwnerNotice;
  if (!services.notify && !emailConfigured()) return { changed: null, notified: false, reason: "email not configured" };

  const current = currentDrafts(plans);
  const previous = await read(DRAFT_STATE_ID);
  if (previous?.hash === current.hash) return { changed: false, notified: false };

  const reasons = draftChangeReasons(previous, current);
  const delivery = await send({
    subject: "Market Tide: renewal reminder emails changed",
    text: ownerNoticeText(reasons, current),
    idempotencyKey: `market-tide/renewal-drafts/${current.hash.slice(0, 40)}`,
  });
  if (!delivery?.sent) return { changed: true, notified: false, reasons };
  await save(DRAFT_STATE_ID, { hash: current.hash, plans: current.plans, drafts: current.drafts, note: current.note, notifiedAt: new Date() });
  return { changed: true, notified: true, reasons };
}

// ------------------------------------------------------------ the daily run

export async function processRenewalReminders({ now = new Date(), limit = 200, dryRun = false, services = {} } = {}) {
  const list = services.list || listRenewalReminderCandidates;
  const claim = services.claim || claimRenewalReminder;
  const send = services.send || sendKitTrialReminder;
  const complete = services.complete || completeRenewalReminder;
  const release = services.release || releaseRenewalReminder;

  const candidates = await list(now, limit);
  const result = { checked: candidates.length, due: 0, sent: 0, skipped: 0, failed: 0, stages: {} };

  for (const profile of candidates) {
    const stage = renewalStageForProfile(profile, now);
    if (!stage) { result.skipped += 1; continue; }
    result.due += 1;
    result.stages[stage] = (result.stages[stage] || 0) + 1;
    if (dryRun) continue;

    const reservation = { email: profile.email, subscriptionEndsAt: profile.subscriptionEndsAt, stage, now };
    if (!(await claim(reservation))) { result.skipped += 1; continue; }
    try {
      const message = renewalReminderMessage(profile, stage, { now });
      const delivery = await send({ to: profile.email, ...message });
      if (!delivery?.sent) throw new Error(delivery?.reason || "Email was not accepted");
      await complete({ ...reservation, providerId: delivery.id });
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      await release({ ...reservation, error: error.message || error });
      console.error(`[renewal reminders] ${stage} for ${profile.email}:`, error.message || error);
    }
  }
  return result;
}
