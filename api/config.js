import { createHmac } from 'node:crypto';

// Hands the browser the public config only. The service-role key must never be
// referenced here. TURN credentials are short-lived in production so the app
// cannot be used as an open relay if someone copies /api/config.

const isProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

function splitUrls(v) {
  return String(v || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function turnServer() {
  const urls = splitUrls(process.env.TURN_URL);
  if (!urls.length) return null;

  const secret = process.env.TURN_SHARED_SECRET || '';
  const ttl = Math.max(60, Math.min(Number(process.env.TURN_TTL_SECONDS || 600), 3600));

  if (secret) {
    const username = String(Math.floor(Date.now() / 1000) + ttl);
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    return { urls: urls.length === 1 ? urls[0] : urls, username, credential };
  }

  // Development fallback only. Do not hand every production browser the same
  // long-lived TURN password.
  if (!isProd && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    return {
      urls: urls.length === 1 ? urls[0] : urls,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    };
  }

  return null;
}

export default function handler(_req, res) {
  const iceServers = [{ urls: process.env.STUN_URL || 'stun:stun.l.google.com:19302' }];
  const turn = turnServer();
  if (turn) iceServers.push(turn);

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).json({
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
    // Browser key for Google Static Maps + Geocoding, used by the location
    // card. Safe to hand the client when restricted by HTTP referrer in the
    // Google console; the app works without it on OpenStreetMap tiles.
    mapsKey: process.env.GOOGLE_MAPS_KEY || '',
    iceServers,
  });
}
