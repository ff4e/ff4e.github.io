# Repeats studio

    npm run studio:lines        # http://localhost:8110/ (PORT=… for another)

Undo makes a room's trigger fire again, so the player hears a conversation again. The game first
offers a version the player has not heard (`src/core/heardLines.ts`). This tool decides what happens
once there is nothing new left: play again, skip, once more and then skip, another line, repeats
1, 2, 4, 8, …, or half or a quarter of the time.

Each choice is saved at once to `src/data/undoRepeats.json`, which the game reads
(`src/core/undoDecisions.ts`; the native app bundles the same file). A conversation that is not in the
file plays again, as before. Commit the file to ship the decisions.

## When a decision applies

All three have to hold:

- an undo took the conversation back since it last came,
- it comes again,
- every line it is about to say has been heard to its end this visit.

So a new version, a random ending or a conversation the undo cut short still plays, and play without
undo is untouched. A skipped conversation keeps its pauses, sets, animations and each line's start and
end callback, so a room waiting for one of them goes on. Repeats are counted per conversation and start
over with a new attempt.

"Another line" is one of the room's own fish lines. If that fish is dead or out, nothing is said.

## The catalog

`catalog.json` lists the conversations. One is what a single trigger queues in one tick, known by the
line it opens with (`catalog.ts` explains the fields). It was made by reading every room script and
checked by a scan. The flags:

- `recurs`: the original says it repeatedly too, and an undo brings it back sooner.
- `rare`: comes back only if the undo passes the event that rewinds the whole room.
- `newOnly`: comes back only while it has an unheard version, so there is nothing to decide.

`ownClock` holds what recurs by the room's timer. An undo does not bring these back, so the studio
leaves them out.

Adding or changing a room's dialogue? Update the catalog, then recount:

    FF_REPEAT_SCAN=1 npx vitest run test/undo-repeat-scan.test.ts
    node tools/lines-studio/scan-counts.mjs

The scan plays each room's solution 12 times with random undos. It fails on a conversation that came
back and is in neither list. With `FF_REPEAT_SCAN_MODE=skip` it skips every repeat instead, to see that
the rooms still finish. `test/undo-decisions.test.ts` checks the catalog and the saved decisions.
