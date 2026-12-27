# English voice-over pipeline

An optional English voice track for the game, made with ElevenLabs **Eleven v4** and new designed voices.
The Czech recordings stay the default and are never changed.

**No Czech audio is ever uploaded.** The original actors did not consent to cloning, so the pipeline only sends
text: the English lines with audio tags, and voice descriptions. The Czech lines are only measured locally, to help
write the tags.

## The idea: decisions are committed, audio is derived

| committed (small, reviewed) | what it holds |
|---|---|
| `cast.json` | one entry per character: voice description, design text and seed, the chosen design preview, the account voice id, and a **version**. Also the model, the dialogue settings and the cave reverb |
| `script/NNN.json` | per line: speaker, Czech and English text, the **tagged** English that is sent, and a note on why. The lines are grouped into **scenes** in play order, with the room script's delays |
| `selected/NNN.json` | which take of each line the game uses |
| `takes/NNN/<line>/` | that take itself, audio and metadata — generation is not repeatable, so the chosen ones are kept. Saving a selection (studio, `generate`, `select`) and `pack` keep it in step; `keep` does it by hand |
| `ledger.json` | credits spent per run, and the measured credits per character |

Everything else generated (scene audio, takes not chosen, builds) lives in `cache/` (gitignored). A fresh clone
needs no cache: the takes are read from `takes/`, and `pack` builds the same packages from them.

Every take remembers its line's **recipe**: the model, the character's voice version, the dialogue settings and that
line's tagged text. When one of these changes, the selected take becomes **stale**, and only those lines are made
again. Partner lines in a scene are not part of the recipe, so re-voicing the big fish never invalidates a small-fish
take you already chose.

## Setup (once per machine)

1. ElevenLabs API key: either `export ELEVENLABS_API_KEY=…`, or put it in `~/.config/elevenlabs/api_key` (`chmod 600`).
   It is never printed or written anywhere.
2. Local speech check: `brew install whisper-cpp` and the model:
   `curl -L -o ~/.cache/whisper-cpp/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin`
   (488 MB; or set `VO_WHISPER_MODEL`). Without it, takes are not checked.
3. `ffmpeg` and `zip` on the PATH.

## Everyday commands (`npm run vo -- …`)

| | |
|---|---|
| `status [room…]` | what is ok / missing / stale / failing / waiting for a retake, and what generating it would cost. Spends nothing |
| `generate [room…]` | makes what is needed, then cuts, checks and auto-selects. `--line a,b`, `--speaker small`, `--dry-run`, `--max-credits N` (default 1500 per run), `--attempts N` (default 3) |
| `studio` | http://localhost:8125: go through the lines one by one and approve them or ask for a correction (below) |
| `corrections [room…]` | the notes you left in the studio, with each line's current tags, for the next tag edit |
| `build [room…]` | adds the cave reverb to the selected takes and ends them like the Czech files. Also writes an in-game preview (`cache/NNN/build/_ingame_en.mp3` and `_cz.mp3`) spaced by the room script's delays |
| `pack [room…]` | English room packages for the game's Voices option (below) |
| `subtitles` | the game's reviewed English subtitles (`src/data/reviewedEnglishText.ts`), shown to every player, from `tools/subtitle-review/english.json`. Run it after editing that file; a test fails until you do |
| `export [room…]` | zips the selected raw takes with cast/script/selection into `out/voiceover/` (a spare copy; `takes/` is the committed one) |

## New characters: approve the voice first

A character's lines are generated only after a person has approved its voice. `generate` and the studio hold back
every scene that contains an unapproved voice, and `status` lists what is waiting.

