# BassFXGen

A browser app that creates and edits patch recipes for the Zoom **B2 Four** bass pedal and the
Zoom **G2 Four / G2X Four** guitar pedal. You get a chain of effects (up to five on the B2, six on
the G2) with a value for every knob, and you enter it on the pedal by hand (or send it over USB,
see below).

**Try it:** https://onnihanski.github.io/BassFXGen/

## Features

The page has four tabs next to the recipe card: **Create** (the modes below), **Discover**
(patch of the day, Sounds like presets, community patches), **Saved** (favourites and setlists)
and **Pedal** (MIDI). On phones the tabs sit at the bottom of the screen.

- **Listen:** hear a recipe without the pedal. The recipe card plays a built-in bass loop (guitar loops on
  the G2 Four), your own audio file or live input from an audio interface through a Web Audio copy of the chain,
  and changes as you turn knobs. It's a rough sketch made in the browser, not Zoom's real sound; synths and some
  special effects are heard dry.
- **Style mode:** pick a genre, playing style and tone, and get a chain that fits, with a little
  random variation so each click gives a new version.
- **Describe mode:** type a few words ("warm 80s chorus", "very fuzzy stoner, no reverb", "Flea slap")
  and get a recipe. It runs fully in the browser on a hand-made vocabulary, with no AI service or API key,
  and shows which words it understood.
- **Random mode:** a fully random chain that still follows the pedal's rules. Lock the slots you
  like and roll the rest again.
- **Build mode:** a pedal library to drag effects onto your own chain.
- **Editable pedalboard:** turn knobs, reorder pedals and swap effects on the recipe card.
  "Copy as text" copies the recipe.
- **Favourites** saved in the browser, with JSON import and export.
- **Ratings:** like or dislike recipes, and let later rolls lean toward what you like.
- **Seeds:** the same seed always gives the same recipe.
- **Patch of the day:** one recipe a day for each pedal, the same for everyone, with a share link.
- **Audio mode (match from audio), experimental:** load a song or an isolated track, pick a part, and the app
  guesses a recipe from what it hears (tone balance, drive, compression, modulation, delay,
  reverb, octave). The file is analysed in the browser and never uploaded. It's a rough starting
  point, and an isolated bass or guitar track works much better than a full mix.
- **Pedal gallery** (`gallery.html`): every effect drawn the way the app shows it.
- **Community patches** (`community.html`): patches shared by other players. Filter by pedal,
  genre and effect, open one in the app, like it and comment on it. To share your own, press
  **Submit to gallery** in the recipe's Share menu (you need a free GitHub account). See
  [Community gallery](#community-gallery) below for how it works.
- **Pedal (MIDI), experimental, B2 Four only:** send a recipe to the pedal, read a patch back,
  back up all patches to a file, save into an empty slot, and Live mode, where every roll and
  tweak plays on the pedal right away. The pedal's MIDI protocol is not documented by Zoom, so
  back up your patches first.

Effect names, parameters and ranges come from Zoom's Effects List PDFs (links in [`docs/README.md`](docs/README.md)).
The effect data, chain rules, knob steps and share-link format live in the
[msplus-kit](https://github.com/onnihanski/msplus-kit) library, copied into `vendor/msplus-kit/`.

## Run it locally

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

```sh
python -m http.server 8000   # then open http://localhost:8000
npm test                     # runs the tests with Node's built-in test runner
```

ES modules don't load from a `file://` address, so use a local server.

## Community gallery

The gallery has no server or database: everything lives in this repository.

1. **Submit:** "Submit to gallery" opens the [Submit a patch](../../issues/new?template=submit-patch.yml)
   issue form with the share link filled in.
2. **Check:** the *Gallery submission* workflow reads the issue, checks the link with
   `js/share-link.js` and the chain rules, runs the tests, and opens a pull request that adds
   `data/community/patch-<issue>.json`. If something is wrong it answers on the issue, and
   editing the issue runs the check again.
3. **Publish:** merging the pull request publishes the patch. The *Gallery data* workflow rebuilds
   `data/community-patches.json` (the file the page reads) and closes the issue with a link.
4. **Likes and comments:** a 👍 or ❤️ on the patch's issue is a like; the *Gallery data* workflow
   counts them every night. Comments use [giscus](https://giscus.app): each patch gets a thread in the
   "Patch comments" discussion category (`GISCUS` in `js/community.js`).

To remove a patch, delete its file in `data/community/`.

## Browser notes

- Recipes work in any modern browser.
- Web MIDI needs a secure page: the HTTPS site above or `localhost`.
- Chrome and Edge ask for MIDI permission when you press "Connect to pedal".
- Firefox asks you to install a small site permission add-on the first time a site uses MIDI.
- Safari has no Web MIDI.
- Offline: open the app once with a connection, and after that it opens and works with no network (rehearsal rooms, gigs). The community gallery, likes and comments still need a connection. Chrome, Edge and Android can install it as an app; on iPhone use Share, Add to Home Screen. An installed iPhone app keeps its own favourites, separate from Safari's: move them with Saved, Backup ("Back up everything", then "Restore from backup" on the other device).
- A normal reload always shows the newest version; a hard reload is no longer needed.

## License and credits

The code is released under the [MIT License](LICENSE).

- The B2 Four MIDI effect IDs and knob values in `data/zoom-b2four-midi.json` come from
  [thammer/zoom-explorer](https://github.com/thammer/zoom-explorer),
  Copyright (c) 2024-2025 Thomas Hammer, MIT License.
- Protocol notes also from [mungewell/zoom-zt2](https://github.com/mungewell/zoom-zt2) (MIT).
- Listen's chord-capable pitch shifter is [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)
  (`vendor/signalsmith-stretch/`), Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd., MIT License.
- Zoom's manuals and effect lists are not part of this repository and not covered by its
  license; [`docs/README.md`](docs/README.md) links them.

## Disclaimer

This is an unofficial hobby project. It is not affiliated with, endorsed by or supported by
ZOOM Corporation. "Zoom", "B2 Four" and "G2 Four" are trademarks of their owner. Changing patches
over MIDI is at your own risk.
