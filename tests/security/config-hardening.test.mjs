import assert from 'node:assert/strict';
import fs from 'node:fs';

const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
const allHeaders = vercel.headers.flatMap(h => h.headers || []);
const header = name => allHeaders.find(h => h.key.toLowerCase() === name.toLowerCase())?.value || '';

assert.match(header('Content-Security-Policy'), /default-src 'self'/, 'CSP must define default-src self');
assert.match(header('Content-Security-Policy'), /object-src 'none'/, 'CSP must block object embedding');
assert.match(header('Content-Security-Policy'), /frame-ancestors 'none'/, 'CSP must block framing');
assert.match(header('Strict-Transport-Security'), /max-age=31536000/, 'HSTS must be enabled');
assert.match(header('X-Frame-Options'), /DENY/, 'X-Frame-Options must be DENY');

const apiConfig = fs.readFileSync('api/config.js', 'utf8');
assert.match(apiConfig, /TURN_SHARED_SECRET/, 'api/config.js must support ephemeral TURN credentials');
assert.match(apiConfig, /createHmac\('sha1'/, 'api/config.js must mint coturn REST credentials');
assert.match(apiConfig, /no-store/, 'api/config.js must not cache runtime credentials');

const pushNotify = fs.readFileSync('supabase/functions/push-notify/index.ts', 'utf8');
assert.match(pushNotify, /PUSH_WEBHOOK_SECRET/, 'push-notify must require a webhook secret');
assert.match(pushNotify, /x-wisp-webhook-secret/, 'push-notify must check the webhook secret header');
assert.match(pushNotify, /from\('messages'\)/, 'push-notify must re-read the message from the database');
assert.match(pushNotify, /sender is not a chat member/, 'push-notify must validate sender membership');
assert.doesNotMatch(pushNotify, /Bearer \$\{SERVICE_ROLE\}/, 'push-notify must not accept service-role bearer tokens from request headers');

const linkPreview = fs.readFileSync('supabase/functions/link-preview/index.ts', 'utf8');
assert.match(linkPreview, /auth\.getUser/, 'link-preview must verify the caller JWT');
assert.match(linkPreview, /redirect:\s*'manual'/, 'link-preview must validate redirects manually');
assert.match(linkPreview, /Deno\.resolveDns/, 'link-preview must check DNS targets');
assert.match(linkPreview, /MAX_BYTES/, 'link-preview must cap response size');

const crypto = fs.readFileSync('js/crypto.js', 'utf8');
assert.match(crypto, /get_chat_public_keys/, 'crypto must fetch public keys through the restricted RPC');
assert.doesNotMatch(crypto, /from\('user_keys'\)\.select\('user_id, public_jwk'\)/, 'crypto must not broadly read public keys from user_keys');

const migration = fs.readFileSync('supabase/migrations/20261209_security_hardening_pass_1.sql', 'utf8');
assert.match(migration, /revoke execute on all functions in schema public from anon/i, 'migration must remove anon function execution');
assert.match(migration, /user_id <> auth\.uid\(\)/i, 'migration must block direct self-joins into arbitrary chats');
assert.match(migration, /keys_read_own/i, 'migration must restrict user_keys reads to the owner');
assert.match(migration, /get_chat_public_keys/i, 'migration must provide a safe public-key RPC');
assert.match(migration, /sender_id = auth\.uid\(\) or public\.is_admin\(chat_id\)/i, 'migration must restrict message updates');

const pushTriggerMigration = fs.readFileSync('supabase/migrations/20261209_remove_service_role_push_trigger.sql', 'utf8');
assert.match(pushTriggerMigration, /drop trigger if exists "push-notify" on public\.messages/i, 'migration must remove the trigger with embedded service-role token');
assert.doesNotMatch(pushTriggerMigration, /eyJ[A-Za-z0-9_-]+\./, 'migration must not contain JWT-looking tokens');

console.log('security config hardening checks passed');
