# Wisp

A messaging app on Supabase: Postgres + RLS + Realtime + Storage + Auth + Edge Functions, with a dependency-free ES-module frontend deployed to Vercel.

## Security-critical deployment

Before production deployment, follow [`SECURITY-DEPLOYMENT.md`](./SECURITY-DEPLOYMENT.md). In particular:

1. Rotate any Supabase service-role key that was previously stored in a database trigger or webhook definition.
2. Configure `PUSH_WEBHOOK_SECRET` and send it as `x-wisp-webhook-secret` from the `public.messages` INSERT webhook.
3. Keep the service-role key only in trusted server-side Edge Function secrets.
4. Use short-lived coturn REST credentials through `TURN_SHARED_SECRET`.
5. Enable leaked-password protection and exact production redirect URLs in Supabase Auth.

## Project map

```text
index.html                         app shell
styles.css / call.css              design system and call UI
sw.js                              service worker and notifications
api/config.js                      public runtime config and ephemeral TURN credentials
js/                                dependency-free browser modules
supabase/schema.sql                base database schema
supabase/migrations/               incremental database changes
supabase/functions/push-notify/    authenticated database-webhook push sender
supabase/functions/link-preview/   authenticated, SSRF-hardened preview fetcher
tests/security/                    security regression checks
```

## Setup

### Supabase

1. Create or select the project.
2. Apply `supabase/schema.sql` to a new database, then apply every migration in `supabase/migrations/` in order.
3. Keep email confirmation enabled for production.
4. Set exact Site URL and Redirect URLs.
5. Keep `media` and `voice` buckets private.

### Edge Functions

Set server-side secrets without committing their values:

```bash
supabase secrets set SERVICE_ROLE_KEY=<rotated service-role key>
supabase secrets set SUPABASE_ANON_KEY=<publishable/anon key>
supabase secrets set PUSH_WEBHOOK_SECRET=<32+ random bytes>
supabase secrets set FCM_PROJECT_ID=... FCM_CLIENT_EMAIL=... FCM_PRIVATE_KEY="..."
supabase functions deploy link-preview
supabase functions deploy push-notify --no-verify-jwt
```

Create a Database Webhook for `public.messages` INSERT events, targeting `push-notify`, with the header:

```text
x-wisp-webhook-secret: <PUSH_WEBHOOK_SECRET>
```

Never use a service-role JWT as the webhook credential.

### Vercel

Use framework preset **Other**, with no build command. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and the optional STUN/TURN variables from `env.example`.

### TURN

For production calls, configure coturn with `use-auth-secret` and the same secret stored in Vercel as `TURN_SHARED_SECRET`. `/api/config` issues short-lived credentials and does not expose a permanent relay password.

## Security limits

- Optional E2EE uses per-chat AES-GCM keys wrapped with RSA-OAEP. It has no forward secrecy, post-compromise security, ratchet or safety-number verification. It is not Signal protocol.
- The application PIN is an in-app gate, not MFA on the Supabase session.
- Chat lock is a PIN, not platform biometric authentication.
- Browser push still requires valid Firebase/VAPID configuration.
- Group calls are peer-to-peer mesh and capped at four participants; larger calls need an SFU.

## Development checks

```bash
npm ci
npm run lint
npm test
```

The test suite covers voice DSP, UI gestures and static security invariants. Call tests are available through `npm run test:calls`.

## Core feature map

- Accounts, profiles, password reset, device list, session revocation and account export/deletion.
- Realtime direct and group messaging, reactions, replies, edits, message deletion, search and mentions.
- Media, resumable uploads, voice notes, polls, location, contact cards and document previews.
- One-to-one and small-mesh WebRTC calls with screen sharing and adaptive bitrate.
- Optional E2EE, disappearing messages, privacy controls, block/report flows and rate limiting.
- Themes, accessibility settings, chat tabs, scheduled messages, bookmarks and chat export.

## Manual security smoke tests

1. A user cannot select messages or storage objects belonging to a chat they never joined.
2. A normal member cannot insert themselves into an arbitrary group; joining occurs through an approved RPC or admin action.
3. A user cannot read another user's `user_keys` row.
4. `get_chat_public_keys` returns keys only when the caller and requested users are active members of the same chat.
5. `push-notify` rejects missing or incorrect webhook secrets.
6. `link-preview` rejects unauthenticated requests and private-network targets.
7. `/api/config` is not cached and emits short-lived TURN credentials.
8. Production responses contain CSP, HSTS, anti-framing and restrictive Permissions-Policy headers.
