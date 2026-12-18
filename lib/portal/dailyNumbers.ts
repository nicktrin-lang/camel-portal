import type { createServiceRoleSupabaseClient } from "@/lib/supabase/server";
import { computeLiveReadiness } from "@/lib/portal/computeLiveReadiness";
import { formatMoney, isCurrency } from "@/lib/currency";
import { isHumanClick, isTestAddress } from "@/lib/outreach/humanClick";
import { DAILY_LIMIT } from "@/lib/outreach/outreachEmail";
import { isCountedRow, VISITS_STARTED } from "@/lib/visits/visitorCounts";
import { fetchAiSpend, type AiSpend } from "@/lib/portal/aiSpend";
import { cleanAcquisition, describeAcquisition, sourceName } from "@/lib/acquisition";

// The daily numbers email: yesterday (a Madrid calendar day) across the customer site
// (camel-global.com) and the portal. Sent by /api/cron/daily-numbers. Internal, so English.
// Admin and nicktrin+ test accounts are left out. Money is per currency, never summed across
// currencies (CLAUDE.md rule 4), and read from stored values, never recomputed (rule 7).

type Db = ReturnType<typeof createServiceRoleSupabaseClient>;
const TZ = "Europe/Madrid";

// ── Madrid day boundaries ────────────────────────────────────────────────────
function madridOffsetMinutes(at: Date) {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}
/** The UTC instant of 00:00 Madrid on the given Madrid date (YYYY-MM-DD). */
function madridMidnight(ymd: string) {
  const [y, mo, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d);
  return new Date(guess - madridOffsetMinutes(new Date(guess)) * 60_000);
}
function madridYmd(at: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at);
}
function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ── Data helpers ─────────────────────────────────────────────────────────────
async function readAll(db: Db, table: string, columns: string, filter?: (q: any) => any) {
  const rows: any[] = [];
  for (let from = 0; from < 500_000; from += 1000) {
    let q: any = db.from(table).select(columns);
    if (filter) q = filter(q);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}
const within = (at: string | null | undefined, from: Date, to: Date) => !!at && at >= from.toISOString() && at < to.toISOString();
/** Last comma-separated part of an address: "Ibiza Airport, Sant Josep, Spain" → "Spain". */
const countryOf = (address: string | null | undefined) => (String(address || "").split(",").pop() || "").trim() || "Unknown";
function perCurrency(rows: any[], amount: (r: any) => number, currency: (r: any) => string | null) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const c = currency(r); const a = Number(amount(r) || 0);
    if (!c || !a) continue;
    m.set(c, (m.get(c) || 0) + a);
  }
  return m;
}
function money(m: Map<string, number>) {
  if (!m.size) return "0";
  return [...m.entries()].map(([c, a]) => (isCurrency(c) ? formatMoney(a, c) : `${a.toFixed(2)} ${c}`)).join(" · ");
}
function tally(values: string[]) {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

// ── Visitors (site_visits, SITE_VISITS_SCHEMA.sql) ──
// Rules v2 (lib/visits/visitorCounts.ts): `visitor` is one anonymous person over ~13 months,
// counted only for engaged page views, so the 7-day figure is distinct people across the week.
export function visitorStats(rows: any[], start: Date, end: Date, last7: string[]) {
  const day = rows.filter((r) => within(r.created_at, start, end)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const first = new Map<string, any>();
  const mobile = new Set<string>(), signedIn = new Set<string>();
  for (const r of day) {
    if (!first.has(r.visitor)) first.set(r.visitor, r);
    if (r.mobile) mobile.add(r.visitor);
    if (r.signed_in) signedIn.add(r.visitor);
  }
  const firsts = [...first.values()];
  const top = (vals: (string | null)[], n = 6) => tally(vals.filter((v): v is string => !!v)).slice(0, n);
  return {
    visitors: first.size,
    pageViews: day.length,
    week: new Set(rows.map((r) => r.visitor)).size,
    mobile: mobile.size,
    signedIn: signedIn.size,
    perDay: last7.map((d) => ({ day: d, n: new Set(rows.filter((r) => madridYmd(new Date(r.created_at)) === d).map((r) => r.visitor)).size })),
    countries: top(firsts.map((r) => r.country)),
    firstPage: top(firsts.map((r) => r.path)),
    language: top(firsts.map((r) => r.locale)),
    referrers: top(firsts.map((r) => r.referrer)),
  };
}
async function readVisits(db: Db, from: Date, to: Date) {
  try {
    // Same counting rule as the Pulse endpoint (lib/visits/visitorCounts.ts), so the numbers match.
    const rows = await readAll(db, "site_visits", "id, site, visitor, path, locale, country, mobile, signed_in, referrer, created_at",
      (q) => q.gte("created_at", from.toISOString()).lt("created_at", to.toISOString()));
    return rows.filter((r) => isCountedRow(r));
  } catch {
    return null; // SITE_VISITS_SCHEMA.sql not applied yet
  }
}

export type DailyNumbers = Awaited<ReturnType<typeof computeDailyNumbers>>;

/** Numbers for one Madrid calendar day (default: yesterday). */
export async function computeDailyNumbers(db: Db, day?: string) {
  const ymd = day ?? addDays(madridYmd(new Date()), -1);
  const start = madridMidnight(ymd);
  const end = madridMidnight(addDays(ymd, 1));
  const weekStart = madridMidnight(addDays(ymd, -6));
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(ymd, i - 6));

  const [admins, customers, requests, matches, bids, bookings, applications, profiles, reviews, ledger, prospects, sends, autosend] = await Promise.all([
    db.from("admin_users").select("id, email").then((r: any) => r.data || []),
    readAll(db, "customer_profiles", "id, user_id, created_at, deleted_at"),
    readAll(db, "customer_requests", "id, customer_email, customer_user_id, pickup_address, status, created_at"),
    readAll(db, "request_partner_matches", "id, request_id, created_at"),
    readAll(db, "partner_bids", "id, request_id, created_at"),
    readAll(db, "partner_bookings", "id, request_id, booking_status, created_at, cancelled_at, settled_at, amount, commission_amount, charge_currency, settled_partner_net, payout_status, payout_hold, paid_out_at, stripe_fee_total"),
    readAll(db, "partner_applications", "id, user_id, email, status, country, created_at, reviewed_at"),
    readAll(db, "partner_profiles", "id, user_id, stripe_payouts_enabled, deleted_at"),
    readAll(db, "partner_reviews", "id, rating, created_at"),
    readAll(db, "partner_recovery_ledger", "id, amount, currency, status"),
    readAll(db, "outreach_prospects", "id, email, country, status, unsubscribed, landed_at, signup_started_at, signed_up_at"),
    readAll(db, "outreach_sends", "id, prospect_id, sent_at, delivered_at, opened_at, clicked_at, last_click_user_agent, bounced_at, complained_at", (q) => q.gte("sent_at", weekStart.toISOString())),
    db.from("outreach_autosend").select("enabled").eq("id", 1).maybeSingle().then((r: any) => r.data),
  ]);
  const visits = await readVisits(db, weekStart, end);
  // Cost Control counts UTC days; ours is the Madrid day, an hour apart. Same date, UTC.
  const aiSpend = await fetchAiSpend(ymd);

  // Leave out Camel's own accounts.
  const adminIds = new Set(admins.map((a: any) => a.id));
  const adminEmails = new Set(admins.map((a: any) => String(a.email).toLowerCase()));
  const ownEmail = (e: string | null) => isTestAddress(e) || adminEmails.has(String(e || "").toLowerCase());
  const realCustomers = customers.filter((c) => !adminIds.has(c.user_id) && !c.deleted_at);
  const realRequests = requests.filter((r) => !ownEmail(r.customer_email) && !adminIds.has(r.customer_user_id));
  const realRequestIds = new Set(realRequests.map((r) => r.id));
  const realBookings = bookings.filter((b) => realRequestIds.has(b.request_id));
  const realApps = applications.filter((a) => !ownEmail(a.email));

  // ── Customers & requests (camel-global.com) ──
  const reqDay = realRequests.filter((r) => within(r.created_at, start, end));
  const reqWeek = realRequests.filter((r) => within(r.created_at, weekStart, end));
  const matchedRequests = new Set(matches.map((m) => m.request_id));
  const bidRequests = new Set(bids.map((b) => b.request_id));
  // How they found us (customer_requests.acquisition, CUSTOMER_REQUEST_ACQUISITION_SCHEMA.sql).
  // Read on its own, so the email still goes out if the column isn't there yet.
  const acq = new Map<string, any>();
  try {
    const ids = reqWeek.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db.from("customer_requests")
        .select("id, job_number, pickup_address, vehicle_category_name, acquisition").in("id", ids.slice(i, i + 200));
      if (error) throw new Error(error.message);
      for (const row of data || []) acq.set(row.id, row);
    }
  } catch { /* column not added yet */ }
  const requestsPerDay = last7.map((d) => ({ day: d, n: realRequests.filter((r) => madridYmd(new Date(r.created_at)) === d).length }));

  // ── Bookings & money ──
  const booked = realBookings.filter((b) => within(b.created_at, start, end));
  const completed = realBookings.filter((b) => within(b.settled_at, start, end) && b.booking_status !== "cancelled");
  const cancelled = realBookings.filter((b) => within(b.cancelled_at, start, end));
  const ccy = (b: any) => b.charge_currency || null;

  // ── Partners (portal) ──
  const approved = realApps.filter((a) => a.status === "approved" && a.user_id);
  const live = (await Promise.all(approved.map((a) =>
    computeLiveReadiness(a.user_id).then((r) => r.isLive).catch(() => false)))).filter(Boolean).length;
  const profileByUser = new Map(profiles.map((p) => [p.user_id, p]));
  const stripeReady = approved.filter((a) => profileByUser.get(a.user_id)?.stripe_payouts_enabled).length;
  const reviewsDay = reviews.filter((r) => within(r.created_at, start, end));

  // ── Outreach ──
  const prospectById = new Map(prospects.map((p) => [p.id, p]));
  const sendsDay = sends.filter((s) => within(s.sent_at, start, end) && !isTestAddress(prospectById.get(s.prospect_id)?.email));
  const realProspects = prospects.filter((p) => !isTestAddress(p.email));
  const queued = realProspects.filter((p) => p.status === "pending" && !p.unsubscribed);

  return {
    day: ymd,
    aiSpend,
    visitors: visits && {
      customer: visitorStats(visits.filter((v) => v.site === "customer"), start, end, last7),
      portal: visitorStats(visits.filter((v) => v.site === "portal"), start, end, last7),
    },
    customers: {
      new: realCustomers.filter((c) => within(c.created_at, start, end)).length,
      week: realCustomers.filter((c) => within(c.created_at, weekStart, end)).length,
      total: realCustomers.length,
    },
    requests: {
      new: reqDay.length,
      week: reqWeek.length,
      perDay: requestsPerDay,
      noPartner: reqDay.filter((r) => !matchedRequests.has(r.id)).length,
      noPartnerWeek: reqWeek.filter((r) => !matchedRequests.has(r.id)).length,
      gotBid: reqDay.filter((r) => bidRequests.has(r.id)).length,
      bidsReceived: bids.filter((b) => within(b.created_at, start, end) && realRequestIds.has(b.request_id)).length,
      byCountry: tally(reqWeek.map((r) => countryOf(r.pickup_address))),
      list: reqDay.map((r) => {
        const row = acq.get(r.id);
        return {
          job: row?.job_number ? `#${row.job_number}` : "",
          what: [String(r.pickup_address || "").split(",")[0], row?.vehicle_category_name].filter(Boolean).join(", "),
          partner: matchedRequests.has(r.id),
          foundUs: describeAcquisition(cleanAcquisition(row?.acquisition)),
        };
      }),
      sourcesWeek: tally(reqWeek.map((r) => {
        const a = cleanAcquisition(acq.get(r.id)?.acquisition);
        return a ? sourceName(a.first) : "Not recorded";
      })),
    },
    bookings: {
      new: booked.length,
      week: realBookings.filter((b) => within(b.created_at, weekStart, end)).length,
      completed: completed.length,
      cancelled: cancelled.length,
      inProgress: realBookings.filter((b) => b.payout_status === "held").length,
    },
    money: {
      charged: money(perCurrency(booked, (b) => b.amount, ccy)),
      commission: money(perCurrency(booked, (b) => b.commission_amount, ccy)),
      fees: money(perCurrency(booked, (b) => b.stripe_fee_total, ccy)),
      held: money(perCurrency(realBookings.filter((b) => b.payout_status === "held"), (b) => b.amount, ccy)),
      owed: money(perCurrency(realBookings.filter((b) => b.payout_status === "ready"), (b) => b.settled_partner_net, ccy)),
      onHold: realBookings.filter((b) => b.payout_hold).length,
      paidOut: money(perCurrency(realBookings.filter((b) => within(b.paid_out_at, start, end)), (b) => b.settled_partner_net, ccy)),
      chargebackDebt: money(perCurrency(ledger.filter((l) => l.status === "outstanding"), (l) => l.amount, (l) => l.currency)),
    },
    partners: {
      newApplications: realApps.filter((a) => within(a.created_at, start, end)).length,
      approvedDay: realApps.filter((a) => a.status === "approved" && within(a.reviewed_at, start, end)).length,
      pending: realApps.filter((a) => a.status === "pending").length,
      approved: approved.length,
      live,
      notLive: approved.length - live,
      stripeNotReady: approved.length - stripeReady,
      reviews: reviewsDay.length,
      avgRating: reviewsDay.length ? (reviewsDay.reduce((s, r) => s + Number(r.rating || 0), 0) / reviewsDay.length).toFixed(1) : null,
      byCountry: tally(approved.map((a) => a.country || "Unknown")),
    },
    outreach: {
      enabled: !!autosend?.enabled,
      sent: sendsDay.length,
      delivered: sendsDay.filter((s) => s.delivered_at).length,
      bounced: sendsDay.filter((s) => s.bounced_at).length,
      opened: sendsDay.filter((s) => s.opened_at || s.clicked_at).length,
      clicked: sendsDay.filter((s) => isHumanClick(s.clicked_at, s.last_click_user_agent)).length,
      complained: sendsDay.filter((s) => s.complained_at).length,
      landed: realProspects.filter((p) => within(p.landed_at, start, end)).length,
      signupStarted: realProspects.filter((p) => within(p.signup_started_at, start, end)).length,
      signedUp: realProspects.filter((p) => within(p.signed_up_at, start, end)).length,
      sentByCountry: tally(sendsDay.map((s) => prospectById.get(s.prospect_id)?.country || "Unknown")),
      queued: queued.length,
      queuedByCountry: tally(queued.map((p) => p.country || "Unknown")),
    },
  };
}

