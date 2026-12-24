/* Local copy of the hosting: serves public/ and runs api/ with the same request shape */
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const api = (await import('../api/index.js')).default, headers = JSON.parse(fs.readFileSync('vercel.json')).headers[0].headers;
const T = { html:'text/html', js:'text/javascript', css:'text/css', png:'image/png', webp:'image/webp', woff2:'font/woff2', webmanifest:'application/manifest+json' };
export const server = http.createServer(async (q, r) => {
  if (q.url === '/api') { let b=''; for await (const c of q) b += c; try { q.body = JSON.parse(b); } catch {} q.headers['x-real-ip'] ||= '10.0.0.1'; return api(q, r); }
  const f = path.join('public', path.normalize(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  headers.forEach(h => r.setHeader(h.key, h.value)); r.setHeader('Content-Type', T[f.split('.').pop()] || 'text/plain'); r.end(fs.readFileSync(f));
}).listen(8200);
