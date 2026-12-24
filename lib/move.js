import { SCHEMA } from './server.js';

/* Copies everything from the first database into an empty new one, once, in a single transaction.
   If anything fails nothing is kept and the app answers with an error, so it can never start half copied. */
const TABLES = { staff: 'id,email,name,role,pass,active,created_at', sessions: 'token,staff_id,expires_at', docs: 'path,data,rev,gone', counters: 'k,v' };
export async function moveOnce(pool, openOld, env) {
  if ((await pool.query("select to_regclass('moved') t")).rows[0].t) return;
  const from = openOld(), c = await pool.connect();
  try {
    await c.query('begin'); await c.query('select pg_advisory_xact_lock(4713)');
    if ((await c.query("select to_regclass('moved') t")).rows[0].t) { await c.query('commit'); return; }
    await c.query(SCHEMA);
    if (!(await c.query('select 1 from staff limit 1')).rowCount) {
      const r = await from.connect();
      try {
        await r.query('begin isolation level repeatable read read only');
        await c.query('delete from counters');
        for (const [t, cols] of Object.entries(TABLES)) {
          const { rows } = await r.query(`select ${cols} from ${t}`), names = cols.split(',');
          for (const row of rows) await c.query(`insert into ${t}(${cols}) values(${names.map((_, i) => '$' + (i + 1))})`, names.map(n => n === 'data' && row[n] !== null ? JSON.stringify(row[n]) : row[n]));
          console.log('moved', t, rows.length);
        }
        await r.query('commit');
      } finally { r.release(); }
      /* store details the owner sent, only where the field is still blank */
      const add = JSON.parse(env.STORE_DETAILS || '{}');
      if (Object.keys(add).length) {
        const now = (await c.query("select data from docs where path='config/store' and not gone")).rows[0]?.data || {}, next = { ...now };
        for (const [k, v] of Object.entries(add)) if (!next[k]) next[k] = v;
        const rev = (await c.query("update counters set v=v+1 where k='rev' returning v")).rows[0].v;
        await c.query("insert into docs(path,data,rev) values('config/store',$1,$2) on conflict(path) do update set data=$1,rev=$2,gone=false", [JSON.stringify(next), rev]);
      }
    }
    await c.query('create table moved(at timestamptz not null default now())'); await c.query('insert into moved default values');
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); await from.end().catch(() => {}); }
}