1. Design it: `vo voice design <speaker> …`, then `vo voice pick <speaker> <run> <n>` (see "Changing a character's voice").
2. In the studio, open **Voices** (http://localhost:8125/voices). For each character you'll see:
   - a few of its lines by the Czech actor;
   - samples of the new voice speaking the character's own lines. These are its existing takes, or **Make samples**
     generates up to 3 (~10–40 credits);
   - the design previews.
3. Then choose one:

| key | action |
|---|---|
| **A** | approve the voice; its lines can now be generated |
| **N** | a note on what should change ("older", "less cartoonish"); free, and the next design uses it |
| **D** | design three new previews from an edited description and text; **use this one** makes a preview the voice |

To approve several voices at once, tick them in the side list and press **Approve ticked** (or
`npm run vo -- voice approve <speaker…>`).

Approval belongs to a version. A newly picked design (version + 1) must be heard and approved again, and its lines
turn stale.

A character can also keep its 1998 Czech recording: `vo voice original <speaker> --reason "…"`. Its lines are never
generated, the scenes it appears in are sent without them, and `pack` keeps the Czech sound. The parrot and the elk
(room 11) are like this, at the user's request.

## The studio: approve line by line

`npm run vo -- studio`, then open http://localhost:8125. Pick a room. The list hides approved lines. For each line you
see the Czech and English text, the tags and why they were chosen. Use C to hear the Czech, Space for the English and B
for both, one after the other. The English plays as the game will play it, with the cave reverb.

| key | action |
|---|---|
| **A** | approve the highlighted take, then go to the next line |
| **T** | another take: same tags, a new generation of the line with its neighbours (~10-60 credits, 10-60 s) |
| **E** | edit tags: change only tags, punctuation and CAPS (the words are checked), save, and it regenerates |
| **N** | note for later ("annoyed, not cheerful"): costs nothing. `vo corrections` lists the notes for whoever rewrites the tags |
| ← → | previous / next line. Click a take in the table to listen to it and highlight it |

To approve many lines at once, tick them in the side list (or **Tick all ready**) and press **Approve ticked**. That
approves the take each line plays in the game now, and only lines whose take is current and passed the speech check
can be ticked; failing lines, pending retakes and lines the check cannot hear (`unchecked`) are decided one by one.

An approval belongs to a take and its recipe: if the tags, the voice or the model change later, the line drops out of
"approved" and comes back to the studio. Generating is capped per action (`--per-action`, default 200) and by the
account's total usage (`--account-cap`, default 8000).

## Fixing a bad line, any time later

In the studio: **T** (another take) or **E** (edit tags), then approve the take you like. Without the studio:
1. `npm run vo -- retake 1st-v-takdobre --note "says Okay twice"`.
2. `npm run vo -- generate 1`. A retake in a long scene sends only the line and its neighbours, so it costs a fraction of the scene.
3. Choose the take in the studio. Then `pack`, and commit `selected/` and `takes/`.

If the same fault keeps coming back, the **tag** is usually the cause. Edit `tagged` in `script/NNN.json`. The line turns
stale and `generate` remakes it. Example from room 001: `[sighs, resigned, quietly] Okay.` came out as "Okay. Okay." in
5 of 6 takes; `[sighs] Okay.` was right the first time.

## Changing a character's voice

1. `npm run vo -- voice design small --description "…" --text "100-1000 characters in character" [--seed N]` gives
   3 previews, with their pitch. Listen to the printed preview files.
2. `npm run vo -- voice pick small <run> <n> --replace` creates the voice and bumps the version. `--replace` deletes the old
   account voice to free its slot; cast.json keeps its history.
3. `npm run vo -- status` lists the stale lines and the cost (room 001's small fish: 15 lines, ~430 credits).
   `generate --speaker small` remakes them; approve them in the studio, then build and commit.

## Loudness

By default a take plays at its own loudness. "Match Czech loudness" on the Acoustics page (`matchCzech: true` in
cast.json, a room's `post` or a line's) matches a character's lines to the speech loudness of their Czech originals
(`matchDb`, set by `linePost` in lib/build.ts; at most +15 / -10 dB, soft-limited). The vikings and the band have it.
"Louder / quieter" (`gainDb`) adds to either; viking-grump has +4, viking-chief +2, the small fish +2, the big fish +1. The studio and `pack` play the same.
A single line is tuned on the Lines page (−/+ 1 dB, the line's own `gainDb`, added to its character's); its meter shows
the measured level of the take in game against the Czech line and the room's median.

## A room's own acoustics

Tune it by ear on the studio's **Acoustics** page (http://localhost:8125/acoustics): pick the room, the speaker and a
line, move the sliders (echo delay, level, repeats and darkness; reverb length and amount; a loudspeaker band-limit),
hear the Czech and the English with those settings, then **Save** and **Pack the room**. Previews are rendered by the
same code as the game files.

`post` in a room script overrides the post-processing for one speaker in that room only, over `cast.post` and the
voice's own `post` (`postFor` in lib/reverb.ts), e.g. `"post": { "city-ruler": { "echoMs": 300, "echoGain": 0.22 } }`
with the reason in `postNote`. `echoMs`/`echoGain` add a discrete echo before the reverb (`echoFeedback` repeats it, `echoToneHz` darkens the repeats,
`highpassHz`/`lowpassHz` band-limit the voice, `robotHz`/`robotMix` ring-modulate it into a robot, `pitchSemitones` shifts it up or down at the same speed); measure it on the Czech
lines with a power cepstrum (a single echo is a peak at its delay). The studio re-renders when the settings change;
`vo pack` the room to hear it in the game.

## A macOS voice instead of ElevenLabs

`npm run vo -- voice local <speaker> <voice> [--rate n]` (e.g. Zarvox, Fred, Trinoids; list them with `say -v '?'`) makes
`generate` render the character's lines offline with macOS `say`: free, no voice slot. Robodog (room 56) and the
computer (room 69) are like this. No voice name switches back to ElevenLabs.

## A crowd instead of one voice

A character can speak as a small crowd: `crowd` in its cast.json entry lists more design previews
(`generatedVoiceId`s) that say each of its lines alone, mixed over its own voice's take by `crowdMix` (lib/audio.ts):
small offsets and two pitch-shifted copies. The crowd voices go on the account only while they speak, so they need one
free slot during `generate` and none afterwards. The speech check runs on the character's own voice before the mix.
The room 51 escargots are like this, at the owner's request.

## Voice slots

The account holds a limited number of custom voices: 3 on pay-as-you-go, 10 on Starter, 30 on Creator, 160 on Pro.
`voice drop <speaker>` frees a slot. Before generating, `generate` (or `voice ensure`) recreates any missing voice from
its design preview. Recreating gives the same voice, so it does not bump the version and makes no line stale.
If ElevenLabs ever expires a design preview, design again with the stored description and seed.

## Adding a room

1. `npm run vo -- init 4` writes `script/004.json` from the room's FFT: English lines only, one scene per line.
   The English is the reviewed text (`tools/subtitle-review/english.json`, the owner's decision on every 1998 line)
   where it exists, otherwise the FFT's. Lines with no English subtitle (grunts, songs) keep the Czech sound.
2. Group the lines into scenes in play order and copy the delays from `src/rooms/<room>.ts` (`addm`/`addv` delay in 80 ms
   ticks; a queued `set` adds its delay + 1). Keep scenes to about 4-6 lines: the service's timestamps drift late in long
   scenes. Cuts snap to real pauses, or to Whisper word timings where one fish interrupts the other.
3. `npm run vo -- measure 4` prints each Czech line's pitch, range, loudness, speed and pauses, relative to the same
   speaker. Write `tagged` from that, the text and the scene. Keep the words; only add tags, punctuation and CAPS.
4. Add new characters to cast.json with `voice design` / `voice pick`.
5. `status`, `generate`, `studio`, `build`, `export`.

## Lines the 1998 game does not have

The English voice-over has a few lines of its own, about Undo, which the 1998 game does not have either
(`"added": true` in `script/NNN.json`). They have no FFT entry and no Czech recording, so `cz` is a new translation, shown
to a player with English voices and Czech subtitles, and the studio has no Czech to play. `pack` puts them in the English
package whole (`added` in `NNN.json`), and the game appends them to its copy of the FFT (`src/data/addedLines.ts`). With
Czech voices they do not exist: a room asks `s.canSay(name)` before queueing one. Only a fish can say one (the subtitle
colour comes from the speaker). A line that mentions Undo is also listed in `src/core/undoLines.ts`, which highlights the
Undo button while it is said.

## Packages outside the rooms

The fish lines any room can play are scripted under pipeline numbers: 100 = x00 (the exit cheers, among the
sound effects; no subtitles, transcribed from the Czech — packed as a supplement of just those lines, loaded ahead
of the untouched raw x00, because compressing the effects delays and smears them), 101 = x01 (edge remarks), 102 = x02 (death
lines), 103 = x03 (idle chatter), 104 = restored (`PACKAGES` in lib/types.ts). `pack` writes them under their own
names and English voices load them too. Lines both fish say together use the `both` voice: the small fish's voice with
the big fish's mixed over it (a crowd entry naming an existing `speaker`, so no new voice).

## When the reviewed English changes

`npm run vo -- english [--dry-run]` brings the scripts up to `tools/subtitle-review/english.json`. A line whose tags
only lead the text keeps them over the new words; a line with tags inside it, CAPS emphasis or a spelled-out
workaround is listed for a hand edit and left alone. Changed lines go stale, so `generate` re-records them and the
studio asks for approval again. Then `npm run vo -- subtitles`: every player sees the reviewed English
(`src/data/reviewedEnglish.ts`), with either voice.

## Hearing it in the game

1. `npm run vo -- pack` builds `public/data/Sound/en/NNN.ffs2` for every room that has a script. Lines without English
   keep their Czech sound. It also writes `NNN.json` with the English lengths. Both are gitignored: the site's deploy
   builds them from `takes/` with `npm run build:voices-en` (all rooms, four at a time, about two minutes), and so does
   every app release lane before it builds (`tools/english-voices.mjs`), so the iOS, Android and TV apps carry them too.
2. `npm run dev`, open the printed URL, and pick the English flag under VOICES in Options. The choice is saved with the
   other options; a player who has not chosen gets the language of their subtitles (English unless the device is
   Czech). It applies at once: the room's voices and the global packages are reloaded (`src/app/voiceSwitch.ts`).

Rooms with a package speak English; every other room stays Czech. The game times lines by their length, so the English
lengths are patched into a copy of the room's FFT (`src/audio/voiceLanguage.ts`). Czech voices change nothing.
Re-run `pack` after approving or regenerating lines.

With English voices the English subtitles follow the voices too: `pack` stores, next to the lengths, the spoken text of every
line whose words differ from the 1998 subtitle, and the game swaps it into its copy of the FFT (`withSubtitles`). The
1998 files are unchanged.

## Line length

English lines keep their natural length, even where the Czech is shorter. The game waits for a line's sound to finish
before the next scripted delay starts, so a longer line simply plays longer.

One place in the game does not wait: KUFRIK's automatic demo replays `help.cap`, a recorded input stream, and only
pauses where `src/app/showmodeHolds.ts` lengthens a pause by hand. When the English track goes into the game, the demo
needs English-specific holds wherever an English help line is longer than its Czech one. `czSec` in the script and the
built files give the difference. That is a game change, not something the audio should be squeezed for.

## Known limits

- Generation is not deterministic, and ElevenLabs keeps changing the model. A line remade months later may sound slightly
  different from its neighbours. For a big change, remake the character's whole set.
- The speech check catches wrong, missing, repeated or leaked words. It cannot judge acting: that is what the studio is for.
- The check is English only. A line it cannot hear (German, transliterated Russian, a laugh, a stutter) gets `unchecked`
  with the reason in `script/NNN.json`: its takes are still transcribed, but never fail on the words, so listen to them.
- Not done yet: the English-specific demo holds for KUFRIK.
