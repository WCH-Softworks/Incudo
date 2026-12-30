# mobile-v1.0.3 (Android 7.0, 11, 13 and 14)

1.0.2 was driven on four Android versions the phone app had never been run on, after it reached internal testing. Two
faults make it unfit for production, so it stays in internal testing and 1.0.3 fixes them. The fixes were then driven on
the same four versions.

| | |
| --- | --- |
| Builds | local release builds (`expo prebuild`, then `gradlew :app:assembleRelease` for x86_64, the template's debug key), 1.0.2 (1 000 299) and 1.0.3 (1 000 399); not CI's signed builds |
| Devices | emulators, x86_64: Android 7.0 (API 24, the oldest the app supports), 11 (API 30), 13 (API 33), 14 (API 34), back, home and recents buttons on |
| Content | AuroraLegacy/elements at `fb9172a`, added from the phone over the network: 14,317 entries |
| Real phone | not yet |

## 1.0.2, as it was

| Feature | Android | What was seen |
| --- | --- | --- |
| Icon and splash | all | the anvil and gear on black, in the launcher's shape (square on 7.0); light and dark |
| Content: add the suggested source | 11, 13, 14 | 14,317 entries in 47 to 52 s on 13 and 14 |
| Content: add the suggested source | 7.0 | **failed** (below) |
| Content: Refresh | 7.0, 13 | **failed every time**, 2 of 2 on each (below); not tried on 11 and 14 |
| Build a character and save it | all | a level 1 Human Fighter with the Soldier background; AC 12 and HP 12 read in Node from the exported file with no source. On 7.0 only after the test certificate below |
| A share while closed | all | a `.incu` shared from Files with Incudo closed was added and opened |
| Open with, and the picker | 13, 14 (picker on all) | a file tapped in Files, a taken name answered ("Added Sample 19 as sample-19-2.incu") |
| Play, and Export to a folder | all | 42 of 49 hit points; the exported file gives Node's sheet, `play` kept |
| Reopen after a force-stop | all | every character and what was spent still there |
| Crashes | all | none in any log |

## Found, and fixed in 1.0.3

- **A refresh left the content unloaded until the app was reopened**: "did not load … Incudo's file of this source is not
  valid JSON: JSON Parse error: Unexpected end of input". `File.write` returns a promise since Expo SDK 58, and
  `platform.ts` did not wait for it, so the source was read back while it was being written. The same five calls save a
  character, keep the feature library, export and share, where the app said "Saved" before the file was; no lost
  character was seen. All five are awaited (`mobile-release.test.ts`).
- **Android 7.0 could not download any content**: `SSLHandshakeException`, "Trust anchor for certification path not
  found". GitHub's raw file host presents a certificate that ends in Let's Encrypt's ISRG Root X1, which that Android's
  own list predates. Trusting the root on the test emulator made the same build download everything. The app brings the
  root itself now (`plugins/network-trust.cjs`, `certs/`), beside the system's own.
- **The back, home and recents buttons turned white on white** when Android went from dark to light with Incudo open.
  React Native colours them only when the app starts. First seen on Android 11 and taken for that version's; it is the
  change of theme. `plugins/navigation-buttons.cjs` colours them again on that change.
- **With the phone on its side the same buttons covered the page's right edge** (the end of Regain, a source's switch).
  Every screen keeps clear of its sides now.

## Found while driving 1.0.3, and fixed in it

- **A dropped connection lost a file of content without a word.** A refresh on Android 14 read 14,312 entries, then 14,317
  on the next; caught again, one file had arrived with a 200 and its own ETag and gave none of its 39 elements. 2 of 12
  refreshes there. Expo's `fetch` sets a response to completed even when reading its body failed, so `text()` hands on
  what had arrived (`NativeResponse.kt`, SDK 58). Every download is now checked to end where its root closes
  (`apps/mobile/src/whole-file.ts`; all 818 official files do), asked for up to three times, and then an error: a refresh
  keeps its old copy of the file and says so. 30 of 30 refreshes whole afterwards. Nothing in 1.0.2 says which of its
  downloads were short; its refresh failed before showing a count.

## 1.0.3, driven

| Feature | 7.0 | 11 | 13 | 14 |
| --- | --- | --- | --- | --- |
| Content added on a fresh install, 14,317 entries | 35 s | 39 s | 43 s | 43 s |
| Refresh, no restart | 3 of 3 | 2 of 2 | 2 of 2 | 30 of 30 |
| On its side, nothing under the buttons | yes | yes | yes | yes |
| Buttons visible after dark to light and back, app open | no system dark theme | yes | yes | yes |
| A `.incu` shared from Files while closed; 7 hit points lost | yes | yes | yes | yes |
| Export to a folder, Node's sheet, `play` kept | yes | yes | yes | yes |
| Level up, Save, force-stopped at once, reopened | yes | yes | yes | yes |
| Share…, back into Incudo, the file whole | yes | yes | yes | yes |
| Crashes in the log | none | none | none | none |

Android 11 and 13 were driven before the check on cut-off downloads was added, which is JavaScript every version shares;
7.0 (content, refresh and the sideways layout again) and 14 ran the build with it.

## Found and not fixed

- **Exporting to the top of the storage on Android 7.0** says `Saved as "primary:sample-02.incu".`: the provider's id, not
  the name. The file itself is named `sample-02.incu`.
- Android 11's folder picker opened once at the last folder with no **Use this folder** button; going up a folder and back
  brought it. Android's picker, not the app's.

## Not yet

A real phone; CI's signed build; Android 8 to 10, 12 and 15; Android 16 since 1.0.0's check.
