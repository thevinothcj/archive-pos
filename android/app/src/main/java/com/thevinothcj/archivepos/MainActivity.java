package com.thevinothcj.archivepos;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The live archive. POS, with what a web page cannot do on its own: printing, saving files and opening the delivery apps. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://archive-pos.vercel.app";
    private static final int SAVE = 1, PICK = 2;

    /** window.print() and file downloads do nothing inside an app, so both are handed to Android. */
    private static final String PAGE = "(()=>{if(window.top!==window||!window.archiveApp)return;window.ARCHIVE_APP=true;window.ARCHIVE_ANDROID=true;window.ARCHIVE_NATIVE=3;"
        + "const send=o=>archiveApp.postMessage(JSON.stringify(o));"
        // the page asks for the printer the same way in both apps, and gets its answer as a promise
        + "let no=0;const asks=new Map();archiveApp.onmessage=e=>{const r=JSON.parse(e.data),f=asks.get(r.id);asks.delete(r.id);f&&f(r.r)};"
        + "window.webkit={messageHandlers:{archive:{postMessage:m=>new Promise(f=>{asks.set(++no,f);send({k:'ask',id:no,m})})}}};"
        + "window.print=()=>{const s=document.getElementById('paper-size')?.textContent||'',k=document.querySelector('#paper .pbill')?'bill':'slip',"
        + "m=s.match(new RegExp('@page '+k+'\\\\{size:(\\\\d+)mm (\\\\d+)mm'));send({k:'print',t:document.title,w:m?+m[1]:0,h:m?+m[2]:0})};"
        + "const files=new Map(),make=URL.createObjectURL.bind(URL),drop=URL.revokeObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click;"
        + "URL.createObjectURL=b=>{const u=make(b);if(b instanceof Blob)files.set(u,b);return u};"
        + "URL.revokeObjectURL=u=>{files.delete(u);drop(u)};"
        + "HTMLAnchorElement.prototype.click=function(){const b=this.hasAttribute('download')&&files.get(this.href);if(!b)return click.call(this);"
        + "const n=this.download||'archive',r=new FileReader();r.onload=()=>send({k:'file',n,m:b.type,d:r.result.split(',')[1]||''});r.readAsDataURL(b)};})();";

    private FrameLayout root;
    private WebView web;
    private LinearLayout offline;
    private boolean failed;
    private byte[] file;
    private ValueCallback<Uri[]> picking;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        // Android draws apps behind its own bars, so keep clear of them and of the keyboard
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((v, in) -> {
            Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
        else root.setFitsSystemWindows(true);
        setContentView(root);
        // the counter tablet stays awake while the app is open
        if (getResources().getConfiguration().smallestScreenWidthDp >= 600) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        open();
    }

    private void open() {
        root.removeAllViews();
        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        Set<String> only = Set.of(ORIGIN);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(web, "archiveApp", only, (v, m, from, main, reply) -> { if (main) said(m.getData(), reply); });
            WebViewCompat.addDocumentStartJavaScript(web, PAGE, only);
        }
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        offline = offlineView();
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        load();
    }

    private void load() {
        failed = false;
        web.loadUrl(ORIGIN + "/");
    }

    private LinearLayout offlineView() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.WHITE);
        box.setClickable(true);
        box.setVisibility(View.GONE);
        int p = Math.round(24 * getResources().getDisplayMetrics().density);
        box.setPadding(p, p, p, p);
        TextView title = new TextView(this), text = new TextView(this);
        title.setText("No connection");
        title.setTextSize(28);
        title.setTextColor(Color.BLACK);
        text.setText("Check the internet on this device, then try again.");
        text.setTextSize(17);
        text.setTextColor(Color.DKGRAY);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, p / 2, 0, p);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setAllCaps(false);
        retry.setTextSize(17);
        retry.setTextColor(Color.WHITE);
        retry.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.BLACK));
        retry.setPadding(p * 3 / 2, p / 2, p * 3 / 2, p / 2);
        retry.setOnClickListener(v -> load());
        for (View v : new View[]{title, text, retry}) box.addView(v, new LinearLayout.LayoutParams(-2, -2));
        return box;
    }

    private void said(String data, JavaScriptReplyProxy reply) {
        try {
            JSONObject o = new JSONObject(data);
            if (o.getString("k").equals("print")) print(o.optString("t", "archive."), o.optInt("w"), o.optInt("h"));
            else if (o.getString("k").equals("ask")) asked(o.getInt("id"), o.getJSONObject("m"), reply);
            else if (o.getString("k").equals("file")) save(o.getString("n"), o.optString("m"), Base64.decode(o.getString("d"), Base64.DEFAULT));
        } catch (Exception e) { say("That didn't work. Try again."); }
    }

    /** Printing straight to the receipt printer. One job at a time, away from the screen. */
    private final ExecutorService printer = Executors.newSingleThreadExecutor();
    private void asked(int id, JSONObject m, JavaScriptReplyProxy reply) {
        printer.execute(() -> {
            JSONObject r = new JSONObject(), out = new JSONObject();
            try {
                try {
                    switch (m.optString("do")) {
                        case "send":
                            String host = m.optString("host");
                            byte[] data = Base64.decode(m.optString("data"), Base64.DEFAULT);
                            if (!Printer.isLocal(host) || data.length > 4000000) { r.put("error", "host"); break; }
                            r.put("reply", Base64.encodeToString(Printer.send(this, host, data, m.optInt("expect"), Math.min(m.optInt("wait", 3000), 120000), Math.min(m.optInt("connect", 5000), 60000)), Base64.NO_WRAP));
                            break;
                        case "find":
                            JSONArray found = new JSONArray();
                            for (String h : Printer.find(this)) found.put(new JSONObject().put("name", "Printer").put("host", h));
                            r.put("found", found);
                            break;
                        default: r.put("error", "unknown");
                    }
                } catch (IOException | InterruptedException | RuntimeException e) { r.put("error", "unreachable"); }
                String text = out.put("id", id).put("r", r).toString();
                runOnUiThread(() -> { if (!isDestroyed()) reply.postMessage(text); });
            } catch (JSONException e) { /* cannot happen: every value is plain text */ }
        });
    }

    @Override protected void onDestroy() { printer.shutdown(); super.onDestroy(); }

    /** Opens Android's print window, already set to the size of this bill. */
    private void print(String name, int w, int h) {
        PrintAttributes.Builder a = new PrintAttributes.Builder().setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME).setMinMargins(PrintAttributes.Margins.NO_MARGINS);
        if (w > 0 && h > 0) a.setMediaSize(new PrintAttributes.MediaSize("archive_" + w + "x" + h, w + " mm receipt", mils(w), mils(h)));
        ((PrintManager) getSystemService(Context.PRINT_SERVICE)).print(name, web.createPrintDocumentAdapter(name), a.build());
    }
    private static int mils(int mm) { return Math.round(mm / 25.4f * 1000); }

    private void save(String name, String type, byte[] data) {
        file = data;
        String t = type.split(";")[0].trim();
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(t.isEmpty() ? "application/octet-stream" : t).putExtra(Intent.EXTRA_TITLE, name);
        start(i, SAVE);
    }

    private boolean start(Intent i, int code) {
        try { startActivityForResult(i, code); return true; }
        catch (ActivityNotFoundException e) { say("This device has no app for choosing files."); return false; }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PICK && picking != null) {
            picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picking = null;
        }
        if (code == SAVE) {
            byte[] bytes = file;
            file = null;
            if (result != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) { out.write(bytes); say("Saved"); }
            catch (Exception e) { say("The file could not be saved."); }
        }
    }

    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    /** Back never closes a bill that is being rung up: it only leaves the app, which stays open behind. */
    @Override public void onBackPressed() { moveTaskToBack(true); }

    @Override protected void onStop() { super.onStop(); CookieManager.getInstance().flush(); }

    private final class Client extends WebViewClient {
        /** Swiggy, Zomato and any other site open outside the app */
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if ("https".equals(u.getScheme()) && (ORIGIN.substring(8)).equals(u.getHost())) return false;
            if (r.isForMainFrame() && Set.of("https", "tel", "mailto").contains(String.valueOf(u.getScheme())))
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { say("Nothing on this device can open that link."); }
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            failed = true;
            offline.setVisibility(View.VISIBLE);
            // keep trying quietly, so the counter opens by itself once the internet is back
            v.postDelayed(() -> { if (failed && v == web) load(); }, 4000);
        }
        @Override public void onPageFinished(WebView v, String url) {
            if (!failed) offline.setVisibility(View.GONE);
            // used only by the automatic check, never in the released app
            String js = BuildConfig.DEBUG ? getIntent().getStringExtra("js") : null;
            if (js != null) v.postDelayed(() -> v.evaluateJavascript(js, null), 4000);
        }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { root.removeAllViews(); v.destroy(); open(); return true; }
    }

    private final class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picking != null) picking.onReceiveValue(null);
            picking = cb;
            if (!start(p.createIntent(), PICK)) picking = null;
            return true;
        }
    }
}
