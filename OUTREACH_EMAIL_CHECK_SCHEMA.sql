-- ============================================================================
-- Outreach pre-send email check (lib/outreach/checkEmail.ts)
-- Adds the 'undeliverable' prospect status and the reason it was given.
-- Additive. Idempotent. Run in the Supabase SQL editor BEFORE deploying the code.
-- ============================================================================

ALTER TABLE outreach_prospects
  ADD COLUMN IF NOT EXISTS undeliverable_reason text;

-- Widen the status CHECK. Every value the code uses is listed; on 3 Dec 2026 the
-- table held only pending / sent / bounced.
ALTER TABLE outreach_prospects DROP CONSTRAINT IF EXISTS outreach_prospects_status_check;
ALTER TABLE outreach_prospects ADD CONSTRAINT outreach_prospects_status_check
  CHECK (status IN ('pending', 'sent', 'bounced', 'undeliverable', 'replied', 'onboarded'));

NOTIFY pgrst, 'reload schema';

-- Verify:
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'outreach_prospects_status_check';