// ── Email ────────────────────────────────────────────────────────────────────
const ORANGE = "#ff7a00";
const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function tile(value: string | number, label: string) {
  return `<td style="width:25%;padding:0 4px"><div style="background:#fff4ea;border-radius:12px;padding:16px 6px;text-align:center">
    <div style="font-size:26px;font-weight:800;color:#111">${esc(value)}</div>
    <div style="font-size:13px;color:#555;margin-top:4px">${esc(label)}</div></div></td>`;
}
function section(title: string, rows: [string, string | number, boolean?][]) {
  return `${title ? `<h2 style="margin:28px 0 6px;font-size:15px;letter-spacing:1px;text-transform:uppercase;color:${ORANGE};font-weight:800">${esc(title)}</h2>` : ""}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">
    ${rows.map(([label, value, warn]) => `<tr>
      <td style="border-top:1px solid #eee;padding:9px 0;font-size:15px;color:#333">${esc(label)}</td>
      <td style="border-top:1px solid #eee;padding:9px 0;font-size:15px;font-weight:700;text-align:right;color:${warn ? "#c0392b" : "#111"}">${esc(value)}</td>
    </tr>`).join("")}
  </table>`;
}
const list = (pairs: [string, number][], empty = "None") => (pairs.length ? pairs.map(([k, n]) => [k, n] as [string, number]) : [[empty, "–"] as [string, string]]);

