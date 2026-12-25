import crypto from 'node:crypto';
import { promisify } from 'node:util';
import MENU from './menu.js';

const scrypt = promisify(crypto.scrypt), sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const id = () => crypto.randomBytes(9).toString('base64url');
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const DAYS = 30, TRIES = 8, ANYWHERE = 100, LOCK_MIN = 15, PAGE = 1000;
class Stop extends Error { constructor(status, error, more) { super(error); this.status = status; this.body = { error, ...more }; } }

export const SCHEMA = `
create table if not exists staff(id text primary key, email text unique not null, name text not null, role text not null check(role in ('superadmin','manager')), pass text not null, active boolean not null default true, created_at timestamptz not null default now());
alter table staff add column if not exists title text not null default '';
alter table staff add column if not exists joined text not null default '';
alter table staff add column if not exists leaving timestamptz;
alter table staff add column if not exists deleted boolean not null default false;
create table if not exists sessions(token text primary key, staff_id text not null references staff(id) on delete cascade, expires_at timestamptz not null);
create table if not exists tries(key text primary key, n int not null, since timestamptz not null default now());
create table if not exists docs(path text primary key, data jsonb, rev bigint not null, gone boolean not null default false);
create index if not exists docs_rev on docs(rev);
create index if not exists docs_orders_at on docs((data->>'at'),path) where path like 'orders/%';
create index if not exists docs_orders_bill on docs((data->>'bill')) where path like 'orders/%';
create table if not exists photos(expense text not null, n int not null, data bytea not null, primary key(expense,n));
create table if not exists counters(k text primary key, v bigint not null);
insert into counters values('rev',0) on conflict do nothing;`;
let ready;
/* once: the owner stopped taking cash, so it leaves the payment choices. It can be added back in Settings */
async function noCash(q) {
  if (!(await q("insert into counters values('once:nocash',1) on conflict do nothing returning k")).length) return;
  const [c] = await q("select data from docs where path='config/store' and not gone"), t = c?.data.tenders; if (!Array.isArray(t) || !t.some(x => /^cash$/i.test(x))) return;
  const left = t.filter(x => !/^cash$/i.test(x)); await putDoc(q, 'config/store', { ...c.data, tenders: left.length ? left : ['UPI', 'Card'] });
}
/* once: extra shot and oat milk, one-way drinks, and two new drinks, on a menu that was already in use */
async function menu2(q) {
  if (!(await q("insert into counters values('once:menu2',1) on conflict do nothing returning k")).length) return;
  const have = await q("select path,data from docs where path like 'products/%' and not gone"); if (!have.length) return;
  for (const p of MENU) {
    const same = have.filter(r => r.data.name.trim().toLowerCase() === p.name.toLowerCase());
    for (const r of same) await putDoc(q, r.path, { ...r.data, shot: p.shot, oat: p.oat, ...(['Cappuccino', 'Vietnamese Coffee'].includes(p.name) && { temp: p.temp, coldPrice: null }) });
    if (!same.length && ['Shakelatto', 'Citrus Black'].includes(p.name)) await putDoc(q, 'products/new-' + p.name.toLowerCase().replace(' ', '-'), p);
  }
  for (const r of have) if (!MENU.some(p => p.name.toLowerCase() === r.data.name.trim().toLowerCase())) await putDoc(q, r.path, { ...r.data, shot: true, oat: false });
}
const setup = pool => ready ||= tx(pool, async q => { await q('select pg_advisory_xact_lock(4711)'); await q(SCHEMA); await noCash(q); await menu2(q); }).catch(e => { ready = null; throw e; });

async function tx(pool, fn) {
  const c = await pool.connect();
  try { await c.query('begin'); const out = await fn((t, v) => c.query(t, v).then(r => r.rows)); await c.query('commit'); return out; }
  catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
/* one counter row, so writes line up and no device can miss one while syncing */
const nextRev = async q => (await q("update counters set v=v+1 where k='rev' returning v"))[0].v;
const putDoc = async (q, path, data) => q('insert into docs(path,data,rev) values($1,$2,$3) on conflict(path) do update set data=$2,rev=$3,gone=false', [path, JSON.stringify(data), await nextRev(q)]);

async function hash(pw) { const salt = crypto.randomBytes(16); return salt.toString('hex') + ':' + (await scrypt(pw, salt, 32)).toString('hex'); }
async function matches(pw, stored) { const [s, h] = stored.split(':'); return crypto.timingSafeEqual(await scrypt(pw, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')); }
const DUMMY = '00'.repeat(16) + ':' + '00'.repeat(32);
const goodPass = p => { if (typeof p !== 'string' || p.length < 10 || p.length > 200) throw new Stop(400, 'password_short'); return p; };
const cleanEmail = e => { e = String(e || '').trim().toLowerCase(); if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e) || e.length > 200) throw new Stop(400, 'bad_email'); return e; };
const cleanName = n => { n = String(n || '').trim().slice(0, 60); if (!n) throw new Stop(400, 'bad_name'); return n; };

/* counts each attempt before the password is checked, so parallel guesses are counted too */
async function attempt(pool, keys) {
  for (const [k, limit] of keys) {
    const [r] = (await pool.query(`insert into tries(key,n) values($1,1) on conflict(key) do update set
      n = case when tries.since < now() - interval '${LOCK_MIN} minutes' then 1 else tries.n+1 end,
      since = case when tries.since < now() - interval '${LOCK_MIN} minutes' then now() else tries.since end returning n`, [k])).rows;
    if (r.n > limit) throw new Stop(429, 'locked');
  }
}
const cookie = (ctx, v, age) => `${ctx.secure ? '__Host-' : ''}archive=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${ctx.secure ? '; Secure' : ''}`;
const token = ctx => (ctx.cookie.match(/(?:^|;\s*)(?:__Host-)?archive=([\w-]+)/) || [])[1];
async function start(q, ctx, staffId) {
  const t = crypto.randomBytes(32).toString('base64url');
  await q('delete from sessions where expires_at<now()');
  await q(`insert into sessions values($1,$2,now()+interval '${DAYS} days')`, [sha(t), staffId]);
  return cookie(ctx, t, DAYS * 86400);
}
const pub = s => ({ id: s.id, name: s.name, email: s.email, role: s.role, title: s.title, joined: s.joined, leaving: s.leaving || undefined });
const cleanJoined = v => { v = String(v || '').trim(); if (v && (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)) || v > new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10))) throw new Stop(400, 'bad_date'); return v; };

