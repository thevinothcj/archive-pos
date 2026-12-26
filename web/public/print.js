/* Prints straight to a receipt printer on the shop's network, from the iPhone, iPad and Android apps.
   The page draws the bill as a black and white picture, so ₹ and the logo print exactly. The app only carries the bytes to the printer. */
(() => {
const app = () => window.webkit?.messageHandlers?.archive, has = () => (window.ARCHIVE_NATIVE||0) >= 2 && !!app();
const ask = m => app().postMessage(m);
const fail = (code,more) => Object.assign(new Error(code),{code,...more});
const SAY = { unreachable:'The printer did not answer. Check that it is on and on the same Wi-Fi.', cover:'The printer cover is open.', paper:'The printer is out of paper.', off:'The printer is not ready. Check its lights.', unsure:'The printer did not confirm this bill. Check the paper before printing it again.', host:'That is not a printer address on your network.' };

/* ---------- drawing ---------- */
/* walks what is on the page and draws the same words, lines and logo at the printer's own dot size */
function draw(el, dots){
  const box=el.getBoundingClientRect(), k=dots/box.width, H=Math.ceil(box.height*k), cv=document.createElement('canvas'); cv.width=dots; cv.height=H;
  const g=cv.getContext('2d',{willReadFrequently:true}); g.fillStyle='#fff'; g.fillRect(0,0,dots,H); g.fillStyle='#000'; g.textBaseline='alphabetic';
  const X=x=>(x-box.left)*k, Y=y=>(y-box.top)*k, r=document.createRange();
  const put=(t,q,cs)=>{ const ls=parseFloat(cs.letterSpacing)||0; g.font=`${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize)*k}px ${cs.fontFamily}`; const m=g.measureText(t), a=m.fontBoundingBoxAscent, d=m.fontBoundingBoxDescent, base=Y(q.top)+(q.height*k-(a+d))/2+a;
    if(!ls){ g.fillText(t,X(q.left),base); return; } let x=X(q.left); for(const c of t){ g.fillText(c,x,base); x+=g.measureText(c).width+ls*k; } };
  const walk=n=>{
    if(n.nodeType===3){ const cs=getComputedStyle(n.parentElement), s=n.data;
      for(const w of s.matchAll(/\S+/g)){ const one=(a,b)=>{ r.setStart(n,a); r.setEnd(n,b); const q=[...r.getClientRects()].filter(x=>x.width); if(!q.length) return;
          if(q.length>1 && b-a>1){ for(let i=a;i<b;i++) one(i,i+1); return; } let t=s.slice(a,b); if(cs.textTransform==='uppercase') t=t.toUpperCase(); put(t,q[0],cs); }; one(w.index,w.index+w[0].length); }
      return; }
    if(n.nodeType!==1) return; const cs=getComputedStyle(n); if(cs.display==='none'||cs.visibility==='hidden') return;
    if(n.localName==='svg'){ for(const p of n.querySelectorAll('path')){ const m=p.getScreenCTM(); g.save(); g.setTransform(m.a*k,m.b*k,m.c*k,m.d*k,X(m.e),Y(m.f)); g.fill(new Path2D(p.getAttribute('d')),p.getAttribute('fill-rule')||'nonzero'); g.restore(); } return; }
    const q=n.getBoundingClientRect(); for(const [side,y] of [['Top',q.top],['Bottom',q.bottom]]) if(parseFloat(cs[`border${side}Width`])>0 && cs[`border${side}Style`]!=='none'){ const dash=cs[`border${side}Style`]==='dashed', y0=Math.min(H-2,Math.max(0,Math.round(Y(y))-(side==='Bottom'?2:0))); for(let x=Math.round(X(q.left));x<X(q.right);x+=dash?12:dots) g.fillRect(x,y0,dash?7:Math.min(dots,q.width*k),2); }
    n.childNodes.forEach(walk);
  };
  walk(el); return cv;
}
/* 1 bit a dot, in strips. GS ( L functions 112 and 50, the ones Epson recommends */
function escpos(canvases){
  const out=[0x1B,0x40]; // start clean
  for(const cv of canvases){ const w=cv.width, bw=w>>3, px=cv.getContext('2d').getImageData(0,0,w,cv.height).data;
    for(let y0=0;y0<cv.height;y0+=240){ const h=Math.min(240,cv.height-y0), n=10+bw*h; out.push(0x1D,0x28,0x4C,n&255,n>>8,48,112,48,1,1,49,w&255,w>>8,h&255,h>>8);
      for(let y=y0;y<y0+h;y++) for(let b=0;b<bw;b++){ let v=0; for(let i=0;i<8;i++){ const o=(y*w+b*8+i)*4; if(px[o]*.3+px[o+1]*.59+px[o+2]*.11<150) v|=128>>i; } out.push(v); }
      out.push(0x1D,0x28,0x4C,2,0,48,50); }
    out.push(0x1D,0x56,66,0); } // feed and cut
  out.push(0x1D,0x72,1); // "tell me when you get here": the reply means everything before it has been handled
  return Uint8Array.from(out);
}
const b64 = u => { let s=''; for(let i=0;i<u.length;i+=8192) s+=String.fromCharCode(...u.subarray(i,i+8192)); return btoa(s); }, un64 = s => Uint8Array.from(atob(s||''),c=>c.charCodeAt(0));
async function send(host,bytes,expect,wait,connect){ const j=await ask({do:'send',host,data:b64(bytes),expect,wait,connect}); if(j.error) throw fail(j.error==='host'?'host':'unreachable'); return un64(j.reply); }
let line=Promise.resolve();
function job(host,canvases,first){ const run=async()=>{
  const s=await send(host,Uint8Array.of(0x10,4,1,0x10,4,2,0x10,4,4),3,2000,first?30000:5000);
  if(s.length===3){ if(s[2]&0x60) throw fail('paper'); if(s[1]&4) throw fail('cover'); if(s[0]&8) throw fail('off'); }
  const rows=canvases.reduce((n,c)=>n+c.height,0), ok=await send(host,escpos(canvases),1,6000+rows*6,5000); if(!ok.length) throw fail('unsure');
 }; return line=line.catch(()=>{}).then(run); }
window.PRINTER = { has, draw, escpos, job, say:e=>SAY[e.code]||SAY.unreachable, find:async()=>{ const j=await ask({do:'find'}); return j.found||[]; },
  good:h=>/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) && /^(\d{1,3}\.){3}\d{1,3}$/.test(h) && h.split('.').every(x=>+x<256) };
window.APPLOCK = { has:()=>has()&&!window.ARCHIVE_ANDROID /* the Android app has no lock yet */, get:()=>ask({do:'lock.get'}), set:minutes=>ask({do:'lock.set',minutes}) };
})();
