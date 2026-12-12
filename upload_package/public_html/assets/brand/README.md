# ZUKAN Brand Assets

Canonical current-app assets for the public service **ZUKAN**. The legal/operator identity remains IKIMON株式会社 and the technical runtime identifiers remain `ikimon.life`.

## Current assets (2026-12-12 logo revision, DESIGN.md §5.5)

- `zukan-symbol.svg`: the ZUKAN mark (green tile with the knocked-out 「ズ」). This is the primary logo asset; headers use the mark alone.
- `zukan-wordmark.svg`: ZUKAN wordmark (English, Noto Sans Display Black outlines, `#245C3A`).
- `zukan-lockup-en.svg`: vertical lockup of the mark above the English wordmark — the only permitted mark+text lockup. Never place the mark next to the katakana 「ズカン」 (it reads as 「ズズカン」).
- `zukan-app-icon.svg`: app icon source (mark on a white ground; the 「ズ」 is a knockout and needs a ground).
- `zukan-app-icon-maskable.svg`: maskable icon source.
- `zukan-app-icon-192.png` / `zukan-app-icon-512.png`: PWA `any` icons.
- `zukan-app-icon-192-maskable.png` / `zukan-app-icon-512-maskable.png`: PWA maskable icons.
- `zukan-apple-touch-icon.png`: 180×180 Apple touch icon.
- `zukan-favicon-32.png`: 32×32 browser favicon.
- `zukan-ogp-default.png`: opaque 1200×630 social preview (vertical lockup centred on the surface background).
- `/favicon.ico`: 32px ZUKAN PNG wrapped in an ICO container.

Regenerate the committed raster derivatives deterministically from the SVG sources:

```bash
node platform_v2/scripts/generate-zukan-brand-assets.mjs
```

## Deprecated (removed 2026-12-12)

The previous logo (book-and-sprout mark with the horizontal lockup) is retired: `zukan-lockup.svg`, `zukan-lockup-dark.svg`, `zukan-wordmark-dark.svg` and the old `zukan-symbol.svg` / `zukan-wordmark.svg` artwork no longer exist in this folder. Do not reintroduce them; the combination rules live in DESIGN.md §5.5.

Legacy `ikimon-*` files remain available for rollback and compatibility. New current-app references must use the ZUKAN files above.
