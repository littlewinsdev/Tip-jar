package com.littlewinsdev.tipjar;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Insets;
import android.graphics.Color;
import android.widget.FrameLayout;
import android.view.WindowInsetsController;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.*;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.io.OutputStream;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public class MainActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private static final int PICK_FILE = 202, SAVE_FILE = 203;
    private static final String LIVE_ORIGIN = "https://littlewinsdev.github.io";
    private static final String QA_ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = BuildConfig.PRIVATE_QA ? QA_ORIGIN + "/assets/index.html" : LIVE_ORIGIN + "/Tip-jar/";
    private static final int EXPORT_LIMIT = 24 * 1024 * 1024;
    private byte[] pendingExport;
    private JavaScriptReplyProxy pendingReply;
    private boolean saving;

    private boolean allowed(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || (uri.getPort()!=-1 && uri.getPort()!=443)) return false;
        String path = uri.getPath();
        return path != null && (BuildConfig.PRIVATE_QA
            ? "appassets.androidplatform.net".equals(uri.getHost()) && path.startsWith("/assets/")
            : "littlewinsdev.github.io".equals(uri.getHost()) && path.startsWith("/Tip-jar/"));
    }
    private void respond(JavaScriptReplyProxy reply, String result) {
        if (reply != null) try { reply.postMessage(result); } catch (RuntimeException ignored) {}
    }
    private void finishSave(String result) {
        JavaScriptReplyProxy reply = pendingReply;
        pendingReply = null; pendingExport = null; saving = false;
        respond(reply,result);
    }
    private void requestSave(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean mainFrame, JavaScriptReplyProxy reply) {
        String expected = BuildConfig.PRIVATE_QA ? QA_ORIGIN : LIVE_ORIGIN;
        if (!mainFrame || !expected.equals(sourceOrigin.toString()) || !allowed(Uri.parse(view.getUrl()==null ? "" : view.getUrl()))) { respond(reply,"error"); return; }
        if (saving || pendingExport != null) { respond(reply,"error"); return; }
        try {
            String raw = message.getData();
            if (raw==null || raw.length()>EXPORT_LIMIT) throw new IllegalArgumentException("size");
            JSONObject obj = new JSONObject(raw);
            String name=obj.getString("name"), mime=obj.getString("type");
            boolean json = "tip-jar-backup.json".equals(name) && "application/json".equals(mime);
            boolean csv = "tip-jar-shifts.csv".equals(name) && "text/csv".equals(mime);
            if (!json && !csv) throw new IllegalArgumentException("type");
            if (!(obj.get("data") instanceof String)) throw new IllegalArgumentException("data");
            byte[] bytes=obj.getString("data").getBytes(StandardCharsets.UTF_8);
            if(bytes.length>EXPORT_LIMIT) throw new IllegalArgumentException("size");
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime); intent.putExtra(Intent.EXTRA_TITLE,name);
            pendingExport=bytes; pendingReply=reply; saving=true;
            startActivityForResult(intent,SAVE_FILE);
        } catch(Exception e) {
            pendingExport=null; pendingReply=null; saving=false;
            respond(reply,"error");
        }
    }
    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        // Never enable WebView inspection in production; only the isolated QA package.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.PRIVATE_QA);
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder().addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!BuildConfig.PRIVATE_QA) return super.shouldInterceptRequest(view,request);
                WebResourceResponse local=allowed(request.getUrl())?loader.shouldInterceptRequest(request.getUrl()):null;
                return local != null ? local : new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri=request.getUrl();
                if (allowed(uri)) return false;
                if (!BuildConfig.PRIVATE_QA && request.isForMainFrame() && "https".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,uri)); } catch(Exception ignored) {}
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!allowed(Uri.parse(view.getUrl()==null?"":view.getUrl()))) return false;
                if(fileCallback!=null) fileCallback.onReceiveValue(null);
                fileCallback=callback;
                try {
                    Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE); i.setType("application/json");
                    startActivityForResult(i,PICK_FILE); return true;
                } catch(Exception e) { fileCallback=null; return false; }
            }
        });
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web,"TipJarExport",
                Collections.singleton(BuildConfig.PRIVATE_QA ? QA_ORIGIN : LIVE_ORIGIN), this::requestSave);
        }
        if(Build.VERSION.SDK_INT>=35) {
            // Keep the actual WebView bounds inside system bars, cutouts and IME.
            // Padding the scrolling WebView itself can still draw content under navigation.
            FrameLayout root=new FrameLayout(this);
            root.setBackgroundColor(Color.rgb(25,59,55));
            root.addView(web,new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,FrameLayout.LayoutParams.MATCH_PARENT));
            root.setOnApplyWindowInsetsListener((v,insets)-> {
                Insets safe=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
                return WindowInsets.CONSUMED;
            });
            setContentView(root);
            WindowInsetsController controller=getWindow().getInsetsController();
            if(controller!=null) controller.setSystemBarsAppearance(0,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            root.requestApplyInsets();
        } else {
            setContentView(web);
        }
        if(savedInstanceState==null || web.restoreState(savedInstanceState)==null) web.loadUrl(HOME);
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode==PICK_FILE && fileCallback!=null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode,data)); fileCallback=null;
        } else if(requestCode==SAVE_FILE) {
            if(resultCode!=RESULT_OK || data==null || data.getData()==null) { finishSave("cancelled"); return; }
            byte[] bytes=pendingExport; Uri uri=data.getData();
            if(bytes==null || !"content".equals(uri.getScheme())) { finishSave("error"); return; }
            new Thread(()->{
                String result="error";
                try(OutputStream out=getContentResolver().openOutputStream(uri,"w")) {
                    if(out==null) throw new IllegalStateException("No output stream");
                    out.write(bytes); out.flush();
                    result="saved";
                } catch(Exception ignored) { result="error"; }
                final String status=result;
                runOnUiThread(()->finishSave(status));
            },"tipjar-export").start();
        }
    }
    @Override protected void onSaveInstanceState(Bundle outState) { web.saveState(outState); super.onSaveInstanceState(outState); }
    @Override protected void onDestroy() {
        if(fileCallback!=null) fileCallback.onReceiveValue(null);
        fileCallback=null; pendingReply=null; pendingExport=null;
        if(web!=null) web.destroy();
        super.onDestroy();
    }
    @Override public void onBackPressed() { if(web.canGoBack())web.goBack(); else super.onBackPressed(); }
}