/* sold on a delivery app: the app collects the money and the GST, so none is added here */
const APPS = ['Swiggy', 'Zomato'];
const DEFAULTS = { gstRate: 5, gstInclusive: false, prefix: 'ARC', debitPct: 0.4, creditPct: 3, cardBy: 'customer', maxDisc: 15, shotPrice: 60, oatPrice: 80, packHot: 12, packCold: 14, tables: 16 };
/* card charge: a percentage of the drinks after discount and before GST, added to the bill unless the owner sets the shop to pay it */
const CARDS = { 'Debit card': 'debitPct', 'Credit card': 'creditPct' };
const COLD_ONLY = p => p.temp === 'cold', KEEP = /^(products|parked|materials|purchases|orders|config|emp|adv|pay)\/[\w.-]{1,80}$/;
/* payroll: only the Superadmin can read or write it */
const PRIVATE = ['emp', 'adv', 'pay', 'leave'];

/* Bills taken without internet. Each device has its own letters, so its numbers (A001, A002) can never be another device's.
   The customer has already paid and left with the bill, so it is kept as printed. Anything that no longer matches the menu or the owner's settings is marked for the owner to check. */
const letters = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const lettersNo = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function readOffline(x) {
  const m = /^[A-Za-z0-9]{0,20}(?:-\d{6}|\d{8})-([A-Z]{1,3})(\d{2,6})$/.exec(typeof x?.bill === 'string' ? x.bill : ''), t = Date.parse(x?.at), pct = (v, max) => { if (typeof v !== 'number' || !(v >= 0 && v <= max)) throw new Stop(400, 'bad_order'); return v; };
  if (!m || Number.isNaN(t) || t < Date.now() - 60 * 864e5) throw new Stop(400, 'bad_order');
  return { bill: x.bill, code: m[1], no: m[1] + m[2], at: new Date(Math.min(t, Date.now())), made: !!x.made, by: String(x.by || ''), cfg: { gstRate: pct(x.gstRate, 50), gstInclusive: !!x.gstInclusive, debitPct: pct(x.debitPct, 10), creditPct: pct(x.creditPct, 10), cardBy: x.cardBy === 'shop' ? 'shop' : 'customer' } };
}

/* a manager can edit or cancel a bill for this long after it was made. Later than that, only the Superadmin can */
const EDIT_MIN = 15;
const late = (me, o) => me.role !== 'superadmin' && !(Date.now() - Date.parse(o.at) <= EDIT_MIN * 60000);
const goodOrder = o => { const items = Array.isArray(o?.items) ? o.items : []; if (!items.length || items.length > 100 || items.some(i => !i || typeof i !== 'object') || (!APPS.includes(o.type) && !String(o.tender || '').trim())) throw new Stop(400, 'bad_order'); return items; };
const isCold = n => String(n || '').split(', ').includes('Cold');
/* extras are named in the drink's note. Each is charged only on drinks the owner allows it on */
const XTRA = { 'Extra shot': ['shot', 'shotPrice'], 'Oat milk': ['oat', 'oatPrice'] };
const wants = n => Object.keys(XTRA).filter(x => String(n || '').split(', ').includes(x));
const extras = (p, n, cfg) => wants(n).filter(x => p[XTRA[x][0]] === true).map(x => [x, Number(cfg[XTRA[x][1]]) || 0]);
const takeaway = t => /^take\s*-?\s*away$/i.test(String(t || '').trim());

