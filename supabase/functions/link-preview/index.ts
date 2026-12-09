// Fetches OpenGraph tags for a URL and caches them in public.link_previews.
// The function is JWT-protected by Supabase and also verifies the user before
// using the service-role client for the cache write.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY')!;

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const MAX_REDIRECTS = 4;
const MAX_BYTES = 300_000;

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

function decodeHtml(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function pick(html: string, ...names: string[]) {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']+)["']`, 'i');
    const alt = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${n}["']`, 'i');
    const m = re.exec(html) ?? alt.exec(html);
    if (m) return decodeHtml(m[1]).slice(0, 500);
  }
  return null;
}

function isPrivateIPv4(ip: string) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isBlockedHostname(hostname: string) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.internal') ||
    h.endsWith('.local') ||
    h === 'metadata.google.internal' ||
    h === '169.254.169.254' ||
    isPrivateIPv4(h) ||
    h === '::1' ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80:')
  );
}

async function assertSafeUrl(u: URL) {
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('bad scheme');
  if (u.username || u.password) throw new Error('credentials in URL are not allowed');
  if (isBlockedHostname(u.hostname)) throw new Error('blocked host');

  try {
    const ips = await Deno.resolveDns(u.hostname, 'A');
    if (ips.some(isPrivateIPv4)) throw new Error('blocked DNS target');
  } catch (e) {
    if (String(e).includes('blocked DNS target')) throw e;
  }
}

async function authedUser(req: Request) {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { authorization: auth } },
  });

  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

async function fetchSafe(start: URL): Promise<{ finalUrl: URL; html: string }> {
  let current = start;

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    await assertSafeUrl(current);

    const res = await fetch(current, {
      headers: { 'user-agent': 'WispBot/1.0 (+link preview)', accept: 'text/html,application/xhtml+xml' },
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('redirect without location');
      current = new URL(loc, current);
      continue;
    }

    if (!res.ok) throw new Error(`fetch failed: ${res.status}`);

    const ct = res.headers.get('content-type') || '';
    if (!/text\/html|application\/xhtml\+xml/i.test(ct)) throw new Error('not html');

    const reader = res.body?.getReader();
    if (!reader) return { finalUrl: current, html: '' };

    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        try { await reader.cancel(); } catch { /* ignore */ }
        break;
      }
      chunks.push(value);
    }

    const merged = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }

    return { finalUrl: current, html: new TextDecoder().decode(merged) };
  }

  throw new Error('too many redirects');
}

Deno.serve(async req => {
  try {
    if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });

    const user = await authedUser(req);
    if (!user) return json({ preview: null, error: 'unauthorized' }, { status: 401 });

    const body = await req.json();
    const raw = String(body?.url ?? '').trim();
    if (!raw || raw.length > 2048) return json({ preview: null, error: 'bad url' }, { status: 400 });

    const target = new URL(raw);
    await assertSafeUrl(target);

    const { data: cached } = await db.from('link_previews').select('*').eq('url', target.href).maybeSingle();
    if (cached) return json({ preview: cached });

    const { finalUrl, html } = await fetchSafe(target);
    const preview = {
      url: target.href,
      title: pick(html, 'og:title', 'twitter:title') ?? decodeHtml(/<title>([^<]+)<\/title>/i.exec(html)?.[1] ?? finalUrl.hostname).slice(0, 200),
      description: pick(html, 'og:description', 'description', 'twitter:description'),
      image: pick(html, 'og:image', 'twitter:image'),
      site: pick(html, 'og:site_name') ?? finalUrl.hostname.slice(0, 200),
    };

    await db.from('link_previews').upsert(preview);
    return json({ preview });
  } catch (e) {
    return json({ preview: null, error: String(e) }, { status: 400 });
  }
});
