"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";
import AutoSendPanel from "./AutoSendPanel";
import CampaignsPanel from "./CampaignsPanel";
import { isTestAddress, isHumanClick as isHumanClickBy } from "@/lib/outreach/humanClick";

const DAILY_LIMIT = 50;

const COUNTRIES = ["All Countries", "Spain", "France", "Italy", "Portugal", "Germany", "UK", "USA"];

type Status = "pending" | "sent" | "bounced" | "undeliverable" | "replied" | "onboarded";
type EngagementFilter = "all" | "sent" | "delivered" | "opened" | "clicked" | "landed" | "signup_started" | "complained" | "onboarded" | "unsubscribed" | "forwarded";

type Prospect = {
  id: string;
  company_name: string;
  contact_name: string | null;
  email: string;
  city: string | null;
  country: string | null;
  status: Status;
  unsubscribed: boolean | null;
  notes: string | null;
  sent_at: string | null;
  opened_at: string | null;
  clicked_at: string | null;
  delivered_at: string | null;
  complained_at: string | null;
  bounce_type: string | null;
  undeliverable_reason?: string | null;
  open_count: number | null;
  click_count: number | null;
  last_click_user_agent: string | null;
  click_country: string | null;       // ISO code geolocated from the click IP
  landed_at: string | null;           // landing page ran in a real browser (our own beacon, no cookies)
  landing_count: number | null;
  signup_started_at: string | null;   // opened the partner signup form
  signed_up_at: string | null;        // signup carried this prospect's ref
  onboarded: boolean | null;          // computed: matched a partner application
  application_status: string | null;  // computed: that application's status
  onboarded_match: string | null;     // 'link' | 'email' | 'company' | null (how it matched)
  created_at: string;
};

function isHumanClick(p: Prospect) {
  return !isTestAddress(p.email) && isHumanClickBy(p.clicked_at, p.last_click_user_agent);
}

// Map a prospect's listed country to an ISO code so we can compare it against the
// geolocated click country. A click from a different country = possibly forwarded.
const COUNTRY_ISO: Record<string, string> = {
  spain: "ES", france: "FR", italy: "IT", portugal: "PT", germany: "DE",
  uk: "GB", "united kingdom": "GB", usa: "US", "united states": "US",
  ireland: "IE", netherlands: "NL", australia: "AU", "new zealand": "NZ", canada: "CA",
};
function prospectISO(country: string | null) { return COUNTRY_ISO[String(country || "").toLowerCase().trim()] || null; }
function isPossiblyForwarded(p: Prospect) {
  const home = prospectISO(p.country);
  return !!(p.click_country && home && p.click_country !== home);
}

const STATUS_STYLES: Record<Status, string> = {
  pending:   "bg-yellow-100 text-yellow-800",
  sent:      "bg-blue-100 text-blue-800",
  bounced:   "bg-red-100 text-red-800",
  undeliverable: "bg-gray-200 text-gray-700",
  replied:   "bg-purple-100 text-purple-800",
  onboarded: "bg-green-100 text-green-800",
};

const STATUS_OPTIONS: Status[] = ["pending", "sent", "bounced", "undeliverable", "replied", "onboarded"];

function fmt(v?: string | null) {
  if (!v) return "—";
  try { return new Date(v).toLocaleDateString("en-GB"); } catch { return v; }
}

function parseCSV(text: string): Array<Record<string, string>> {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map(h => h.trim().toLowerCase().replace(/^"|"$/g, ""));
  return lines.slice(1).map(line => {
    const fields: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === "," && !inQuotes) { fields.push(current.trim()); current = ""; continue; }
      current += ch;
    }
    fields.push(current.trim());
    const row: Record<string, string> = {};
    headers.forEach((h, i) => { row[h] = fields[i] || ""; });
    return row;
  }).filter(row => row.email && row.company_name);
}