/* what a bill comes to. With old, the bill is being edited: lines already on it keep the price they were sold at, and it keeps its own GST */
async function price(q, me, o, cfg, { off, check, old } = {}) {
  const items = goodOrder(o), app = APPS.includes(o.type), up = app ? 1 + (Number(cfg.onlineUp) || 0) / 100 : 1, ref = app ? String(o.ref || '').trim().toUpperCase().slice(0, 40) : '';
  if (app && !/^[A-Z0-9][A-Z0-9-]{2,}$/.test(ref)) throw new Stop(400, 'need_ref');
  const rows = await q("select path,data from docs where path = any($1) and not gone", [items.map(i => 'products/' + i.pid)]), menu = Object.fromEntries(rows.map(r => [r.path.slice(9), r.data]));
  const base = [], lines = items.map(i => {
    const p = Object.hasOwn(menu, i.pid) ? menu[i.pid] : null, qty = Number(i.qty), note = String(i.note || '').slice(0, 200), bean = String(i.bean || '').trim().slice(0, 60);
    const was = old?.items.find(l => l.pid === i.pid && l.name === i.name && l.rate === Number(i.rate) && isCold(l.note) === isCold(note) && wants(l.note).join() === wants(note).join());
    if (!off && !was && (!p || p.active === false)) throw new Stop(409, 'not_on_menu', { name: String(i.name || 'A drink').slice(0, 80) });
    if (!Number.isInteger(qty) || qty < 1 || qty > 200) throw new Stop(400, 'bad_order');
    if (was) { base.push(was.rate); return { pid: was.pid, name: was.name, qty, rate: was.rate, note, bean: was.bean || '', ...(was.adds && { adds: was.adds }) }; }
    if (off && !p) { const rate = r2(Number(i.rate)); if (!(rate >= 0 && rate < 100000)) throw new Stop(400, 'bad_order'); check.add('menu'); base.push(rate); return { pid: String(i.pid).slice(0, 80), name: String(i.name || 'A drink').slice(0, 160), qty, rate, note, bean }; }
    const adds = extras(p, note, cfg), more = adds.reduce((s, x) => s + x[1], 0); let rate = p.price, name = p.name;
    if (rate === null || rate === undefined || rate === '') { rate = r2(Number(i.rate)); if (!bean || !(rate > more && rate < 100000)) throw new Stop(400, 'bad_order'); name = `${p.name}: ${bean}`; }
    else rate = r2(Number(p.coldPrice != null && p.temp !== 'hot' && !COLD_ONLY(p) && isCold(note) ? p.coldPrice : rate) + more);
    if (off && r2(Number(i.rate)) !== Number(rate)) { rate = r2(Number(i.rate)); if (!(rate >= 0 && rate < 100000)) throw new Stop(400, 'bad_order'); check.add('price'); }
    base.push(Number(rate));
    return { pid: String(i.pid), name, qty, rate: app ? Math.round(rate * up) : Number(rate), note, bean, ...(adds.length && !app && { adds }) };
  });
  const sub = r2(lines.reduce((s, i) => s + i.qty * i.rate, 0)), dp = typeof o.discPct === 'number' && o.discPct > 0 && o.discPct <= 100 && !(old && old.discPct === o.discPct && old.subtotal === sub && old.discount === Number(o.discount)) ? o.discPct : null, disc = dp ? r2(sub * dp / 100) : r2(Math.min(Math.max(Number(o.discount) || 0, 0), sub)), net = r2(sub - disc), pct = app ? 0 : Number(cfg.gstRate) || 0, g = pct / 100;
  /* takeaway packing, for each hot and each cold drink. It is a flat amount: no GST, discount or card charge applies to it. A copy of the app from before packing sends none */
  const cups = [0, 0]; if (takeaway(o.type) && typeof o.pack === 'number' && !(old && old.pack === undefined && takeaway(old.type))) for (const l of lines) cups[isCold(l.note) || (Object.hasOwn(menu, l.pid) && COLD_ONLY(menu[l.pid])) ? 1 : 0] += l.qty;
  const pack = r2(cups[0] * (Number(cfg.packHot) || 0) + cups[1] * (Number(cfg.packCold) || 0));
  const tax = cfg.gstInclusive ? (g ? r2(net - net / (1 + g)) : 0) : r2(net * g), gross = r2(net + pack + (cfg.gstInclusive ? 0 : tax)), same = old && old.tender === o.tender && old.cardPct !== undefined;
  const card = !app && Object.hasOwn(CARDS, o.tender), cardPct = card ? (same ? old.cardPct : Number(cfg[CARDS[o.tender]]) || 0) : 0, onBill = card && (same ? !!old.cardOnBill : cfg.cardBy !== 'shop'), fee = r2((cfg.gstInclusive ? net - tax : net) * cardPct / 100), extra = onBill ? fee : 0, total = Math.round(gross + extra);
  /* a manager can only discount up to the owner's limit. A bigger discount the owner already gave on this bill can stay, but not grow */
  const over = me.role !== 'superadmin' && disc > r2(sub * (Number(cfg.maxDisc) || 0) / 100) && !(old?.subtotal && disc <= old.discount / old.subtotal * sub + sub * .0001 + .01); if (over && off) check.add('discount');
  else if (over) throw new Stop(403, 'disc_limit', { max: Number(cfg.maxDisc) || 0 });
  if (off && total !== Number(o.total)) check.add('total');
  else if (total !== Number(o.total)) throw new Stop(409, 'price_changed', { rates: base });
  if (!off && !app && o.tender === 'Cash' && Number(o.cashReceived) > 0 && Number(o.cashReceived) < total) throw new Stop(400, 'cash_short');
  const cash = !app && o.tender === 'Cash' && Number(o.cashReceived) > 0 ? r2(Number(o.cashReceived)) : null, txt = (v, l) => String(v || '').trim().slice(0, l);
  return { app, ref, total, fields: { type: txt(o.type, 30), tender: app ? o.type : txt(o.tender, 30), ...(app && { ref }), customer: { name: txt(o.customer?.name, 60), phone: txt(o.customer?.phone, 20) }, items: lines, subtotal: sub, discount: disc, ...(disc && typeof o.discPct === 'number' && Math.abs(r2(sub * o.discPct / 100) - disc) < .005 && { discPct: o.discPct }), ...(pack && { pack, cups }), tax, gstRate: pct, gstInclusive: !app && !!cfg.gstInclusive,
    roundOff: r2(total - gross - extra), total, ...(card && { cardPct, cardFee: fee, cardOnBill: onBill }), cashReceived: cash, change: cash > total ? r2(cash - total) : 0 } };
}
const refTaken = async (q, day, type, ref, path) => { if ((await q("select 1 from docs where path like 'orders/%' and path<>$4 and data->>'day'=$1 and data->>'type'=$2 and data->>'ref'=$3 and data->>'status'<>'cancelled'", [day, type, ref, path])).length) throw new Stop(409, 'ref_used'); };

