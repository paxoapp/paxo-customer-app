import { useCallback, useEffect, useRef, useState } from "react";

// Limited-time offers (customer side). The database decides every price; this file only decides what to SHOW.
//   - Offers come from the get_active_venue_offers() function: { offer_id, package_id, percent, ends_at, server_now }.
//   - Every countdown uses the DATABASE clock: offset = server_now - (this phone's clock when the answer arrived).
//   - A customer gets the LARGER of the package's saved discount and the offer, never both. An offer is shown only
//     when its percent is larger than the saved discount.
//   - applyOffer() returns a copy of the package whose discount_percent is that larger number, so every existing price,
//     tax and total calculation (tax.js and friends) keeps working unchanged with the same maths.
// No React in the pure helpers (they are tested on their own); the hook at the bottom is the one shared place that
// fetches and refreshes.

export const OFFER_REFUSAL_PREFIX = "The offer you saw is no longer available";
export const OFFER_ENDED_NOTICE = "This offer has ended. Prices are back to normal.";

export const isOfferRefusal = (message) => String(message || "").startsWith(OFFER_REFUSAL_PREFIX);

// Rows from get_active_venue_offers() -> { byPackage, offset }. `receivedAtMs` is this phone's clock when the answer arrived.
export function parseOffers(rows, receivedAtMs) {
  const byPackage = {};
  let offset = 0;
  const list = Array.isArray(rows) ? rows : [];
  const first = list.find((r) => r && r.server_now);
  if (first) {
    const serverMs = new Date(first.server_now).getTime();
    if (Number.isFinite(serverMs)) offset = serverMs - receivedAtMs;
  }
  for (const r of list) {
    if (!r || !r.package_id || !r.offer_id) continue;
    const endsAtMs = new Date(r.ends_at).getTime();
    const percent = Number(r.percent);
    if (!Number.isFinite(endsAtMs) || !Number.isFinite(percent)) continue;
    const prev = byPackage[r.package_id];
    if (!prev || percent > prev.percent) byPackage[r.package_id] = { offer_id: r.offer_id, percent, endsAtMs };
  }
  return { byPackage, offset };
}

// The offer that applies to this package right now (server time), or null. It applies only if it is still running
// and its percent is larger than the package's saved discount.
export function applicableOffer(pkg, state, nowMs) {
  const o = pkg && state?.byPackage?.[pkg.id];
  if (!o || o.endsAtMs <= nowMs) return null;
  const saved = Number(pkg.discount_percent) || 0;
  return o.percent > saved ? o : null;
}

// A copy of the package priced at max(saved, offer). Unchanged (same object) when no offer applies.
// `saved_discount_percent` keeps the original number; `offer` carries what the screens need.
export function applyOffer(pkg, state, nowMs) {
  const o = applicableOffer(pkg, state, nowMs);
  if (!o) return pkg;
  return {
    ...pkg,
    saved_discount_percent: Number(pkg.discount_percent) || 0,
    discount_percent: o.percent,
    offer: { offer_id: o.offer_id, percent: o.percent, endsAtMs: o.endsAtMs },
  };
}

// Highest applicable offer among a venue's packages: { percent, endsAtMs } or null.
export function venueBestOffer(venue, state, nowMs) {
  let best = null;
  for (const p of venue?.venue_packages || []) {
    const o = applicableOffer(p, state, nowMs);
    if (o && (!best || o.percent > best.percent)) best = { percent: o.percent, endsAtMs: o.endsAtMs };
  }
  return best;
}

// "ends in 1h 59m" / "ends in 12m" / "ends in less than 1m"; null once it has ended.
export function countdownLabel(endsAtMs, nowMs) {
  const ms = endsAtMs - nowMs;
  if (!(ms > 0)) return null;
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return "ends in less than 1m";
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `ends in ${h}h ${m}m` : `ends in ${m}m`;
}

const istDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

// "ends today 8:30 PM" / "ends tomorrow 8:30 AM" / "ends 06 Dec, 8:30 PM" (India time).
export function endsAtLabel(endsAtMs, nowMs) {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
    .format(new Date(endsAtMs))
    .replace(/[  ]/g, " ");
  const day = istDay(endsAtMs);
  if (day === istDay(nowMs)) return `ends today ${time}`;
  if (day === istDay(nowMs + 24 * 60 * 60 * 1000)) return `ends tomorrow ${time}`;
  const d = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }).format(new Date(endsAtMs));
  return `ends ${d}, ${time}`;
}

// ---- the one shared fetch loop (used once, at the top of the app) ----

// fetchRows() must resolve to the rows of get_active_venue_offers(). Returns { state, nowMs, refresh }:
// nowMs is the database clock "now" as of this render. Fetches on open, every 60 seconds and when the tab
// becomes visible again; re-renders every 30 seconds and exactly when the next offer ends, so an ended offer
// disappears (and normal prices return) without a reload. A failed fetch keeps the last good data.
export function useOfferFeed(fetchRows) {
  const [state, setState] = useState({ byPackage: {}, offset: 0 });
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetchRows);
  fetchRef.current = fetchRows;
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const rows = await fetchRef.current();
      if (alive.current) setState(parseOffers(rows, Date.now()));
    } catch (_e) {
      /* offers are optional: keep what we have, never block the screen */
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    refresh();
    const poll = setInterval(refresh, 60000);
    const ticker = setInterval(() => setTick((n) => n + 1), 30000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        refresh();
        setTick((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(ticker);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const nowMs = Date.now() + state.offset;

  // wake up right when the soonest offer ends
  useEffect(() => {
    const now = Date.now() + state.offset;
    let next = Infinity;
    for (const o of Object.values(state.byPackage)) if (o.endsAtMs > now && o.endsAtMs < next) next = o.endsAtMs;
    if (!Number.isFinite(next)) return undefined;
    const t = setTimeout(() => {
      setTick((n) => n + 1);
      refresh();
    }, Math.min(next - now + 250, 2147483000));
    return () => clearTimeout(t);
  }, [state, tick, refresh]);

  return { state, nowMs, refresh };
}