const sub = (title: string) => `<p style="margin:14px 0 2px;font-size:13px;font-weight:700;color:#888">${esc(title)}</p>`;
const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

/** Seven columns, one per day: the number, an orange bar scaled to the week's best day, the date. */
function weekChart(title: string, days: { day: string; n: number }[], countedFrom?: string) {
  const counted = (d: string) => !countedFrom || d >= countedFrom;
  const max = Math.max(1, ...days.filter((d) => counted(d.day)).map((d) => d.n));
  const cells = days.map((d, i) => {
    const last = i === days.length - 1;
    const h = counted(d.day) ? Math.max(3, Math.round((d.n / max) * 56)) : 0;
    return `<td valign="bottom" style="width:14%;text-align:center;padding:0 3px">
      <div style="font-size:15px;font-weight:800;color:${counted(d.day) ? "#111" : "#bbb"}">${counted(d.day) ? d.n : "–"}</div>
      <div style="height:${60 - h}px;line-height:0;font-size:0">&nbsp;</div>
      <div style="height:${h}px;line-height:0;font-size:0;background:${last ? ORANGE : "#ffc999"};border-radius:4px 4px 0 0">&nbsp;</div>
      <div style="border-top:1px solid #ddd;padding-top:6px;font-size:12px;color:${last ? "#111" : "#888"};font-weight:${last ? 700 : 400};line-height:1.3">${weekday(d.day)}<br/>${Number(d.day.slice(8))}</div>
    </td>`;
  }).join("");
  const note = countedFrom && days.some((d) => !counted(d.day))
    ? `<p style="margin:6px 0 0;font-size:12px;color:#999">Visitor counting started on ${new Date(`${countedFrom}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}, so earlier days show –.</p>` : "";
  return `${sub(title)}<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #eee;padding-top:10px"><tr>${cells}</tr></table>${note}`;
}