/* the same bill number and time, with new contents. What it said before stays on the bill, with who changed it and when */
async function edit(pool, me, b) {
  const o = b.order || {}, path = 'orders/' + b.id; if (!/^orders\/[\w-]{8,60}$/.test(path)) throw new Stop(400, 'bad_order'); goodOrder(o);
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    const [r] = await q('select data from docs where path=$1 and not gone', [path]); if (!r) throw new Stop(404, 'no_bill');
    const old = r.data, edits = old.edits || [];
    if (late(me, old)) throw new Stop(403, 'edit_late');
    if (old.status === 'cancelled' || edits.length !== Number(b.edits) || edits.length >= 50) throw new Stop(409, 'bill_changed');
    if (APPS.includes(o.type) !== APPS.includes(old.type)) throw new Stop(400, 'bad_order');
    const [c] = await q("select data from docs where path='config/store' and not gone"), cfg = { ...DEFAULTS, ...(c?.data || {}), gstRate: old.gstRate, gstInclusive: old.gstInclusive };
    const { app, ref, fields } = await price(q, me, o, cfg, { old });
    if (app && (ref !== old.ref || fields.type !== old.type)) await refTaken(q, old.day, fields.type, ref, path);
    const KEYS = ['type', 'tender', 'ref', 'customer', 'items', 'subtotal', 'discount', 'discPct', 'pack', 'cups', 'tax', 'roundOff', 'total', 'cardPct', 'cardFee', 'cardOnBill', 'cashReceived', 'change'], before = Object.fromEntries(KEYS.filter(k => old[k] !== undefined).map(k => [k, old[k]]));
    const face = d => JSON.stringify([d.type, d.tender, d.ref || '', d.customer?.name || '', d.customer?.phone || '', d.items.map(i => [i.pid, i.name, i.qty, i.rate, i.note || '']), d.discount, d.total]);
    if (face(old) === face(fields)) return old;
    const count = l => l.reduce((m, i) => { const k = JSON.stringify([i.pid, i.name, i.note || '']); m[k] = (m[k] || 0) + i.qty; return m; }, {}), had = count(old.items), more = Object.entries(count(fields.items)).some(([k, n]) => n > (had[k] || 0));
    const rest = { ...old }; for (const k of KEYS) delete rest[k]; if (me.role === 'superadmin') delete rest.check;
    const next = { ...rest, ...fields, made: !!old.made && !more, edits: [...edits, { at: new Date().toISOString(), by: me.id, before }] };
    await putDoc(q, path, next); return next;
  });
}

/* the server works out every price, tax and bill number itself */
async function charge(pool, me, b) {
  const off = b.offline ? readOffline(b.offline) : null, check = new Set();
  const o = b.order || {}, path = 'orders/' + b.id;
  if (!/^orders\/[\w-]{8,60}$/.test(path)) throw new Stop(400, 'bad_order'); goodOrder(o);
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    const [seen] = await q('select data from docs where path=$1', [path]);
    if (seen) { // it did reach us before the internet dropped: keep that one, and note the number the customer holds
      if (!off || seen.data.bill === off.bill || seen.data.printedAs) return seen.data;
      const next = { ...seen.data, printedAs: off.bill, made: seen.data.made || off.made }; await putDoc(q, path, next); return next;
    }
    const [c] = await q("select data from docs where path='config/store' and not gone"), cfg = { ...DEFAULTS, ...(c?.data || {}) };
    if (off) {
      if (APPS.includes(o.type)) throw new Stop(400, 'bad_order');
      const [d] = await q("select v from counters where k='device'"); if (lettersNo(off.code) > Number(d?.v || 0)) throw new Stop(400, 'bad_order');
      if ((await q("select 1 from docs where path like 'orders/%' and data->>'bill'=$1", [off.bill])).length) throw new Stop(409, 'bill_used');
      for (const k of Object.keys(off.cfg)) if (off.cfg[k] !== (k === 'cardBy' ? (cfg[k] === 'shop' ? 'shop' : 'customer') : k === 'gstInclusive' ? !!cfg[k] : Number(cfg[k]) || 0)) check.add(k === 'gstRate' || k === 'gstInclusive' ? 'GST' : 'card charge');
      Object.assign(cfg, off.cfg);
    }
    const { app, ref, fields } = await price(q, me, o, cfg, { off, check });
    const now = off ? off.at : new Date(), day = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
    if (app) await refTaken(q, day, fields.type, ref, path);
    /* paying closes the table, in the same step. If another device changed or paid it meanwhile, nothing is billed */
    const spot = /^[\w-]{1,60}$/.test(o.tab || '') ? 'parked/' + o.tab : null, table = /^table-([1-9]\d?)$/.exec(o.tab || '');
    if (spot) { let same = true; try { await openBill(q, spot, o.base); } catch (e) { if (!off) throw e; same = false; } if (same) { const r = await nextRev(q); await q('update docs set gone=true,data=null,rev=$2 where path=$1', [spot, r]); } }
    const [n] = off ? [{ v: 0 }] : await q('insert into counters values($1,1) on conflict(k) do update set v=counters.v+1 returning v', ['bill:' + day]);
    const [taker] = off ? await q('select id from staff where id=$1', [off.by]) : [];
    const no = off ? off.no : Number(n.v);
    /* the date is DDMMYYYY. ARC25122026-0001 is 16 characters, the most a GST invoice number can have */
    const order = { bill: off ? off.bill : `${String(cfg.prefix || 'ARC').replace(/[^A-Za-z0-9]/g, '')}${day.split('-').reverse().join('')}-${String(no).padStart(4, '0')}`, no, at: now.toISOString(), day, ...fields,
      ...(table && { table: Number(table[1]) }), deposit: 0, made: !!off?.made || o.kitchen === true, by: taker?.id || me.id, status: 'paid', ...(off && { offline: true, savedAt: new Date().toISOString(), ...(taker && taker.id !== me.id && { savedBy: me.id }), ...(check.size && { check: [...check] }) }) };
    await putDoc(q, path, order); return order;
  });
}

