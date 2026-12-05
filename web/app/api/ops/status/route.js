/**
 * Read-only health figures for the private ops bot.
 *
 *   GET /api/ops/status
 *   Authorization: Bearer <OPS_BOT_TOKEN>
 *
 * Returns only timestamps and counts - never an email, phone, name or filing
 * text - so a leaked token exposes nothing private. The token must be at
 * least 32 characters; an unset or short token refuses every request, because
 * an unprotected status route is an open door that fails silently.
 *
 * Figures come from what publish.py already writes:
 *   mt:meta              -> "updated": when the scraper last published (UTC)
 *   mt:count:<IST date>  -> today's tallies ("scanned", "important")
 *
 * If GitHub Actions stops, "updated" goes stale. If NSE/BSE block the scraper
 * while it keeps running, "scanned" stops growing during market hours. The
 * ops bot watches both.
 */

import crypto from "node:crypto";
import { marketMirrorEnabled, readMarketMirror } from "../../../../lib/market-mirror";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function privateJson(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, private, max-age=0" },
  });
}

function authorized(request) {
  const expected = String(process.env.OPS_BOT_TOKEN || "");
  if (expected.length < 32) return false;
  const given = String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function istDate(now = new Date()) {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function parse(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function GET(request) {
  if (!authorized(request)) return privateJson({ error: "Unauthorized." }, 401);
  if (!marketMirrorEnabled()) return privateJson({ error: "Storage not configured." }, 503);

  const today = istDate();
  const { result } = await readMarketMirror(["MGET", "mt:meta", `mt:count:${today}`]);
  const meta = parse(result?.[0]) || {};
  const count = parse(result?.[1]) || {};

  return privateJson({
    generatedAt: new Date().toISOString(),
    today,
    scraper: {
      lastPublishedAt: meta.updated || null,
      scannedToday: Number(count.scanned || 0),
      importantToday: Number(count.important || 0),
    },
  });
}
