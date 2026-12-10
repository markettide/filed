import Nav from "../Nav";
import MkFooter from "../MkFooter";
import { PLANS } from "../site";
import CashfreeCheckout from "./CashfreeCheckout";
import { PAID_PLANS, YEARLY_SAVING } from "../../lib/plans";

export const metadata = {
  title: "Pricing — Market Tide",
  description: "Choose the free Market Tide newsletter or Premium access to the complete filings dashboard.",
};

const premiumFeatures = [
  "Everything in the Free plan",
  "Follow up to 50 companies in your Watchlist",
  "Instant Telegram alerts for watched companies",
  "Full NSE and BSE announcement dashboard",
  "Insider trading tracker",
  "Bulk and block deal tracker",
  "Plain-English summaries and key numbers",
  "Important-filing filters and categories",
  "Seven days of searchable history",
  "Original exchange PDF links on every item",
  "Excel export for your filtered results",
  "Private Market Tide investor community",
];

export default function PricingPage() {
  return (
    <>
      <Nav />
      <main className="mk plans-page">
        <section className="plans-hero">
          <p className="mk-kicker">Simple pricing</p>
          <h1 className="mk-h1">Read less noise.{" "}<br /><span className="grad">Know what matters.</span></h1>
          <p className="mk-sub">
            Keep the morning newsletter free, or unlock the complete Market Tide
            workflow with a card-free seven-day trial, then a three-month or one-year plan.
          </p>
          <span className="launch-pill">Seven days free · No card required</span>
        </section>

        <section className="plan-grid plan-grid--three" id="renew" aria-label="Market Tide plans">
          <article className="plan-card">
            <div className="plan-card-head">
              <div>
                <span className="plan-eyebrow">Start free</span>
                <h2>{PLANS.free.name}</h2>
              </div>
              <div className="plan-price"><b>₹0</b><span>/ forever</span></div>
            </div>
            <p>{PLANS.free.description}</p>
            <ul className="plan-list">
              <li>Curated morning newsletter</li>
              <li>The filings that matter, in plain English</li>
              <li>Delivered directly to your inbox</li>
              <li>Personal watchlist for up to 5 companies</li>
              <li>Unsubscribe any time</li>
            </ul>
            <a className="btn-lg btn-ghost plan-action" href="/brief#subscribe">
              Get the free newsletter
            </a>
            <p className="plan-fine">Dashboard, history, filters and exports are not included.</p>
          </article>

          <article className="plan-card plan-card--featured">
            <div className="plan-ribbon">Best for active investors</div>
            <div className="plan-card-head">
              <div>
                <span className="plan-eyebrow">Premium</span>
                <h2>3 months</h2>
              </div>
              <div className="plan-price"><b>₹{PAID_PLANS.premium_3_months.price}</b><span>/ 3 months</span></div>
            </div>
            <p>{PLANS.premium.description}</p>
            <ul className="plan-list">
              <li>Seven-day free trial — no card required</li>
              {premiumFeatures.map((feature) => <li key={feature}>{feature}</li>)}
            </ul>
            <CashfreeCheckout planId="premium_3_months" />
          </article>

          <article className="plan-card plan-card--featured plan-card--yearly">
            <div className="plan-ribbon plan-ribbon--value">Best value · Save ₹{YEARLY_SAVING}</div>
            <div className="plan-card-head">
              <div>
                <span className="plan-eyebrow">Premium</span>
                <h2>1 year</h2>
              </div>
              <div className="plan-price"><b>₹{PAID_PLANS.premium_12_months.price}</b><span>/ year</span></div>
            </div>
            <p>The same complete workflow for a full year, in one payment. Works out to about ₹{Math.round(PAID_PLANS.premium_12_months.price / 12)} a month.</p>
            <ul className="plan-list">
              <li>Seven-day free trial — no card required</li>
              <li>Everything in Premium · 3 months</li>
              <li>Twelve months of Premium access</li>
              <li>Save ₹{YEARLY_SAVING} compared with four 3-month plans</li>
              <li>One payment, no automatic renewal</li>
            </ul>
            <CashfreeCheckout planId="premium_12_months" />
          </article>
        </section>

        <section className="plan-compare">
          <div className="mk-sec-head">
            <p className="mk-kicker">What changes</p>
            <h2 className="mk-h2">Newsletter or the complete workspace</h2>
          </div>
          <div className="compare-table" role="table" aria-label="Plan comparison">
            <div className="compare-row compare-head" role="row">
              <span>Feature</span><b>Free</b><b>Premium (3 months or 1 year)</b>
            </div>
            {[
              ["Daily email newsletter", "Yes", "Yes"],
              ["Personal company watchlist", "Up to 5", "Up to 50"],
              ["Instant Telegram filing alerts", "—", "Yes"],
              ["Announcement dashboard", "—", "Yes"],
              ["Insider trading tracker", "—", "Yes"],
              ["Bulk and block deal tracker", "—", "Yes"],
              ["Important filing summaries", "—", "Yes"],
              ["Filters and categories", "—", "Yes"],
              ["Seven-day history", "—", "Yes"],
              ["Original PDF links", "—", "Yes"],
              ["Excel export", "—", "Yes"],
              ["Private investor community", "—", "Yes"],
            ].map(([feature, free, premium]) => (
              <div className="compare-row" role="row" key={feature}>
                <span>{feature}</span><span>{free}</span><strong>{premium}</strong>
              </div>
            ))}
          </div>
        </section>

        <section className="plans-faq">
          <div className="mk-sec-head">
            <p className="mk-kicker">Good to know</p>
            <h2 className="mk-h2">Premium payments</h2>
          </div>
          <div className="faq-grid">
            <article><h3>Can I stay on Free?</h3><p>Yes. The email newsletter and a five-company Watchlist stay free, with no card required.</p></article>
            <article><h3>How does the free trial work?</h3><p>Each account can try all Premium tools free for seven days. No card is needed, and you will not be charged when it ends.</p></article>
            <article><h3>Is this automatic renewal?</h3><p>No. Premium is a one-time payment: ₹399 for three months or ₹999 for one year. Nothing is charged again unless you choose to renew.</p></article>
            <article><h3>How do I renew?</h3><p>While your paid plan is active, each plan card on this page shows a Renew button, and your profile links here. Renewing adds three months or a year after your current plan ends, so you never lose paid days.</p></article>
            <article><h3>What happens after seven days?</h3><p>Your free newsletter continues, your watchlist keeps its first five companies, and Telegram disconnects. Choose Premium whenever you are ready to follow up to 50 and reconnect alerts.</p></article>
            <article><h3>Can I pay before my trial ends?</h3><p>Yes. While your trial is active, choose Buy Premium now. Your paid access begins as soon as Cashfree verifies the payment.</p></article>
            <article><h3>When does paid Premium begin?</h3><p>Paid access begins only after Cashfree securely confirms that your payment succeeded.</p></article>
            <article><h3>Is this investment advice?</h3><p>No. Market Tide summarises public filings. Always read the original filing before acting.</p></article>
          </div>
        </section>
      </main>
      <MkFooter />
    </>
  );
}
