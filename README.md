# HOUSE OF ICE — Championship Curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/cintasafiradewiana-ai/makefun-curling-v3/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/cintasafiradewiana-ai/makefun-curling-v3/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**HOUSE OF ICE** is a complete, original championship curling game built for
make.fun's ["Make the best curling game"](https://make.fun/bounty/best-curling-game-20261228-2125)
bounty. You skip the red team through eight ends against an AI skip that
reads the house and trials candidate draws, guards, freezes, take-outs and
peels through the real physics before every delivery — at club, pro or
champion level.

The presentation is a clean landscape broadcast frame: the sheet runs left
to right with the house large on the right filling the frame height, one
scorebug (end, hammer, score, and the shot call), large glossy stones with
red and yellow handles, and two sweepers working either side of a polished
brush trail behind the moving stone. Stones slide on pebble friction, curl harder as they
slow, collide granite-on-granite, and sweeping carries them farther and
straightens the line. Hog line, free-guard zone, back line, hammer and
closest-stone scoring are all enforced; a commentary desk reacts to every
shot and all sound is generated with WebAudio. Static files only, no
network, no assets.

## Controls

Mouse aims (the dotted line predicts the curl), wheel / ↑ ↓ trims weight,
A / D chooses the turn, keys 1–5 call guard / draw / freeze / take-out /
peel, click or SPACE delivers, and holding mouse / SPACE while your stone
slides sweeps it home. P pauses, H shows help, R restarts, M mutes, F
toggles the full sheet, 7 / 8 / 9 set the AI skip's difficulty.

## Run it

Serve the `game/` folder with any static HTTP server and open `index.html`
in desktop Chrome — it plays fully offline. `main.ts` (Node 22) hands the
entry in: it copies `game/` and `screenshots/` to `MAKEFUN_OUTPUT_DIR`
(or `/output`) and writes `dossier.json` with the vendored make.fun library.

## Layout

- `game/js/curling-engine.js` — pure rules and physics (no DOM), shared by
  the renderer and the tests.
- `game/js/renderer-and-controls.js` — broadcast canvas renderer and input.
- `game/js/generated-audio.js` — synthesized arena sound.
- `game/js/commentary-desk.js` — broadcast commentary from engine state.
- `test/engine-tests.mjs` — 16 Node tests: physics, curl, sweeping,
  collisions, hog/free-guard rules, scoring, hammer, AI legality, a full
  AI-vs-AI match and determinism. Run `node test/engine-tests.mjs`.
- `tools/` — dumps real engine states and renders the screenshots from them.

MIT licensed.
