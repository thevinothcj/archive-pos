/* Sign-in, and keeping this device in step with the server.
   The page asks for claude.use('db') and claude.use('user'); both wait here until someone has signed in. */
(() => {
const SAY = {
  wrong_login:'Wrong email or password.', locked:'Too many tries. Wait 15 minutes, then try again.', bad_code:'That setup code isn’t right.', password_short:'Use a password of 10 or more characters.',
  bad_email:'Check the email address.', bad_name:'Enter a name.', already_setup:'The Superadmin account already exists. Reload and sign in.', email_used:'Someone with that email is already on the list.', wrong_current:'Your current password isn’t right.',
  superadmin_only:'Only the Superadmin can do that.', not_yourself:'You can’t change your own access.', need_ref:'Type the order ID from the Swiggy or Zomato app.', ref_used:'That order ID already has a bill today.', price_changed:'A price or the GST changed. The bill is updated. Check it, then charge again.', signed_out:'Please sign in again.',
  pay_done:'That month is already paid for this person.', adv_over:'That is more than the advance they still owe.', adv_used:'This advance has already been taken back from a salary. Cancel that salary first.', net_low:'The deductions are more than the salary.', pay_changed:'Something changed for this person. Check the amount and save again.',
  menu_owner:'Only the Superadmin can change the menu and prices.', old_bill:'Only the Superadmin can cancel a bill from an earlier day.', cash_short:'The cash received is less than the total.', bad_date:'Check the joining date.',
  offline:'No connection. Your bill is still here. Try again.', no_database:'The database isn’t connected yet.', bad_data:'That couldn’t be saved.', bad_order:'Something in this bill isn’t right. Check it and try again.' };
const say = e => e.code==='disc_limit' ? `Managers can give up to ${e.max}% off. Ask the owner for more.` : e.code==='not_on_menu' ? `${e.name_} is no longer on the menu. Remove it from the bill.` : SAY[e.code] || 'Something went wrong. Try again.';
async function call(body){
  let r, j;
  try{ r = await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',signal:AbortSignal.timeout(20000)}); j = await r.json(); }
  catch(e){ throw Object.assign(new Error('offline'),{code:'offline'}); }
  if(r.ok) return j;
  if(j.error==='signed_out' && me) gate();
  throw Object.assign(new Error(j.error),{code:j.error,rates:j.rates,max:j.max,name_:j.name});
}
let older=null, fetching=null, docs={}, rev=0, me=null, people={}, busy=null, again=false, open_; const subs=new Set(), signedIn=new Promise(r=>open_=r);
const tell = paths => subs.forEach(s=>{ if(!paths || paths.some(s.hit)) s.run(); });
function sync(){
  if(busy){ again=true; return busy; }
  return busy=(async()=>{ try{ let more; do{ again=false;
      const j=await call({do:'sync',since:rev}); if(me && (j.me.id!==me.id || j.me.role!==me.role)){ location.reload(); return; }
      me=j.me; people=j.people; rev=j.rev; if('older' in j) older=j.older; more=j.more; const hit=[]; for(const [p,d] of j.docs){ docs[p]=d; hit.push(p); } for(const p of j.gone){ if(p in docs){ delete docs[p]; hit.push(p); } } if(hit.length){ awake=Date.now(); tell(hit); }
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
const quiet = () => sync().catch(()=>{});
const local = (p,d) => { if(d) docs[p]=d; else delete docs[p]; tell([p]); quiet(); };

const snap = p => ({ id:p.slice(p.lastIndexOf('/')+1), exists:p in docs, data:()=>docs[p]&&structuredClone(docs[p]), metadata:{fromCache:false} });
const watch = (hit,make,cb) => { const s={hit,run:()=>cb(make())}; subs.add(s); setTimeout(s.run); return ()=>subs.delete(s); };
const col = (c,ord,lim) => {
  const make=()=>{ let l=Object.keys(docs).filter(k=>k.startsWith(c+'/')).map(snap); if(ord){ const f=ord[0],d=ord[1]==='desc'?-1:1; l.sort((a,b)=>{const x=docs[c+'/'+a.id][f],y=docs[c+'/'+b.id][f];return x<y?-d:x>y?d:0}); } return {docs:lim?l.slice(0,lim):l}; };
  return { orderBy:(f,d)=>col(c,[f,d],lim), limit:n=>col(c,ord,n), get:async()=>{ await sync(); return make(); }, onSnapshot:cb=>watch(p=>p.startsWith(c+'/'),make,cb) };
};
const db = { collection:c=>col(c), doc:p=>({
  get:async()=>snap(p), onSnapshot:cb=>watch(x=>x===p,()=>snap(p),cb),
  async set(v){ local(p,(await call({do:'put',path:p,data:v})).doc); },
  async delete(){ await call({do:'del',path:p}); local(p,null); } }) };
const user = { me:async()=>{ await signedIn; return {...me,avatarUrl:'icon-192.png'}; }, canEdit:async()=>true, can:async()=>true, profiles:async ids=>Object.fromEntries(ids.map(i=>[i,{name:people[i]||'Staff'}])) };
const downloads = { async save({filename,data}){
  const f=new File([data],filename,{type:data.type});
  if(navigator.standalone===true && navigator.canShare?.({files:[f]})){ try{ await navigator.share({files:[f]}); }catch(e){ if(e.name==='AbortError') return; throw e; } return; }
  const a=document.createElement('a'); a.href=URL.createObjectURL(f); a.download=filename; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),60000);
} };
window.claude = { use: async n => { if(n==='db'){ await signedIn; return db; } return {user,downloads}[n]||null; } };
window.ARCHIVE = { say, me:()=>me, missing,
  async charge(id,order){ const {doc}=await call({do:'charge',id,order}); local('orders/'+id,doc); return doc; },
  staff: async b => (await call({do:'staff',...b})).staff,
  password: (current,password) => call({do:'password',current,password}),
  async signOut(){ try{ await call({do:'logout'}); }catch(e){ if(e.code==='offline') throw e; } location.reload(); },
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
    <p class="err" role="alert"></p><button class="btn primary" type="submit">${first?'Create account':'Sign in'}</button>${first?'':'<p>Forgot it? Ask the owner to set a new one.</p>'}<p><a href="privacy.html" style="color:inherit">Privacy policy</a></p></form>`;
  document.body.append(gateEl);
  gateEl.addEventListener('click',e=>{ if(!e.target.closest('[data-show]')) return; const i=e.target.previousElementSibling, on=i.type==='password'; i.type=on?'text':'password'; e.target.textContent=on?'Hide':'Show'; });
  gateEl.querySelector('form').addEventListener('submit',async e=>{ e.preventDefault(); e.stopPropagation();
    const f=e.target,b=f.querySelector('[type=submit]'),er=f.querySelector('.err'); b.disabled=true; er.textContent='';
    try{ await call({do:first?'setup':'login',...Object.fromEntries(new FormData(f))}); if(me){ location.reload(); return; } await enter(); }
    catch(x){ er.textContent=x.code==='offline'?'No connection. Try again.':say(x); b.disabled=false; } });
}
async function enter(){ await sync(); gateEl?.remove(); gateEl=null; open_(); setInterval(()=>{ if(!document.hidden && !gateEl && Date.now()-awake<3600e3) quiet(); },4000); }
/* a screen nobody has touched, and that has had no new orders, for an hour stops asking, so the database can sleep */
let awake=Date.now(); addEventListener('pointerdown',()=>{ const slept=Date.now()-awake>3600e3; awake=Date.now(); if(slept && me && !gateEl) quiet(); },true);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden && me && !gateEl) quiet(); });
addEventListener('DOMContentLoaded',async function begin(){
  try{ const w=await call({do:'who'}); if(w.me) await enter(); else gate(w.setup); }
  catch(e){ gate(false); const er=gateEl.querySelector('.err'); er.textContent=e.code==='offline'?'No connection. Trying again…':say(e);
    if(e.code==='offline'){ const go=async()=>{ if(!gateEl || me) return; try{ const w=await call({do:'who'}); if(!gateEl) return; if(w.me) await enter(); else if(w.setup){ gateEl.remove(); gateEl=null; gate(true); } else if(/^No connection/.test(er.textContent)) er.textContent=''; }catch(x){ setTimeout(go,4000); } }; setTimeout(go,4000); } }
});
if('serviceWorker' in navigator && location.protocol==='https:') addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
