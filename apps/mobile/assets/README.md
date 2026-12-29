# The phone app's icon

Resized copies of `brand/incudo-logo-white-1080.png`, the maintainer's own drawing. Nothing here is generated artwork:
the logo's pixels are only scaled, onto a plain black tile. White on black is the maintainer's choice (2026-12-29).

| file | what it is | logo's width |
|---|---|---|
| `icon.png` | 1080×1080, the logo on black, for launchers with no adaptive icon | 57/72 of the tile |
| `adaptive-foreground.png` | 1080×1080, the logo on transparent; Android draws it over `#000000` and also tints it for themed icons | 57/108 of the canvas |

Android crops an adaptive icon to the launcher's shape and promises to show only the middle 66 of its 108 units. At 57
units the anvil's corners stay inside that circle. The splash screen reads `brand/incudo-logo-white-1080.png` itself, at
140 dp on black, inside the 192 dp circle Android 12 and later crop it to. All of it is set in `app.json`.
