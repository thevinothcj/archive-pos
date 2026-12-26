# Opens the app the way staff would, then tries printing, saving a file and having no internet
A=com.thevinothcj.archivepos
shot() { adb exec-out screencap -p > out/$1.png; }
run() { adb shell am force-stop $A; adb shell "am start -n $A/.MainActivity --es js '$1'"; }
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
adb shell am start -n $A/.MainActivity; sleep 1; shot 1-splash; sleep 25; shot 2-open
run 'document.body.insertAdjacentHTML("beforeend","<style id=paper-size>@page bill{size:80mm 160mm;margin:0}</style><div id=paper><div class=pbill>TEST BILL</div></div>");window.print()'; sleep 20; shot 3-print
adb shell input keyevent BACK; sleep 2
run 'const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["a,b"],{type:"text/csv"}));a.download="archive-test.csv";a.click()'; sleep 16; shot 4-save
adb shell input keyevent BACK; sleep 2
# a pretend receipt printer on this computer, which the emulator sees at 10.0.2.2: it answers the way an Epson does
python3 -u - > out/printer.txt 2>&1 <<'PY' &
import socket
s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(('0.0.0.0',9100)); s.listen(20)
while True:
    c,_=s.accept(); c.settimeout(20); d=b''
    try:
        while True:
            b=c.recv(65536)
            if not b: break
            d+=b
            if d==bytes([16,4,1,16,4,2,16,4,4]): c.sendall(bytes([0x12,0x12,0x12]))
            if d.endswith(bytes([0x1d,0x72,1])): c.sendall(b'\0')
    except Exception as e: print('ended',e)
    print('call',len(d),d[:12].hex(),d[-3:].hex()); c.close()
PY
PP=$!
run '(async()=>{const o={};const t=async(k,f)=>{try{o[k]=await f()}catch(e){o[k]="error "+(e.code||e.message)}};const c=document.createElement("canvas");c.width=576;c.height=700;const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,576,700);g.fillStyle="#000";g.font="60px serif";g.fillText("TEST BILL",40,100);o.has=PRINTER.has();await t("find",()=>PRINTER.find());await t("print",async()=>{await PRINTER.job("10.0.2.2",[c]);return "printed"});await t("again",async()=>{await PRINTER.job("10.0.2.2",[c,c]);return "printed"});await t("nobody",()=>PRINTER.job("10.0.2.99",[c]));await t("internet",()=>PRINTER.job("8.8.8.8",[c]));console.log("SELFTEST "+JSON.stringify(o))})()'; sleep 45
kill $PP
adb logcat -d | grep SELFTEST > out/selftest.txt
adb shell cmd connectivity airplane-mode enable; sleep 3
run 1; sleep 14; shot 5-offline-after-first-use
adb shell pm clear $A; adb shell am start -n $A/.MainActivity; sleep 8; shot 6-offline-new
adb shell cmd connectivity airplane-mode disable; sleep 30; shot 7-back-online-by-itself
adb logcat -d | grep -E "AndroidRuntime|chromium|FATAL" | tail -40 > out/device-log.txt
true