/* people paid, advances given and salaries paid. Money entries are never rewritten or deleted, only cancelled once */
async function payroll(pool, me, kind, path, d) {
  const txt = (v, l) => String(v || '').trim().slice(0, l), num = v => r2(Number(v) || 0), now = new Date(), today = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const isDay = v => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && v <= today, bad = () => { throw new Stop(400, 'bad_data'); };
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    const [old] = await q('select data from docs where path=$1 and not gone', [path]);
    const live = async (k, emp) => (await q("select data from docs where path like $1 and not gone and data->>'emp'=$2 and data->>'status'<>'cancelled'", [k + '/%', emp])).map(x => x.data);
    const owed = async emp => r2((await live('adv', emp)).reduce((a, x) => a + x.amount, 0) - (await live('pay', emp)).reduce((a, x) => a + x.advance, 0));
    let next;
    if (kind === 'emp') {
      const salary = num(d.salary), joined = txt(d.joined, 10);
      if (!txt(d.name, 60) || !(salary > 0 && salary < 1e7) || (joined && !isDay(joined))) bad();
      next = { name: txt(d.name, 60), title: txt(d.title, 60), phone: txt(d.phone, 20), joined, salary, active: d.active !== false };
    } else if (old) {
      if (d.status !== 'cancelled' || old.data.status === 'cancelled') return old.data;
      if (kind === 'adv' && await owed(old.data.emp) < old.data.amount) throw new Stop(409, 'adv_used');
      next = { ...old.data, status: 'cancelled', cancelledAt: now.toISOString(), cancelledBy: me.id };
    } else {
      const emp = txt(d.emp, 80), [e] = await q('select data from docs where path=$1 and not gone', ['emp/' + emp]), day = txt(d.day, 10), method = txt(d.method, 30);
      if (!e || !isDay(day)) bad();
      if (kind === 'adv') { const amount = num(d.amount); if (!(amount > 0 && amount < 1e7)) bad(); next = { emp, name: e.data.name, amount, day, method, note: txt(d.note, 120) }; }
      else {
        const month = txt(d.month, 7), unpaid = Number(d.unpaid) || 0, bonus = num(d.bonus), deduct = num(d.deduct), advance = num(d.advance), salary = e.data.salary;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7)) bad();
        const days = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();
        if (unpaid < 0 || unpaid > days || unpaid * 2 % 1 || [bonus, deduct, advance].some(x => x < 0 || x >= 1e7)) bad();
        if ((await live('pay', emp)).some(x => x.month === month)) throw new Stop(409, 'pay_done');
        if (advance > await owed(emp)) throw new Stop(409, 'adv_over');
        const cut = Math.round(salary / days * unpaid), net = r2(salary - cut + bonus - deduct - advance);
        if (net < 0) throw new Stop(400, 'net_low'); if (net !== Number(d.net)) throw new Stop(409, 'pay_changed');
        next = { emp, name: e.data.name, title: e.data.title, month, days, salary, unpaid, cut, bonus, deduct, advance, net, day, method, note: txt(d.note, 120) };
      }
      Object.assign(next, { at: now.toISOString(), by: me.id, status: 'ok' });
    }
    await putDoc(q, path, next); return next;
  });
}

/* stock, purchases and parked bills are rebuilt field by field, so nothing unexpected is ever kept or shown on another screen */
const text = (v, l) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().slice(0, l);
const amount = (v, max = 1e8) => { const n = v === null || v === undefined || v === '' ? 0 : Number(v); if (typeof v === 'object' && v !== null || !(n >= 0 && n < max)) throw new Stop(400, 'bad_data'); return Math.round(n * 1000) / 1000; };
const stamp = v => { if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) || Number.isNaN(Date.parse(v))) throw new Stop(400, 'bad_data'); return v; };
const list = v => { if (!Array.isArray(v) || !v.length || v.length > 200 || v.some(i => !i || typeof i !== 'object')) throw new Stop(400, 'bad_data'); return v; };
const need = v => { if (!v) throw new Stop(400, 'bad_data'); return v; };
const CLEAN = {
  products: d => ({ name: need(text(d.name, 80)), category: text(d.category, 60) || 'General', price: d.price ?? null, desc: text(d.desc, 300), active: d.active !== false, order: Number.isFinite(d.order) ? d.order : 999, temp: ['hot', 'cold', 'both'].includes(d.temp) ? d.temp : undefined, coldPrice: d.coldPrice ?? null, veg: typeof d.veg === 'boolean' ? d.veg : undefined, shot: typeof d.shot === 'boolean' ? d.shot : undefined, oat: typeof d.oat === 'boolean' ? d.oat : undefined }),
  materials: d => ({ name: need(text(d.name, 120)), category: text(d.category, 60) || 'General', unit: text(d.unit, 20), onHand: Number.isFinite(d.onHand) && Math.abs(d.onHand) < 1e8 ? d.onHand : amount(d.onHand), reorder: amount(d.reorder), cost: amount(d.cost), lastCount: d.lastCount ? stamp(d.lastCount) : undefined }),
  purchases: d => { const total = amount(d.total), paid = amount(d.paid); if (paid > total + .01 || !/^\d{4}-\d\d-\d\d$/.test(d.day)) throw new Stop(400, 'bad_data');
    return { vendor: need(text(d.vendor, 120)), ref: text(d.ref, 80), at: stamp(d.at), day: d.day, items: list(d.items).map(i => ({ name: need(text(i.name, 120)), qty: amount(i.qty), rate: amount(i.rate), unit: text(i.unit, 20) })), total, paid, status: d.status === 'received' ? 'received' : 'ordered', receivedAt: d.receivedAt ? stamp(d.receivedAt) : undefined, by: text(d.by, 80) || null }; },
  parked: d => ({ at: stamp(d.at), label: text(d.label, 80) || 'Bill', items: list(d.items).map(i => ({ pid: text(i.pid, 80), name: text(i.name, 160), rate: amount(i.rate), qty: Math.max(1, Math.round(amount(i.qty, 201))), note: text(i.note, 200), bean: text(i.bean, 60) })),
    cust: { name: text(d.cust?.name, 60), phone: text(d.cust?.phone, 20) }, otype: text(d.otype, 30), ref: text(d.ref, 40), disc: text(d.disc, 12), dep: '', seats: [], total: amount(d.total),
    sent: Array.isArray(d.sent) ? d.sent.slice(0, 200).map(i => ({ pid: text(i?.pid, 80), name: text(i?.name, 160), note: text(i?.note, 200), qty: Math.round(amount(i?.qty, 100000)) })).filter(i => i.qty > 0) : undefined, ver: text(d.ver, 40) || undefined })
};
/* an open bill carries a version, new each time it is saved. A device that did not see the newest one is told, so it can never overwrite or bill twice what another device did */
const openBill = async (q, path, base) => { const [r] = await q('select data from docs where path=$1 and not gone', [path]); if ((r?.data.ver || '') !== String(base || '')) throw new Stop(409, 'table_changed'); return r?.data; };

