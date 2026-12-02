import { NextResponse } from "next/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email";
import { portalBaseUrl } from "@/lib/portalBaseUrl";
import { computeDailyNumbers, renderDailyNumbersEmails } from "@/lib/portal/dailyNumbers";

// Vercel cron, daily at 06:00 UTC (07:00 Madrid in winter, 08:00 in summer): emails
// yesterday's numbers (lib/portal/dailyNumbers.ts) to every address in CAMEL_ADMIN_EMAILS, as two
// emails: camel-global.com and the partner portal.
//   ?day=YYYY-MM-DD  report a different Madrid day
//   ?preview=1       return the customer-site email as HTML instead of sending (=portal for the other)
// Both still need the cron secret.

export const maxDuration = 60;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const day = url.searchParams.get("day");
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: "day must be YYYY-MM-DD" }, { status: 400 });

  try {
    const numbers = await computeDailyNumbers(createServiceRoleSupabaseClient(), day ?? undefined);
    const emails = renderDailyNumbersEmails(numbers, `${portalBaseUrl()}/camel-logo.png`);
    const preview = url.searchParams.get("preview");
    if (preview) {
      const email = preview === "portal" ? emails[1] : emails[0];
      return new NextResponse(email.html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    const to = String(process.env.CAMEL_ADMIN_EMAILS || "").split(",").map((e) => e.trim()).filter(Boolean);
    if (!to.length) return NextResponse.json({ error: "CAMEL_ADMIN_EMAILS is empty" }, { status: 500 });
    const failed: string[] = [];
    for (const address of to) {
      for (const { subject, html } of emails) {
        try { await sendEmail({ to: address, subject, html }); } catch (e: any) { failed.push(`${address}: ${e?.message || e}`); }
      }
    }
    // site_visits keeps about 13 months (SITE_VISITS_SCHEMA.sql).
    await createServiceRoleSupabaseClient().from("site_visits").delete()
      .lt("created_at", new Date(Date.now() - 400 * 86_400_000).toISOString()).then(() => {}, () => {});
    return NextResponse.json({ ok: failed.length === 0, day: numbers.day, sent: to.length * emails.length - failed.length, failed });
  } catch (e: any) {
    console.error("daily-numbers:", e);
    return NextResponse.json({ error: e?.message || "Server error" }, { status: 500 });
  }
}
