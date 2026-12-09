-- Remove the legacy push trigger that embedded a service-role JWT in trigger
-- metadata. Push delivery must be configured through the Supabase Dashboard
-- Database Webhook with a harmless shared secret header instead:
--   x-wisp-webhook-secret: <PUSH_WEBHOOK_SECRET>
-- Keeping a service-role bearer token inside pg_trigger is a serious secret
-- exposure because anyone with metadata visibility can copy it.

begin;

drop trigger if exists "push-notify" on public.messages;

commit;
