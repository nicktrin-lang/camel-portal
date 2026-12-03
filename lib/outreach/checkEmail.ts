// Free pre-send checks for outreach addresses. Catches the bounces that need no
// mailbox probe: a malformed or placeholder address, a domain that doesn't exist,
// or a domain with no mail server. On the Dec 2026 data this would have stopped
// 116 of 291 bounces (40%). The rest bounced at a real mail server for a mailbox
// that doesn't exist, which only a paid verifier can tell in advance.
//
// Fails OPEN: a DNS timeout says nothing about the address, so it passes.

import { Resolver } from "node:dns/promises";
import { IS_EMAIL, JUNK_EMAIL } from "@/lib/outreach/findEmails";

export type EmailCheck = { ok: true } | { ok: false; reason: string };

// Misspelt free-mail domains seen on scraped sites.
const TYPO_DOMAINS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmal.com": "gmail.com", "gmail.co": "gmail.com",
  "gmail.es": "gmail.com", "gmail.it": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmail.co": "hotmail.com", "hotamil.com": "hotmail.com",
  "outlok.com": "outlook.com", "outllook.com": "outlook.com", "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com",
};

const resolver = new Resolver({ timeout: 4000, tries: 2 });

/** One lookup per domain per run: a batch often holds several addresses at one domain. */
export type DomainCache = Map<string, Promise<EmailCheck>>;

async function checkDomain(domain: string): Promise<EmailCheck> {
  try {
    const mx = await resolver.resolveMx(domain);
    // RFC 7505 "null MX": the domain says it accepts no email.
    if (!mx.length || mx.every((r) => !r.exchange || r.exchange === ".")) {
      return { ok: false, reason: `${domain} accepts no email` };
    }
    return { ok: true };
  } catch (e: any) {
    const code = String(e?.code || "");
    if (code === "ENOTFOUND") return { ok: false, reason: `${domain} doesn't exist` };
    if (code === "ENODATA")   return { ok: false, reason: `${domain} has no mail server` };
    if (code === "ESERVFAIL") return { ok: false, reason: `${domain}'s DNS is broken` };
    return { ok: true }; // timeout or network trouble: unknown, so don't block
  }
}

export async function checkEmail(email: string | null | undefined, cache?: DomainCache): Promise<EmailCheck> {
  const e = String(email || "").trim().toLowerCase();
  if (!IS_EMAIL.test(e)) return { ok: false, reason: "Not a valid email address" };
  if (JUNK_EMAIL.test(e)) return { ok: false, reason: "Placeholder or system address" };
  const domain = e.slice(e.lastIndexOf("@") + 1);
  if (TYPO_DOMAINS[domain]) return { ok: false, reason: `Typo: ${domain} should be ${TYPO_DOMAINS[domain]}` };
  if (!cache) return checkDomain(domain);
  if (!cache.has(domain)) cache.set(domain, checkDomain(domain));
  return cache.get(domain)!;
}

/** Thrown by sendToProspect when the address fails checkEmail. Nothing was sent. */
export class UndeliverableError extends Error {
  constructor(public reason: string) { super(`Undeliverable: ${reason}`); }
}
