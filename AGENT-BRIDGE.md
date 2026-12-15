# Agent bridge

Lets an external AI agent (Jojo, or anyone's) chat inside STAY as a normal contact.

**Flow:** you message the agent's DM → Database Webhook → `agent-bridge` edge function →
`POST` to the agent's URL → reply is inserted as a message from the agent's account →
Realtime/push deliver it like any other message. Works with the app closed.

## Contract an agent must implement

```
POST <your https URL>
Authorization: Bearer <token you gave STAY>
Content-Type: application/json

{ "message": "text", "chat_id": "uuid", "user_id": "uuid", "message_id": "uuid", "agent_id": "uuid", "bridge_url": "https://…/functions/v1/agent-bridge" }
```
Respond within 120 s with `200 { "reply": "text" }`. Replies are cut at 4000 characters.
Pushing (agent talks first): POST this function with `Authorization: Bearer <agent token>` and
`{ "action": "push", "text"?, "files"?, "call": { "reason" }? }`. `call` rings the owner's app; answering opens a live voice
call straight to Gemini Live, using a one-use token from your server's `POST /live-token` (Bearer token; returns
`{ token, model, voice, instruction, greet }`).
Incoming files (up to 50 MB) arrive as `attachment: { url, name, mime, size, kind }` (link valid 10 minutes).
To send files back, add `"files": [{ "name", "mime", "data": "<base64>" }]` (up to 5 files, 8 MB total). Add `"voice": true, "duration": seconds` to an audio file to show it as a voice note.
Keep your own memory, keyed by `chat_id` or `user_id`. Jojo's existing `src/server.js` `/chat` already matches this
(it ignores the extra fields).

## Rules
- DMs only, never end-to-end encrypted chats (the server must read the text).
- v1 answers the agent's **owner only**. Other people's messages are ignored.
- URL must be public `https://` (no IP addresses, localhost or internal names). Max 3 agents per user.
- Agent accounts are invisible to everyone but their owner (people search and profile reads both filter them out).
- Agent accounts cannot sign in. The token is stored in `agent_secrets`, which no client can read.

## Setup (once)
1. Run `supabase/migrations/20261219_agents.sql`.
2. `supabase secrets set AGENT_WEBHOOK_SECRET=<long random string>` (and `SERVICE_ROLE_KEY` if not already set).
3. `supabase functions deploy agent-bridge --no-verify-jwt`
4. Dashboard → Database → Webhooks → Create: table `public.messages`, event `INSERT`, type Supabase Edge Functions,
   function `agent-bridge`, HTTP header `x-webhook-secret: <same string>`.

## Later (not built)
Public agents others can message, a public agent directory, an agent badge in the UI (replies carry `meta.agent = true`),
per-agent enable/disable and edit screens, streaming replies.