export default function OutreachPage() {
  const [prospects, setProspects]       = useState<Prospect[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState<string | null>(null);
  const [sending, setSending]           = useState<string | null>(null);
  const [sendResult, setSendResult]     = useState<Record<string, "ok" | "error">>({});
  const [deleting, setDeleting]         = useState<string | null>(null);
  const [showAdd, setShowAdd]           = useState(false);
  const [batchSending, setBatchSending] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");
  const [engagementFilter, setEngagementFilter] = useState<EngagementFilter>("all");
  const [countryFilter, setCountryFilter] = useState<string>("All Countries");
  const [sentToday, setSentToday]       = useState(0);
  const [testSending, setTestSending]   = useState(false);
  const [testLocale, setTestLocale]     = useState<"en" | "es" | "fr" | "it" | "pt" | "de">("es");
  const [testNearAirport, setTestNearAirport] = useState(true);
  const [totalCount, setTotalCount]     = useState(0);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResult, setCsvResult]       = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    company_name: "", contact_name: "", email: "", city: "", country: "Spain", notes: "",
  });
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError]     = useState<string | null>(null);

  const loadDailyCount = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/outreach/send");
      const json = await res.json();
      if (res.ok) setSentToday(json.sent_today || 0);
    } catch { /* ignore */ }
  }, []);

  async function handleTestEmail() {
    setTestSending(true);
    try {
      const res = await fetch("/api/admin/outreach/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ test_email: true, locale: testLocale, near_airport: testNearAirport }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      alert(`✅ Test email sent to your inbox!\n\nSubject: ${json.subject}\n\nCheck your email and approve the copy before sending to real prospects.`);
    } catch (e: any) {
      alert(`❌ Test failed: ${e?.message}`);
    } finally {
      setTestSending(false);
    }
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/outreach/prospects");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load");
      const all: Prospect[] = json.prospects || [];
      setProspects(all);
      setTotalCount(all.length);
    } catch (e: any) {
      setError(e?.message || "Failed to load prospects");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    loadDailyCount();
  }, [loadDailyCount]);

  // "sent", "skipped" (failed the pre-send address check: nothing sent), or "stop" (daily limit).
  async function handleSend(id: string, isResend = false): Promise<"sent" | "skipped" | "stop"> {
    setSending(id);
    setSendResult(r => ({ ...r, [id]: undefined as any }));
    try {
      const res = await fetch("/api/admin/outreach/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prospect_id: id, resend: isResend }),
      });
      const json = await res.json();
      if (json?.undeliverable) {
        setSendResult(r => ({ ...r, [id]: "error" }));
        setProspects(p => p.map(x => x.id === id ? { ...x, status: "undeliverable", undeliverable_reason: json.reason } : x));
        return "skipped";
      }
      if (!res.ok) {
        if (res.status === 429) throw new Error(json.error);
        throw new Error(json.error || "Send failed");
      }
      setSendResult(r => ({ ...r, [id]: "ok" }));
      setSentToday(json.sent_today || 0);
      setProspects(p => p.map(x => x.id === id ? { ...x, status: "sent", sent_at: new Date().toISOString() } : x));
      return "sent";
    } catch (e: any) {
      setSendResult(r => ({ ...r, [id]: "error" }));
      if (String(e?.message).includes("Daily limit")) {
        alert(e.message);
        return "stop";
      }
      return "sent"; // a failed send still used a slot
    } finally {
      setSending(null);
    }
  }

  async function handleBatchSend() {
    const remaining = DAILY_LIMIT - sentToday;
    if (remaining <= 0) {
      alert(`Daily limit of ${DAILY_LIMIT} emails already reached. Come back tomorrow.`);
      return;
    }
    const pending = filtered.filter(p => p.status === "pending" && !p.unsubscribed);
    if (pending.length === 0) { alert("No pending prospects to send to."); return; }
    const toSend = pending.slice(0, remaining);
    // Undeliverable addresses are skipped server-side; the next pending ones fill their slots.
    const reserve = pending.slice(remaining);
    const countryNote = countryFilter !== "All Countries" ? ` in ${countryFilter}` : "";
    if (!confirm(`Send emails to ${toSend.length} prospect(s)${countryNote} today?\n\nDaily limit: ${DAILY_LIMIT} | Already sent today: ${sentToday} | Sending now: ${toSend.length}\n\nA personalised email will be sent to each company in their local language.`)) return;

    setBatchSending(true);
    setBatchProgress({ done: 0, total: toSend.length });

    const queue = [...toSend, ...reserve];
    let done = 0;
    for (let i = 0; i < queue.length && done < toSend.length; i++) {
      const outcome = await handleSend(queue[i].id);
      if (outcome === "stop") break;
      if (outcome === "skipped") continue;
      done++;
      setBatchProgress({ done, total: toSend.length });
      if (done < toSend.length) await new Promise(r => setTimeout(r, 1000));
    }

    setBatchSending(false);
    setBatchProgress(null);
    await loadDailyCount();
  }

  async function handleStatusChange(id: string, status: Status) {
    setProspects(p => p.map(x => x.id === id ? { ...x, status } : x));
    await fetch(`/api/admin/outreach/prospects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
  }

  async function handleDelete(id: string, name: string) {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    setDeleting(id);
    try {
      await fetch(`/api/admin/outreach/prospects/${id}`, { method: "DELETE" });
      setProspects(p => p.filter(x => x.id !== id));
      setTotalCount(c => c - 1);
    } finally {
      setDeleting(null);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddLoading(true);
    setAddError(null);
    try {
      const res = await fetch("/api/admin/outreach/prospects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add");
      setProspects(p => [json.prospect, ...p]);
      setTotalCount(c => c + 1);
      setForm({ company_name: "", contact_name: "", email: "", city: "", country: "Spain", notes: "" });
      setShowAdd(false);
    } catch (e: any) {
      setAddError(e?.message || "Failed to add prospect");
    } finally {
      setAddLoading(false);
    }
  }

  async function handleCSVImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvImporting(true);
    setCsvResult(null);
    try {
      const text = await file.text();
      const rows = parseCSV(text);
      if (rows.length === 0) {
        setCsvResult("❌ No valid rows found. CSV must have headers: company_name, email (required), contact_name, city, country, notes (optional).");
        return;
      }
      let added = 0, skipped = 0;
      const newProspects: Prospect[] = [];
      for (const row of rows) {
        const payload = {
          company_name: row.company_name || row["company name"] || "",
          contact_name: row.contact_name || row["contact name"] || "",
          email:        row.email || "",
          city:         row.city || "",
          country:      row.country || "Spain",
          notes:        row.notes || "",
        };
        if (!payload.company_name || !payload.email) { skipped++; continue; }
        try {
          const res = await fetch("/api/admin/outreach/prospects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const json = await res.json();
          if (res.ok && json.prospect) { newProspects.push(json.prospect); added++; }
          else skipped++;
        } catch { skipped++; }
      }
      setProspects(p => [...newProspects, ...p]);
      setTotalCount(c => c + added);
      setCsvResult(`✅ Imported ${added} prospect${added !== 1 ? "s" : ""}${skipped > 0 ? ` · ${skipped} skipped (duplicate email or missing fields)` : ""}.`);
    } catch (e: any) {
      setCsvResult(`❌ Failed to parse CSV: ${e?.message}`);
    } finally {
      setCsvImporting(false);
      if (csvInputRef.current) csvInputRef.current.value = "";
    }
  }

  // Engagement stats — exclude your own nicktrin+ test addresses, which otherwise
  // inflate the numbers.
  // Scoped to the selected country, so each market has its own numbers.
  const inCountry       = (p: Prospect) => countryFilter === "All Countries" || (p.country || "").trim().toLowerCase() === countryFilter.toLowerCase();
  const countryProspects = prospects.filter(inCountry);
  const realProspects   = countryProspects.filter(p => !isTestAddress(p.email));
  const sentCount       = realProspects.filter(p => p.sent_at).length;
  const deliveredCount  = realProspects.filter(p => p.delivered_at).length;
  const openCount       = realProspects.filter(p => p.opened_at).length;
  const clickCount      = realProspects.filter(p => p.clicked_at).length;
  const humanClickCount = realProspects.filter(isHumanClick).length;
  const landedCount     = realProspects.filter(p => p.landed_at).length;
  const startedCount    = realProspects.filter(p => p.signup_started_at).length;
  const complainedCount = realProspects.filter(p => p.complained_at).length;
  const onboardedCount  = realProspects.filter(p => p.onboarded).length;
  const unsubCount      = realProspects.filter(p => p.unsubscribed).length;
  const forwardedCount  = realProspects.filter(isPossiblyForwarded).length;

  // Toggle engagement filter — clicking same card clears it
  function toggleEngagementFilter(f: EngagementFilter) {
    setEngagementFilter(prev => prev === f ? "all" : f);
    setStatusFilter("all"); // clear status filter when engagement filter set
  }

  function toggleStatusFilter(s: Status | "all") {
    setStatusFilter(prev => prev === s ? "all" : s);
    setEngagementFilter("all"); // clear engagement filter when status filter set
  }

  const filtered = prospects
    .filter(p => {
      if (engagementFilter === "sent")         return !!p.sent_at;
      if (engagementFilter === "delivered")    return !!p.delivered_at;
      if (engagementFilter === "opened")       return !!p.opened_at;
      if (engagementFilter === "clicked")      return !!p.clicked_at;
      if (engagementFilter === "landed")         return !!p.landed_at;
      if (engagementFilter === "signup_started") return !!p.signup_started_at;
      if (engagementFilter === "complained")   return !!p.complained_at;
      if (engagementFilter === "onboarded")    return !!p.onboarded;
      if (engagementFilter === "unsubscribed") return !!p.unsubscribed;
      if (engagementFilter === "forwarded")    return isPossiblyForwarded(p);
      return true;
    })
    .filter(p => statusFilter === "all" || p.status === statusFilter)
    .filter(p => countryFilter === "All Countries" || (p.country || "").toLowerCase() === countryFilter.toLowerCase());

  const counts = countryProspects.reduce((acc, p) => {
    acc[p.status] = (acc[p.status] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  // Country filter options derived from the ACTUAL prospect data, so no country is
  // ever missed (e.g. a stray non-Spain prospect like Australia). Sorted, with counts.
  const countryCounts = prospects.reduce((acc, p) => {
    const c = (p.country || "").trim();
    if (c) acc[c] = (acc[c] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  const countryOptions = ["All Countries", ...Object.keys(countryCounts).sort((a, b) => countryCounts[b] - countryCounts[a] || a.localeCompare(b))];

  const remaining     = Math.max(0, DAILY_LIMIT - sentToday);
  const pendingInView = filtered.filter(p => p.status === "pending" && !p.unsubscribed).length;
  const batchSize     = Math.min(remaining, pendingInView);

  return (
    <div className="space-y-6">

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-black text-black">Partner Outreach</h1>
          <p className="mt-1 text-sm font-semibold text-black/50">
            Email outreach · {totalCount.toLocaleString()} total prospects
          </p>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <div className="flex flex-col gap-1 min-w-[160px]">
            <div className="flex justify-between text-xs font-black text-black/40">
              <span>Today</span>
              <span>{sentToday} / {DAILY_LIMIT}</span>
            </div>
            <div className="h-2 bg-black/10 w-full">
              <div className="h-2 bg-[#ff7a00] transition-all" style={{ width: `${Math.min(100, (sentToday / DAILY_LIMIT) * 100)}%` }} />
            </div>
          </div>
          <button
            onClick={handleBatchSend}
            disabled={batchSending || loading || remaining === 0 || pendingInView === 0}
            className="bg-[#ff7a00] px-4 py-2 text-sm font-black text-white hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap"
          >
            {batchSending
              ? batchProgress ? `Sending ${batchProgress.done}/${batchProgress.total}…` : "Sending…"
              : remaining === 0 ? "Limit reached today"
              : `Send Today's Batch (${batchSize})`}
          </button>
          <select
            value={testLocale}
            onChange={(e) => setTestLocale(e.target.value as typeof testLocale)}
            aria-label="Test email language"
            className="border border-black/20 bg-white px-2 py-2 text-sm font-bold text-black"
          >
            <option value="en">English</option>
            <option value="es">Español</option>
            <option value="fr">Français</option>
            <option value="it">Italiano</option>
            <option value="pt">Português</option>
            <option value="de">Deutsch</option>
          </select>
          <select
            value={testNearAirport ? "airport" : "town"}
            onChange={(e) => setTestNearAirport(e.target.value === "airport")}
            aria-label="Test email version"
            className="border border-black/20 bg-white px-2 py-2 text-sm font-bold text-black"
          >
            <option value="airport">Near an airport</option>
            <option value="town">Not near an airport</option>
          </select>
          <button onClick={handleTestEmail} disabled={testSending} className="bg-white border border-black px-4 py-2 text-sm font-black text-black hover:bg-black hover:text-white disabled:opacity-40 transition-all">
            {testSending ? "Sending test…" : "Send Test Email"}
          </button>
          <label className={["cursor-pointer bg-white border border-black px-4 py-2 text-sm font-black text-black hover:bg-black hover:text-white transition-all whitespace-nowrap", csvImporting ? "opacity-40 pointer-events-none" : ""].join(" ")}>
            {csvImporting ? "Importing…" : "Import CSV"}
            <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleCSVImport} disabled={csvImporting} />
          </label>
          <Link href="/admin/outreach/directory" className="bg-white border border-[#ff7a00] px-4 py-2 text-sm font-black text-[#ff7a00] hover:bg-[#ff7a00] hover:text-white transition-all whitespace-nowrap">
            Car Hire Directory
          </Link>
          <button onClick={() => setShowAdd(s => !s)} className="bg-black px-4 py-2 text-sm font-black text-white hover:opacity-80 transition-opacity">
            {showAdd ? "Cancel" : "+ Add Prospect"}
          </button>
        </div>
      </div>

      <AutoSendPanel dailyLimit={DAILY_LIMIT} />

      {/* Country switcher: every number below (campaigns, stats, the list) is for this country */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-black uppercase tracking-widest text-black/40">Country</span>
        {countryOptions.map(c => (
          <button
            key={c}
            onClick={() => setCountryFilter(c)}
            className={["px-3 py-1.5 text-xs font-black transition-all", (countryOptions.includes(countryFilter) ? countryFilter : "All Countries") === c ? "bg-black text-white" : "border border-black/15 bg-white text-black/60 hover:border-black/40"].join(" ")}
          >
            {c === "All Countries" ? "All" : c} <span className="font-semibold opacity-50">{(c === "All Countries" ? prospects.length : countryCounts[c]).toLocaleString("en-GB")}</span>
          </button>
        ))}
      </div>

      <CampaignsPanel country={countryFilter === "All Countries" ? null : countryFilter} />

      {/* CSV result */}
      {csvResult && (
        <div className={["border px-4 py-3 text-sm font-semibold", csvResult.startsWith("✅") ? "border-green-200 bg-green-50 text-green-700" : "border-red-200 bg-red-50 text-red-700"].join(" ")}>
          {csvResult}
        </div>
      )}

      {/* Engagement stats — clickable filters */}
      {sentCount > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {/* Sent */}
          <button
            onClick={() => toggleEngagementFilter("sent")}
            className={["border p-4 text-left transition-all", engagementFilter === "sent" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Sent</p>
            <p className="mt-1 text-2xl font-black text-black">{sentCount}</p>
            <p className="mt-1 text-xs font-semibold text-black/30">click to filter</p>
          </button>
          {/* Opened */}
          <button
            onClick={() => toggleEngagementFilter("opened")}
            className={["border p-4 text-left transition-all", engagementFilter === "opened" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Opened</p>
            <p className="mt-1 text-2xl font-black text-black">
              {openCount}
              <span className="ml-2 text-sm font-bold text-black/40">{sentCount > 0 ? `${Math.round((openCount / sentCount) * 100)}%` : ""}</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-black/30">click to filter</p>
          </button>
          {/* Clicked */}
          <button
            onClick={() => toggleEngagementFilter("clicked")}
            className={["border p-4 text-left transition-all", engagementFilter === "clicked" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Clicked</p>
            <p className="mt-1 text-2xl font-black text-black">
              {clickCount}
              <span className="ml-2 text-sm font-bold text-black/40">{sentCount > 0 ? `${Math.round((clickCount / sentCount) * 100)}%` : ""}</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-[#ff7a00]">{humanClickCount} likely human · {clickCount - humanClickCount} bot/scanner</p>
          </button>
          {/* Landed — our own cookieless beacon, so real browsers only */}
          <button
            onClick={() => toggleEngagementFilter("landed")}
            className={["border p-4 text-left transition-all", engagementFilter === "landed" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Visited Site</p>
            <p className="mt-1 text-2xl font-black text-black">
              {landedCount}
              <span className="ml-2 text-sm font-bold text-black/40">{sentCount > 0 ? `${Math.round((landedCount / sentCount) * 100)}%` : ""}</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-black/30">real browser, not a scanner</p>
          </button>
          {/* Opened the signup form */}
          <button
            onClick={() => toggleEngagementFilter("signup_started")}
            className={["border p-4 text-left transition-all", engagementFilter === "signup_started" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Started Signup</p>
            <p className="mt-1 text-2xl font-black text-black">
              {startedCount}
              <span className="ml-2 text-sm font-bold text-black/40">{sentCount > 0 ? `${Math.round((startedCount / sentCount) * 100)}%` : ""}</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-black/30">opened the signup form</p>
          </button>
        </div>
      )}

      {/* Trust signals — all filterable */}
      {sentCount > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <button
            onClick={() => toggleEngagementFilter("delivered")}
            className={["border p-4 text-left transition-all", engagementFilter === "delivered" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Delivered</p>
            <p className="mt-1 text-2xl font-black text-black">
              {deliveredCount}
              <span className="ml-2 text-sm font-bold text-black/40">{sentCount > 0 ? `${Math.round((deliveredCount / sentCount) * 100)}%` : ""}</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-black/30">confirmed reached inbox</p>
          </button>
          <button
            onClick={() => toggleEngagementFilter("complained")}
            className={["border p-4 text-left transition-all", engagementFilter === "complained" ? "border-black ring-2 ring-black" : complainedCount > 0 ? "border-red-300 bg-red-50 hover:border-red-500" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Spam Complaints</p>
            <p className={["mt-1 text-2xl font-black", complainedCount > 0 ? "text-red-600" : "text-black"].join(" ")}>{complainedCount}</p>
            <p className="mt-1 text-xs font-semibold text-black/30">{complainedCount > 0 ? "hurts deliverability" : "none — good"}</p>
          </button>
          <button
            onClick={() => toggleEngagementFilter("unsubscribed")}
            className={["border p-4 text-left transition-all", engagementFilter === "unsubscribed" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Unsubscribed</p>
            <p className="mt-1 text-2xl font-black text-black">{unsubCount}</p>
            <p className="mt-1 text-xs font-semibold text-black/30">opted out (incl. complaints)</p>
          </button>
          <button
            onClick={() => toggleEngagementFilter("onboarded")}
            className={["border p-4 text-left transition-all", engagementFilter === "onboarded" ? "border-black ring-2 ring-black" : onboardedCount > 0 ? "border-green-300 bg-green-50 hover:border-green-500" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Onboarded</p>
            <p className={["mt-1 text-2xl font-black", onboardedCount > 0 ? "text-green-700" : "text-black"].join(" ")}>{onboardedCount}</p>
            <p className="mt-1 text-xs font-semibold text-black/30">actually signed up (real conversions)</p>
          </button>
          <button
            onClick={() => toggleEngagementFilter("forwarded")}
            className={["border p-4 text-left transition-all", engagementFilter === "forwarded" ? "border-black ring-2 ring-black" : forwardedCount > 0 ? "border-blue-300 bg-blue-50 hover:border-blue-500" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">Poss. Forwarded</p>
            <p className={["mt-1 text-2xl font-black", forwardedCount > 0 ? "text-blue-700" : "text-black"].join(" ")}>{forwardedCount}</p>
            <p className="mt-1 text-xs font-semibold text-black/30">clicked from another country</p>
          </button>
        </div>
      )}

      {/* Status stats — with All card */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {/* All */}
        <button
          onClick={() => toggleStatusFilter("all")}
          className={["border p-3 text-left transition-all", statusFilter === "all" && engagementFilter === "all" ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
        >
          <p className="text-xs font-black uppercase tracking-widest text-black/40">All</p>
          <p className="mt-1 text-2xl font-black text-black">{countryProspects.length}</p>
        </button>
        {STATUS_OPTIONS.map(s => (
          <button
            key={s}
            onClick={() => toggleStatusFilter(s)}
            className={["border p-3 text-left transition-all", statusFilter === s ? "border-black ring-2 ring-black" : "border-black/10 bg-white hover:border-black/30"].join(" ")}
          >
            <p className="text-xs font-black uppercase tracking-widest text-black/40">{s}</p>
            {/* Onboarded is computed from real signups, not the manual status */}
            <p className="mt-1 text-2xl font-black text-black">{s === "onboarded" ? onboardedCount : (counts[s] || 0)}</p>
          </button>
        ))}
      </div>

      {/* Active filter indicator */}
      {(engagementFilter !== "all" || statusFilter !== "all") && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-black/50">
            Showing: {engagementFilter !== "all" ? engagementFilter : statusFilter} ({filtered.length})
          </span>
          <button
            onClick={() => { setEngagementFilter("all"); setStatusFilter("all"); }}
            className="text-xs font-black text-[#ff7a00] hover:underline"
          >
            Clear filter
          </button>
        </div>
      )}

      {/* Add Prospect Form */}
      {showAdd && (
        <div className="border border-black/10 bg-white p-6">
          <h2 className="mb-4 text-sm font-black uppercase tracking-widest text-black">Add Prospect</h2>
          <form onSubmit={handleAdd} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">Company Name *</label>
              <input required value={form.company_name} onChange={e => setForm(f => ({ ...f, company_name: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black" placeholder="Hertz Spain SL" />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">Contact Name</label>
              <input value={form.contact_name} onChange={e => setForm(f => ({ ...f, contact_name: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black" placeholder="Juan García" />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">Email *</label>
              <input required type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black" placeholder="info@example.com" />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">City</label>
              <input value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black" placeholder="Madrid" />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">Country</label>
              <select value={form.country} onChange={e => setForm(f => ({ ...f, country: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black">
                {COUNTRIES.filter(c => c !== "All Countries").map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-black/50 mb-1">Notes</label>
              <input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} className="w-full border border-black/20 bg-[#f0f0f0] px-3 py-2 text-sm font-semibold text-black outline-none focus:border-black" placeholder="Serves Malaga airport" />
            </div>
            {addError && <div className="sm:col-span-2 bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">{addError}</div>}
            <div className="sm:col-span-2 flex gap-3">
              <button type="submit" disabled={addLoading} className="bg-[#ff7a00] px-6 py-2 text-sm font-black text-white hover:opacity-90 disabled:opacity-40">{addLoading ? "Adding…" : "Add Prospect"}</button>
              <button type="button" onClick={() => setShowAdd(false)} className="px-6 py-2 text-sm font-black text-black/50 hover:text-black">Cancel</button>
            </div>
          </form>
        </div>
      )}

      {error && <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}

      {/* Table */}
      <div className="border border-black/10 bg-white overflow-hidden">
        {loading ? (
          <div className="px-6 py-12 text-center text-sm font-semibold text-black/40">Loading prospects…</div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-black text-black/40 uppercase tracking-widest">No prospects found</p>
            <p className="mt-2 text-xs font-semibold text-black/30">{statusFilter !== "all" || countryFilter !== "All Countries" || engagementFilter !== "all" ? "Try adjusting your filters." : "Add your first prospect using the button above, or import a CSV file."}</p>
          </div>
        ) : (
          <div className="overflow-auto max-h-[60vh]">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-black/10 bg-[#f0f0f0]">
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Company</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Contact</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Email</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Location</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Status</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Sent</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Opened</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Clicked</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">On Site</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Notes</th>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-black/50">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {filtered.map(p => (
                  <tr key={p.id} className={["hover:bg-[#f8f8f8] transition-colors", p.unsubscribed ? "opacity-50" : ""].join(" ")}>
                    <td className="px-4 py-3 font-black text-black">
                      {p.company_name}
                      {p.onboarded && <span className="ml-2 text-[10px] font-black uppercase tracking-widest bg-green-100 text-green-700 px-1.5 py-0.5">signed up{p.application_status ? ` · ${p.application_status}` : ""}{p.onboarded_match === "company" ? " · by name" : p.onboarded_match === "link" ? " · via email" : ""}</span>}
                      {isPossiblyForwarded(p) && <span className="ml-2 text-[10px] font-black uppercase tracking-widest bg-blue-100 text-blue-700 px-1.5 py-0.5" title={`Clicked from ${p.click_country}, but listed as ${p.country}`}>forwarded? · {p.click_country}</span>}
                      {p.complained_at && <span className="ml-2 text-[10px] font-black uppercase tracking-widest bg-red-100 text-red-600 px-1.5 py-0.5">spam</span>}
                      {p.unsubscribed && !p.complained_at && <span className="ml-2 text-[10px] font-black uppercase tracking-widest bg-red-100 text-red-600 px-1.5 py-0.5">unsub</span>}
                    </td>
                    <td className="px-4 py-3 font-semibold text-black/70">{p.contact_name || "—"}</td>
                    <td className="px-4 py-3 font-semibold text-black/70 text-xs">{p.email}</td>
                    <td className="px-4 py-3 font-semibold text-black/70 text-xs">{[p.city, p.country].filter(Boolean).join(", ") || "—"}</td>
                    <td className="px-4 py-3">
                      <select value={p.status} onChange={e => handleStatusChange(p.id, e.target.value as Status)} className={["text-xs font-black px-2 py-1 border-0 outline-none cursor-pointer", STATUS_STYLES[p.status]].join(" ")}>
                        {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      {p.status === "undeliverable" && p.undeliverable_reason && (
                        <p className="mt-1 max-w-[180px] text-[11px] font-semibold text-black/50">{p.undeliverable_reason}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-black/50">{fmt(p.sent_at)}</td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      {p.opened_at ? <span className="text-green-700">✓ {fmt(p.opened_at)}</span> : <span className="text-black/30">—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      {p.clicked_at
                        ? <span className={isHumanClick(p) ? "text-[#ff7a00] font-black" : "text-black/40"} title={p.last_click_user_agent || ""}>✓ {fmt(p.clicked_at)}{isHumanClick(p) ? "" : " · bot"}</span>
                        : <span className="text-black/30">—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                      {p.signed_up_at ? <span className="font-black text-green-700">✓ signed up {fmt(p.signed_up_at)}</span>
                        : p.signup_started_at ? <span className="font-black text-[#ff7a00]">started signup {fmt(p.signup_started_at)}</span>
                        : p.landed_at ? <span className="text-black/70" title={`${p.landing_count || 1} visit${(p.landing_count || 1) === 1 ? "" : "s"}`}>visited {fmt(p.landed_at)}{(p.landing_count || 0) > 1 ? ` ×${p.landing_count}` : ""}</span>
                        : <span className="text-black/30">—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-black/50 max-w-[120px] truncate" title={p.notes || ""}>{p.notes || "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2 items-center flex-wrap">
                        {p.status === "pending" && !p.unsubscribed && (
                          <button onClick={() => handleSend(p.id)} disabled={sending === p.id || batchSending || remaining === 0} className="bg-[#ff7a00] px-3 py-1 text-xs font-black text-white hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap">
                            {sending === p.id ? "Sending…" : "Send"}
                          </button>
                        )}
                        {!p.unsubscribed && (
                          <button onClick={() => handleSend(p.id, true)} disabled={sending === p.id || batchSending || remaining === 0} className="border border-black/20 px-3 py-1 text-xs font-black text-black/50 hover:border-black hover:text-black disabled:opacity-40 transition-all whitespace-nowrap">
                            {sending === p.id ? "Sending…" : "Send Again"}
                          </button>
                        )}
                        {sendResult[p.id] === "ok"    && <span className="text-xs font-black text-green-600">✓</span>}
                        {sendResult[p.id] === "error" && <span className="text-xs font-black text-red-600">✗</span>}
                        <button onClick={() => handleDelete(p.id, p.company_name)} disabled={deleting === p.id} className="text-xs font-black text-black/30 hover:text-red-600 transition-colors disabled:opacity-40">
                          {deleting === p.id ? "…" : "Delete"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs font-semibold text-black/30">
        {filtered.length} shown · {totalCount.toLocaleString()} total · {remaining} emails remaining today
      </p>
    </div>
  );
}
