-- ============================================================================
-- Site visits: first-party, cookieless page-view counting for camel-global.com
-- and portal.camel-global.com. Feeds the Visitors section of the daily numbers
-- email (lib/portal/dailyNumbers.ts). Run once in the Supabase SQL editor.
--
-- No cookie and nothing stored on the device. `visitor` is a keyed hash of
-- (Madrid date + IP + user-agent): it groups one person's page views within a
-- day and cannot be linked across days or turned back into an IP. No IP, user
-- id or full user-agent is stored. Rows older than ~13 months are deleted by the
-- daily-numbers cron.
-- ============================================================================

CREATE TABLE IF NOT EXISTS site_visits (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  site        text NOT NULL CHECK (site IN ('customer', 'portal')),
  visitor     text NOT NULL,
  path        text NOT NULL,
  locale      text,
  country     text,
  mobile      boolean NOT NULL DEFAULT false,
  signed_in   boolean NOT NULL DEFAULT false,
  referrer    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS site_visits_created_at_idx ON site_visits (created_at);

-- Written and read only with the service role.
ALTER TABLE site_visits ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
