/* Saves everything in this browser (IndexedDB). To move to a shared backend with staff logins,
   replace what claude.use('db') and claude.use('user') return; the rest of the app stays the same. */
(() => {
const MENU = {
 "products/seed-00": {
  "name": "Espresso",
  "category": "The Standard",
  "price": 200,
  "desc": "",
  "active": true,
  "order": 0,
  "temp": "hot"
 },
 "products/seed-01": {
  "name": "Americano",
  "category": "The Standard",
  "price": 250,
  "desc": "",
  "active": true,
  "order": 1,
  "temp": "both"
 },
 "products/seed-02": {
  "name": "Espresso Tonic",
  "category": "The Standard",
  "price": 280,
  "desc": "",
  "active": true,
  "order": 2,
  "temp": "cold"
 },
 "products/seed-03": {
  "name": "Cortado",
  "category": "The Standard",
  "price": 280,
  "desc": "",
  "active": true,
  "order": 3,
  "temp": "hot"
 },
 "products/seed-04": {
  "name": "Cappuccino",
  "category": "The Standard",
  "price": 290,
  "desc": "",
  "active": true,
  "order": 4,
  "temp": "both"
 },
 "products/seed-05": {
  "name": "Latte",
  "category": "The Standard",
  "price": 295,
  "desc": "",
  "active": true,
  "order": 5,
  "temp": "both"
 },
 "products/seed-06": {
  "name": "Flat White",
  "category": "The Standard",
  "price": 290,
  "desc": "",
  "active": true,
  "order": 6,
  "temp": "both"
 },
 "products/seed-07": {
  "name": "Spanish Latte",
  "category": "The Standard",
  "price": 310,
  "desc": "",
  "active": true,
  "order": 7,
  "temp": "both"
 },
 "products/seed-08": {
  "name": "Vietnamese Coffee",
  "category": "The Standard",
  "price": 280,
  "desc": "",
  "active": true,
  "order": 8,
  "temp": "both"
 },
 "products/seed-09": {
  "name": "Hot Chocolate",
  "category": "The Standard",
  "price": 310,
  "desc": "",
  "active": true,
  "order": 9,
  "temp": "hot"
 },
 "products/seed-10": {
  "name": "Mocha",
  "category": "The Standard",
  "price": 300,
  "desc": "",
  "active": true,
  "order": 10,
  "temp": "both"
 },
 "products/seed-11": {
  "name": "Irish Velvet",
  "category": "The Standard",
  "price": 280,
  "desc": "",
  "active": true,
  "order": 11,
  "temp": "both"
 },
 "products/seed-12": {
  "name": "Bean of Choice",
  "category": "The Rotation",
  "price": null,
  "desc": "",
  "active": true,
  "order": 12,
  "temp": "both"
 },
 "products/seed-13": {
  "name": "Vanilla Haze",
  "category": "The Edition",
  "price": 350,
  "desc": "",
  "active": true,
  "order": 13,
  "temp": "both"
 },
 "products/seed-14": {
  "name": "Pine & Ember",
  "category": "The Edition",
  "price": 350,
  "desc": "",
  "active": true,
  "order": 14,
  "temp": "both"
 },
 "products/seed-15": {
  "name": "Warmth",
  "category": "The Edition",
  "price": 350,
  "desc": "",
  "active": true,
  "order": 15,
  "temp": "both"
 },
 "products/seed-16": {
  "name": "Coconut Cloud",
  "category": "The Alternatives",
  "price": 360,
  "desc": "",
  "active": true,
  "order": 16,
  "temp": "both"
 },
 "products/seed-17": {
  "name": "Matcha Berry",
  "category": "The Alternatives",
  "price": 380,
  "desc": "",
  "active": true,
  "order": 17,
  "temp": "both"
 },
 "products/seed-18": {
  "name": "Matcha Latte",
  "category": "The Alternatives",
  "price": 340,
  "desc": "",
  "active": true,
  "order": 18,
  "temp": "both"
 },
 "products/seed-19": {
  "name": "Cereal Milk Matcha",
  "category": "The Alternatives",
  "price": 380,
  "desc": "",
  "active": true,
  "order": 19,
  "temp": "both"
 }
};
let docs = {}, idb = null; const subs = new Set();
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('archive-pos') : null;
const wait = r => new Promise((ok,no)=>{ r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error); });
const fail = e => { const x=new Error('save failed'); x.code = e && e.name==='QuotaExceededError' ? 'quota_exceeded' : 'unavailable'; return x; };
/* one transaction, finished only when it is on disk */
const write = fn => new Promise((ok,no)=>{ const t=idb.transaction('docs','readwrite',{durability:'strict'}); fn(t.objectStore('docs')); t.oncomplete=()=>ok(); t.onabort=t.onerror=()=>no(fail(t.error)); });
const readAll = async () => { const st=idb.transaction('docs').objectStore('docs'), [k,v]=await Promise.all([wait(st.getAllKeys()),wait(st.getAll())]); docs=Object.fromEntries(k.map((x,i)=>[x,v[i]])); };
const tell = p => { subs.forEach(s=>{ if(!p || s.hit(p)) s.run(); }); };
const ready = (async () => {
  const o=indexedDB.open('archive-pos',1); o.onupgradeneeded=()=>{ const st=o.result.createObjectStore('docs'); for(const k in MENU) st.put(MENU[k],k); };
  idb=await wait(o); await readAll();
  try{ navigator.storage?.persist?.(); }catch(e){}
})();
if(chan) chan.onmessage = async () => { await ready; await readAll(); tell(); };
const snap = p => ({ id:p.slice(p.lastIndexOf('/')+1), exists:p in docs, data:()=>docs[p]&&structuredClone(docs[p]), metadata:{fromCache:false} });
const watch = (hit,make,cb) => { const s={hit,run:()=>cb(make())}; subs.add(s); setTimeout(s.run); return ()=>subs.delete(s); };
const col = (c,ord,lim) => {
  const make=()=>{ let l=Object.keys(docs).filter(k=>k.startsWith(c+'/')).map(snap); if(ord){ const f=ord[0],d=ord[1]==='desc'?-1:1; l.sort((a,b)=>{const x=docs[c+'/'+a.id][f],y=docs[c+'/'+b.id][f];return x<y?-d:x>y?d:0}); } return {docs:lim?l.slice(0,lim):l}; };
  return { orderBy:(f,d)=>col(c,[f,d],lim), limit:n=>col(c,ord,n), get:async()=>make(), onSnapshot:cb=>watch(p=>p.startsWith(c+'/'),make,cb) };
};
const db = { collection:c=>col(c), doc:p=>({
  get:async()=>snap(p), onSnapshot:cb=>watch(x=>x===p,()=>snap(p),cb),
  async set(v){ v=structuredClone(v); await write(s=>s.put(v,p)); docs[p]=v; tell(p); chan?.postMessage(1); },
  async delete(){ await write(s=>s.delete(p)); delete docs[p]; tell(p); chan?.postMessage(1); } }) };
const me = { id:'device', name:'archive.', avatarUrl:'icon-192.png' };
const user = { me:async()=>me, canEdit:async()=>true, can:async()=>true, profiles:async ids=>Object.fromEntries(ids.map(i=>[i,{name:'counter'}])) };
const downloads = { async save({filename,data}){
  const f=new File([data],filename,{type:data.type}), app=navigator.standalone===true;
  if(app && navigator.canShare?.({files:[f]})){ try{ await navigator.share({files:[f]}); }catch(e){ if(e.name==='AbortError') return; throw e; } return; }
  const a=document.createElement('a'); a.href=URL.createObjectURL(f); a.download=filename; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),60000);
} };
window.claude = { use: async n => { if(n==='db'){ await ready; return db; } return {user,downloads}[n]||null; } };
window.ARCHIVE_STORE = {
  dump:()=>JSON.stringify({app:'archive-pos',saved:new Date().toISOString(),docs}),
  async load(d){ try{ await write(s=>{ s.clear(); for(const k in d) if(/^(products|orders|parked|materials|purchases|config)\/[^/]+$/.test(k)) s.put(d[k],k); }); await readAll(); tell(); chan?.postMessage(1); return true; }catch(e){ return false; } }
};
if('serviceWorker' in navigator && location.protocol==='https:') addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
