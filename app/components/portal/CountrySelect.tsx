"use client";

// Country picker for partner addresses. A free-text box let a partner type a
// province ("Catania") as their country; this only offers the countries we
// support. The stored value is always the canonical English name (Stripe
// onboarding keys on it); the label is shown in the viewer's language.

import { useMemo } from "react";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { CANONICAL_COUNTRIES, COUNTRY_ISO, canonicalCountryName } from "@/lib/portal/countryCanonical";

export default function CountrySelect({ value, onChange, className, placeholder }: {
  value: string;
  onChange: (country: string) => void;
  className?: string;
  placeholder?: string;
}) {
  const { locale } = useLanguage();
  const options = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try { names = new Intl.DisplayNames([locale, "en"], { type: "region" }); } catch { /* old browser: English */ }
    return CANONICAL_COUNTRIES
      .map((c) => ({ value: c, label: names?.of(COUNTRY_ISO[c]) || c }))
      .sort((a, b) => a.label.localeCompare(b.label, locale));
  }, [locale]);

  const canonical = canonicalCountryName(value);
  const known = (CANONICAL_COUNTRIES as readonly string[]).includes(canonical);

  return (
    <select value={known ? canonical : ""} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="" disabled>{placeholder || "—"}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
