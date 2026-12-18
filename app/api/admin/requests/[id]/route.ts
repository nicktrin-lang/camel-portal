import { NextRequest, NextResponse } from "next/server";
import {
  createRouteHandlerSupabaseClient,
  createServiceRoleSupabaseClient,
} from "@/lib/supabase/server";

async function requireAdmin() {
  const authed = await createRouteHandlerSupabaseClient();
  const { data: userData, error: userErr } = await authed.auth.getUser();

  const email = (userData?.user?.email || "").toLowerCase().trim();

  if (userErr || !email) {
    return { ok: false as const, status: 401, email: "" };
  }

  const db = createServiceRoleSupabaseClient();

  const { data: adminRow, error: adminErr } = await db
    .from("admin_users")
    .select("role")
    .eq("email", email)
    .maybeSingle();

  if (adminErr) {
    return { ok: false as const, status: 400, email };
  }

  if (!adminRow) {
    return { ok: false as const, status: 403, email };
  }

  return { ok: true as const, status: 200, email, db };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const gate = await requireAdmin();

    if (!gate.ok) {
      return NextResponse.json(
        { error: gate.status === 401 ? "Not signed in" : "Not authorized" },
        { status: gate.status }
      );
    }

    const { db } = gate;

    const { data: requestRow, error: requestErr } = await db
      .from("customer_requests")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (requestErr) {
      return NextResponse.json({ error: requestErr.message }, { status: 400 });
    }

    if (!requestRow) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    const { data: bids, error: bidsErr } = await db
      .from("partner_bids")
      .select(
        "id, request_id, partner_user_id, fleet_id, vehicle_category_slug, vehicle_category_name, car_hire_price, fuel_price, total_price, full_insurance_included, full_tank_included, notes, status, created_at, updated_at"
      )
      .eq("request_id", id)
      .order("created_at", { ascending: true });

    if (bidsErr) {
      return NextResponse.json({ error: bidsErr.message }, { status: 400 });
    }

    const partnerUserIds = Array.from(
      new Set((bids || []).map((b: any) => String(b.partner_user_id || "")).filter(Boolean))
    );

    let profileMap = new Map<string, any>();

    if (partnerUserIds.length) {
      const { data: profiles, error: profilesErr } = await db
        .from("partner_profiles")
        .select("user_id, company_name, contact_name, phone, address")
        .in("user_id", partnerUserIds);

      if (profilesErr) {
        return NextResponse.json({ error: profilesErr.message }, { status: 400 });
      }

      profileMap = new Map(
        (profiles || []).map((p: any) => [String(p.user_id), p])
      );
    }

    const bidRows = (bids || []).map((bid: any) => {
      const profile = profileMap.get(String(bid.partner_user_id)) || null;

      return {
        ...bid,
        partner_company_name: profile?.company_name || null,
        partner_contact_name: profile?.contact_name || null,
        partner_phone: profile?.phone || null,
        partner_address: profile?.address || null,
      };
    });

    // Partners this request was sent to, and whether each "new request" email went out
    // (request_partner_matches.notified_at / notify_email_id / notify_error, written by
    // camel-customer's request route; PARTNER_NOTIFY_LOG_SCHEMA.sql).
    const { data: matchRows } = await db
      .from("request_partner_matches")
      .select("partner_user_id, created_at, notified_at, notify_email_id, notify_error")
      .eq("request_id", id)
      .order("created_at", { ascending: true });
    const matchIds = Array.from(new Set((matchRows || []).map((m: any) => String(m.partner_user_id))));
    let matchNames = new Map<string, { company: string | null; email: string | null }>();
    if (matchIds.length) {
      const [{ data: mp }, { data: ma }] = await Promise.all([
        db.from("partner_profiles").select("user_id, company_name").in("user_id", matchIds),
        db.from("partner_applications").select("user_id, email").in("user_id", matchIds),
      ]);
      const emails = new Map((ma || []).map((a: any) => [String(a.user_id), a.email ?? null]));
      matchNames = new Map(matchIds.map((uid) => [uid, {
        company: (mp || []).find((p: any) => String(p.user_id) === uid)?.company_name ?? null,
        email: emails.get(uid) ?? null,
      }]));
    }
    const matches = (matchRows || []).map((m: any) => ({
      partner_user_id: m.partner_user_id,
      partner_company_name: matchNames.get(String(m.partner_user_id))?.company ?? null,
      partner_email: matchNames.get(String(m.partner_user_id))?.email ?? null,
      matched_at: m.created_at,
      notified_at: m.notified_at,
      notify_email_id: m.notify_email_id,
      notify_error: m.notify_error,
    }));

    return NextResponse.json(
      {
        request: requestRow,
        bids: bidRows,
        matches,
      },
      { status: 200 }
    );
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message || "Server error" },
      { status: 500 }
    );
  }
}