async function put(pool, me, b) {
  const { path, data } = b;
  if (!KEEP.test(path) || !data || typeof data !== 'object' || Array.isArray(data) || JSON.stringify(data).length > 60000) throw new Stop(400, 'bad_data');
  const kind = path.split('/')[0];
  if (kind === 'config' && (me.role !== 'superadmin' || path !== 'config/store')) throw new Stop(403, 'superadmin_only');
  if (kind === 'config' && !(Number(data.gstRate) >= 0 && Number(data.gstRate) <= 50 && (data.onlineUp === undefined || (Number(data.onlineUp) >= 0 && Number(data.onlineUp) <= 100)))) throw new Stop(400, 'bad_data');
  if (kind === 'config' && ['orderTypes', 'tenders'].some(k => data[k] !== undefined && !(Array.isArray(data[k]) && data[k].length && data[k].length <= 20 && data[k].every(x => typeof x === 'string')))) throw new Stop(400, 'bad_data');
  if (kind === 'config' && data.maxDisc !== undefined && !(typeof data.maxDisc === 'number' && data.maxDisc >= 0 && data.maxDisc <= 100)) throw new Stop(400, 'bad_data');
  if (kind === 'config' && (!['debitPct', 'creditPct'].every(k => data[k] === undefined || (typeof data[k] === 'number' && data[k] >= 0 && data[k] <= 10)) || ![undefined, 'shop', 'customer'].includes(data.cardBy))) throw new Stop(400, 'bad_data');
  if (kind === 'config' && data.tables !== undefined && !(Number.isInteger(data.tables) && data.tables >= 0 && data.tables <= 60)) throw new Stop(400, 'bad_data');
  if (kind === 'config' && ['shotPrice', 'oatPrice', 'packHot', 'packCold'].some(k => data[k] !== undefined && !(typeof data[k] === 'number' && data[k] >= 0 && data[k] <= 10000))) throw new Stop(400, 'bad_data');
  if (PRIVATE.includes(kind)) { if (me.role !== 'superadmin') throw new Stop(403, 'superadmin_only'); return payroll(pool, me, kind, path, data); }
  const money = v => v === null || v === undefined || (typeof v === 'number' && v >= 0 && v < 1e6);
  if (kind === 'products' && (typeof data.name !== 'string' || !data.name.trim() || !money(data.price) || !money(data.coldPrice))) throw new Stop(400, 'bad_data');
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    let next = CLEAN[kind] ? CLEAN[kind](data) : data;
    if (kind === 'parked') {
      const [r] = await q('select data from docs where path=$1 and not gone', [path]), n = /^parked\/table-([1-9]\d?)$/.exec(path);
      if (next.ver && r?.data.ver === next.ver) return r.data; // it did reach us the first time
      if (next.ver) await openBill(q, path, data.base); else next.ver = id(); // a copy of the app from before tables sends no version
      next = { ...next, sent: next.sent || r?.data.sent || [], ...(n && { table: Number(n[1]) }) };
    }
    if (kind === 'products' && me.role !== 'superadmin') { // a manager can only hide a drink that ran out, or show it again
      const [r] = await q('select data from docs where path=$1 and not gone', [path]); if (!r) throw new Stop(403, 'menu_owner');
      next = { ...r.data, active: data.active !== false };
    }
    if (kind === 'products' && me.role === 'superadmin' && (next.shot === undefined || next.oat === undefined)) { // a copy of the app from before extras does not know about them
      const [r] = await q('select data from docs where path=$1 and not gone', [path]); next = { ...next, shot: next.shot ?? r?.data.shot, oat: next.oat ?? r?.data.oat };
    }
    if (kind === 'orders') { // saving a bill here only marks it made, or cancels it once. Changing what is on it goes through edit()
      const [r] = await q('select data from docs where path=$1 and not gone', [path]); if (!r) throw new Stop(404, 'no_bill');
      next = { ...r.data, made: !!data.made };
      if (data.status === 'cancelled' && r.data.status !== 'cancelled' && late(me, r.data)) throw new Stop(403, 'old_bill');
      if (data.status === 'cancelled' && r.data.status !== 'cancelled') Object.assign(next, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: me.id });
    }
    await putDoc(q, path, next); return next;
  });
}

/* what a manager spent, with up to two photos. It waits until the Superadmin approves or rejects it. Nothing in it can be changed after it is saved */
const PHOTO_MAX = 450000;
async function expense(pool, me, b) {
  const path = 'expense/' + b.id, day = String(b.day || ''), today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), sum = r2(Number(b.amount)), what = text(b.what, 120);
  if (!/^expense\/[\w-]{8,60}$/.test(path) || !(sum > 0 && sum < 1e6) || !what || !/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day)) || day > today) throw new Stop(400, 'bad_data');
  const pics = (Array.isArray(b.photos) ? b.photos : []).map(x => { const d = typeof x === 'string' && x.length <= PHOTO_MAX * 4 / 3 + 4 ? Buffer.from(x, 'base64') : null; if (!d || d.length < 100 || d[0] !== 0xff || d[1] !== 0xd8 || d[2] !== 0xff) throw new Stop(400, 'bad_photo'); return d; });
  if (pics.length > 2) throw new Stop(400, 'bad_photo');
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    const [seen] = await q('select data from docs where path=$1', [path]); if (seen) return seen.data;
    const at = new Date().toISOString(), own = me.role === 'superadmin';
    for (const [n, d] of pics.entries()) await q('insert into photos values($1,$2,$3)', [String(b.id), n, d]);
    const next = { amount: sum, day, what, category: text(b.category, 40) || 'Other', paidTo: text(b.paidTo, 80), photos: pics.length, at, by: me.id, status: own ? 'approved' : 'waiting', ...(own && { decidedAt: at, decidedBy: me.id }) };
    await putDoc(q, path, next); return next;
  });
}
/* the Superadmin approves or rejects, and can change that later. The manager who added it can take it back while it is waiting */
async function decide(pool, me, b) {
  const path = 'expense/' + b.id, own = me.role === 'superadmin'; if (!/^expense\/[\w-]{8,60}$/.test(path) || !['approved', 'rejected', 'cancelled'].includes(b.status)) throw new Stop(400, 'bad_data');
  if (!own && b.status !== 'cancelled') throw new Stop(403, 'superadmin_only');
  return tx(pool, async q => {
    await q("select v from counters where k='rev' for update");
    const [r] = await q('select data from docs where path=$1 and not gone', [path]); if (!r) throw new Stop(404, 'no_expense');
    if (b.status === 'cancelled' ? r.data.by !== me.id || r.data.status !== 'waiting' : r.data.status === 'cancelled') throw new Stop(409, 'exp_done');
    if (r.data.status === b.status) return r.data;
    const next = { ...r.data, status: b.status, decidedAt: new Date().toISOString(), decidedBy: me.id, reason: b.status === 'rejected' ? text(b.reason, 200) : '' };
    await putDoc(q, path, next); return next;
  });
}

