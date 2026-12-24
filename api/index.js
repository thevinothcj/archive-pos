import pg from 'pg';
import { handle } from '../lib/server.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const pool = url && new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });

export default async function (req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'method' });
  /* only this site's own pages may call it */
  const origin = req.headers.origin;
  if (!String(req.headers['content-type']).startsWith('application/json') || !origin || new URL(origin).host !== req.headers.host) return send(403, { error: 'origin' });
  if (!pool) return send(503, { error: 'no_database' });
  try {
    const out = await handle(pool, req.body || {}, {
      cookie: req.headers.cookie || '',
      ip: String(req.headers['x-real-ip'] || req.socket?.remoteAddress || ''),
      env: process.env, secure: !!process.env.VERCEL });
    if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
    send(out.status || 200, out.body);
  } catch (e) { console.error(e); send(500, { error: 'server' }); }
}
