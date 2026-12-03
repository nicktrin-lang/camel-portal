// Runs the free pre-send check (lib/outreach/checkEmail.ts) over every PENDING outreach
// prospect and marks the ones that fail as undeliverable, so the queue holds only
// addresses worth sending to. New prospects are checked on the way in and before each
// send; this is for the ones queued before the check existed.
//
//   npm run outreach:check-queue            dry run: lists what would be marked
//   npm run outreach:check-queue -- --apply  marks them
//
// Needs OUTREACH_EMAIL_CHECK_SCHEMA.sql. Reads .env.local.

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { createClient } from "@supabase/supabase-js";
import { checkEmail, type DomainCache } from "../lib/outreach/checkEmail";

(function loadEnvLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
})();

async function main() {
  const apply = process.argv.includes("--apply");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

  const pending: { id: string; email: string; country: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("outreach_prospects").select("id, email, country")
      .eq("status", "pending").order("id").range(from, from + 999);
    if (error) throw error;
    pending.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const domains: DomainCache = new Map();
  const bad: { id: string; email: string; country: string | null; reason: string }[] = [];
  for (let i = 0; i < pending.length; i += 25) {
    await Promise.all(pending.slice(i, i + 25).map(async (p) => {
      const c = await checkEmail(p.email, domains);
      if (!c.ok) bad.push({ ...p, reason: c.reason });
    }));
  }

  const byCountry: Record<string, number> = {};
  for (const b of bad) byCountry[b.country || "?"] = (byCountry[b.country || "?"] || 0) + 1;
  console.log(`${pending.length} pending, ${bad.length} undeliverable`, byCountry);
  for (const b of bad) console.log(`  ${b.email.padEnd(40)} ${b.reason}`);

  if (!apply) { console.log("\nDry run. Add --apply to mark them."); return; }
  let marked = 0;
  for (const b of bad) {
    const { error } = await db.from("outreach_prospects")
      .update({ status: "undeliverable", undeliverable_reason: b.reason })
      .eq("id", b.id).eq("status", "pending");
    if (error) throw new Error(`${b.email}: ${error.message} (has OUTREACH_EMAIL_CHECK_SCHEMA.sql been run?)`);
    marked++;
  }
  console.log(`Marked ${marked} undeliverable.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
