/* Sign-in, and keeping this device in step with the server.
   The page asks for claude.use('db') and claude.use('user'); both wait here until someone has signed in. */
(() => {
const SAY = {
  wrong_login:'Wrong email or password.', locked:'Too many tries. Wait 15 minutes, then try again.', bad_code:'That setup code isn’t right.', password_short:'Use a password of 10 or more characters.',
  bad_email:'Check the email address.', bad_name:'Enter a name.', already_setup:'The Superadmin account already exists. Reload and sign in.', email_used:'Someone with that email is already on the list.', wrong_current:'Your current password isn’t right.',
  superadmin_only:'Only the Superadmin can do that.', not_yourself:'You can’t change your own access.', need_ref:'Type the order ID from the Swiggy or Zomato app.', ref_used:'That order ID already has a bill today.', price_changed:'A price or the GST changed. The bill is updated. Check it, then charge again.', signed_out:'Please sign in again.',
  pay_done:'That month is already paid for this person.', adv_over:'That is more than the advance they still owe.', adv_used:'This advance has already been taken back from a salary. Cancel that salary first.', net_low:'The deductions are more than the salary.', pay_changed:'Something changed for this person. Check the amount and save again.',
  bad_date:'Check the joining date.',
  offline:'No connection. Your bill is still here. Try again.', no_database:'The database isn’t connected yet.', bad_data:'That couldn’t be saved.', bad_order:'Something in this bill isn’t right. Check it and try again.' };
const say = e => e.code==='not_on_menu' ? `${e.name_} is no longer on the menu. Remove it from the bill.` : SAY[e.code] || 'Something went wrong. Try again.';
async function call(body){
  let r, j;
  try{ r = await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',signal:AbortSignal.timeout(20000)}); j = await r.json(); }
  catch(e){ throw Object.assign(new Error('offline'),{code:'offline'}); }
  if(r.ok) return j;
  if(j.error==='signed_out' && me) gate();
  throw Object.assign(new Error(j.error),{code:j.error,rates:j.rates,name_:j.name});
}
let docs={}, rev=0, me=null, people={}, busy=null, again=false, open_; const subs=new Set(), signedIn=new Promise(r=>open_=r);
const tell = paths => subs.forEach(s=>{ if(!paths || paths.some(s.hit)) s.run(); });
function sync(){
  if(busy){ again=true; return busy; }
  return busy=(async()=>{ try{ let more; do{ again=false;
      const j=await call({do:'sync',since:rev}); if(me && (j.me.id!==me.id || j.me.role!==me.role)){ location.reload(); return; }
      me=j.me; people=j.people; rev=j.rev; more=j.more; const hit=[]; for(const [p,d] of j.docs){ docs[p]=d; hit.push(p); } for(const p of j.gone){ if(p in docs){ delete docs[p]; hit.push(p); } } if(hit.length){ awake=Date.now(); tell(hit); }
    } while(more||again); } finally{ busy=null; } })();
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
window.ARCHIVE = { say, me:()=>me,
  async charge(id,order){ const {doc}=await call({do:'charge',id,order}); local('orders/'+id,doc); return doc; },
  staff: async b => (await call({do:'staff',...b})).staff,
  password: (current,password) => call({do:'password',current,password}),
  async signOut(){ try{ await call({do:'logout'}); }catch(e){ if(e.code==='offline') return; } location.reload(); },
  async backup(){ const all={}; let after=''; do{ const j=await call({do:'backup',after}); for(const [p,d] of j.docs) all[p]=d; after=j.next; } while(after); return JSON.stringify({app:'archive-pos',saved:new Date().toISOString(),docs:all}); } };

/* ---------- the sign-in page ---------- */
let gateEl;
function gate(first){
  if(gateEl) return;
  const I=window.ICONS, f=(id,label,ic,attrs,x='')=>`<div class="field"><div class="lb"><label for="${id}">${label}</label>${x}</div><div class="fi">${ic}<input class="inp" id="${id}" ${attrs} required>${attrs.includes('type="password"')?`<button type="button" data-show aria-label="Show password">${I.eyeoff}</button>`:''}</div></div>`;
  gateEl=document.createElement('div'); gateEl.id='gate'; gateEl.setAttribute('role','dialog'); gateEl.setAttribute('aria-label',first?'Set up archive.':'Sign in');
  gateEl.innerHTML=`<div class="pic"><div class="lg"><span class="fl">${I.flower}</span>${I.logo}</div><p>${I.pin}Archive Coffee &nbsp;·&nbsp; Alwarpet, Chennai</p></div><div class="side"><form><span class="art" aria-hidden="true" style="--a:url(img/art-cup.webp)"></span>
    ${first?`<h1>Welcome</h1><p>Create the owner account. This can only be done once.</p>${f('g-code','Setup code',I.lock,'name="code" autocomplete="off" autocapitalize="characters"')}${f('g-name','Your name',I.user,'name="name" autocomplete="name" maxlength="60"')}${f('g-pass','Choose a password (10 or more characters)',I.lock,'name="password" type="password" minlength="10" autocomplete="new-password"')}`
    :`<h1>Welcome back</h1><p>Sign in to Archive Coffee.</p>${f('g-email','Email address',I.mail,'name="email" type="email" autocomplete="username" autocapitalize="none" inputmode="email" placeholder="Enter your email"')}${f('g-pass','Password',I.lock,'name="password" type="password" autocomplete="current-password" placeholder="Enter your password"','<button type="button" data-help>Forgot password?</button>')}<label class="rm"><input type="checkbox" name="remember" value="1" checked>Remember me on this device</label>`}
    <div class="err" role="alert"></div><button class="go" type="submit">${first?'Create account':'Sign in'} ${I.right}</button></form><div class="ft"><span>${I.flower}Analog Solutions</span><button type="button" data-help>${I.help}Need help?</button></div></div>`;
  document.body.append(gateEl);
  const er=gateEl.querySelector('.err');
  gateEl.addEventListener('click',e=>{ const s=e.target.closest('[data-show]'); if(e.target.closest('[data-help]')) er.textContent='Ask the owner to set a new password for you in Settings, Staff & roles.';
    if(!s) return; const i=s.previousElementSibling, on=i.type==='password'; i.type=on?'text':'password'; s.innerHTML=on?I.eye:I.eyeoff; s.setAttribute('aria-label',on?'Hide password':'Show password'); });
  gateEl.querySelector('form').addEventListener('submit',async e=>{ e.preventDefault(); e.stopPropagation();
    const f=e.target,b=f.querySelector('[type=submit]'),d=Object.fromEntries(new FormData(f)); b.disabled=true; er.textContent='';
    try{ await call({do:first?'setup':'login',...d,remember:first||!!d.remember}); if(me){ location.reload(); return; } await enter(); }
    catch(x){ er.textContent=x.code==='offline'?'No connection. Try again.':say(x); b.disabled=false; } });
}
async function enter(){ await sync(); gateEl?.remove(); gateEl=null; open_(); setInterval(()=>{ if(!document.hidden && !gateEl && Date.now()-awake<3600e3) quiet(); },4000); }
/* a screen nobody has touched, and that has had no new orders, for an hour stops asking, so the database can sleep */
let awake=Date.now(); addEventListener('pointerdown',()=>{ const slept=Date.now()-awake>3600e3; awake=Date.now(); if(slept && me && !gateEl) quiet(); },true);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden && me && !gateEl) quiet(); });
addEventListener('DOMContentLoaded',async function begin(){
  try{ const w=await call({do:'who'}); if(w.me) await enter(); else gate(w.setup); }
  catch(e){ gate(false); gateEl.querySelector('.err').textContent=e.code==='offline'?'No connection. Reload when you’re back online.':say(e); }
});
if('serviceWorker' in navigator && location.protocol==='https:') addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
