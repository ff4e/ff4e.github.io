package io.github.ff4e.fishfillets4ever;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Google Play's in-app review: the Android side of `src/platform/storeReview.ts`, and the
 * counterpart of the iOS app's `StoreReviewPlugin.swift`.
 *
 * Like StoreKit, Play decides on its own whether the card is shown (it has a quota, and a
 * build not installed from Play shows nothing) and never says whether it was, or what the
 * player chose. So the call resolves once the flow is over, whatever happened in it; the
 * page's bookkeeping (`src/app/storeReview.ts`) counts attempts, never ratings.
 */
@CapacitorPlugin(name = "StoreReview")
public class StoreReviewPlugin extends Plugin {

    @PluginMethod
    public void requestReview(PluginCall call) {
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager
            .requestReviewFlow()
            .addOnCompleteListener(request -> {
                if (!request.isSuccessful()) {
                    Exception error = request.getException();
                    call.reject("No review flow: " + (error != null ? error.getMessage() : "unknown"), error);
                    return;
                }
                getActivity().runOnUiThread(() ->
                    manager.launchReviewFlow(getActivity(), request.getResult()).addOnCompleteListener(flow -> call.resolve())
                );
            });
    }
}
