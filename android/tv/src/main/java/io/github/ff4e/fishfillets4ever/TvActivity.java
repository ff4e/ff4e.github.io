package io.github.ff4e.fishfillets4ever;

import android.content.pm.ApplicationInfo;
import org.libsdl.app.SDLActivity;

/**
 * The Android TV app: the native host (native/README.md, "Android TV") — the same game the
 * Apple TV runs, QuickJS over SDL, its TV menus driven by the remote — rather than the phone
 * app's web view (MainActivity), which is built for touch. Only a TV's launcher starts it
 * (LEANBACK_LAUNCHER in the manifest); a phone or a tablet never sees it.
 *
 * SDL does nearly everything; this names the library and decides what Back does when the
 * game hands it on.
 */
public class TvActivity extends SDLActivity {

    /** SDL is linked into the host's own library (native/CMakeLists.txt): one library, `main`. */
    @Override
    protected String[] getLibraries() {
        return new String[] { "main" };
    }

    /**
     * The host's arguments — the same as on a Mac (native/js/main.ts) — from the launch
     * intent's `args` extra, in a debuggable build only, so the smoke gates can run on a TV:
     *
     *   adb shell am start -n io.github.ff4e.fishfillets4ever/.TvActivity --es args "--headless --smoke-audio ..."
     *
     * A release build takes none: the activity is exported, and no other app gets to pick
     * where the game keeps its store.
     */
    @Override
    protected String[] getArguments() {
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) return new String[0];
        String args = getIntent() != null ? getIntent().getStringExtra("args") : null;
        return args == null || args.trim().isEmpty() ? new String[0] : args.trim().split("\\s+");
    }

    /**
     * Back at the game's top level — the plain world map — goes Home, keeping the game where
     * it is, as Back at an Android TV app's root does (the host hands that press on:
     * `n_systemBack` in native/host/main.c). Not the default, which finishes the activity:
     * SDL cannot start the game's main() a second time in the same process.
     */
    @Override
    public void superOnBackPressed() {
        moveTaskToBack(true);
    }
}
