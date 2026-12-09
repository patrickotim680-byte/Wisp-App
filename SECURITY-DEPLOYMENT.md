# Wisp security deployment runbook

This runbook covers the settings that cannot be safely completed by application code alone.

## 1. Rotate the Supabase service-role key immediately

A legacy Postgres trigger stored a service-role JWT inside its HTTP headers. The trigger has been removed by `20261209_remove_service_role_push_trigger.sql`, but deleting the trigger does not revoke a token that may already have been copied.

In the Supabase Dashboard, rotate the affected project's secret/service-role key. After rotation:

1. Update `SERVICE_ROLE_KEY` for both Edge Functions.
2. Update any trusted backend that used the old key.
3. Never place the replacement key in Vercel client config, a database webhook, SQL migration, browser code or GitHub.
4. Confirm the old token receives `401` or `403`.

## 2. Configure push authentication

Generate a random secret of at least 32 bytes and set it as the Edge Function secret `PUSH_WEBHOOK_SECRET`.

Create a Supabase Database Webhook:

- Table: `public.messages`
- Event: `INSERT`
- Target: Edge Function `push-notify`
- Header: `x-wisp-webhook-secret: <PUSH_WEBHOOK_SECRET>`

The function is intentionally deployed with JWT verification off because the caller is a database webhook. It rejects requests unless the shared webhook header is present and correct. Do not use a Supabase service-role JWT as the webhook credential.

Test:

1. POST without the header: expect `403`.
2. POST with an incorrect header: expect `403`.
3. Insert a real message: expect the function to re-read that message from Postgres before sending.

## 3. Enable Auth protections

In Supabase Auth settings:

- Keep email confirmation enabled in production.
- Enable leaked-password protection if the project plan supports it.
- Set a minimum password length of at least 10 characters.
- Configure exact production Site URL and Redirect URLs. Do not use broad wildcard redirects in production.
- Add real MFA or passkeys before presenting the existing application PIN as two-factor authentication.

The application PIN is only an in-app gate. It does not protect a stolen Supabase refresh token.

## 4. TURN credentials

Use coturn REST credentials with `TURN_SHARED_SECRET`; do not expose a permanent username/password. Set a credential TTL of 600 seconds and monitor relay bandwidth for abuse.

## 5. Release gate

Before merging or deploying:

```bash
npm ci
npm run lint
npm test
```

Then verify:

- Security headers are present on the deployed Vercel URL.
- `/api/config` has `Cache-Control: no-store` and returns only short-lived TURN credentials.
- `link-preview` rejects unauthenticated calls, localhost, private IPs and redirects to private IPs.
- `push-notify` rejects missing or incorrect webhook secrets.
- A non-member cannot read a chat, message, media object or another user's private key backup.

## 6. Known remaining architecture risks

- The custom E2EE scheme has no forward secrecy, post-compromise security, ratchet or safety-number verification. It is not WhatsApp/Signal-grade encryption.
- Private key material is cached in `sessionStorage`, so an XSS bug could steal it during an unlocked session.
- The browser still depends on runtime packages hosted at `esm.sh`; vendor or bundle these dependencies before a high-trust launch.
- Group calls use peer-to-peer mesh and should be replaced by an SFU before large calls.
- RLS policies still have performance-linter findings. Optimise their `auth.uid()` calls and consolidate permissive policies before high traffic.
- External penetration testing and independent cryptographic review are still required before a public high-trust launch.
