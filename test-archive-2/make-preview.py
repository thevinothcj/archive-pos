import re,base64,os
import sys
H=os.path.dirname(os.path.abspath(__file__))+'/';P=H+'../web/public/';rd=lambda f:open(P+f).read()
b64=lambda f:base64.b64encode(open(P+f,'rb').read()).decode()
css=rd('app.css');css=re.sub(r'url\((fonts/[\w-]+\.woff2)\)',lambda m:f"url(data:font/woff2;base64,{b64(m[1])})",css);css=css.replace('url(img/login.webp)',f"url(data:image/webp;base64,{b64('img/login.webp')})")
imgs={f'img/{f}':'data:image/webp;base64,'+b64('img/'+f) for f in sorted(os.listdir(P+'img')) if f!='login.webp'}
import json
arts={k:v for k,v in imgs.items() if '/art-' in k or 'branch' in k}
css+=':root{'+''.join(f"--{re.sub(r'[^a-z]','-',k[4:-5])}:url({v});" for k,v in arts.items())+'}'
js=rd('app.js')
js=js.replace("url(img/${n==='branch'?'':'art-'}${n}.webp)","var(--${n==='branch'?'':'art-'}${n})")
js=js.replace('src="img/${base.replace(/ /g,\'-\')}.webp"','src="${IMG[`img/${base.replace(/ /g,\'-\')}.webp`]}"').replace('src="img/m-${f}.webp"','src="${IMG[`img/m-${f}.webp`]}"').replace('img/beans-big.webp',imgs['img/beans-big.webp'])
assert 'src="img/' not in js
st=rd('store.js').replace('url(img/art-cup.webp)','var(--art-cup)')
st=re.sub(r"if\('serviceWorker' in navigator.*?\n",'\n',st)
menu=open(P+'../lib/menu.js').read();menu=menu[menu.index('['):].rstrip().rstrip(';')
demo='const MENU='+menu+';\n'+open(H+'sample-shop.js').read()
im='const IMG='+json.dumps({k:v for k,v in imgs.items() if k not in arts})+';'
js=js.replace('claude.','shopkit.').replace('window.claude','window.shopkit');st=st.replace('window.claude ','window.shopkit ')
assert 'window.shopkit =' in st
h=rd('index.html')
h=re.sub(r'<link rel="(manifest|icon)".*?\n','',h).replace('<link rel="stylesheet" href="app.css">','<style>'+css+'</style>').replace('<title>Archive Coffee</title>','<title>Archive POS 2 preview</title>\n<meta name="claude:search" content="Working preview of version 2 of the archive. coffee POS, with sample data. Take orders, collect payment, and look through orders, analytics, purchases, inventory, petty cash and settings. Deep green and lime coffee-shop till.">')
sub=lambda t,s:'<script>'+s.replace('</script>','<\\/script>')+'</script>'
h=h.replace('<script src="store.js"></script>',sub(0,demo)+sub(0,st)).replace('<script src="opening.js"></script>',sub(0,rd('opening.js'))).replace('<script src="app.js"></script>',sub(0,im+'\n'+js))
open(H+'index.html','w').write(h);print(len(h))
