/* Opens offline. Online, it always takes the newest files from the site first. */
const C='archive-pos-20', F=['./', 'index.html', 'app.css', 'opening.js', 'app.js', 'store.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'fonts/mono-inr.woff2', 'fonts/mono.woff2', 'fonts/sans-inr.woff2', 'fonts/sans.woff2', 'fonts/serif-inr.woff2', 'fonts/serif.woff2', 'img/americano.webp', 'img/art-cup.webp', 'img/art-moka.webp', 'img/art-togo.webp', 'img/beans-big.webp', 'img/branch.webp', 'img/cappuccino.webp', 'img/cortado.webp', 'img/espresso-tonic.webp', 'img/espresso.webp', 'img/flat-white.webp', 'img/hot-chocolate.webp', 'img/irish-velvet.webp', 'img/latte.webp', 'img/login.webp', 'img/m-bag.webp', 'img/m-beans.webp', 'img/m-chocolate.webp', 'img/m-cups.webp', 'img/m-matcha.webp', 'img/m-milk.webp', 'img/m-oat-milk.webp', 'img/m-sugar.webp', 'img/m-syrup.webp', 'img/mocha.webp', 'img/spanish-latte.webp', 'img/vietnamese-coffee.webp'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('archive-pos-')&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith((async()=>{const c=await caches.open(C);
    try{const r=await fetch(e.request,{signal:AbortSignal.timeout(4000)});if(r.ok)c.put(e.request,r.clone());return r}
    catch(x){return (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'&&await c.match('index.html'))||Response.error()}})());
});
