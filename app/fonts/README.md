# Bundled font notices

## Nunito

- Files: `Nunito-SemiBold.woff2`, `Nunito-Bold.woff2`, `Nunito-ExtraBold.woff2`, `Nunito-Black.woff2`
- Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)
- Source: <https://github.com/google/fonts/tree/main/ofl/nunito> (`Nunito[wght].ttf`)
- License: SIL Open Font License 1.1; see `LICENSE-Nunito-OFL.txt`.
- Modified: the four weights (600, 700, 800, 900) were cut from the variable font as static files and
  compressed to WOFF2. `app/font-init.js` declares each a step lighter than it is (the Marshmallow theme).

## M PLUS Rounded 1c

- Files: `MPLUSRounded1c-Medium.woff2`, `MPLUSRounded1c-Bold.woff2`, `MPLUSRounded1c-ExtraBold-Latin.woff2`,
  `MPLUSRounded1c-Medium-Symbols.woff2`, `MPLUSRounded1c-Bold-Symbols.woff2`
- Copyright 2016 The Rounded M+ Project Authors.
- Source: <https://github.com/google/fonts/tree/main/ofl/mplusrounded1c>
- License: SIL Open Font License 1.1 (as the fonts' own name tables say); see `LICENSE-MPLUSRounded1c-OFL.txt`.
- Modified: compressed to WOFF2; the ExtraBold file holds Basic Latin only (the app's name is the one
  thing set in it); the hinting tables are removed and `gasp` asks for smoothing both ways (as the
  files came, Windows smoothed them sideways only, which left small text jagged). The two Symbols files
  hold the Medium's and the Bold's signs alone (U+2000-2BFF: arrows, marks, shapes; cut with
  `pyftsubset --unicodes=2000-2BFF --layout-features=* --flavor=woff2`), so a page with a sign and no
  Japanese fetches 33 KB and not a megabyte; `app/font-init.js` gives each file its range. Used by the
  Mochi theme, and by Marshmallow for Japanese and for the signs Nunito lacks.

## Kiwi Maru

- File: `KiwiMaru-Regular.ttf`
- Copyright 2020 The Kiwi Maru Project Authors.
- Source: <https://github.com/Kiwi-KawagotoKajiru/Kiwi-Maru>
- License: SIL Open Font License 1.1; see `LICENSE-Kiwi-Maru-OFL.txt`.
- SHA-256: `B0C3103B2639F690C1FCB44E060058383174BFD2EB72E6635BC9869B374DEE87`

## 07 Yasashisa Antique

- File: `YasashisaAntique.otf`
- Copyright (c) 2013 M+ FONTS PROJECT; Copyright (c) Information-technology Promotion Agency, Japan (IPA), 2003-2013.
- Official distribution: <https://booth.pm/ja/items/7195303>
- Project information and replacement guidance: <https://www.fontna.com/readme.html>
- Licenses: M+ FONT LICENSE and IPA Font License Agreement v1.0; see the two `LICENSE-YasashisaAntique-*` files.
- SHA-256: `91FE55B1F1C5AF6F55CB1238DFE5CC69C75D7ACB824ED4DCCF61FE6084F966D8`

The bundled font is unmodified. To replace its IPA-derived glyphs with the original licensed
program, obtain IPA Gothic v003.03 from <https://moji.or.jp/ipafont/>. Remove
`YasashisaAntique.otf`, keep the downloaded font's original name and accompanying license, and
change the `@font-face` declaration in `app/reader.css` to reference that file and family. The
official distribution above remains available for the complete original package and notices.
