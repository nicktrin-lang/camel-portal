// Camel's AI spend for one UTC day, read from Cost Control (read-only, Ed25519-signed request).
// Shown in both daily numbers emails (lib/portal/dailyNumbers.ts).
//
// Both sites share one Anthropic key (camel-production), so this is ONE combined figure: the
// sum of total_gbp over every project key id camel-1 can see (camel-global, camel-customer,
// camel-portal). Split per site only once each site has its own key (Nick's call).
//
// CC_SITE_KEY = the private Ed25519 key as a JWK (JSON). Its public half is registered with
// Cost Control as key id camel-1. Unset → the emails say "not set up".

const ENDPOINT = "https://cost-control-iota.vercel.app";
const PATH = "/api/sites/v1/ai-spend";
const KEY_ID = "camel-1";

export type AiSpend =
  | { status: "ok"; gbp: number; final: boolean; utcDay: string }
  | { status: "not-configured" }
  | { status: "error"; message: string };

async function signature(jwk: JsonWebKey, message: string) {
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(message));
  return Buffer.from(sig).toString("base64url");
}

/** Combined spend for one UTC day (YYYY-MM-DD). Never throws. */
export async function fetchAiSpend(utcDay: string): Promise<AiSpend> {
  const raw = process.env.CC_SITE_KEY;
  if (!raw) return { status: "not-configured" };
  try {
    const pathAndQuery = `${PATH}?from=${utcDay}&to=${utcDay}`;
    const t = Math.floor(Date.now() / 1000);
    const sig = await signature(JSON.parse(raw), `${t}.GET ${pathAndQuery}`);
    const res = await fetch(ENDPOINT + pathAndQuery, {
      headers: { "CC-Signature": `t=${t},k=${KEY_ID},sig=${sig}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) return { status: "error", message: `Cost Control answered ${res.status}` };
    const body = await res.json();
    if (body.currency !== "GBP" || !Array.isArray(body.projects)) return { status: "error", message: "unexpected response" };
    const gbp = body.projects.reduce((sum: number, p: any) => sum + (Number(p.total_gbp) || 0), 0);
    // Cost Control collects at 05:00 UTC; the day is final once a collection ran after it ended.
    const collected = body.last_collected_at?.anthropic;
    const nextMorning = new Date(`${utcDay}T05:00:00Z`);
    nextMorning.setUTCDate(nextMorning.getUTCDate() + 1);
    const final = !!collected && new Date(collected) >= nextMorning;
    return { status: "ok", gbp, final, utcDay };
  } catch (e: any) {
    return { status: "error", message: e?.message || String(e) };
  }
}