function visitorBlock(v: ReturnType<typeof visitorStats>, day: string) {
  if (day < VISITS_STARTED) {
    return section("Visitors (real people, no bots)", [[`Not counted yet: counting (rules v2) starts on ${new Date(`${VISITS_STARTED}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`, "–"]]);
  }
  const pairs = (p: [string, number][]) => (p.length ? p : [["None", 0] as [string, number]]);
  return section("Visitors (real people, engaged, no bots)", [
    ["Unique visitors", v.visitors],
    ["Page views (engaged)", v.pageViews],
    ["Unique visitors, last 7 days", v.week],
    ["On mobile", v.mobile],
    ["Signed in while visiting", v.signedIn],
  ]) + weekChart("Visitors per day, last 7 days", v.perDay, VISITS_STARTED)
    + (v.visitors ? `${sub("Countries")}${section("", pairs(v.countries))}${sub("First page seen")}${section("", pairs(v.firstPage))}${sub("Site language")}${section("", pairs(v.language))}${v.referrers.length ? `${sub("Came from")}${section("", v.referrers)}` : ""}` : "");
}

/** The shared frame: black header with the logo and the one site this email is about. */
function frame(opts: { logoUrl: string; siteUrl: string; siteLabel: string; title: string; dayLabel: string; tiles: string; body: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f1ec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f1ec"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
  <tr><td style="background:#000;border-radius:16px 16px 0 0;padding:20px 28px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
      <td><img src="${esc(opts.logoUrl)}" alt="Camel Global" width="150" style="display:block;width:150px;height:auto"/></td>
      <td style="text-align:right;font-size:14px;line-height:1.6">
        <a href="${esc(opts.siteUrl)}" style="color:#ffffff;text-decoration:none;font-weight:700"><span style="color:#ffffff">${esc(opts.siteLabel)}</span></a>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="background:#fff;border-radius:0 0 16px 16px;padding:28px">
    <h1 style="margin:0;font-size:26px;color:#111">${esc(opts.title)}</h1>
    <p style="margin:8px 0 22px;color:#666;font-size:15px">${esc(opts.dayLabel)} (Madrid time). Admin and test accounts are not counted.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${opts.tiles}</tr></table>
    ${opts.body}
    <p style="margin:28px 0 0;font-size:12px;color:#999">Sent every morning by the Camel Global portal. Money is shown per currency and never added across currencies.</p>
  </td></tr>
</table>
</td></tr></table></body></html>`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Both sites share one Anthropic key, so the same combined figure goes in both emails. */
function aiSpendBlock(a: AiSpend) {
  const label = "Camel AI spend, both sites (shared key)";
  const value = a.status === "ok"
    ? (a.final ? `£${a.gbp.toFixed(2)}` : `£${a.gbp.toFixed(2)} (not final yet)`)
    : a.status === "not-configured" ? "Not set up yet" : "Couldn't read Cost Control";
  return section("AI spend (Anthropic)", [[label, value, a.status === "error"]])
    + `<p style="margin:6px 0 0;font-size:12px;color:#999">From Cost Control, billed by the provider, for the UTC day (an hour off the Madrid day above).</p>`;
}

/** Each of the day's requests: where, what, whether a partner got it, and how they found us. */
function requestList(items: { job: string; what: string; partner: boolean; foundUs: string }[]) {
  if (!items.length) return "";
  return `<h2 style="margin:28px 0 6px;font-size:15px;letter-spacing:1px;text-transform:uppercase;color:${ORANGE};font-weight:800">The day's requests</h2>`
    + items.map((r) => `<div style="border-top:1px solid #eee;padding:9px 0;font-size:15px;color:#333">
      <div><strong>${esc(r.job)}</strong> ${esc(r.what)} <span style="font-weight:700;color:${r.partner ? "#1e8e3e" : "#c0392b"}">· ${r.partner ? "sent to a partner" : "no partner in range"}</span></div>
      <div style="font-size:13px;color:#777;margin-top:2px">Found us via: ${esc(r.foundUs)}</div>
    </div>`).join("");
}

const notSetUp = section("Visitors", [["Not set up yet: run SITE_VISITS_SCHEMA.sql", "–"]]);

/** Two emails: one for camel-global.com (customers, bookings, money), one for the portal (partners, outreach). */
export function renderDailyNumbersEmails(n: DailyNumbers, logoUrl: string) {
  const dayLabel = new Date(`${n.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const short = new Date(`${n.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const counted = n.day >= VISITS_STARTED;
  const cv = n.visitors?.customer, pv = n.visitors?.portal;
  const o = n.outreach;

  const customer = {
    subject: `camel-global.com · ${short}: ${counted && cv ? `${plural(cv.visitors, "visitor")}, ` : ""}${plural(n.requests.new, "request")}, ${plural(n.bookings.new, "booking")}`,
    html: frame({
      logoUrl, siteUrl: "https://www.camel-global.com", siteLabel: "camel-global.com", title: "Customer site: daily numbers", dayLabel,
      tiles: tile(counted && cv ? cv.visitors : "–", "Visitors") + tile(n.requests.new, "Requests") + tile(n.bookings.new, "Bookings") + tile(n.customers.new, "New customers"),
      body: (cv ? visitorBlock(cv, n.day) : notSetUp)
        + section("Customers & requests", [
          ["New customer accounts", n.customers.new],
          ["New accounts, last 7 days", n.customers.week],
          ["Total customer accounts", n.customers.total],
          ["Car hire requests", n.requests.new],
          ["Requests, last 7 days", n.requests.week],
          ["Requests with no partner in range", n.requests.noPartner, n.requests.noPartner > 0],
          ["No partner in range, last 7 days", n.requests.noPartnerWeek, n.requests.noPartnerWeek > 0],
          ["Bids from partners", n.requests.bidsReceived],
          ["Requests that got a bid", n.requests.gotBid],
        ])
        + weekChart("Requests per day, last 7 days", n.requests.perDay)
        + section("Bookings", [
          ["New bookings (paid)", n.bookings.new],
          ["Bookings, last 7 days", n.bookings.week],
          ["Completed", n.bookings.completed],
          ["Cancelled", n.bookings.cancelled, n.bookings.cancelled > 0],
          ["Paid, not yet completed", n.bookings.inProgress],
        ])
        + section("Money", [
          ["Charged to customers", n.money.charged],
          ["Commission earned", n.money.commission],
          ["Stripe fees (absorbed)", n.money.fees],
          ["Held for bookings in progress", n.money.held],
          ["Owed to partners (next payout)", n.money.owed],
          ["Paid out to partners", n.money.paidOut],
          ["Bookings on payout hold", n.money.onHold, n.money.onHold > 0],
          ["Chargeback debt outstanding", n.money.chargebackDebt, n.money.chargebackDebt !== "0"],
        ])
        + requestList(n.requests.list)
        + section("How requests found us, last 7 days (first arrival)", list(n.requests.sourcesWeek))
        + section("Requests by country, last 7 days", list(n.requests.byCountry))
        + aiSpendBlock(n.aiSpend),
    }),
  };

  const portal = {
    subject: `Partner portal · ${short}: ${counted && pv ? `${plural(pv.visitors, "visitor")}, ` : ""}${plural(n.partners.newApplications, "application")}, ${o.sent} outreach sent`,
    html: frame({
      logoUrl, siteUrl: "https://portal.camel-global.com", siteLabel: "portal.camel-global.com", title: "Partner portal: daily numbers", dayLabel,
      tiles: tile(counted && pv ? pv.visitors : "–", "Visitors") + tile(n.partners.newApplications, "Applications") + tile(n.partners.live, "Live partners") + tile(o.sent, "Outreach sent"),
      body: (pv ? visitorBlock(pv, n.day) : notSetUp)
        + section("Partners", [
          ["New applications", n.partners.newApplications],
          ["Approved", n.partners.approvedDay],
          ["Waiting for approval", n.partners.pending, n.partners.pending > 0],
          ["Approved partners", n.partners.approved],
          ["Live (receiving requests)", n.partners.live],
          ["Approved but not live yet", n.partners.notLive],
          ["Stripe payouts not set up", n.partners.stripeNotReady],
          ["New reviews", n.partners.avgRating ? `${n.partners.reviews} (avg ${n.partners.avgRating}★)` : n.partners.reviews],
        ])
        + section("Partner outreach", [
          ["Auto-send", o.enabled ? "On" : "Off", !o.enabled && o.queued > 0],
          ["Emails sent", o.sent],
          ["Delivered", o.delivered],
          ["Bounced", o.bounced, o.sent > 0 && o.bounced / o.sent > 0.05],
          ["Opened", o.opened],
          ["Clicked (likely human)", o.clicked],
          ["Spam complaints", o.complained, o.complained > 0],
          ["Visited the site", o.landed],
          ["Started signup", o.signupStarted],
          ["Signed up", o.signedUp],
          ["Still queued", o.queued, o.queued < DAILY_LIMIT],
        ])
        + section("Outreach sent by country", list(o.sentByCountry, "Nothing sent"))
        + section("Outreach queue by country", list(o.queuedByCountry, "Queue empty"))
        + section("Approved partners by country", list(n.partners.byCountry))
        + aiSpendBlock(n.aiSpend),
    }),
  };

  return [customer, portal];
}
