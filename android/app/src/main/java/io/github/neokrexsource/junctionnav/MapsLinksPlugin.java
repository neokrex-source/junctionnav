package io.github.neokrexsource.junctionnav;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;

/**
 * Google Maps links (maps.app.goo.gl/..., google.com/maps/...) and this app. Android opens a link
 * in the one app the user has chosen for its address (Settings, Open by default; Google Maps
 * holds them until the user lets go there), else in the browser. This answers which of them open
 * here, opens those Settings pages, and keeps the app's own "Google Maps" buttons going to Google
 * Maps (or the browser) once Google Maps links open here.
 */
@CapacitorPlugin(name = "MapsLinks")
public class MapsLinksPlugin extends Plugin {

    static final String GOOGLE_MAPS = "com.google.android.apps.maps";

    /** A Google Maps link of each address, to ask Android which app it opens in now. */
    static final String[][] SAMPLES = {
        { "maps.app.goo.gl", "https://maps.app.goo.gl/AbCdEfGh1234567" },
        { "maps.google.com", "https://maps.google.com/?q=3.139,101.6869" },
        { "www.google.com", "https://www.google.com/maps/@3.139,101.6869,15z" },
        { "google.com", "https://google.com/maps/@3.139,101.6869,15z" },
        { "goo.gl", "https://goo.gl/maps/AbCd" },
    };

    /**
     * The Android version, whether Google Maps is installed, each link address's state for this app
     * (chosen by the user or not), and which app Android opens a link of each address in now: this
     * one, Google Maps, the browser or another app, or a chooser.
     */
    @PluginMethod
    public void state(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("googleMaps", installed(GOOGLE_MAPS));
        JSObject opens = new JSObject();
        JSObject apps = new JSObject();
        PackageManager pm = getContext().getPackageManager();
        for (String[] s : SAMPLES) {
            Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse(s[1])).addCategory(Intent.CATEGORY_BROWSABLE);
            ResolveInfo ri = pm.resolveActivity(link, PackageManager.MATCH_DEFAULT_ONLY);
            String who = ri == null || ri.activityInfo == null ? "" : ri.activityInfo.packageName;
            opens.put(
                s[0],
                who.equals(getContext().getPackageName())
                    ? "self"
                    : who.equals(GOOGLE_MAPS) ? "googleMaps" : who.equals("android") || who.isEmpty() ? "chooser" : "other"
            );
            // Which app that is, by name, to say where to turn it off.
            if (!who.isEmpty() && !who.equals("android")) {
                JSObject app = new JSObject();
                app.put("package", who);
                try {
                    app.put("name", pm.getApplicationLabel(ri.activityInfo.applicationInfo).toString());
                } catch (Exception e) {
                    app.put("name", who);
                }
                apps.put(s[0], app);
            }
        }
        ret.put("opens", opens);
        ret.put("apps", apps);
        JSObject hosts = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                DomainVerificationManager dvm = getContext().getSystemService(DomainVerificationManager.class);
                DomainVerificationUserState st = dvm.getDomainVerificationUserState(getContext().getPackageName());
                if (st != null) {
                    ret.put("allowed", st.isLinkHandlingAllowed());
                    for (Map.Entry<String, Integer> e : st.getHostToStateMap().entrySet()) {
                        int v = e.getValue();
                        hosts.put(
                            e.getKey(),
                            v == DomainVerificationUserState.DOMAIN_STATE_VERIFIED
                                ? "verified"
                                : v == DomainVerificationUserState.DOMAIN_STATE_SELECTED ? "selected" : "none"
                        );
                    }
                }
            } catch (Exception e) {
                // Not to be had on this phone: no addresses.
            }
        }
        ret.put("hosts", hosts);
        call.resolve(ret);
    }

    /** Opens Android's "Open by default" page for this app ({app: "self"}) or for Google Maps ({app: "googleMaps"}). */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String pkg = "googleMaps".equals(call.getString("app", "self")) ? GOOGLE_MAPS : getContext().getPackageName();
        Uri uri = Uri.parse("package:" + pkg);
        Intent page = new Intent(
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS : Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            uri
        );
        try {
            getActivity().startActivity(page);
            call.resolve();
            return;
        } catch (ActivityNotFoundException e) {
            // Not on this phone: the app's own page.
        }
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Settings could not be opened");
        }
    }

    /**
     * The app's own Google Maps links (a place's "Google Maps" button) open in Google Maps, or the
     * browser without it: never back in this app, which may be the one Android opens them in.
     */
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (!isGoogleMapsLink(url)) return null;
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).setPackage(GOOGLE_MAPS));
            return true;
        } catch (ActivityNotFoundException e) {
            // No Google Maps: the browser.
        }
        Intent web = new Intent(Intent.ACTION_VIEW, url);
        web.setSelector(Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER));
        try {
            getActivity().startActivity(web);
        } catch (ActivityNotFoundException e) {
            // Nothing to open it with.
        }
        return true;
    }

    /** maps.app.goo.gl/..., maps.google.(country)/..., google.(country)/maps..., goo.gl/maps/... */
    static boolean isGoogleMapsLink(Uri url) {
        String scheme = url.getScheme();
        String host = url.getHost();
        if (scheme == null || host == null || !(scheme.equalsIgnoreCase("https") || scheme.equalsIgnoreCase("http"))) return false;
        host = host.toLowerCase();
        String path = url.getPath() == null ? "" : url.getPath();
        if (host.equals("maps.app.goo.gl") || host.startsWith("maps.google.")) return true;
        if (host.equals("goo.gl")) return path.startsWith("/maps");
        return host.matches("(www\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?") && path.startsWith("/maps");
    }

    private boolean installed(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }
}
