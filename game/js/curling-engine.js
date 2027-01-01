// HOUSE OF ICE — pure curling engine: sheet geometry, stone physics (pebble
// friction, curl that grows as a stone slows, granite collisions, sweeping),
// the rules that decide an end (hog line, free-guard zone, back line, hammer,
// closest-stone scoring), shot calls, and an AI skip that trials candidate
// deliveries through this same physics before choosing. No DOM, no canvas:
// the renderer and the Node test suite both drive this module.

export const SHEET = {
  halfWidth: 2.375,        // playing width 4.75 m
  houseRadius: 1.83,       // 12-foot ring
  eightFootRadius: 1.22,
  fourFootRadius: 0.61,
  buttonRadius: 0.15,
  stoneRadius: 0.145,
  teeY: 0,                 // button at (0, 0); stones travel toward +y
  hogY: -6.4,              // far hog line, 6.4 m in front of the tee
  backY: 1.83,             // back line, tangent to the house
  releaseY: -11.2,         // where a delivered stone leaves the hand
  guardZoneTopY: 0,        // free-guard zone: hog line to tee line
};
export const STONES_PER_TEAM = 8;
export const ENDS_IN_MATCH = 8;
export const TEAMS = ['red', 'yellow'];

const BASE_FRICTION = 0.215;    // m/s^2 pebble deceleration
const SWEPT_FRICTION = 0.142;   // sweeping polishes the pebble: stone carries
const CURL_STRENGTH = 0.0165;   // lateral accel per unit spin, grows as stone slows
const SWEPT_CURL_FACTOR = 0.25; // sweeping also straightens the line
const RESTITUTION = 0.94;
const STOP_SPEED = 0.012;

