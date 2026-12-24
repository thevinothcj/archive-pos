import pg from 'pg';
import { handle } from '../lib/server.js';
import { moveOnce } from '../lib/move.js';

/* SG_ is the Singapore database. The plain name is the first one, in the US: read once, to copy it across. */
const old = process.env.DATABASE_URL || process.env.POSTGRES_URL, sg = process.env.SG_DATABASE_URL || process.env.SG_POSTGRES_URL, url = sg || old;
const open = (u, max) => new pg.Pool({ connectionString: u.replace(/sslmode=(require|prefer|verify-ca)\b/, 'sslmode=verify-full'), max, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
const pool = url && open(url, 3);
let moved;
const move = () => moved ||= (sg && old && sg !== old ? moveOnce(pool, () => open(old, 1), process.env) : Promise.resolve()).catch(e => { moved = null; throw e; });

export default async function (req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'method' });
  /* only this site's own pages may call it */
  const origin = req.headers.origin;
  if (!String(req.headers['content-type']).startsWith('application/json') || !origin || new URL(origin).host !== req.headers.host) return send(403, { error: 'origin' });
  if (!pool) return send(503, { error: 'no_database' });
  try {
    await move();
    const out = await handle(pool, req.body || {}, {
      cookie: req.headers.cookie || '',
      ip: String(req.headers['x-real-ip'] || req.socket?.remoteAddress || ''),
      env: process.env, secure: !!process.env.VERCEL });
    if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
    send(out.status || 200, out.body);
  } catch (e) { console.error(e); send(500, { error: 'server' }); }
}
