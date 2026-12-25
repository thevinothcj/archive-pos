/* Opens offline. Online, it always takes the newest files from the site first. */
const C='archive-pos-26', F=['./','index.html','store.js','print.js','fonts.css','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('archive-pos-')&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith((async()=>{const c=await caches.open(C);
    try{const r=await fetch(e.request,{signal:AbortSignal.timeout(4000)});if(r.ok)c.put(e.request,r.clone());return r}
    catch(x){return (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'&&await c.match('index.html'))||Response.error()}})());
});