export function seededRandom(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function distanceToButton(stone) {
  return Math.hypot(stone.x, stone.y - SHEET.teeY);
}
export function stoneCountsInHouse(stone) {
  return distanceToButton(stone) - SHEET.stoneRadius <= SHEET.houseRadius;
}
export function stoneInFreeGuardZone(stone) {
  return stone.y > SHEET.hogY && stone.y < SHEET.guardZoneTopY && !stoneCountsInHouse(stone)
    && Math.abs(stone.x) < SHEET.halfWidth;
}
export function stoneIsOutOfPlay(stone) {
  return Math.abs(stone.x) > SHEET.halfWidth + SHEET.stoneRadius
    || stone.y - SHEET.stoneRadius > SHEET.backY + 0.02
    || stone.y < SHEET.releaseY - 1.5;
}

export function createMatch({ ends = ENDS_IN_MATCH, seed = 20270101, firstHammer = 'yellow' } = {}) {
  return {
    endsTotal: ends,
    seed,
    endNumber: 1,
    hammerTeam: firstHammer,
    score: { red: 0, yellow: 0 },
    endScores: [],           // [{red, yellow}] per finished end
    stones: [],              // live stones {id, team, x, y, vx, vy, spin}
    thrown: { red: 0, yellow: 0 },
    deliveryIndex: 0,        // stones delivered this end (0..15)
    phase: 'aiming',         // aiming | finished
    winner: null,
    lastEndSummary: null,
  };
}

export function teamToThrow(match) {
  // The hammer team throws last, so the other team opens the end.
  const opener = match.hammerTeam === 'red' ? 'yellow' : 'red';
  return match.deliveryIndex % 2 === 0 ? opener : match.hammerTeam;
}
export function stonesRemaining(match, team) {
  return STONES_PER_TEAM - match.thrown[team];
}

// ---- shot calls -----------------------------------------------------------
// A shot is {angle (rad from +y axis), speed (m/s), spin (-1..1), call}.
export const SHOT_CALLS = {
  guard:   { label: 'GUARD',    speed: 1.92, blurb: 'Sit in front of the house' },
  draw:    { label: 'DRAW',     speed: 2.2,  blurb: 'Slide to the button' },
  freeze:  { label: 'FREEZE',   speed: 2.26, blurb: 'Rest against their stone' },
  takeout: { label: 'TAKE-OUT', speed: 3.35, blurb: 'Remove their stone' },
  peel:    { label: 'PEEL',     speed: 3.7,  blurb: 'Clear the guard, roll out' },
};
export function shotForCall(call, aimX, spin = 0.7) {
  const preset = SHOT_CALLS[call] || SHOT_CALLS.draw;
  // Aim line from the release point toward aimX at the tee, pre-compensating
  // for the curl the spin will add on the way down.
  const travel = SHEET.teeY - SHEET.releaseY;
  const curlDrift = spin * expectedCurlDrift(preset.speed);
  return { angle: Math.atan2(aimX - curlDrift, travel), speed: preset.speed, spin, call };
}
export function expectedCurlDrift(speed) {
  // Empirical integral of the curl model for a full draw-weight delivery.
  // Positive spin breaks toward -x, so the signed drift is negative.
  return -0.43 * Math.pow(2.2 / Math.max(speed, 0.8), 1.6);
}

// ---- physics --------------------------------------------------------------
function cloneStones(stones) {
  return stones.map((s) => ({ ...s }));
}

export function beginDelivery(match, shot) {
  const team = teamToThrow(match);
  const id = `${team}-${match.endNumber}-${match.thrown[team] + 1}`;
  const delivered = {
    id, team,
    x: Math.sin(shot.angle) * 0, y: SHEET.releaseY,
    vx: Math.sin(shot.angle) * shot.speed,
    vy: Math.cos(shot.angle) * shot.speed,
    spin: shot.spin ?? 0,
  };
  return {
    team, shot, deliveredId: id,
    stones: [...cloneStones(match.stones), delivered],
    before: cloneStones(match.stones),
    touchedStone: false,
    crossedHogLine: false,
    brushTrail: [{ x: delivered.x, y: delivered.y }],
    elapsed: 0,
    collisions: [],
  };
}

export function stepDelivery(sim, dt, { sweeping = false } = {}) {
  sim.elapsed += dt;
  const events = [];
  for (const stone of sim.stones) {
    const speed = Math.hypot(stone.vx, stone.vy);
    if (speed <= 0) continue;
    const isDelivered = stone.id === sim.deliveredId;
    const friction = sweeping && isDelivered ? SWEPT_FRICTION : BASE_FRICTION;
    // Curl: lateral acceleration perpendicular to travel, stronger as the
    // stone slows — the late break that makes the last metres dramatic.
    const curl = stone.spin * CURL_STRENGTH * (1.6 / (0.35 + speed))
      * (sweeping && isDelivered ? SWEPT_CURL_FACTOR : 1);
    const px = -stone.vy / speed, py = stone.vx / speed;
    stone.vx += px * curl * dt;
    stone.vy += py * curl * dt;
    const newSpeed = Math.hypot(stone.vx, stone.vy);
    const slowed = Math.max(0, newSpeed - friction * dt);
    if (slowed <= STOP_SPEED && newSpeed < 0.09) { stone.vx = 0; stone.vy = 0; }
    else { stone.vx *= slowed / newSpeed; stone.vy *= slowed / newSpeed; }
    stone.x += stone.vx * dt;
    stone.y += stone.vy * dt;
    if (isDelivered) {
      if (stone.y - SHEET.stoneRadius > SHEET.hogY) sim.crossedHogLine = true;
      const last = sim.brushTrail[sim.brushTrail.length - 1];
      if (Math.hypot(stone.x - last.x, stone.y - last.y) > 0.22) {
        sim.brushTrail.push({ x: stone.x, y: stone.y });
      }
    }
  }
  // Granite-on-granite: equal masses exchange the normal velocity component.
  for (let i = 0; i < sim.stones.length; i++) {
    for (let j = i + 1; j < sim.stones.length; j++) {
      const a = sim.stones[i], b = sim.stones[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = SHEET.stoneRadius * 2;
      if (dist === 0 || dist >= minDist) continue;
      const nx = dx / dist, ny = dy / dist;
      const overlap = (minDist - dist) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const relNormal = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (relNormal < 0) {
        const impulse = -(1 + RESTITUTION) / 2 * relNormal;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        // A struck stone picks up a whisper of the striker's turn.
        b.spin = (b.spin || 0) * 0.4 + (a.spin || 0) * 0.25;
        if (a.id === sim.deliveredId || b.id === sim.deliveredId) sim.touchedStone = true;
        const impact = Math.abs(relNormal);
        sim.collisions.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, impact, at: sim.elapsed });
        events.push({ type: 'collision', impact, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    }
  }
  return events;
}

export function deliveryAtRest(sim) {
  return sim.stones.every((s) => s.vx === 0 && s.vy === 0);
}

export function finishDelivery(match, sim) {
  const notes = [];
  let stones = sim.stones.filter((s) => !stoneIsOutOfPlay(s));
  const delivered = stones.find((s) => s.id === sim.deliveredId);
  // Hog-line rule: a stone that never fully crosses and touches nothing goes.
  if (delivered && !sim.crossedHogLine && !sim.touchedStone) {
    stones = stones.filter((s) => s.id !== sim.deliveredId);
    notes.push('hogged');
  }
  // Free-guard rule: before the sixth stone of the end, an opponent guard in
  // the zone may not be removed; restore the sheet and remove the delivered.
  if (match.deliveryIndex < 5) {
    const protectedBefore = sim.before.filter(
      (s) => s.team !== sim.team && stoneInFreeGuardZone(s));
    const removedGuard = protectedBefore.some(
      (g) => !stones.some((s) => s.id === g.id) || stoneIsOutOfPlay(stones.find((s) => s.id === g.id) || g));
    if (removedGuard) {
      stones = cloneStones(sim.before);
      notes.push('free-guard-restored');
    }
  }
  match.stones = stones.map((s) => ({ ...s, vx: 0, vy: 0 }));
  match.thrown[sim.team] += 1;
  match.deliveryIndex += 1;
  let endSummary = null;
  if (match.deliveryIndex >= STONES_PER_TEAM * 2) {
    endSummary = settleEnd(match);
  }
  return { notes, endSummary, collisions: sim.collisions };
}

export function scoreEnd(stones) {
  const inHouse = stones.filter(stoneCountsInHouse)
    .sort((a, b) => distanceToButton(a) - distanceToButton(b));
  if (inHouse.length === 0) return { team: null, points: 0, shotStone: null };
  const best = inHouse[0];
  const rivalBest = inHouse.find((s) => s.team !== best.team);
  const limit = rivalBest ? distanceToButton(rivalBest) : Infinity;
  const points = inHouse.filter((s) => s.team === best.team && distanceToButton(s) < limit).length;
  return { team: best.team, points, shotStone: best };
}

function settleEnd(match) {
  const { team, points } = scoreEnd(match.stones);
  const summary = { end: match.endNumber, team, points, red: 0, yellow: 0 };
  if (team) {
    summary[team] = points;
    match.score[team] += points;
    // Scoring team hands the hammer over; a blank end keeps it.
    match.hammerTeam = team === 'red' ? 'yellow' : 'red';
  }
  match.endScores.push({ red: summary.red, yellow: summary.yellow });
  match.lastEndSummary = summary;
  match.stones = [];
  match.thrown = { red: 0, yellow: 0 };
  match.deliveryIndex = 0;
  const tied = match.score.red === match.score.yellow;
  if (match.endNumber >= match.endsTotal && !tied) {
    match.phase = 'finished';
    match.winner = match.score.red > match.score.yellow ? 'red' : 'yellow';
  } else {
    match.endNumber += 1; // extra end while tied
  }
  return summary;
}

export function simulateShot(match, shot, { sweep = false } = {}) {
  const sim = beginDelivery(match, shot);
  let guard = 0;
  while (!deliveryAtRest(sim) && guard++ < 240 * 30) {
    stepDelivery(sim, 1 / 240, { sweeping: sweep });
  }
  return sim;
}

export function predictPath(match, shot, { sweep = false } = {}) {
  const sim = beginDelivery(match, shot);
  const path = [];
  let guard = 0;
  while (!deliveryAtRest(sim) && guard++ < 240 * 30) {
    stepDelivery(sim, 1 / 240, { sweeping: sweep });
    if (guard % 24 === 0) {
      const d = sim.stones.find((s) => s.id === sim.deliveredId);
      if (d) path.push({ x: d.x, y: d.y });
    }
  }
  const rest = sim.stones.find((s) => s.id === sim.deliveredId);
  return { path, rest: rest ? { x: rest.x, y: rest.y } : null };
}

// ---- position value + AI skip ---------------------------------------------
export function evaluatePosition(stones, team) {
  const { team: scoringTeam, points } = scoreEnd(stones);
  let value = 0;
  if (scoringTeam === team) value += points * 1.0;
  else if (scoringTeam) value -= points * 1.0;
  for (const stone of stones) {
    const d = distanceToButton(stone);
    const sign = stone.team === team ? 1 : -1;
    if (stoneCountsInHouse(stone)) value += sign * Math.max(0, 0.55 - d * 0.22);
    else if (stoneInFreeGuardZone(stone) && Math.abs(stone.x) < 0.8) value += sign * 0.16;
  }
  return value;
}

function candidateShots(match, team) {
  const rivals = match.stones.filter((s) => s.team !== team);
  const candidates = [];
  const spins = [0.75, -0.75];
  for (const spin of spins) {
    for (const aimX of [-0.55, -0.25, 0, 0.25, 0.55]) {
      candidates.push(shotForCall('draw', aimX, spin));
      candidates.push({ ...shotForCall('draw', aimX, spin), speed: 2.14, call: 'draw' });
      candidates.push({ ...shotForCall('draw', aimX, spin), speed: 2.27, call: 'draw' });
    }
    for (const aimX of [-0.35, 0, 0.35]) candidates.push(shotForCall('guard', aimX, spin));
    for (const target of rivals) {
      const travel = target.y - SHEET.releaseY;
      for (const call of ['takeout', 'peel']) {
        const base = shotForCall(call, target.x, spin);
        base.angle = Math.atan2(target.x - spin * expectedCurlDrift(base.speed) * 0.55, travel);
        candidates.push(base);
      }
      const freeze = shotForCall('freeze', target.x, spin);
      freeze.speed = Math.sqrt(Math.max(0.5, 2 * BASE_FRICTION * (travel - SHEET.stoneRadius * 2))) * 1.01;
      freeze.angle = Math.atan2(target.x - spin * expectedCurlDrift(freeze.speed), travel);
      candidates.push(freeze);
    }
  }
  return candidates;
}

export function planAiShot(match, { difficulty = 'champion', rng = seededRandom(match.seed + match.deliveryIndex * 7919 + match.endNumber * 104729) } = {}) {
  const team = teamToThrow(match);
  const trials = difficulty === 'club' ? 14 : difficulty === 'pro' ? 40 : 999;
  const candidates = candidateShots(match, team);
  // Club skips only glance at a few calls; champions read the whole sheet.
  const pool = trials >= candidates.length ? candidates
    : candidates.filter((_, i) => i % Math.ceil(candidates.length / trials) === 0);
  let best = null;
  for (const shot of pool) {
    const sim = simulateShot(match, shot);
    const after = sim.stones.filter((s) => !stoneIsOutOfPlay(s));
    let value = evaluatePosition(after, team);
    // Prefer keeping the delivered stone in play on draw weight.
    const delivered = after.find((s) => s.id === sim.deliveredId);
    if (delivered && stoneCountsInHouse(delivered)) value += 0.08;
    if (!best || value > best.value) best = { shot, value };
  }
  // Execution error shrinks with difficulty; champions still miss sometimes.
  const error = difficulty === 'club' ? 0.028 : difficulty === 'pro' ? 0.014 : 0.006;
  const executed = {
    ...best.shot,
    angle: best.shot.angle + (rng() * 2 - 1) * error,
    speed: best.shot.speed * (1 + (rng() * 2 - 1) * error * 0.9),
  };
  return { shot: executed, plannedCall: best.shot.call, expectedValue: best.value };
}

export function playAiVsAiMatch({ seed = 7, ends = ENDS_IN_MATCH, difficulty = 'pro' } = {}) {
  const match = createMatch({ ends, seed });
  const rng = seededRandom(seed * 31 + 5);
  let deliveries = 0;
  while (match.phase !== 'finished' && deliveries < 400) {
    const { shot } = planAiShot(match, { difficulty, rng });
    const sim = simulateShot(match, shot);
    finishDelivery(match, sim);
    deliveries += 1;
  }
  return { match, deliveries };
}
