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
adb shell cmd connectivity airplane-mode enable; sleep 3
run 1; sleep 14; shot 5-offline-after-first-use
adb shell pm clear $A; adb shell am start -n $A/.MainActivity; sleep 8; shot 6-offline-new
adb shell cmd connectivity airplane-mode disable; sleep 30; shot 7-back-online-by-itself
adb logcat -d | grep -E "AndroidRuntime|chromium|FATAL" | tail -40 > out/device-log.txt
true
