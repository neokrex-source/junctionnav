package io.github.neokrexsource.junctionnav;

import android.annotation.SuppressLint;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens a Google Maps link in a hidden browser page, as a browser would, and answers with the
 * address Google Maps moves to once its scripts have found the place
 * (/maps/place/<name>/@<lat>,<lng>,<zoom>z/data=...!3d<lat>!4d<lng>...). A named place's share link
 * (maps.google.com/?q=Name,+Address&ftid=0x...:0x...) has no coordinates of its own, and the page
 * Google sends for it has none either: only its scripts look the place up.
 */
@CapacitorPlugin(name = "MapsPlace")
public class MapsPlacePlugin extends Plugin {

    /** As a desktop browser, Google sends its full Maps page (a phone's would offer the Maps app instead). */
    static final String DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void find(PluginCall call) {
        String url = call.getString("url");
        int timeout = call.getInt("timeout", 20000);
        if (url == null || !url.startsWith("https://")) {
            call.reject("Not a Google Maps link");
            return;
        }
        getActivity().runOnUiThread(() -> {
            WebView web = new WebView(getContext());
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setUserAgentString(DESKTOP_UA);
            // Only where the place is matters: no map pictures.
            s.setBlockNetworkImage(true);
            web.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    // Stay on the web: never hand over to another app (intent: links to the Maps app).
                    String u = request.getUrl().toString();
                    return !(u.startsWith("https://") || u.startsWith("http://"));
                }
            });
            // Laid out at a desktop size but never shown.
            ViewGroup root = (ViewGroup) getActivity().getWindow().getDecorView();
            web.setVisibility(View.INVISIBLE);
            root.addView(web, new FrameLayout.LayoutParams(1280, 800));
            Handler handler = new Handler(Looper.getMainLooper());
            long started = System.currentTimeMillis();
            Runnable poll = new Runnable() {
                @Override
                public void run() {
                    String at = web.getUrl();
                    boolean found = at != null && at.contains("!3d") && at.contains("!4d");
                    if (!found && System.currentTimeMillis() - started < timeout) {
                        handler.postDelayed(this, 250);
                        return;
                    }
                    web.stopLoading();
                    root.removeView(web);
                    web.destroy();
                    if (found) {
                        JSObject ret = new JSObject();
                        ret.put("url", at);
                        call.resolve(ret);
                    } else {
                        call.reject("Google Maps did not show where the place is", "NOT_FOUND");
                    }
                }
            };
            web.loadUrl(url);
            handler.postDelayed(poll, 500);
        });
    }
}
