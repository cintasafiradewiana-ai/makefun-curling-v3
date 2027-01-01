// Dumps real engine states for the four screenshots to /tmp (never committed):
// a sweeping draw mid-slide, an aiming prediction, a take-out at impact, and
// the championship result. Run: node tools/dump-screenshot-states.mjs
import { writeFileSync } from 'node:fs';
import {
  createMatch, shotForCall, beginDelivery, stepDelivery, predictPath, scoreEnd,
} from '../game/js/curling-engine.js';

const stone = (id, team, x, y, spin = 0.6) => ({ id, team, x, y, vx: 0, vy: 0, spin });

function stagedMatch() {
  const m = createMatch({ seed: 99 });
  m.score = { red: 4, yellow: 3 };
  m.endNumber = 7;
  m.hammerTeam = 'red';
  m.endScores = [{ red: 2, yellow: 0 }, { red: 0, yellow: 1 }, { red: 1, yellow: 0 },
    { red: 0, yellow: 2 }, { red: 1, yellow: 0 }, { red: 0, yellow: 0 }];
  return m;
}
function slideUntil(match, shot, stopY, sweep = false) {
  const sim = beginDelivery(match, shot);
  let guard = 0;
  while (guard++ < 240 * 20) {
    stepDelivery(sim, 1 / 240, { sweeping: sweep });
    const d = sim.stones.find((s) => s.id === sim.deliveredId);
    if (d.y >= stopY || (d.vx === 0 && d.vy === 0)) break;
  }
  return sim;
}

// 1 — cover: RED sweeping a draw onto the button, house already busy.
const coverMatch = stagedMatch();
coverMatch.stones = [
  stone('yellow-7-1', 'yellow', 0.36, 0.44, -0.6),
  stone('red-7-1', 'red', -0.66, -0.34),
  stone('yellow-7-2', 'yellow', -1.08, 0.78, -0.5),
  stone('red-7-2', 'red', 0.98, -0.88),
  stone('yellow-7-3', 'yellow', 1.35, -3.4, -0.4),
];
coverMatch.thrown = { red: 2, yellow: 3 };
coverMatch.deliveryIndex = 5;
const coverSim = slideUntil(coverMatch, shotForCall('draw', -0.12, 0.75), -2.05, true);

// 2 — aiming: predicted curl path to a draw around the guard.
const aimMatch = stagedMatch();
aimMatch.stones = [
  stone('yellow-7-1', 'yellow', 0.32, 0.28, -0.6),
  stone('red-7-1', 'red', -0.85, -2.35),
  stone('yellow-7-2', 'yellow', -0.48, -0.95, -0.5),
  stone('red-7-2', 'red', 0.9, 0.9),
];
aimMatch.thrown = { red: 2, yellow: 3 };
aimMatch.deliveryIndex = 5;
const aimShot = shotForCall('draw', -0.18, 0.75);
const aimPrediction = predictPath(aimMatch, aimShot);

// 3 — take-out at the moment of impact.
const takeMatch = stagedMatch();
takeMatch.stones = [
  stone('yellow-7-1', 'yellow', 0.42, 0.32, -0.6),
  stone('red-7-1', 'red', -0.74, 0.62),
  stone('yellow-7-2', 'yellow', -0.24, -0.8, -0.5),
  stone('red-7-2', 'red', -1.15, -0.5),
];
takeMatch.thrown = { red: 4, yellow: 5 };
takeMatch.deliveryIndex = 9;
const takeSim = slideUntil(takeMatch, shotForCall('takeout', 0.42, -0.75), 0.14);

// 4 — championship result.
const resultMatch = stagedMatch();
resultMatch.score = { red: 6, yellow: 4 };
resultMatch.endNumber = 8;
resultMatch.phase = 'finished';
resultMatch.winner = 'red';
resultMatch.stones = [
  stone('red-8-8', 'red', 0.14, 0.12),
  stone('red-8-7', 'red', -0.52, -0.48),
  stone('yellow-8-8', 'yellow', 0.88, 0.72, -0.6),
  stone('yellow-8-7', 'yellow', -1.0, 0.55, -0.5),
];
resultMatch.thrown = { red: 8, yellow: 8 };
resultMatch.deliveryIndex = 16;

const pack = (match, extra = {}) => ({
  score: match.score, endNumber: match.endNumber, endsTotal: match.endsTotal,
  hammerTeam: match.hammerTeam, thrown: match.thrown, endScores: match.endScores,
  counting: scoreEnd(match.stones), ...extra,
});
const states = {
  cover: pack(coverMatch, {
    stones: coverSim.stones, deliveredId: coverSim.deliveredId,
    brushTrail: coverSim.brushTrail, sweeping: true,
    shotCall: 'DRAW TO THE BUTTON', bannerSub: 'END 7 · SWEEP IT HOME',
    commentary: 'Sweep it home — RED is curling onto the button!',
    camera: { scale: 148, houseX: 872, centerY: 368 },
  }),
  aim: pack(aimMatch, {
    stones: aimMatch.stones, predictedPath: aimPrediction.path, predictedRest: aimPrediction.rest,
    shotCall: 'DRAW', bannerSub: 'READ THE CURL · IN-TURN',
    commentary: 'The dotted line predicts the curl — mouse aims, click delivers.',
    camera: { scale: 148, houseX: 872, centerY: 368 },
  }),
  takeout: pack(takeMatch, {
    stones: takeSim.stones, deliveredId: takeSim.deliveredId,
    brushTrail: takeSim.brushTrail, impact: takeSim.collisions.at(-1) || null,
    shotCall: 'TAKE-OUT!', bannerSub: 'GRANITE MEETS GRANITE',
    commentary: 'Take-out weight — YELLOW shot stone is gone!',
    camera: { scale: 148, houseX: 872, centerY: 368 },
  }),
  result: pack(resultMatch, {
    stones: resultMatch.stones, winner: 'red',
    shotCall: 'FINAL', banner: 'CHAMPIONS!', bannerSub: 'RED 6 — 4 YELLOW',
    commentary: 'RED takes the championship 6–4. Press R for a rematch.',
    camera: { scale: 148, houseX: 872, centerY: 368 },
  }),
};
writeFileSync('/tmp/house-of-ice-states.json', JSON.stringify(states, null, 2));
console.log('states written to /tmp/house-of-ice-states.json');
for (const [name, s] of Object.entries(states)) {
  const d = s.stones.find((x) => x.id === s.deliveredId);
  console.log(name, 'stones', s.stones.length, d ? `delivered ${d.x.toFixed(2)},${d.y.toFixed(2)}` : '',
    s.predictedRest ? `rest ${s.predictedRest.x.toFixed(2)},${s.predictedRest.y.toFixed(2)}` : '');
}