async function staff(pool, me, b) {
  if (me.role !== 'superadmin') throw new Stop(403, 'superadmin_only');
  return tx(pool, async q => {
    await q('select pg_advisory_xact_lock(4712)');
    if (b.op === 'add') {
      const email = cleanEmail(b.email), pass = await hash(goodPass(b.password));
      const made = await q('insert into staff(id,email,name,role,pass,title,joined) values($1,$2,$3,$4,$5,$6,$7) on conflict(email) do nothing returning id', [id(), email, cleanName(b.name), b.role === 'superadmin' ? 'superadmin' : 'manager', pass, String(b.title || '').trim().slice(0, 60), cleanJoined(b.joined)]);
      if (!made.length) throw new Stop(409, 'email_used');
    } else if (b.op !== 'list') {
      const [s] = await q('select * from staff where id=$1', [String(b.id)]); if (!s || s.deleted) throw new Stop(404, 'no_staff');
      if (b.op === 'password') { if (s.id === me.id) throw new Stop(400, 'not_yourself'); await q('update staff set pass=$2 where id=$1', [s.id, await hash(goodPass(b.password))]); await q('delete from sessions where staff_id=$1 and token<>$2', [s.id, me.token]); await q("delete from tries where key=$1 or starts_with(key,$1||'|')", ['mail:' + s.email]); }
      else if (b.op === 'details') await q('update staff set name=$2,title=$3,joined=$4 where id=$1', [s.id, cleanName(b.name), String(b.title || '').trim().slice(0, 60), cleanJoined(b.joined)]);
      else {
        if (s.id === me.id) throw new Stop(400, 'not_yourself');
        if (b.op === 'delete') { // the sign-in and personal details go for good. Only the name stays, because the bills they made must keep it
          await q("update staff set email='deleted:'||id,pass='',title='',joined='',active=false,deleted=true,leaving=null where id=$1", [s.id]); await q('delete from sessions where staff_id=$1', [s.id]); await q("delete from tries where key=any($1) or starts_with(key,$2)", [['mail:' + s.email, 'self:' + s.id], 'mail:' + s.email + '|']);
          await q("update docs set gone=true,data=null,rev=$2 where path=$1 and not gone", ['leave/' + s.id, await nextRev(q)]);
        }
        else if (b.op === 'active') { await q('update staff set active=$2 where id=$1', [s.id, !!b.active]); if (!b.active) await q('delete from sessions where staff_id=$1', [s.id]); }
        else if (b.op === 'role') await q('update staff set role=$2 where id=$1', [s.id, b.role === 'superadmin' ? 'superadmin' : 'manager']);
        else throw new Stop(400, 'bad_request');
      }
    }
    return { staff: await q('select id,name,email,role,active,title,joined,leaving from staff where not deleted order by role desc, name') };
  });
}

