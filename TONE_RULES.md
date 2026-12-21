# Tone rules

The rules for every tone in [BACKLOG.md](BACKLOG.md). Set by Onni on 2026-12-21. Never lower the bar to finish.

## RESEARCH

- Find at least 3 independent sources per tone, at least one an interview, rig rundown or engineer's
  account. Shops and AI-written lists don't count.
- Name 2 reference songs and the players. Establish the bass, strings, playing technique, amp and
  effects used.
- Link every source. Open each page; never cite from a search snippet.
- Label each claim CONFIRMED, DISPUTED or MY GUESS. If sources disagree, say so.

## BUILD

- Max 5 effects. Use only names and values in [data/effects.json](data/effects.json).
- Give exact settings and signal order, with a reason for each effect tied to the research.
- Flag heavy patches that may trigger PROCESS OVERFLOW.
- Include playing tips, how to adapt it to Onni's bass, and one tweak each for "too muddy" and
  "too thin".

Onni's bass: a custom five-string headless with passive pickups.

## ATTACK

Have a fresh subagent that hasn't seen the builder's reasoning try to reject the tone. It must:

- reopen the sources and check they support the claims
- check every setting against data/effects.json with a script
- name the weakest choice and propose a better alternative
- reject generic tones that would suit any genre
- reject any tone sharing its core effects and similar settings with an existing one

Score accuracy, specificity and usefulness 1-10. Anything below 8 fails.
Fix and retry up to 3 times, then mark it BLOCKED with the reason. Never lower the bar to finish.

## HONESTY

- Claude can't hear the pedal. Mark every tone UNTESTED until Onni reports back.
- Never invent sources, quotes, gear or settings.

## How this repo does it

- One file per tone: `tones/<id>.json`. Slots use the app's preset format (`data/sounds-like.json`):
  `{ effect, values }` with every knob set, plus `why`. The list order is the signal order.
- `node scripts/check-tone.mjs tones/<id>.json` checks the file, every setting against
  data/effects.json (Zoom's PDF), the knob steps the pedal really has (the app's own data) and how
  close the tone is to the others. No file name = all tones.
- `node scripts/build-tones.mjs` copies tones whose review passed into `data/tone-library.json`,
  which the app's Tone library section shows, and updates the status column in BACKLOG.md.
- PROCESS OVERFLOW: Zoom doesn't document the limits (manual p. 36 only describes the warning), so
  every risk level is MY GUESS until the pedal shows otherwise.
- Status: `todo`, `passed` (reviewed, still UNTESTED on the pedal), `BLOCKED`, `tested`.
- The score belongs to the exact version that was reviewed. After a PASS, only wording that softens a
  claim may change (`review.changedAfter` says so). Any other change to a setting, a tweak or a sourced
  claim needs a fresh reviewer before the tone counts as passed.

## Brief for the reviewer

You are trying to **reject** the tone in `tones/<id>.json`. You did not build it. Do not edit any file.

1. Reopen every link in `sources` and check that it supports each claim that points to it. A page
   that won't open, a claim that says more than its source, a CONFIRMED claim that the sources
   dispute, or a shop or AI-written page used as a source is an accuracy problem. Check that the two
   reference songs and players are right. A claim labelled MY GUESS needs no source, but it must be
   reasonable.
2. Run `node scripts/check-tone.mjs tones/<id>.json` and read the settings it prints. Compare them
   with the research: does each effect do what its `why` says at these values? Look for settings
   that work against the goal.
3. Compare with every other file in `tones/`. Reject a tone that shares its core effects and similar
   settings with another one, or that would suit any genre.
4. Name the weakest choice and propose a better alternative with exact settings from
   data/effects.json.
5. Score accuracy, specificity and usefulness 1-10 as a strict reviewer: 8 means you would hand it
   to a working player as it is. Anything below 8 fails the tone.

Reply with only this JSON:
`{ "result": "PASS" or "FAIL", "scores": { "accuracy": n, "specificity": n, "usefulness": n },
"objection": "strongest objection, 1-2 sentences", "weakest": "weakest choice", "alternative":
"better alternative with exact settings", "fixes": ["what must change to pass"] }`
