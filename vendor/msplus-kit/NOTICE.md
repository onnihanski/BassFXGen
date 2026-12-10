# Notices

msplus-kit is an unofficial project. It is not made, endorsed or supported by
Zoom Corporation. "ZOOM", "MultiStomp", "B2 FOUR", "G2 FOUR", "G2X FOUR" and
"MS-60B+" are trademarks of Zoom Corporation, used here only to say which
pedals the data describes.

## Sources of the data

- Effect names, categories, knob names and value ranges were written out by hand
  from Zoom's public "Effect Types and Parameters" PDFs. The PDFs are not part of
  this package; each `data/<pedal>/effects.json` links to its PDF on zoomcorp.com.
  No text or artwork from the PDFs is copied.
- Rhythm pattern names and limits (patches, effects per patch) come from Zoom's
  Operation Manuals, cited next to each value.
- Knob step sizes (`step`, `steps`, `stepsByMode`) were checked on a B2 FOUR and
  come from the effect mappings of thammer/zoom-explorer (below).

## Third-party code and data

### thammer/zoom-explorer

https://github.com/thammer/zoom-explorer — used as the source of the B2 FOUR
knob step data, the effect IDs and raw parameter values (`data/b2four/midi.json`),
and the SysEx message and patch formats (`src/sysex.js`, `src/patch.js`).

```
MIT License

Copyright (c) 2024-2025 Thomas Hammer

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### mungewell/zoom-zt2

https://github.com/mungewell/zoom-zt2 (issue #64) — used as a reference for
message shapes only; no code copied.
