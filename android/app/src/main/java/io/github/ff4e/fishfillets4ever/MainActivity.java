package io.github.ff4e.fishfillets4ever;

import android.content.pm.ActivityInfo;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

/**
 * The Android shell for the web build: the same game, in a WebView — the counterpart of
 * the iOS app's `SafeAreaBridgeViewController.swift`, and for the same three reasons.
 *
 * ── Full screen, with the safe area handed to the page ─────────────────────────
 *
 * The game draws to the edges, so the status and navigation bars are hidden (immersive;
 * a swipe from an edge shows them for a moment, over the game). What is left that the
 * page must keep its buttons clear of is the display cutout, and the page already has a
 * place for that number: `index.html` reads `--sa-top`/`--sa-right`/`--sa-bottom`/
 * `--sa-left`, falling back to `env(safe-area-inset-*)`.
 *
 * The `env()` fallback cannot be relied on here. Android's WebView reports the cutout
 * through it only for a page that sets `viewport-fit=cover`, which `index.html`
 * deliberately does not (it would put the public website under the notch in iOS Safari),
 * and only from WebView 140 on. So, as on iOS, the native side publishes the numbers
 * itself, from the window insets, in CSS pixels. Capacitor's own SystemBars plugin would
 * otherwise pad the WebView inside the bars and cutout — a black band down one side of
 * the game in landscape — so its insets handling is switched off in `capacitor.config.ts`.
 *
 * The insets are published whenever they change and again at the end of every page load:
 * a value written to the document the WebView starts with does not survive the load of
 * `index.html` (the iOS app learned that on a real iPhone 12).
 *
 * ── Either landscape, never one side ───────────────────────────────────────────
 *
 * `@capacitor/screen-orientation` turns `'landscape'` into `SCREEN_ORIENTATION_LANDSCAPE`,
 * one side only, so a player holding the device the other way round would be turned 180°
 * and pinned there. `setRequestedOrientation` widens a one-sided landscape to
 * `USER_LANDSCAPE` — either side, following the sensor, unless the player has locked
 * rotation. Portrait is left as asked. (The JS side names the landscape already in
 * effect, `typeFor` in `src/platform/orientationLock.ts`, so nothing turns that need not.)
 *
 * On Android 16 and later, a tablet (smallest width 600 dp and up) ignores an app's
 * orientation request altogether; the game lays itself out either way round there.
 *
 * ── The plugins that are this app's own ─────────────────────────────────────────
 *
 * `SystemBackPlugin` (Back as the game's Escape) and `StoreReviewPlugin` (Google Play's
 * in-app review, the counterpart of the iOS `StoreReviewPlugin.swift`).
 */
public class MainActivity extends BridgeActivity {

    private Insets published = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(SystemBackPlugin.class);
        registerPlugin(StoreReviewPlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attributes);
        }
        hideSystemBars();

        if (bridge == null) return;
        WebView webView = bridge.getWebView();
        View host = (View) webView.getParent();
        ViewCompat.setOnApplyWindowInsetsListener(host, (view, insets) -> {
            publishSafeArea(insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()));
            return insets;
        });
        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageLoaded(WebView view) {
                    Insets last = published;
                    published = null;
                    if (last != null) publishSafeArea(last);
                    else ViewCompat.requestApplyInsets(host);
                }
            }
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // A dialog or the notification shade can bring the bars back; take them away again.
        if (hasFocus) hideSystemBars();
    }

    @Override
    public void setRequestedOrientation(int requestedOrientation) {
        if (
            requestedOrientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE ||
            requestedOrientation == ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
        ) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE;
        }
        super.setRequestedOrientation(requestedOrientation);
    }

    private void hideSystemBars() {
        Window window = getWindow();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    /** Write the insets to the page as `--sa-*`, in CSS pixels. Idempotent. */
    private void publishSafeArea(Insets insets) {
        if (bridge == null || insets.equals(published)) return;
        published = insets;
        float density = getResources().getDisplayMetrics().density;
        String script = String.format(
            Locale.US,
            "(function(e){if(!e)return;var s=e.style;s.setProperty('--sa-top','%.2fpx');s.setProperty('--sa-right','%.2fpx');" +
            "s.setProperty('--sa-bottom','%.2fpx');s.setProperty('--sa-left','%.2fpx');})(document.documentElement)",
            insets.top / density,
            insets.right / density,
            insets.bottom / density,
            insets.left / density
        );
        bridge.executeOnMainThread(() -> bridge.getWebView().evaluateJavascript(script, null));
    }
}
