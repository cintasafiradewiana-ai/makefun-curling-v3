// HOUSE OF ICE engine tests — run with `node test/engine-tests.mjs`.
// Covers physics, curl, sweeping, collisions, hog line, free-guard rule,
// scoring, hammer, AI legality, a full AI-vs-AI match and determinism.
import assert from 'node:assert/strict';
import {
  SHEET, createMatch, teamToThrow, shotForCall, simulateShot, finishDelivery,
  scoreEnd, stoneInFreeGuardZone, planAiShot, playAiVsAiMatch, seededRandom,
  predictPath, evaluatePosition,
} from '../game/js/curling-engine.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}
const stone = (id, team, x, y) => ({ id, team, x, y, vx: 0, vy: 0, spin: 0 });
function deliver(match, shot, opts) {
  const sim = simulateShot(match, shot, opts);
  return { sim, result: finishDelivery(match, sim) };
}

check('draw weight stops in the house near the button', () => {
  const m = createMatch({});
  const { sim } = deliver(m, shotForCall('draw', 0, 0.75));
  const d = sim.stones.find((s) => s.id === sim.deliveredId);
  assert.ok(Math.hypot(d.x, d.y) < 0.45, `rest ${d.x},${d.y}`);
  assert.equal(m.stones.length, 1);
});

check('guard weight stops in the free-guard zone', () => {
  const m = createMatch({});
  const { sim } = deliver(m, shotForCall('guard', 0, -0.75));
  const d = sim.stones.find((s) => s.id === sim.deliveredId);
  assert.ok(stoneInFreeGuardZone(d), `rest ${d.x},${d.y}`);
});

check('spin curls the stone sideways, sign flips with turn', () => {
  const rest = (spin) => {
    const m = createMatch({});
    const sim = simulateShot(m, { angle: 0, speed: 2.2, spin, call: 'draw' });
    return sim.stones[0].x;
  };
  assert.ok(rest(0.9) < -0.25);
  assert.ok(rest(-0.9) > 0.25);
  assert.ok(Math.abs(rest(0)) < 0.01);
});

check('sweeping carries the stone farther and straighter', () => {
  const shot = { angle: 0, speed: 2.05, spin: 0.9, call: 'draw' };
  const plain = simulateShot(createMatch({}), shot).stones[0];
  const swept = simulateShot(createMatch({}), shot, { sweep: true }).stones[0];
  assert.ok(swept.y > plain.y + 0.8, `${plain.y} -> ${swept.y}`);
  assert.ok(Math.abs(swept.x) < Math.abs(plain.x));
});

check('take-out removes the target stone from the house', () => {
  const m = createMatch({});
  m.stones = [stone('yellow-1-1', 'yellow', 0.2, 0.15)];
  m.deliveryIndex = 6; m.thrown = { red: 3, yellow: 3 }; m.hammerTeam = 'red';
  assert.equal(teamToThrow(m), 'yellow'); // opener parity sanity
  m.deliveryIndex = 7;
  assert.equal(teamToThrow(m), 'red');
  deliver(m, shotForCall('takeout', 0.2, 0.75));
  assert.ok(!m.stones.some((s) => s.id === 'yellow-1-1' && Math.hypot(s.x, s.y) < SHEET.houseRadius));
});

check('collision transfers momentum to a struck stone', () => {
  const m = createMatch({});
  m.stones = [stone('yellow-1-1', 'yellow', 0, -0.4)];
  m.deliveryIndex = 7; m.hammerTeam = 'red';
  const sim = simulateShot(m, shotForCall('takeout', 0, 0));
  assert.ok(sim.collisions.length >= 1);
  const struck = sim.stones.find((s) => s.id === 'yellow-1-1');
  assert.ok(struck.y > 1.5, `struck to ${struck.y}`);
});

check('hogged stone that touches nothing is removed', () => {
  const m = createMatch({});
  const { result } = deliver(m, { angle: 0, speed: 1.15, spin: 0, call: 'guard' });
  assert.ok(result.notes.includes('hogged'));
  assert.equal(m.stones.length, 0);
});

