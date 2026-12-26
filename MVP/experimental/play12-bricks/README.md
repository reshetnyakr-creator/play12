# Play12-Bricks · Stage 2 (MS01–MS12)

Use the standalone `Play12-Bricks-MS.html` from the delivery, or build it with Node 24 from the verified version 3 of `Play12-Bricks.html` in the Play12 Library.

```bash
node MVP/experimental/play12-bricks/build.mjs /path/to/Play12-Bricks.html /path/to/Play12-Bricks-MS.html
node --test MVP/experimental/play12-bricks/structures.test.mjs
```

The builder authenticates the exact local baseline by SHA-256 and compares both original stage-1 script bodies byte for byte after assembly. The baseline file, with its embedded personal control profile, stays in the Library. Only stage-2 source goes in Git. The standalone sandbox runs without a server. Open the HTML, import MusicXML/MXL, then click «Разложить на кирпичики». The original Position Map remains underneath the separate MS band. Select a position route and use the partition number or arrow buttons. Click a band or a structure in the selected brick to inspect the recognition criteria. Export uses the original JSON button.

## Use with saved routes

`recognizeBrickStructures({hand, trackId, profile, groups, routes, patterns}, libraryReferences())` is read-only. Call separately with `hand: 'R'` or `'L'`. Canonical groups use the original Play12-Bricks shape `{t, att:[{id,p,e,voice,measure,sourceIds?}]}`. In a multi-track adapter, include the part/staff in the line identifier. Brick ownership and position centers are passed in as ordered inclusive group bounds. Optional route `steps` or `specialGroupIndices` carry the stage-1 special-technique flag. Time is in quarter-note units, in the source stage-1 sandbox's precision. The historical sandbox emits only primary attack IDs plus the final duration of tied contacts, so tied source aliases are preserved when supplied but cannot be reconstructed from this format.

The CLI `study.mjs` consumes original MusicXML plus a saved report. It reattaches original attack IDs and lines only after comparing all group times, pitches, releases and held keys exactly. Use `-` in place of a saved report to run the same approved stage-1 source once for a score with no saved report. The original browser sandbox uses an RH profile. Archived full LH routes can be passed separately to the classifier; the RH profile does not supply validated LH positions.

## Diagnostic structure

- `groups` holds source attacks and references to keys already held. References to stage-1 repeated patterns use the original IDs and link back to exact/transposed occurrences in the enclosing report.
- Each route has its unchanged brick bounds, a catalogue of MS candidates, exclusions and a factored set of all generated admissible partitions. The exposed order first presents a split with less residual material, preserving a full MS04 where possible. It confers no required class precedence. MS06 and MS08 can be competing branches. Residual MS09/MS12 cover consecutive groups left outside selected specialized windows; adjacent residual runs within a brick are represented once.
- `fixedStructures` holds simultaneous structures. Every melodic graph covers a disjoint sequence. An edge covers one slice of that sequence; `paths` is the exact number of suffix paths. `partitionAt(route, index)` selects a particular partition without expanding products of independent splits. The UI uses 1-based decimal numbers. `defaultPartition` and `selectedPartition` contain structural IDs, without assignments.
- `excluded` records failed chord lookup, failed or inapplicable MS07 continuation, and MS06 replaced by the confirmed MS07. `unofferedCandidates` gives candidates which have no complete path. A candidate in another valid partition is not a rejection.
- Library metadata references existing versioned rows and variant indices. Shape distance and absolute pitch classes must both match the chord catalogue. The arpeggio checker uses ordered signed steps, pitch class, inversion phase and exact continuation through neighboring brick edges. Row matches are musical evidence, not a physical or pedagogical ranking.
