# Play12 Fingering Review v1.0

Review opens a captured Play12-Bricks Primary result from FE v3.0 at
`02c973a22eaabd3ed91fa305bcf993b4c07d113b`. The stage, piano, note blocks,
hand controls, grid, navigation and playback come from the normal
`/ru/MVP/main/` page. The conversion bridge uses `Play12Editor.importXML`.
It maps canonical FE attacks to the actual editor note IDs and uses canonical
attack IDs for comments, expert fingering and statistics. A displayed tie
segment references the same canonical attack. The game uses the regular
editor timeline, including its metric and performance interpretation.
Canonical FE onset and duration are shown in the diagnostic panel.

## Local trial

Extract the trial archive, then open `Start-Play12-Review.command` on macOS
with Python 3 installed. The launcher binds to localhost on port 8786. Open
`http://127.0.0.1:8786/MVP/experimental/fingering-review/` if the browser does
not open automatically. Keep the launcher running during review. The corpus
directory comes in the private trial archive. A Git checkout needs a corpus
or a user-supplied MusicXML/MXL plus Primary JSON report.

1. Choose a composition and hand. The control corpus has captured RH
   results. Import a matching LH report with its own profile to review the
   left hand. A missing result is shown explicitly.
2. Select a note on the game field or by canonical ID. Choose the attack,
   chord, MS, brick, or range to review. The large-field control keeps the
   native player and keyboard visible while practising.
3. Pick a finger for the focused attack, or edit notes individually under
   the fragment. Save the two evaluations and comments for the selected
   range. Use FE Original and Expert Review to compare versions.
4. Use the independent layers to locate position, structure, transition,
   comfort, Special Execution and expert evidence. The Yellow panel
   retains different held contacts and surrounding evidence.
5. For SE, read the engine evidence and mark the author's own confirmed
   or rejected result. An expert assessment has no effect on the generated
   score, neighbouring assignments or canonically notated timing.
6. Export review JSON for durable transfer. Open the corresponding
   reference first when importing a review. Reimport merges the saved
   review state by replacing the current expert overlay after validation.
   Undo restores the previous overlay.

Core FE data is immutable in memory. Imported reference bundles use a
dedicated IndexedDB database and review overlays are keyed by a fingerprint
of the source, route, profile and FE diagnostics. The local launcher blocks
Worker creation so the native player cannot start another FE solver from
this experimental origin.

For a separate tablet browser use the same local build on a trusted HTTPS
origin. The launcher supports `--bind`, `--cert`, `--key` and `--no-open`.
Remote access requires the operator to provide a trusted certificate
matching the Mac host name, and to put the Mac and tablet on the same
network. Each browser/origin has separate local review storage. Export
and import JSON to move an assessment between devices.

## Verification

Run `node --test MVP/experimental/fingering-review/model.test.mjs`.
`capture-corpus.mjs` captures the pinned Primary HTML in Chromium with the
six authorised scores and compares Interstellar with the fixed-route replay.
`verify-browser.mjs` checks the native game structure, edits, selection,
layers, persistence, import/export, playback and control corpus. Chromium
and WebKit run via Playwright. The trial does not ship test browser binaries.

Only the experimental review subtree is tracked in Git. The supplied
scores, profiles, captured FE outputs and sample expert export are included
in the separately supplied private archive.
