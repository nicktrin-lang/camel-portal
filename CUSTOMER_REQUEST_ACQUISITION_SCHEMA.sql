-- ============================================================================
-- How each customer found us, stored with their booking request.
-- Written by camel-customer (app/api/test-booking/requests/route.ts, lib/acquisition.ts),
-- read by the daily numbers email and the [Admin] new-request email.
-- Shape: { first: Touch, last: Touch | null }, Touch = { ref, landing, utm_source, utm_medium,
-- utm_campaign, click, at }. No IP or personal data. Run once in the Supabase SQL editor.
-- ============================================================================

ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS acquisition jsonb;

NOTIFY pgrst, 'reload schema';
