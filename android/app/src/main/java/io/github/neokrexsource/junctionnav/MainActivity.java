package io.github.neokrexsource.junctionnav;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** The app's own link for text shared into it; the page reads it as an app link (appUrlOpen). */
    static final String SHARE_LINK = "io.github.neokrexsource.junctionnav://share";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Where a named place's Google Maps link is (MapsPlacePlugin), and whether Google Maps
        // links open in this app (MapsLinksPlugin).
        registerPlugin(MapsPlacePlugin.class);
        registerPlugin(MapsLinksPlugin.class);
        // The drive camera: recording (DriveCamService), and its recordings served to the page.
        registerPlugin(DriveCamPlugin.class);
        // Before the bridge starts: it takes the launch link from the intent.
        setIntent(asLink(getIntent()));
        super.onCreate(savedInstanceState);
        if (bridge != null) bridge.setWebViewClient(new DriveCamWebClient(bridge, this));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        Intent link = asLink(intent);
        setIntent(link);
        super.onNewIntent(link);
    }

    /**
     * Text shared into the app (Android's Share: a Google Maps link from Google Maps or WhatsApp,
     * coordinates, an address) as the app's own link, ...://share?text=..., which Capacitor hands
     * to the page like any link the app is opened with. Other intents stay as they are.
     */
    static Intent asLink(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return intent;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.toString().trim().isEmpty()) return intent;
        String all = text.toString();
        // Some apps put the place's name in the subject and only the link in the text.
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject != null && !subject.trim().isEmpty() && !all.contains(subject.trim())) all = subject.trim() + "\n" + all;
        return new Intent(Intent.ACTION_VIEW, Uri.parse(SHARE_LINK + "?text=" + Uri.encode(all)));
    }
}
