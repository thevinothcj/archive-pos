/* Sign-in, and keeping this device in step with the server.
   The page asks for claude.use('db') and claude.use('user'); both wait here until someone has signed in. */
(() => {
const SAY = {
  wrong_login:'Wrong email or password.', locked:'Too many tries. Wait 15 minutes, then try again.', bad_code:'That setup code isn’t right.', password_short:'Use a password of 10 or more characters.',
  bad_email:'Check the email address.', bad_name:'Enter a name.', already_setup:'The Superadmin account already exists. Reload and sign in.', email_used:'Someone with that email is already on the list.', wrong_current:'Your current password isn’t right.',
  superadmin_only:'Only the Superadmin can do that.', not_yourself:'You can’t change your own access.', need_ref:'Type the order ID from the Swiggy or Zomato app.', ref_used:'That order ID already has a bill today.', table_changed:'This order was changed on another device.', price_changed:'A price or the GST changed. The bill is updated. Check it, then charge again.', signed_out:'Please sign in again.',
  pay_done:'That month is already paid for this person.', adv_over:'That is more than the advance they still owe.', adv_used:'This advance has already been taken back from a salary. Cancel that salary first.', net_low:'The deductions are more than the salary.', pay_changed:'Something changed for this person. Check the amount and save again.',
  menu_owner:'Only the Superadmin can change the menu and prices.', old_bill:'Managers can cancel a bill for 15 minutes. Ask the Superadmin.', edit_late:'Managers can edit a bill for 15 minutes. Ask the Superadmin to change this one.', bill_changed:'This bill was already changed or cancelled. Open it again to see it.', no_bill:'That bill could not be found.', cash_short:'The cash received is less than the total.', bad_date:'Check the joining date.',
  only_net:'No connection. Try again.', bad_photo:'That photo could not be saved. Remove it and choose another.', exp_done:'This expense was already dealt with.', no_expense:'That expense could not be found.', exp_net:'No connection. Your expense is still here. Try again.', edit_net:'No connection. Check the bill in Orders before trying again.', offline:'No connection. Your bill is still here. Try again.', app_net:'Swiggy and Zomato orders need the internet. The bill is still here.', wait_net:'This bill has not uploaded yet. Cancel it once the internet is back.', pending:'Some bills are still waiting to upload. Connect to the internet before signing out.', no_database:'The database isn’t connected yet.', bad_data:'That couldn’t be saved.', bad_order:'Something in this bill isn’t right. Check it and try again.' };
const say = e => e.code==='disc_limit' ? `Managers can give up to ${e.max}% off. Ask the owner for more.` : e.code==='not_on_menu' ? `${e.name_} is no longer on the menu. Remove it from the bill.` : SAY[e.code] || 'Something went wrong. Try again.';
async function call(body,ms=20000){
  let r, j;
  try{ r = await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',signal:AbortSignal.timeout(ms)}); j = await r.json(); }
  catch(e){ setNet(false); throw Object.assign(new Error('offline'),{code:'offline'}); }
  setNet(true);
  if(r.ok) return j;
  if(j.error==='signed_out'){ kv('snap',null).catch(()=>{}); if(me) gate(); }
  throw Object.assign(new Error(j.error),{code:j.error,rates:j.rates,max:j.max,name_:j.name});
}

/* ---------- without internet ----------
   Kept on this device: the menu and store details, so the counter opens; this device's own letters for bill numbers; and bills not uploaded yet.
   Each bill has one id from the start, so uploading it twice still makes one bill. */
let dbp; const idb = () => dbp ||= new Promise((ok,no)=>{ const r=indexedDB.open('archive-offline',1); r.onupgradeneeded=()=>{ r.result.createObjectStore('kv'); r.result.createObjectStore('pending',{keyPath:'id'}); }; r.onsuccess=()=>ok(r.result); r.onerror=()=>{ dbp=null; no(r.error); }; });
const tx = async (store,mode,fn) => { const d=await idb(); return new Promise((ok,no)=>{ const t=d.transaction(store,mode); let out; const q=fn(...[].concat(store).map(s=>t.objectStore(s)),v=>out=v); if(q) q.onsuccess=()=>out=q.result; t.oncomplete=()=>ok(out); t.onerror=t.onabort=()=>no(t.error); }); };
const kv = (k,v) => v===undefined ? tx('kv','readonly',s=>s.get(k)) : tx('kv','readwrite',s=>{ v===null?s.delete(k):s.put(v,k); });
let net=true, code=null, flushing=false; const pending=new Map(), netSubs=new Set();
const netTell = () => netSubs.forEach(f=>f()), setNet = v => { if(net!==v){ net=v; netTell(); } };
const netState = () => ({ on:net, waiting:pending.size, stuck:[...pending.values()].filter(p=>p.err).length, ready:!!code });
async function saveSnap(){ const keep={}; for(const p in docs) if(p.startsWith('products/')||p.startsWith('parked/')||p==='config/store') keep[p]=docs[p]; await kv('snap',{me,people,docs:keep,at:Date.now()}); }
async function getCode(){ if(code) return; code=await kv('code')||null; if(!code){ const c=(await call({do:'device'})).code; await kv('code',c); code=c; navigator.storage?.persist?.().catch(()=>{}); } netTell(); }
async function chargeOffline(id,order){
  const c=docs['config/store']||{}, at=new Date(), day=dayOf(at.toISOString()), d6=day.slice(2).replace(/-/g,''), pct=(v,d)=>Number(v??d)||0;
  const cfg={gstRate:pct(c.gstRate,5),gstInclusive:!!c.gstInclusive,debitPct:pct(c.debitPct,.4),creditPct:pct(c.creditPct,3),cardBy:c.cardBy==='shop'?'shop':'customer'}, prefix=String(c.prefix||'ARC').replace(/[^A-Za-z0-9]/g,'').slice(0,20);
  /* the number and the bill are written together, so a number is never given out twice, even with two windows open */
  const rec=await tx(['kv','pending'],'readwrite',(k,p,done)=>{ const g=k.get('seq:'+d6); g.onsuccess=()=>{ const n=(g.result||0)+1, no=code+String(n).padStart(4-code.length,'0'), bill=`${prefix}${day.slice(2).split('-').reverse().join('')}-${no}`; k.put(n,'seq:'+d6);
    const doc={...order,bill,no,at:at.toISOString(),day,by:me.id,made:!!order.kitchen,status:'paid',offline:true,pending:true,...(tableNo(order.tab)&&{table:tableNo(order.tab)})}, r={id,order,off:{bill,at:at.toISOString(),by:me.id,made:!!order.kitchen,...cfg},doc}; p.add(r); done(r); }; });
  pending.set(id,rec); docs['orders/'+id]=rec.doc; if(order.tab) closeTab('parked/'+order.tab); netTell(); tell(['orders/'+id]); return rec.doc;
}
/* open tables and parked bills. Each save carries the version this device last saw, so two devices cannot overwrite each other.
   Without internet the change is kept here and sent later. If another device used the table meanwhile, this one is parked beside it, so nothing is lost. */
const tabs=new Map(), keepTabs=()=>kv('tabs',[...tabs]).catch(()=>{}), tableNo=t=>Number(/^table-(\d+)$/.exec(t||'')?.[1])||0;
const closeTab=p=>{ if(tabs.delete(p)) keepTabs(); if(p in docs){ delete docs[p]; tell([p]); } };
let tabLine=Promise.resolve(); const inLine=f=>tabLine=tabLine.catch(()=>{}).then(f);
const sendTab=(p,doc,base,ms)=>call(doc?{do:'put',path:p,data:{...doc,base}}:{do:'del',path:p,base},ms);
const theirs=(p,w)=>{ if('theirs' in w){ if(w.theirs) docs[p]=w.theirs; else delete docs[p]; } };
async function beside(p,doc,w){ const q='parked/'+Date.now().toString(36)+Math.random().toString(36).slice(2,8), d={...doc,label:`${doc.label} (2)`.slice(0,80)}; const r=await sendTab(q,d,''); tabs.delete(p); keepTabs(); theirs(p,w); docs[q]=r.doc; tell([p,q]); }
const setTab=(p,doc,base)=>inLine(async()=>{
  const w=tabs.get(p); if(w) base=w.base;
  try{ const r=await sendTab(p,doc,base,net?9000:4000); if(tabs.delete(p)) keepTabs(); local(p,doc?r.doc:null); return {}; }
  catch(e){ if(e.code==='table_changed' && w){ if(doc) await beside(p,doc,w); else { tabs.delete(p); keepTabs(); theirs(p,w); tell([p]); } return {beside:!!doc}; }
    if(!['offline','server','no_database'].includes(e.code)) throw e;
    tabs.set(p,{...w,doc,base}); keepTabs(); if(doc) docs[p]={...doc,pending:true,...(tableNo(p.slice(7))&&{table:tableNo(p.slice(7))})}; else delete docs[p]; tell([p]); return {offline:true}; } });
const sendTabs=()=>inLine(async()=>{ for(const [p,w] of [...tabs]){ try{ const r=await sendTab(p,w.doc,w.base); tabs.delete(p); keepTabs(); if(w.doc) docs[p]=r.doc; else delete docs[p]; tell([p]); }
  catch(e){ if(e.code==='table_changed'){ if(w.doc) await beside(p,w.doc,w); else { tabs.delete(p); keepTabs(); theirs(p,w); tell([p]); } } else if(['offline','signed_out','server','no_database'].includes(e.code)) throw e; else { tabs.delete(p); keepTabs(); } } } });
const marks=new Map();
async function sendMarks(){ for(const [p,made] of [...marks]){ try{ const {doc}=await call({do:'put',path:p,data:{made}}); docs[p]=doc; tell([p]); }catch(e){ if(e.code==='offline'||e.code==='signed_out') throw e; } if(marks.get(p)===made) marks.delete(p); keepMarks(); } }
const keepMarks=()=>kv('marks',[...marks]).catch(()=>{});
async function flush(force){
  if(marks.size && me && !gateEl) await sendMarks().catch(()=>{});
  if(tabs.size && me && !gateEl) await sendTabs().catch(()=>{});
  if(flushing || !pending.size || !me || gateEl) return; flushing=true;
  try{ for(const p of [...pending.values()].sort((a,b)=>a.off.at<b.off.at?-1:1)){
    if(p.err && !force && Date.now()-p.tried<60000) continue;
    try{ const {doc}=await call({do:'charge',id:p.id,order:p.order,offline:p.off},15000), late=pending.get(p.id)?.off.made && !doc.made;
      await tx('pending','readwrite',s=>{ s.delete(p.id); }); pending.delete(p.id); docs['orders/'+p.id]=doc; if(late) call({do:'put',path:'orders/'+p.id,data:{...doc,made:true}}).then(quiet,()=>{}); netTell(); tell(['orders/'+p.id]); }
    catch(e){ if(e.code==='offline'||e.code==='signed_out') break; p.err=e.code||'server'; p.tried=Date.now(); await tx('pending','readwrite',s=>{ s.put(p); }); netTell(); }
  } } finally{ flushing=false; }
}
let older=null, fetching=null, docs={}, rev=0, me=null, people={}, busy=null, again=false, open_; const subs=new Set(), signedIn=new Promise(r=>open_=r);
const tell = paths => subs.forEach(s=>{ if(!paths || paths.some(s.hit)) s.run(); });
function sync(){
  if(busy){ again=true; return busy; }
  return busy=(async()=>{ try{ let more; do{ again=false;
      const rev0=rev, j=await call({do:'sync',since:rev}); if(me && (j.me.id!==me.id || j.me.role!==me.role)){ location.reload(); return; }
      me=j.me; people=j.people; rev=j.rev; if('older' in j) older=j.older; more=j.more; const hit=[]; if(!rev0){ /* a full copy: drop what is no longer there */ const now=new Set(j.docs.map(x=>x[0])); for(const p in docs) if(!now.has(p) && !docs[p].pending){ delete docs[p]; hit.push(p); } } for(const [p,d] of j.docs){ if(tabs.has(p)){ tabs.get(p).theirs=d; continue; } docs[p]=d; hit.push(p); } for(const p of j.gone){ if(tabs.has(p)){ tabs.get(p).theirs=null; continue; } if(p in docs){ delete docs[p]; hit.push(p); } } if(hit.length){ awake=Date.now(); tell(hit); }
      if(!rev0 || hit.some(p=>p.startsWith('products/')||p.startsWith('parked/')||p==='config/store')) saveSnap().catch(()=>{});
    } while(more||again); } finally{ busy=null; } })();
}
/* a device starts with the newest 1,000 bills. Looking further back fetches the rest, a page at a time. True while bills for that day are still on the way */
const dayOf = iso => new Date(Date.parse(iso)+330*60000).toISOString().slice(0,10);
function missing(from){
  if(!older || dayOf(older[0])<from) return false;
  fetching ||= (async()=>{ try{ while(older && dayOf(older[0])>=from){ const j=await call({do:'older',before:older}); for(const [p,d] of j.docs) if(!(p in docs)) docs[p]=d; older=j.older; } tell(['orders/']); }
    catch(e){ await new Promise(r=>setTimeout(r,5000)); setTimeout(()=>tell(['orders/'])); } finally{ fetching=null; } })();
  return true;
}
const quiet = () => sync().then(()=>{ getCode().catch(()=>{}); return flush(); }).catch(()=>{});
const local = (p,d) => { if(d) docs[p]=d; else delete docs[p]; tell([p]); quiet(); };

const snap = p => ({ id:p.slice(p.lastIndexOf('/')+1), exists:p in docs, data:()=>docs[p]&&structuredClone(docs[p]), metadata:{fromCache:false} });
const watch = (hit,make,cb) => { const s={hit,run:()=>cb(make())}; subs.add(s); setTimeout(s.run); return ()=>subs.delete(s); };
const col = (c,ord,lim) => {
  const make=()=>{ let l=Object.keys(docs).filter(k=>k.startsWith(c+'/')).map(snap); if(ord){ const f=ord[0],d=ord[1]==='desc'?-1:1; l.sort((a,b)=>{const x=docs[c+'/'+a.id][f],y=docs[c+'/'+b.id][f];return x<y?-d:x>y?d:0}); } return {docs:lim?l.slice(0,lim):l}; };
  return { orderBy:(f,d)=>col(c,[f,d],lim), limit:n=>col(c,ord,n), get:async()=>{ await sync(); return make(); }, onSnapshot:cb=>watch(p=>p.startsWith(c+'/'),make,cb) };
};
const db = { collection:c=>col(c), doc:p=>({
  get:async()=>snap(p), onSnapshot:cb=>watch(x=>x===p,()=>snap(p),cb),
  async set(v){ const w=p.startsWith('orders/')&&pending.get(p.slice(7));
    if(w){ if(v.status==='cancelled') throw Object.assign(new Error('wait_net'),{code:'wait_net'}); w.off.made=w.doc.made=!!v.made; await tx('pending','readwrite',s=>{ if(pending.has(w.id)) s.put(w); }); docs[p]=w.doc; tell([p]); return; }
    try{ local(p,(await call({do:'put',path:p,data:v})).doc); marks.delete(p); }
    catch(e){ /* Ready works without internet too: remembered here and sent when it is back */
      if(e.code!=='offline' || !p.startsWith('orders/') || !docs[p] || v.status!==docs[p].status) throw e; marks.set(p,!!v.made); keepMarks(); docs[p]={...docs[p],made:!!v.made}; tell([p]); } },
  async delete(){ await call({do:'del',path:p}); local(p,null); } }) };
const user = { me:async()=>{ await signedIn; return {...me,avatarUrl:'icon-192.png'}; }, canEdit:async()=>true, can:async()=>true, profiles:async ids=>Object.fromEntries(ids.map(i=>[i,{name:people[i]||'Staff'}])) };
const downloads = { async save({filename,data}){
  const f=new File([data],filename,{type:data.type});
  if(navigator.standalone===true && navigator.canShare?.({files:[f]})){ try{ await navigator.share({files:[f]}); }catch(e){ if(e.name==='AbortError') return; throw e; } return; }
  const a=document.createElement('a'); a.href=URL.createObjectURL(f); a.download=filename; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),60000);
} };
window.claude = { use: async n => { if(n==='db'){ await signedIn; return db; } return {user,downloads}[n]||null; } };
window.ARCHIVE = { say, me:()=>me, missing,
  net:netState, onNet:f=>{ netSubs.add(f); }, upload:()=>flush(true),
  tab:setTab, refresh:()=>sync(),
  async charge(id,order){ await tabLine.catch(()=>{}); const w=order.tab&&tabs.get('parked/'+order.tab); if(w) order={...order,base:w.base};
    try{ if(pending.has(id)) return pending.get(id).doc; const {doc}=await call({do:'charge',id,order},net?9000:4000); if(order.tab) closeTab('parked/'+order.tab); local('orders/'+id,doc); return doc; }
    catch(e){ if(!['offline','server','no_database'].includes(e.code)) throw e;
      if(['Swiggy','Zomato'].includes(order.type)) throw Object.assign(e,{code:'app_net'}); if(!code) throw e;
      try{ return await chargeOffline(id,order); }catch(x){ throw Object.assign(new Error('offline'),{code:'offline'}); } }
  },
  edit: async (id,order,edits) => { try{ const {doc}=await call({do:'edit',id,order,edits}); local('orders/'+id,doc); return doc; }catch(e){ if(e.code==='bill_changed') quiet(); throw e.code==='offline' ? Object.assign(e,{code:'edit_net'}) : e; } },
  async expense(id,body){ try{ const {doc}=await call({do:'expense',id,...body},45000); local('expense/'+id,doc); return doc; }catch(e){ throw e.code==='offline'?Object.assign(e,{code:'exp_net'}):e; } },
  async decide(id,status,reason){ try{ const {doc}=await call({do:'decide',id,status,reason}); local('expense/'+id,doc); return doc; }catch(e){ if(e.code==='exp_done') quiet(); throw e.code==='offline'?Object.assign(e,{code:'only_net'}):e; } },
  photos: async id => (await call({do:'photos',id},30000)).photos,
  staff: async b => (await call({do:'staff',...b})).staff,
  leave: async on => { me=(await call({do:'leave',on})).me; },
  password: (current,password) => call({do:'password',current,password}),
  async signOut(){ if([...pending.values()].some(p=>!p.err) || tabs.size) throw Object.assign(new Error('pending'),{code:'pending'}); try{ await call({do:'logout'}); }catch(e){ if(e.code==='offline') throw e; } await kv('snap',null).catch(()=>{}); location.reload(); },
  async backup(){ const all={}; let after=''; do{ const j=await call({do:'backup',after}); for(const [p,d] of j.docs) all[p]=d; after=j.next; } while(after); return JSON.stringify({app:'archive-pos',saved:new Date().toISOString(),docs:all}); } };

/* ---------- the sign-in page ---------- */
const CSS=`#gate{position:fixed;inset:0;z-index:45;background:#fff;color:#000;overflow-y:auto;display:grid;place-items:center;padding:32px 24px calc(32px + env(safe-area-inset-bottom,0px))}
#gate form{width:100%;max-width:360px;display:grid;gap:16px}#gate svg.lg{height:62px;width:auto;display:block;margin:0 auto 14px}
#gate p{margin:0;color:#575757;text-align:center;font-size:15px;line-height:1.45}#gate .inp{min-height:54px;font-size:17px;border-radius:14px}
#gate .btn{min-height:58px;font-size:18px;border-radius:16px}#gate .err{color:#000;font-weight:600;min-height:22px}#gate .pw{position:relative}#gate .pw .inp{padding-right:76px;width:100%}#gate .pw button{position:absolute;right:4px;top:5px;min-height:44px;padding:0 14px;background:none;border:0;font:600 14px 'Instrument Sans',sans-serif;color:#000;text-decoration:underline;text-underline-offset:3px;cursor:pointer}`;
const field = (id,label,attrs) => `<div class="field"><label for="${id}">${label}</label>${attrs.includes('type="password"')?`<div class="pw"><input class="inp" id="${id}" ${attrs} required><button type="button" data-show>Show</button></div>`:`<input class="inp" id="${id}" ${attrs} required>`}</div>`;
let gateEl;
function gate(first){
  if(gateEl) return;
  if(!document.getElementById('gate-css')){ const st=document.createElement('style'); st.id='gate-css'; st.textContent=CSS; document.head.append(st); }
  const logo=(document.querySelector('.rail .logo svg')||document.querySelector('#rail svg'))?.outerHTML.replace('<svg','<svg class="lg"')||'<h1>archive.</h1>';
  gateEl=document.createElement('div'); gateEl.id='gate'; gateEl.setAttribute('role','dialog'); gateEl.setAttribute('aria-label',first?'Set up archive.':'Sign in');
  gateEl.innerHTML=`<form>${logo}${first?`<p>Create the Superadmin account. This can only be done once.</p>${field('g-code','Setup code','name="code" autocomplete="off" autocapitalize="characters"')}${field('g-name','Your name','name="name" autocomplete="name" maxlength="60"')}${field('g-pass','Choose a password (10 or more characters)','name="password" type="password" minlength="10" autocomplete="new-password"')}`
    :`${field('g-email','Email','name="email" type="email" autocomplete="username" autocapitalize="none" inputmode="email"')}${field('g-pass','Password','name="password" type="password" autocomplete="current-password"')}`}
    <p class="err" role="alert"></p><button class="btn primary" type="submit">${first?'Create account':'Sign in'}</button>${first?'':`${pending.size?`<p><b>${pending.size} bill${pending.size===1?'':'s'}</b> on this device will upload after you sign in.</p>`:''}<p>Forgot it? Ask the owner to set a new one.</p>`}<p><a href="privacy.html" style="color:inherit">Privacy policy</a></p></form>`;
  document.body.append(gateEl);
  gateEl.addEventListener('click',e=>{ if(!e.target.closest('[data-show]')) return; const i=e.target.previousElementSibling, on=i.type==='password'; i.type=on?'text':'password'; e.target.textContent=on?'Hide':'Show'; });
  gateEl.querySelector('form').addEventListener('submit',async e=>{ e.preventDefault(); e.stopPropagation();
    const f=e.target,b=f.querySelector('[type=submit]'),er=f.querySelector('.err'); b.disabled=true; er.textContent='';
    try{ await call({do:first?'setup':'login',...Object.fromEntries(new FormData(f))}); if(me){ location.reload(); return; } await enter(); }
    catch(x){ er.textContent=x.code==='offline'?'No connection. Try again.':say(x); b.disabled=false; } });
}
let ticking;
function begun(){ gateEl?.remove(); gateEl=null; open_(); if(!ticking) ticking=setInterval(()=>{ if(!gateEl && (pending.size || marks.size || tabs.size || (!document.hidden && Date.now()-awake<3600e3))) quiet(); },4000); addEventListener('online',()=>{ if(!gateEl) quiet(); }); }
async function enter(){ await sync(); begun(); getCode().catch(()=>{}); flush(true); }
/* opened without internet: whoever was signed in on this device carries on with the saved menu */
async function enterOffline(){ const s=await kv('snap').catch(()=>null); code=await kv('code').catch(()=>null)||null; if(!s || !code || Date.now()-s.at>30*864e5) return false; me=s.me; people=s.people; docs={...s.docs,...docs}; rev=0; begun(); return true; }
/* a screen nobody has touched, and that has had no new orders, for an hour stops asking, so the database can sleep */
let awake=Date.now(); addEventListener('pointerdown',()=>{ const slept=Date.now()-awake>3600e3; awake=Date.now(); if(slept && me && !gateEl) quiet(); },true);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden && me && !gateEl) quiet(); });
addEventListener('DOMContentLoaded',async function begin(){
  try{ for(const p of await tx('pending','readonly',s=>s.getAll())){ pending.set(p.id,p); docs['orders/'+p.id]=p.doc; } for(const [p,w] of await kv('tabs')||[]){ tabs.set(p,w); if(w.doc) docs[p]={...w.doc,pending:true,...(tableNo(p.slice(7))&&{table:tableNo(p.slice(7))})}; } for(const [p,m] of await kv('marks')||[]) marks.set(p,m); }catch(e){}
  try{ const w=await call({do:'who'},6000); if(w.me) await enter(); else { kv('snap',null).catch(()=>{}); gate(w.setup); } }
  catch(e){ if(e.code==='offline' && await enterOffline()) return; me=null; gate(false); const er=gateEl.querySelector('.err'); er.textContent=e.code==='offline'?'No connection. Trying again…':say(e);
    if(e.code==='offline'){ const go=async()=>{ if(!gateEl || me) return; try{ const w=await call({do:'who'}); if(!gateEl) return; if(w.me) await enter(); else if(w.setup){ gateEl.remove(); gateEl=null; gate(true); } else if(/^No connection/.test(er.textContent)) er.textContent=''; }catch(x){ setTimeout(go,4000); } }; setTimeout(go,4000); } }
});
if('serviceWorker' in navigator && location.protocol==='https:') addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
