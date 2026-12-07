import { recordVisit } from "@/lib/visits/recordVisit";

// Engaged page-view beacon, counter rules v2 (app/components/VisitBeacon.tsx → here → site_visits).
// Always answers 204 so it never shows up as an error in the browser.
export async function POST(req: Request) {
  try { await recordVisit(req, "portal", ["portal.camel-global.com"]); } catch (e) { console.error("visit:", e); }
  return new Response(null, { status: 204 });
}
