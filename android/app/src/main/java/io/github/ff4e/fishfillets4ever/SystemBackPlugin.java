package io.github.ff4e.fishfillets4ever;

import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands Android's system Back to the game instead of Capacitor's default (go back in the
 * WebView's history, else finish the activity — which, in a one-page game, closes it from
 * the middle of a room).
 *
 * Back becomes a `backButton` event, and the page decides what it means
 * (`src/app/systemBack.ts`). When the page declines it calls `minimize`, which sends the
 * task to the background the way Back at any app's root does, keeping the game as it was.
 * Until the page is listening — while it boots — Back does that directly.
 */
@CapacitorPlugin(name = "SystemBack")
public class SystemBackPlugin extends Plugin {

    @Override
    public void load() {
        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        if (hasListeners("backButton")) notifyListeners("backButton", null, true);
                        else getActivity().moveTaskToBack(true);
                    }
                }
            );
    }

    @PluginMethod
    public void minimize(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }
}