export async function handle(pool, b, ctx) {
  try { return await route(pool, b, ctx); }
  catch (e) { if (e instanceof Stop) return { status: e.status, body: e.body, cookie: e.body.error === 'signed_out' && token(ctx) ? cookie(ctx, '', 0) : undefined }; throw e; }
}
async function route(pool, b, ctx) {
  if (!b || typeof b !== 'object') throw new Stop(400, 'bad_request');
  await setup(pool);
  const q = (t, v) => pool.query(t, v).then(r => r.rows), ipKey = ['ip:' + ctx.ip, 40];
  if (b.do === 'setup') {
    await attempt(pool, [ipKey, ['setup', 20]]);
    const want = ctx.env.SETUP_CODE_SHA256, email = cleanEmail(ctx.env.SUPERADMIN_EMAIL);
    if (!want || want.length !== 64 || !crypto.timingSafeEqual(Buffer.from(sha(String(b.code || '').trim().toUpperCase())), Buffer.from(want))) throw new Stop(403, 'bad_code');
    const pass = await hash(goodPass(b.password)), name = cleanName(b.name);
    const set = await tx(pool, async t => {
      await t('select pg_advisory_xact_lock(4712)');
      if ((await t('select 1 from staff limit 1')).length) throw new Stop(409, 'already_setup');
      const sid = id(); await t("insert into staff(id,email,name,role,pass) values($1,$2,$3,'superadmin',$4)", [sid, email, name, pass]);
      if (!(await t("select 1 from docs where path like 'products/%' limit 1")).length) for (const [i, p] of MENU.entries()) await putDoc(t, 'products/seed-' + String(i).padStart(2, '0'), p);
      return start(t, ctx, sid);
    });
    return { cookie: set, body: { ok: true } };
  }
  if (b.do === 'login') {
    const email = cleanEmail(b.email); await attempt(pool, [ipKey, [`mail:${email}|${ctx.ip}`, TRIES], ['mail:' + email, ANYWHERE]]);
    const [s] = await q('select * from staff where email=$1', [email]), ok = await matches(String(b.password || '').slice(0, 200), s?.pass || DUMMY);
    if (!s || !ok || !s.active) throw new Stop(401, 'wrong_login');
    await q(`delete from tries where key=any($1) or since<now()-interval '1 day'`, [[`mail:${email}|${ctx.ip}`, 'mail:' + email]]);
    return { cookie: await start(q, ctx, s.id), body: { ok: true } };
  }
  const t = token(ctx), [me] = t ? await q('select s.*, x.token from sessions x join staff s on s.id=x.staff_id where x.token=$1 and x.expires_at>now() and s.active', [sha(t)]) : [];
  if (b.do === 'who') return { body: me ? { me: pub(me) } : { me: null, setup: !(await q('select 1 from staff limit 1')).length } };
  if (!me) throw new Stop(401, 'signed_out');
  if (b.do === 'logout') { await q('delete from sessions where token=$1', [me.token]); return { cookie: cookie(ctx, '', 0), body: { ok: true } }; }
  if (b.do === 'password') {
    await attempt(pool, [['self:' + me.id, TRIES]]);
    if (!await matches(String(b.current || '').slice(0, 200), me.pass)) throw new Stop(403, 'wrong_current');
    await q('update staff set pass=$2 where id=$1', [me.id, await hash(goodPass(b.password))]); await q('delete from sessions where staff_id=$1 and token<>$2', [me.id, me.token]); await q('delete from tries where key=$1', ['self:' + me.id]);
    return { body: { ok: true } };
  }
  if (b.do === 'leave') { // someone asks for their own account to be deleted, or takes that back. The Superadmin sees it and deletes the account
    if (me.role === 'superadmin') throw new Stop(400, 'not_yourself');
    const at = b.on ? me.leaving || new Date() : null; await tx(pool, async t => { await t('update staff set leaving=$2 where id=$1', [me.id, at]);
      if (at) await putDoc(t, 'leave/' + me.id, { name: me.name, at: new Date(at).toISOString() }); else await t('update docs set gone=true,data=null,rev=$2 where path=$1 and not gone', ['leave/' + me.id, await nextRev(t)]); });
    return { body: { me: pub({ ...me, leaving: at }) } };
  }
  if (b.do === 'sync') {
    const since = Number(b.since) || 0, mine = me.role === 'superadmin' ? '' : ` and split_part(path,'/',1) not in ('${PRIVATE.join("','")}')`;
    const rows = since ? await q(`select path,data,gone,rev from docs where rev>$1${mine} order by rev limit 1500`, [since])
      : await q(`select path,data,gone,rev from docs where not gone and path not like 'orders/%'${mine} union all (select path,data,gone,rev from docs where path like 'orders/%' order by data->>'at' desc, path desc limit ${PAGE})`);
    const bills = since ? [] : rows.filter(r => r.path.startsWith('orders/')), last = bills.length === PAGE ? bills.reduce((a, r) => (r.data.at < a.data.at || (r.data.at === a.data.at && r.path < a.path) ? r : a)) : null;
    const rev = since && rows.length === 1500 ? rows.at(-1).rev : undefined;
    return { body: { me: pub(me), rev: Number(rev ?? Math.max(since, ...rows.map(r => Number(r.rev)), 0)), more: !!rev, ...(!since && { older: last && [last.data.at, last.path] }), docs: rows.filter(r => !r.gone).map(r => [r.path, r.data]), gone: rows.filter(r => r.gone).map(r => r.path),
      people: Object.fromEntries((await q('select id,name from staff')).map(p => [p.id, p.name])) } };
  }
  if (b.do === 'older') { // bills before the ones a device already has, a page at a time
    const [at, path] = Array.isArray(b.before) ? b.before.map(String) : []; if (!at || !path) throw new Stop(400, 'bad_request');
    const rows = await q(`select path,data from docs where path like 'orders/%' and (data->>'at',path)<($1,$2) order by data->>'at' desc, path desc limit ${PAGE}`, [at, path]), l = rows.at(-1);
    return { body: { docs: rows.map(r => [r.path, r.data]), older: rows.length === PAGE ? [l.data.at, l.path] : null } };
  }
  if (b.do === 'device') return { body: { code: letters(Number((await q("insert into counters values('device',1) on conflict(k) do update set v=counters.v+1 returning v"))[0].v)) } };
  if (b.do === 'charge') return { body: { doc: await charge(pool, me, b) } };
  if (b.do === 'edit') return { body: { doc: await edit(pool, me, b) } };
  if (b.do === 'expense') return { body: { doc: await expense(pool, me, b) } };
  if (b.do === 'decide') return { body: { doc: await decide(pool, me, b) } };
  if (b.do === 'photos') return { body: { photos: (await q('select data from photos where expense=$1 order by n', [String(b.id)])).map(r => r.data.toString('base64')) } };
  if (b.do === 'put') return { body: { doc: await put(pool, me, b) } };
  if (b.do === 'del') {
    if (!/^(products|parked|materials)\/[\w.-]{1,80}$/.test(b.path)) throw new Stop(400, 'bad_data');
    if (b.path.startsWith('products/') && me.role !== 'superadmin') throw new Stop(403, 'menu_owner');
    await tx(pool, async t => { const r = await nextRev(t); if (b.path.startsWith('parked/') && b.base !== undefined && (await t('select 1 from docs where path=$1 and not gone', [b.path])).length) await openBill(t, b.path, b.base); await t('update docs set gone=true,data=null,rev=$2 where path=$1', [b.path, r]); }); return { body: { ok: true } };
  }
  if (b.do === 'staff') return { body: await staff(pool, me, b) };
  if (b.do === 'backup') {
    if (me.role !== 'superadmin') throw new Stop(403, 'superadmin_only');
    const rows = await q('select path,data from docs where not gone and path>$1 order by path limit 1000', [String(b.after || '')]);
    return { body: { docs: rows.map(r => [r.path, r.data]), next: rows.length === 1000 ? rows.at(-1).path : null } };
  }
  throw new Stop(400, 'bad_request');
}