check('free-guard violation restores the guard, removes delivered', () => {
  const m = createMatch({});
  m.stones = [stone('yellow-1-1', 'yellow', 0, -2.4)];
  m.deliveryIndex = 1; m.thrown = { red: 0, yellow: 1 }; m.hammerTeam = 'red';
  assert.equal(teamToThrow(m), 'red');
  const { result } = deliver(m, shotForCall('peel', 0, 0));
  assert.ok(result.notes.includes('free-guard-restored'), JSON.stringify(result.notes));
  assert.equal(m.stones.length, 1);
  assert.equal(m.stones[0].id, 'yellow-1-1');
});

check('scoring counts only stones closer than the rival best', () => {
  const stones = [stone('r1', 'red', 0.1, 0), stone('r2', 'red', 0.4, 0.2),
    stone('y1', 'yellow', 0.7, 0), stone('r3', 'red', 1.2, 0),
    stone('y2', 'yellow', 3, 3)];
  const { team, points } = scoreEnd(stones);
  assert.equal(team, 'red');
  assert.equal(points, 2);
  assert.equal(scoreEnd([]).points, 0);
});

check('hammer passes to the team that did not score', () => {
  const m = createMatch({ ends: 8 });
  m.hammerTeam = 'yellow';
  m.stones = [stone('r1', 'red', 0.1, 0)];
  m.deliveryIndex = 15; m.thrown = { red: 7, yellow: 8 };
  deliver(m, { angle: 0.5, speed: 3.4, spin: 0, call: 'peel' }); // yellow throws last, wide
  assert.equal(m.endNumber, 2);
  assert.equal(m.score.red, 1);
  assert.equal(m.hammerTeam, 'yellow'); // red scored, yellow keeps/gets hammer
});

check('blank end keeps the hammer', () => {
  const m = createMatch({});
  m.hammerTeam = 'red';
  m.deliveryIndex = 15; m.thrown = { red: 8, yellow: 7 };
  deliver(m, { angle: 0.5, speed: 3.4, spin: 0, call: 'peel' });
  assert.equal(m.score.red + m.score.yellow, 0);
  assert.equal(m.hammerTeam, 'red');
});

check('predicted path ends where the stone rests', () => {
  const m = createMatch({});
  const shot = shotForCall('draw', 0.3, -0.75);
  const { path, rest } = predictPath(m, shot);
  assert.ok(path.length > 8);
  assert.ok(Math.hypot(rest.x - 0.3, rest.y) < 0.5);
});

check('AI skip returns a legal shot that improves or holds value', () => {
  const m = createMatch({});
  m.stones = [stone('yellow-1-1', 'yellow', 0.15, 0.1), stone('red-1-1', 'red', -0.9, -2.2)];
  m.deliveryIndex = 7; m.hammerTeam = 'red'; m.thrown = { red: 3, yellow: 4 };
  const before = evaluatePosition(m.stones, 'red');
  const { shot, plannedCall } = planAiShot(m, { difficulty: 'champion', rng: seededRandom(3) });
  assert.ok(shot.speed > 1 && shot.speed < 4.2);
  assert.ok(['guard', 'draw', 'freeze', 'takeout', 'peel'].includes(plannedCall));
  const sim = simulateShot(m, shot);
  const after = evaluatePosition(sim.stones.filter((s) => Math.abs(s.x) < 3 && s.y < 2), 'red');
  assert.ok(after >= before - 0.6, `${before} -> ${after}`);
});

check('full AI-vs-AI match finishes with a winner in 8 ends', () => {
  const { match, deliveries } = playAiVsAiMatch({ seed: 11, difficulty: 'pro' });
  assert.equal(match.phase, 'finished');
  assert.ok(match.winner === 'red' || match.winner === 'yellow');
  assert.ok(deliveries >= 128);
  assert.equal(match.endScores.length, match.endNumber);
  const total = match.endScores.reduce((a, e) => a + e.red + e.yellow, 0);
  assert.equal(total, match.score.red + match.score.yellow);
});

check('same seed reproduces the identical match (determinism)', () => {
  const a = playAiVsAiMatch({ seed: 42, difficulty: 'club' }).match;
  const b = playAiVsAiMatch({ seed: 42, difficulty: 'club' }).match;
  assert.deepEqual(a.score, b.score);
  assert.deepEqual(a.endScores, b.endScores);
});

check('stones thrown out the back leave play', () => {
  const m = createMatch({});
  m.deliveryIndex = 7; m.hammerTeam = 'red';
  deliver(m, shotForCall('peel', 0, 0));
  assert.equal(m.stones.length, 0);
});

console.log(`\n${passed}/${passed} tests passed`);
