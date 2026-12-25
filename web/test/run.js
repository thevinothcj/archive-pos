/* npm test, with DATABASE_URL pointing at an EMPTY throwaway Postgres */
import crypto from 'node:crypto';
process.env.SETUP_CODE_SHA256 = crypto.createHash('sha256').update('TEST-CODE').digest('hex'); process.env.SUPERADMIN_EMAIL = 'owner@example.com';
const { server } = await import('./server.js'); const U = 'http://localhost:8200/api'; let bad = 0, n = 0;
const ok = (name, v) => { n++; if (!v) { bad++; console.log('FAIL', name); } };
const client = () => { let c = ''; return async (b, h = {}) => { const r = await fetch(U, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8200', Cookie: c, ...h }, body: JSON.stringify(b) }); const s = r.headers.get('set-cookie'); if (s) c = s.split(';')[0]; return { s: r.status, ...(await r.json()), raw: s }; }; };
const boss = client(), mgr = client(), out = client();
ok('fresh', (await boss({ do: 'who' })).setup === true);
ok('sync needs login', (await out({ do: 'sync' })).s === 401);
ok('other site blocked', (await out({ do: 'who' }, { Origin: 'https://evil.example' })).s === 403);
ok('wrong code', (await out({ do: 'setup', code: 'NOPE', name: 'x', password: 'longenough1' })).s === 403);
ok('short pass', (await boss({ do: 'setup', code: 'TEST-CODE', name: 'V', password: 'short' })).error === 'password_short');
const two = await Promise.all([boss({ do: 'setup', code: 'test-code', name: 'Vinoth', password: 'owner-pass-1' }), out({ do: 'setup', code: 'TEST-CODE', name: 'Thief', password: 'thief-pass-1' })]);
ok('only one owner', two.filter(x => x.s === 200).length === 1);
const B = two[0].s === 200 ? boss : out, O = client(), pw = two[0].s === 200 ? 'owner-pass-1' : 'thief-pass-1';
ok('cookie locked down', /HttpOnly/.test((two[0].raw || two[1].raw)) && /SameSite=Strict/.test(two[0].raw || two[1].raw));
let y = await B({ do: 'sync' }); ok('menu loaded', y.docs.filter(d => d[0].startsWith('products/')).length === 20); ok('role', y.me.role === 'superadmin' && y.me.email === 'owner@example.com');
ok('add manager', (await B({ do: 'staff', op: 'add', name: 'Meena', email: 'Meena@Example.com', role: 'manager', password: 'manager-pw-1' })).staff.length === 2);
ok('dup email', (await B({ do: 'staff', op: 'add', name: 'M', email: 'meena@example.com', password: 'manager-pw-1' })).error === 'email_used');
ok('wrong pw', (await mgr({ do: 'login', email: 'meena@example.com', password: 'nope' })).s === 401);
ok('manager in', (await mgr({ do: 'login', email: ' MEENA@example.com ', password: 'manager-pw-1' })).s === 200);
for (const [k, b] of Object.entries({ 'staff list': { do: 'staff', op: 'list' }, 'make self owner': { do: 'staff', op: 'role', id: 'x', role: 'superadmin' }, gst: { do: 'put', path: 'config/store', data: { gstRate: 0 } }, backup: { do: 'backup' } })) ok('manager blocked: ' + k, (await mgr(b)).s === 403);
const menu = Object.fromEntries(y.docs.filter(d => d[0].startsWith('products/')).map(([p, d]) => [d.name, { pid: p.slice(9), ...d }]));
const it = (nm, qty = 1, x = {}) => ({ pid: menu[nm].pid, name: nm, qty, rate: menu[nm].price, note: '', ...x });
const ord = (items, total, x = {}) => ({ items, total, discount: 0, tender: 'UPI', type: 'Dine-in', customer: { name: 'Asha' }, ...x });
let c = await mgr({ do: 'charge', id: 'bill-aaaaaaaa', order: ord([it('Latte', 2), it('Espresso')], 830) }); // 790 + 5% = 829.5
ok('bill', c.doc?.total === 830 && c.doc.tax === 39.5 && c.doc.no === 1 && /^ARC-\d{6}-0001$/.test(c.doc.bill));
ok('retry is same bill', (await mgr({ do: 'charge', id: 'bill-aaaaaaaa', order: ord([it('Latte', 2), it('Espresso')], 830) })).doc.bill === c.doc.bill);
ok('fake price refused', (await mgr({ do: 'charge', id: 'bill-bbbbbbbb', order: ord([it('Latte', 1, { rate: 1 })], 1) })).error === 'price_changed');
ok('bean', (await mgr({ do: 'charge', id: 'bill-cccccccc', order: ord([it('Bean of Choice', 1, { rate: 320, bean: 'Attikan' })], 336) })).doc.items[0].name === 'Bean of Choice: Attikan');
ok('bean needs price', (await mgr({ do: 'charge', id: 'bill-dddddddd', order: ord([it('Bean of Choice', 1, { rate: 0 })], 0) })).s === 400);
await B({ do: 'put', path: 'products/' + menu.Mocha.pid, data: { ...menu.Mocha, pid: undefined, coldPrice: 330 } });
ok('cold price', (await mgr({ do: 'charge', id: 'bill-eeeeeeee', order: ord([it('Mocha', 1, { note: 'Cold, No sugar' })], 347) })).doc.items[0].rate === 330);
ok('cash change', (await B({ do: 'charge', id: 'bill-ffffffff', order: ord([it('Espresso')], 158, { tender: 'Cash', cashReceived: 500, discount: 50 }) })).doc.change === 342);
const many = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? mgr : B)({ do: 'charge', id: 'rush-0000000' + i, order: ord([it('Espresso')], 210) })));
ok('rush: no shared bill numbers', new Set(many.map(m => m.doc?.no)).size === 12 && Math.max(...many.map(m => m.doc.no)) === 16);
const P = 'orders/bill-aaaaaaaa';
let e = await mgr({ do: 'put', path: P, data: { ...c.doc, total: 1, items: [], made: true } }); ok('bill cannot be edited', e.doc.total === 830 && e.doc.items.length === 2 && e.doc.made);
const pc = (id, data, who = mgr) => who({ do: 'put', path: 'petty/' + id, data }), D = '2026-01-05';
let z = await pc('petty-1', { type: 'out', amount: 120.5, day: D, what: 'Milk', category: 'Milk & groceries', by: 'someone', status: 'cancelled' }); ok('petty saved, stamped by server', z.doc?.amount === 120.5 && z.doc.status === 'ok' && z.doc.by !== 'someone');
z = await pc('petty-1', { type: 'out', amount: 1, day: D, what: 'x' }, B); ok('petty cannot be edited', z.doc.amount === 120.5);
ok('petty cannot be deleted', (await mgr({ do: 'del', path: 'petty/petty-1' })).s === 400); ok('petty cancel stays on record', (await pc('petty-1', { status: 'cancelled' })).doc.amount === 120.5);
for (const [k, d] of Object.entries({ negative: { amount: -5 }, zero: { amount: 0 }, future: { day: '2999-01-01' }, 'no reason': { what: ' ' }, type: { type: 'x' }, text: { amount: 'abc' } })) ok('petty refuses ' + k, (await pc('petty-bad', { type: 'out', amount: 5, day: D, what: 'a', ...d })).s === 400);
ok('petty needs login', (await client()({ do: 'put', path: 'petty/petty-9', data: { type: 'in', amount: 5, day: D } })).s === 401);
ok('bill cannot be deleted', (await mgr({ do: 'del', path: P })).s === 400);
ok('bill cannot be invented', (await mgr({ do: 'put', path: 'orders/zzzzzzzz', data: { total: 5 } })).s === 404);
e = await mgr({ do: 'put', path: P, data: { status: 'cancelled' } }); const e2 = await mgr({ do: 'put', path: P, data: { status: 'paid', made: true } }); ok('cancel sticks and is signed', e2.doc.status === 'cancelled' && e.doc.cancelledBy === c.doc.by);
const s2 = await B({ do: 'sync', since: y.rev }); ok('sync brings changes', s2.docs.some(d => d[0] === P && d[1].status === 'cancelled') && s2.docs.length === 18);
await mgr({ do: 'put', path: 'parked/x1', data: { at: '2026-01-05T05:00:00.000Z', label: 'Asha', items: [{ pid: 'p', name: 'Latte', rate: 295, qty: 1 }], total: 310 } }); await mgr({ do: 'del', path: 'parked/x1' }); ok('delete syncs', (await B({ do: 'sync', since: s2.rev })).gone.includes('parked/x1'));
ok('bad path', (await B({ do: 'put', path: 'staff/x', data: {} })).s === 400);
await B({ do: 'put', path: 'config/store', data: { gstRate: 0, prefix: 'AR' } }); ok('gst change caught', (await mgr({ do: 'charge', id: 'bill-gggggggg', order: ord([it('Espresso')], 210) })).error === 'price_changed');
/* card charges */
const NG = 'config/store'; await B({ do: 'put', path: NG, data: { gstRate: 5, prefix: 'AR' } });
const cd = async (id, total, tender, x = {}) => (await mgr({ do: 'charge', id: 'card-' + id, order: ord([it('Espresso')], total, { tender, ...x }) }));
let k = await cd('aaaaaaaa', 211, 'Debit card'); ok('debit 0.4% before GST, on the bill', k.doc?.total === 211 && k.doc.cardFee === .8 && k.doc.cardOnBill && k.doc.tax === 10 && k.doc.roundOff === .2);
k = await cd('bbbbbbbb', 216, 'Credit card', { cardFee: 0 }); ok('credit 3% before GST, on the bill', k.doc?.total === 216 && k.doc.cardFee === 6 && k.doc.roundOff === 0);
k = await cd('ffffffff', 184, 'Credit card', { discount: 30 }); ok('charge follows the discount', k.doc?.cardFee === 5.1 && k.doc.total === 184);
ok('charge cannot be skipped', (await cd('gggggggg', 210, 'Credit card')).error === 'price_changed'); ok('upi has no charge', !('cardFee' in (await cd('cccccccc', 210, 'UPI')).doc));
await B({ do: 'put', path: NG, data: { gstRate: 5, prefix: 'AR', gstInclusive: true } }); k = await cd('dddddddd', 206, 'Credit card'); ok('prices with GST: charge on the part before GST', k.doc?.cardFee === 5.71 && k.doc.total === 206);
await B({ do: 'put', path: NG, data: { gstRate: 5, prefix: 'AR', cardBy: 'shop' } }); k = await cd('eeeeeeee', 210, 'Debit card'); ok('shop can pay instead', k.doc?.total === 210 && k.doc.cardFee === .8 && !k.doc.cardOnBill);
ok('bad card setting refused', (await B({ do: 'put', path: NG, data: { gstRate: 5, creditPct: 50 } })).s === 400);
/* payroll */
const pr = (p, d, who = B) => who({ do: 'put', path: p, data: d }), T = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), Mo = '2026-01';
ok('add person', (await pr('emp/e1', { name: 'Ravi', title: 'Barista', salary: 31000 })).doc?.salary === 31000); ok('person needs a salary', (await pr('emp/e2', { name: 'X', salary: 0 })).s === 400);
for (const [p, d] of [['emp/e9', { name: 'Me', salary: 9 }], ['adv/a9', { emp: 'e1', amount: 5, day: T }], ['pay/p9', { emp: 'e1', month: Mo, net: 1, day: T }]]) ok('manager cannot write ' + p, (await pr(p, d, mgr)).s === 403);
ok('advance', (await pr('adv/a1', { emp: 'e1', amount: 5000, day: T, method: 'Cash' })).doc?.amount === 5000); ok('advance needs a person', (await pr('adv/a2', { emp: 'nobody', amount: 5, day: T })).s === 400);
const pay = x => ({ emp: 'e1', month: Mo, unpaid: 2, bonus: 1000, deduct: 500, advance: 3000, net: 26500, day: T, method: 'UPI', ...x });
ok('wrong net refused', (await pr('pay/p1', pay({ net: 99999 }))).error === 'pay_changed'); ok('too much advance refused', (await pr('pay/p1', pay({ advance: 6000, net: 23500 }))).error === 'adv_over'); ok('future month refused', (await pr('pay/p1', pay({ month: '2999-01' }))).s === 400);
k = await pr('pay/p1', pay()); ok('salary paid', k.doc?.cut === 2000 && k.doc.net === 26500 && k.doc.salary === 31000);
ok('not paid twice', (await pr('pay/p2', pay({ advance: 0, net: 29500 }))).error === 'pay_done'); ok('salary cannot be edited', (await pr('pay/p1', pay({ net: 1 }))).doc.net === 26500); ok('used advance stays', (await pr('adv/a1', { status: 'cancelled' })).error === 'adv_used');
ok('payroll cannot be deleted', (await B({ do: 'del', path: 'pay/p1' })).s === 400);
const ms = await mgr({ do: 'sync' }), md = await mgr({ do: 'sync', since: 1 }), bs = await B({ do: 'sync' }), priv = d => d[0].match(/^(emp|adv|pay)\//);
ok('manager never receives payroll', !ms.docs.some(priv) && !md.docs.some(priv) && !JSON.stringify([ms, md]).includes('31000')); ok('owner does', bs.docs.filter(priv).length === 3);
await pr('pay/p1', { status: 'cancelled' }); ok('cancelled month can be paid again', (await pr('pay/p3', pay({ advance: 5000, net: 24500 }))).doc?.net === 24500);
/* the menu and its prices belong to the owner */
{ const L = menu.Latte, path = 'products/' + L.pid, d = { ...L, pid: undefined }; const h = await mgr({ do: 'put', path, data: { ...d, name: 'Cheap', price: 1, active: false } });
  ok('manager can hide a drink but not reprice or rename it', h.doc?.price === L.price && h.doc.name === 'Latte' && h.doc.active === false); ok('manager can show it again', (await mgr({ do: 'put', path, data: d })).doc?.active === true);
  ok('manager cannot add a drink', (await mgr({ do: 'put', path: 'products/newone', data: { name: 'Free', price: 1 } })).error === 'menu_owner'); ok('manager cannot delete a drink', (await mgr({ do: 'del', path })).error === 'menu_owner');
  ok('owner can reprice', (await B({ do: 'put', path, data: { ...d, price: 300 } })).doc?.price === 300); await B({ do: 'put', path, data: d }); }
/* what a manager may and may not do */
const dd = (who, id, disc, total) => who({ do: 'charge', id, order: ord([it('Espresso')], total, { discount: disc }) });
ok('manager discount within the limit', (await dd(mgr, 'disc-0000001', 30, 179)).doc?.total === 179); ok('manager discount over the limit', (y => y.error === 'disc_limit' && y.max === 15)(await dd(mgr, 'disc-0000002', 31, 177))); ok('owner has no limit', (await dd(B, 'disc-0000003', 200, 0)).doc?.total === 0);
const { default: pg } = await import('pg'), age = async (path, min) => { const db = new pg.Client(process.env.DATABASE_URL); await db.connect(); await db.query("update docs set data=data||jsonb_build_object('at',$2::text) where path=$1", [path, new Date(Date.now() - min * 60000).toISOString()]); await db.end(); };
await age('orders/disc-0000001', 16);
const stop_ = who => who({ do: 'put', path: 'orders/disc-0000001', data: { status: 'cancelled', made: false } }); ok('manager cannot cancel an old bill', (await stop_(mgr)).error === 'old_bill'); ok('owner can', (await stop_(B)).doc?.status === 'cancelled');
/* changing a bill: managers for 15 minutes, the owner at any time, and what it said before is kept */
{ const id = 'edit-0000001', path = 'orders/' + id, ed = (who, items, total, edits, x = {}) => who({ do: 'edit', id, edits, order: ord(items, total, x) }), a = (await mgr({ do: 'charge', id, order: ord([it('Latte', 1), it('Espresso')], 520) })).doc; ok('bill to edit', a?.total === 520);
  await mgr({ do: 'put', path, data: { made: true } });
  let r = (await ed(mgr, [it('Latte', 1)], 310, 0, { tender: 'Cash', cashReceived: 500, customer: { name: 'Ravi' } })).doc; ok('manager edits within 15 minutes', r?.total === 310 && r.items.length === 1 && r.tender === 'Cash' && r.change === 190 && r.customer.name === 'Ravi');
  ok('same number, day, time and maker', r.bill === a.bill && r.at === a.at && r.day === a.day && r.by === a.by && r.no === a.no); ok('what it said before is kept', r.edits.length === 1 && r.edits[0].before.total === 520 && r.edits[0].before.items.length === 2 && r.edits[0].before.tender === 'UPI' && r.edits[0].by === a.by);
  ok('nothing new to make, so it stays made', r.made === true); ok('two screens cannot both edit', (await ed(mgr, [it('Espresso')], 210, 0)).error === 'bill_changed');
  r = (await ed(mgr, [it('Latte', 1), it('Mocha', 1, { note: 'Hot' })], 625, 1)).doc; ok('a new drink goes back to the queue', r?.made === false && r.edits.length === 2 && r.cashReceived === null);
  ok('saving with no change records nothing', (await ed(mgr, [it('Latte', 1), it('Mocha', 1, { note: 'Hot' })], 625, 2)).doc?.edits.length === 2);
  ok('fake price refused in an edit', (await ed(mgr, [it('Latte', 1, { rate: 1 })], 1, 2)).error === 'price_changed'); ok('empty bill refused', (await ed(mgr, [], 0, 2)).s === 400); ok('manager limit holds in an edit', (await ed(mgr, [it('Latte', 1)], 200, 2, { discount: 104.5 })).error === 'disc_limit'); ok('cannot become a Swiggy bill', (await ed(mgr, [it('Latte', 1)], 295, 2, { type: 'Swiggy', ref: 'SW-998' })).s === 400);
  ok('cash short in an edit', (await ed(mgr, [it('Latte', 1)], 310, 2, { tender: 'Cash', cashReceived: 100 })).error === 'cash_short');
  const lp = 'products/' + menu.Latte.pid, ld = { ...menu.Latte, pid: undefined }; await B({ do: 'put', path: lp, data: { ...ld, price: 400, active: false } });
  r = await ed(mgr, [it('Latte', 2)], 620, 2); ok('a drink already on the bill keeps its price', r.doc?.total === 620 && r.doc.items[0].rate === 295); ok('a hidden drink cannot be added new', (await ed(mgr, [it('Latte', 1, { note: 'Cold' })], 310, 3)).error === 'not_on_menu'); await B({ do: 'put', path: lp, data: ld });
  await B({ do: 'put', path: 'config/store', data: { gstRate: 18, prefix: 'AR' } }); ok('an edited bill keeps its own GST', (await ed(mgr, [it('Latte', 1)], 310, 3)).doc?.gstRate === 5); await B({ do: 'put', path: 'config/store', data: { gstRate: 5, prefix: 'AR' } });
  ok('owner gives half off', (await ed(B, [it('Latte', 2)], 310, 4, { discount: 295 })).doc?.total === 310); ok('manager can keep it', (await ed(mgr, [it('Latte', 2)], 310, 5, { discount: 295, tender: 'Cash' })).doc?.tender === 'Cash'); ok('but not make it bigger', (await ed(mgr, [it('Latte', 2)], 305, 6, { discount: 300 })).error === 'disc_limit');
  await age(path, 14.5); ok('still open at 14 and a half minutes', (await ed(mgr, [it('Latte', 1)], 310, 6)).doc?.total === 310);
  await age(path, 15.1); ok('closed to managers after 15', (await ed(mgr, [it('Espresso')], 210, 7)).error === 'edit_late'); ok('manager cannot cancel after 15 either', (await mgr({ do: 'put', path, data: { status: 'cancelled' } })).error === 'old_bill'); ok('manager can still mark it made', (await mgr({ do: 'put', path, data: { made: true } })).doc?.made === true);
  await age(path, 60 * 24 * 40); ok('owner can edit an old bill', (await ed(B, [it('Espresso')], 210, 7)).doc?.total === 210); ok('a bill edited by hand elsewhere is refused', (await mgr({ do: 'put', path, data: { total: 1, items: [] } })).doc?.total === 210);
  await B({ do: 'put', path, data: { status: 'cancelled' } }); ok('a cancelled bill cannot be edited', (await ed(B, [it('Latte')], 310, 8)).error === 'bill_changed'); ok('no such bill', (await B({ do: 'edit', id: 'nothing-here', edits: 0, order: ord([it('Latte')], 310) })).s === 404); ok('edit needs sign-in', (await client()({ do: 'edit', id, edits: 8, order: ord([it('Latte')], 310) })).s === 401);
  const e1 = await Promise.all([1, 2].map(() => mgr({ do: 'charge', id: 'race-0000001', order: ord([it('Espresso')], 210) }))), race = await Promise.all([it('Latte'), it('Mocha', 1, { note: 'Hot' })].map((x, i) => mgr({ do: 'edit', id: 'race-0000001', edits: 0, order: ord([x], i ? 315 : 310) }))); ok('two edits at once: one wins', e1[0].doc.bill === e1[1].doc.bill && race.filter(x => x.s === 200).length === 1);
  const sw = async (id, ref) => mgr({ do: 'charge', id, order: ord([it('Latte')], 295, { type: 'Swiggy', tender: 'Swiggy', ref }) }); await sw('swig-0000001', 'SWE-1001'); await sw('swig-0000002', 'SWE-1002');
  const es = (ref, n = 1, t = 295) => mgr({ do: 'edit', id: 'swig-0000002', edits: 0, order: ord([it('Latte', n)], t, { type: 'Swiggy', tender: 'Swiggy', ref }) }); ok('edit cannot reuse an order ID', (await es('SWE-1001')).error === 'ref_used'); ok('Swiggy bill edited, no GST', (r => r?.total === 590 && r.tax === 0 && r.ref === 'SWE-1002')((await es('SWE-1002', 2, 590)).doc)); }
/* a discount given as a percentage */
{ const pd = (who, id, discPct, total, x = {}) => who({ do: 'charge', id, order: ord([it('Latte'), it('Espresso')], total, { discPct, ...x }) });
  let r = (await pd(mgr, 'pcts-0000001', 15, 442, { discount: 74.25 })).doc; ok('15% works', r?.discount === 74.25 && r.discPct === 15 && r.total === 442); ok('16% is too much for a manager', (await pd(mgr, 'pcts-0000002', 16, 437, { discount: 79.2 })).error === 'disc_limit'); ok('the server works out the rupees itself', (await pd(mgr, 'pcts-0000003', 10, 468, { discount: 400 })).doc?.discount === 49.5);
  ok('a wrong percentage is refused or ignored', (await pd(B, 'pcts-0000004', 150, 520, { discount: 0 })).doc?.discount === 0); r = (await mgr({ do: 'edit', id: 'pcts-0000001', edits: 0, order: ord([it('Latte')], 263, { discPct: 15, discount: 44.25 }) })).doc; ok('percentage follows an edit', r?.discount === 44.25 && r.total === 263 && r.edits[0].before.discPct === 15); }
/* bills taken without internet */
{ const A = (await mgr({ do: 'device' })).code, Z = (await B({ do: 'device' })).code; ok('each device gets its own letters', A === 'A' && Z === 'B');
  const d6 = new Date(Date.now() + 330 * 60000).toISOString().slice(2, 10).replace(/-/g, ''), at = new Date(Date.now() - 60000).toISOString(), who = (await mgr({ do: 'who' })).me.id;
  const offl = (id, bill, items, total, x = {}, o = {}, c = mgr) => c({ do: 'charge', id, order: ord(items, total, o), offline: { bill: `ARC-${d6}-${bill}`, at, by: who, made: false, gstRate: 5, gstInclusive: false, debitPct: .4, creditPct: 3, cardBy: 'customer', ...x } });
  const cfgNow = (await B({ do: 'sync' })).docs.find(d => d[0] === 'config/store')?.[1] || {}; const same = { gstRate: Number(cfgNow.gstRate ?? 5), gstInclusive: !!cfgNow.gstInclusive, debitPct: Number(cfgNow.debitPct ?? .4), creditPct: Number(cfgNow.creditPct ?? 3), cardBy: cfgNow.cardBy === 'shop' ? 'shop' : 'customer' };
  const tot = n => Math.round(same.gstInclusive ? n : n * (1 + same.gstRate / 100));
  let f = await offl('offline-0001', 'A001', [it('Espresso')], tot(200), same); ok('offline bill keeps its printed number and time', f.doc?.bill === `ARC-${d6}-A001` && f.doc.no === 'A001' && f.doc.at === at && f.doc.offline && !f.doc.check);
  ok('uploading twice makes one bill', (await offl('offline-0001', 'A001', [it('Espresso')], tot(200), same)).doc.bill === f.doc.bill); ok('a number is never used twice', (await offl('offline-0002', 'A001', [it('Espresso')], tot(200), same)).error === 'bill_used');
  ok('letters nobody was given are refused', (await offl('offline-0003', 'Q001', [it('Espresso')], tot(200), same)).s === 400);
  f = await offl('offline-0004', 'A002', [{ ...it('Espresso'), rate: 10 }], tot(10), same); ok('odd price is kept but marked for the owner', f.doc?.items[0].rate === 10 && f.doc.check?.includes('price'));
  f = await offl('offline-0005', 'A003', [it('Espresso')], tot(0), same, { discount: 200 }); ok('big discount is marked', f.doc?.check?.includes('discount')); f = await offl('offline-0006', 'A004', [it('Espresso')], 200, { ...same, gstRate: 0, gstInclusive: false }); ok('different GST is marked', f.doc?.check?.includes('GST'));
  f = await offl('offline-0007', 'A005', [{ pid: 'gone', name: 'Old drink', qty: 1, rate: 100 }], tot(100), same, {}, B); ok('drink since removed is kept, and who took it', f.doc?.items[0].name === 'Old drink' && f.doc.by === who && f.doc.savedBy);
  f = await offl('offline-0008', 'A006', [it('Espresso')], tot(200), { ...same, at: '2999-01-01T00:00:00Z' }); ok('a wrong clock cannot date a bill in the future', Date.parse(f.doc?.at) <= Date.now());
  ok('Swiggy needs internet', (await offl('offline-0009', 'A007', [it('Espresso')], 200, same, { type: 'Swiggy', ref: 'SW-9999' })).s === 400); ok('no internet bill needs sign-in', (await offl('offline-0010', 'A008', [it('Espresso')], tot(200), same, {}, client())).s === 401);
  const on = await mgr({ do: 'charge', id: 'offline-0011', order: ord([it('Espresso')], tot(200)) }), again = await offl('offline-0011', 'A009', [it('Espresso')], tot(200), same); ok('one that did reach us stays one bill, with both numbers', again.doc?.bill === on.doc?.bill && again.doc.printedAs === `ARC-${d6}-A009`); }
/* what a tampered request must never do */
const HTML = '<img src=x onerror=alert(1)>', buy = (id, x = {}) => mgr({ do: 'put', path: 'purchases/' + id, data: { vendor: 'Dairy', ref: '', at: '2026-01-05T05:00:00.000Z', day: '2026-01-05', items: [{ name: 'Milk', qty: 2, rate: 60, unit: 'l' }], total: 120, paid: 0, status: 'ordered', ...x } });
ok('purchase saved', (await buy('t1')).doc?.total === 120); ok('purchase quantity must be a number', (await buy('t2', { items: [{ name: 'Milk', qty: HTML, rate: 1 }] })).s === 400); ok('purchase needs items', (await buy('t3', { items: undefined })).s === 400);
ok('unknown fields dropped', !('evil' in (await buy('t1', { evil: HTML })).doc)); ok('purchase stays on record', (await mgr({ do: 'del', path: 'purchases/t1' })).s === 400);
ok('stock must be a number', (await mgr({ do: 'put', path: 'materials/t1', data: { name: 'Milk', onHand: HTML } })).s === 400); ok('parked quantity must be a number', (await mgr({ do: 'put', path: 'parked/t1', data: { at: '2026-01-05T05:00:00.000Z', items: [{ pid: 'p', name: 'x', rate: 1, qty: HTML }], total: 1 } })).s === 400);
ok('made-up item refused', (await mgr({ do: 'charge', id: 'proto-000001', order: ord([{ pid: 'constructor', qty: 1, rate: 5, bean: 'x' }], 5) })).error === 'not_on_menu');
ok('payment method needed', (await mgr({ do: 'charge', id: 'notender-001', order: ord([it('Espresso')], 210, { tender: ' ' }) })).s === 400); ok('short cash refused', (await mgr({ do: 'charge', id: 'lowcash-0001', order: ord([it('Espresso')], 210, { tender: 'Cash', cashReceived: 50 }) })).error === 'cash_short');
ok('older bills need sign-in', (await client()({ do: 'older', before: ['9', 'z'] })).s === 401); ok('older bills', (await mgr({ do: 'older', before: ['9999', 'z'] })).docs.length > 5);
ok('own password not changed from the staff list', (await B({ do: 'staff', op: 'password', id: (await B({ do: 'who' })).me.id, password: 'owner-pass-9' })).error === 'not_yourself');
await B({ do: 'del', path: 'parked/x1' });
const mm = (await B({ do: 'staff', op: 'list' })).staff.find(x => x.role === 'manager'); ok('details saved', (await B({ do: 'staff', op: 'details', id: mm.id, name: 'Meena R', title: 'Store manager', joined: '2025-03-10' })).staff.some(x => x.title === 'Store manager' && x.joined === '2025-03-10'));
ok('they see their own details', (y => y.me.title === 'Store manager' && y.me.joined === '2025-03-10')(await mgr({ do: 'sync', since: 1 }))); ok('future joining date refused', (await B({ do: 'staff', op: 'details', id: mm.id, name: 'M', joined: '2999-01-01' })).error === 'bad_date'); ok('manager cannot change details', (await mgr({ do: 'staff', op: 'details', id: mm.id, name: 'Boss' })).s === 403);
const list = (await B({ do: 'staff', op: 'list' })).staff, mid = list.find(s => s.role === 'manager').id, bid = list.find(s => s.role === 'superadmin').id;
ok('owner cannot lock self out', (await B({ do: 'staff', op: 'active', id: bid, active: false })).error === 'not_yourself');
ok('no hashes leak', !JSON.stringify(list).includes('pass'));
await B({ do: 'staff', op: 'active', id: mid, active: false }); ok('turned off: signed out at once', (await mgr({ do: 'sync' })).s === 401); ok('turned off: cannot sign in', (await mgr({ do: 'login', email: 'meena@example.com', password: 'manager-pw-1' })).s === 401);
await B({ do: 'staff', op: 'active', id: mid, active: true }); await B({ do: 'staff', op: 'password', id: mid, password: 'brand-new-pw-2' }); ok('new password', (await mgr({ do: 'login', email: 'meena@example.com', password: 'brand-new-pw-2' })).s === 200);
ok('own password needs current', (await mgr({ do: 'password', current: 'x', password: 'another-pw-33' })).error === 'wrong_current'); ok('own password', (await mgr({ do: 'password', current: 'brand-new-pw-2', password: 'another-pw-33' })).ok);
ok('backup', (await B({ do: 'backup' })).docs.length === 65);
const g = await Promise.all(Array.from({ length: 12 }, () => O({ do: 'login', email: 'meena@example.com', password: 'guess-guess' }))); ok('guessing locks', g.filter(x => x.s === 429).length >= 4); ok('locked even with right one', (await O({ do: 'login', email: 'meena@example.com', password: 'another-pw-33' })).s === 429); ok('others unaffected', (await O({ do: 'login', email: 'owner@example.com', password: pw })).s === 200);
await mgr({ do: 'logout' }); ok('signed out', (await mgr({ do: 'sync' })).s === 401);
console.log(`${n - bad} of ${n} checks passed`); server.close(); process.exit(bad ? 1 : 0);
