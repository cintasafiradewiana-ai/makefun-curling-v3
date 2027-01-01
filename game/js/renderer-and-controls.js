// HOUSE OF ICE — broadcast renderer and controls. The sheet runs landscape,
// the way a championship final is framed on television: the house large on
// the right filling the frame height, stones travelling left to right over a
// glossy brush trail, sweepers working either side of the line, one clean
// scorebug carrying the shot call. All rules and physics live in
// curling-engine.js; this file only presents state and reads input.
import {
  SHEET, SHOT_CALLS, createMatch, teamToThrow, shotForCall,
  beginDelivery, stepDelivery, deliveryAtRest, finishDelivery, predictPath,
  planAiShot, scoreEnd, distanceToButton,
} from './curling-engine.js';
import { createArenaAudio } from './generated-audio.js';
import { commentaryForShot, commentaryForEnd } from './commentary-desk.js';

const W = 1280, H = 720;
const canvas = document.getElementById('ice');
const ctx = canvas.getContext('2d');
const audio = createArenaAudio();

const TEAM_STYLE = {
  red: { main: '#e5322d', dark: '#8f1410', light: '#ff7a6e', name: 'RED', jacket: '#b01e24' },
  yellow: { main: '#ffc400', dark: '#9a6b00', light: '#ffe27a', name: 'YELLOW', jacket: '#c78f00' },
};

let match = createMatch({ seed: (Date.now() % 100000) + 17 });
let difficulty = 'champion';
let phase = 'aiming';            // aiming | sliding | ai-thinking | banner | finished
let call = 'draw';
let spin = 0.75;
let aimX = 0;
let weightTrim = 0;              // m/s added by wheel / arrows
let sim = null;
let sweepHeld = false;
let banner = null;               // {title, sub, until}
let commentary = 'Welcome to the final. You skip RED — the hammer starts with YELLOW.';
// Landscape camera: world +y (down-sheet) maps to screen +x, lateral world x
// maps to screen +y. Zoom frames the house on the right; the camera eases
// out toward a full-sheet view while a stone is still far up-sheet.
const HOUSE_SCREEN_X = 872, SHEET_CENTER_Y = 368, ZOOM_SCALE = 148;
let camScale = ZOOM_SCALE, camOriginX = HOUSE_SCREEN_X, camLong = 0;
let fullSheet = false;
let paused = false;
let showHelp = false;
let aiTimer = 0;
let trailFade = [];
let lastFrame = performance.now();

// ---- world <-> screen: landscape sheet, house right, stone radius ~25 px -
function viewScale() { return camScale; }
function toScreen(x, y) {
  return [camOriginX + (y - camLong) * camScale, SHEET_CENTER_Y + x * camScale];
}
// Drawn a touch larger than the physics radius so handles read at thumbnail
// size; the screenshot tool uses the identical visual radius.
const STONE_VISUAL_RADIUS = 0.17;
function stonePixelRadius() { return STONE_VISUAL_RADIUS * camScale; }

// ---- ice: pre-rendered pebble + sheen so frames stay cheap ----------------
const iceLayer = document.createElement('canvas');
iceLayer.width = W; iceLayer.height = H;
function paintIceLayer() {
  const c = iceLayer.getContext('2d');
  const grad = c.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#d7eaf6'); grad.addColorStop(0.4, '#f0f8fd');
  grad.addColorStop(0.75, '#e2f0f9'); grad.addColorStop(1, '#c9e0f0');
  c.fillStyle = grad; c.fillRect(0, 0, W, H);
  // Cool depth toward the boards (top/bottom edges of the landscape sheet).
  for (const [y0, y1] of [[0, 120], [H, H - 120]]) {
    const edge = c.createLinearGradient(0, y0, 0, y1);
    edge.addColorStop(0, 'rgba(70,120,175,0.30)'); edge.addColorStop(1, 'rgba(70,120,175,0)');
    c.fillStyle = edge; c.fillRect(0, Math.min(y0, y1), W, 120);
  }
  let seed = 1234567;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 5200; i++) {
    const x = rand() * W, y = rand() * H, r = 0.6 + rand() * 1.7;
    c.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(140,175,205,0.28)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  // Diagonal broadcast sheen bands sweeping along the sheet, plus a soft
  // arena-light reflection pool under where the house sits.
  for (const [x, w, a] of [[260, 170, 0.10], [620, 240, 0.13], [980, 200, 0.11]]) {
    const band = c.createLinearGradient(x - w, 0, x + w, H * 0.35);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, `rgba(255,255,255,${a})`);
    band.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = band;
    c.beginPath();
    c.moveTo(x - w, H); c.lineTo(x - w * 0.35, 0); c.lineTo(x + w * 0.35, 0); c.lineTo(x + w, H);
    c.closePath(); c.fill();
  }
  const pool = c.createRadialGradient(HOUSE_SCREEN_X, SHEET_CENTER_Y, 40, HOUSE_SCREEN_X, SHEET_CENTER_Y, 430);
  pool.addColorStop(0, 'rgba(255,255,255,0.20)'); pool.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = pool; c.fillRect(0, 0, W, H);
}
paintIceLayer();

function drawSheet() {
  ctx.drawImage(iceLayer, 0, 0);
  const s = viewScale();
  // Boards run along the top and bottom edges; at house zoom they sit just
  // inside the frame so ice fills the whole landscape picture — no dark
  // side bars. Only the sliver beyond the boards is arena apron.
  const [, boardTop] = toScreen(-SHEET.halfWidth, 0);
  const [, boardBottom] = toScreen(SHEET.halfWidth, 0);
  ctx.fillStyle = '#10283f';
  if (boardTop > 0) ctx.fillRect(0, 0, W, boardTop);
  if (boardBottom < H) ctx.fillRect(0, boardBottom, W, H - boardBottom);
  ctx.fillStyle = '#1d4a73';
  ctx.fillRect(0, boardTop - 3, W, 6); ctx.fillRect(0, boardBottom - 3, W, 6);
  ctx.fillStyle = 'rgba(160,210,255,0.55)';
  ctx.fillRect(0, boardTop + 3, W, 2); ctx.fillRect(0, boardBottom - 5, W, 2);
  // House rings, painted under the ice sheen, with a glossy light falloff.
  const [bx, by] = toScreen(0, 0);
  const ring = (r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(bx, by, r * s, 0, Math.PI * 2); ctx.fill(); };
  ring(SHEET.houseRadius, '#2a6fd4');
  ring(SHEET.eightFootRadius, '#f4f9fd');
  ring(SHEET.fourFootRadius, '#d92b26');
  ring(SHEET.buttonRadius, '#f4f9fd');
  const gloss = ctx.createRadialGradient(bx - 90, by - 130, 30, bx, by, SHEET.houseRadius * s);
  gloss.addColorStop(0, 'rgba(255,255,255,0.28)'); gloss.addColorStop(0.55, 'rgba(255,255,255,0)');
  gloss.addColorStop(1, 'rgba(10,40,90,0.16)');
  ctx.fillStyle = gloss;
  ctx.beginPath(); ctx.arc(bx, by, SHEET.houseRadius * s, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(20,60,110,0.35)'; ctx.lineWidth = 2;
  for (const r of [SHEET.houseRadius, SHEET.eightFootRadius, SHEET.fourFootRadius]) {
    ctx.beginPath(); ctx.arc(bx, by, r * s, 0, Math.PI * 2); ctx.stroke();
  }
  // Centre line runs the length of the sheet; tee, hog and back lines cross it.
  const line = (x1, y1, x2, y2, color, width) => {
    const [ax, ay] = toScreen(x1, y1), [cx, cy] = toScreen(x2, y2);
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(cx, cy); ctx.stroke();
  };
  line(0, SHEET.releaseY - 1, 0, SHEET.backY, 'rgba(30,80,140,0.38)', 3);
  line(-SHEET.halfWidth, 0, SHEET.halfWidth, 0, 'rgba(30,80,140,0.5)', 4);
  line(-SHEET.halfWidth, SHEET.hogY, SHEET.halfWidth, SHEET.hogY, '#d92b26', 9);
  line(-SHEET.halfWidth, SHEET.backY, SHEET.halfWidth, SHEET.backY, 'rgba(30,80,140,0.5)', 4);
  const [hx] = toScreen(0, SHEET.hogY);
  if (hx > 30 && hx < W - 30) {
    ctx.fillStyle = 'rgba(160,30,25,0.9)';
    ctx.font = '700 16px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('HOG LINE', hx, boardTop + 24);
  }
}

// The polished brush trail: a wide glossy ribbon the sweepers leave behind
// the stone — blue-edged, bright-cored, with sparkle where the brooms have
// melted the pebble. Drawn over the ice and house, under stones and players,
// and offset sweepers keep it fully visible.
function drawBrushTrail(points, alpha) {
  if (!points || points.length < 2) return;
  const pts = points.map((p) => toScreen(p.x, p.y));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const ribbon = (width, style) => {
    ctx.strokeStyle = style; ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach(([x, y], i) => { i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  };
  const w = stonePixelRadius() * 2;
  ribbon(w * 1.3, `rgba(110,180,240,${0.26 * alpha})`);   // soft wet glow
  ribbon(w * 1.0, `rgba(90,165,230,${0.42 * alpha})`);    // polished edge
  ribbon(w * 0.78, `rgba(200,233,252,${0.8 * alpha})`);   // polished body
  ribbon(w * 0.44, `rgba(255,255,255,${0.92 * alpha})`);  // glossy core
  ribbon(w * 0.18, `rgba(255,255,255,${alpha})`);         // hot centre streak
  // Sparkle flecks along the polished line.
  ctx.fillStyle = `rgba(255,255,255,${0.95 * alpha})`;
  pts.forEach(([x, y], i) => {
    if (i % 2) return;
    const off = ((i * 37) % 13) - 6;
    ctx.beginPath(); ctx.arc(x, y + off, 2.1, 0, Math.PI * 2); ctx.fill();
  });
}

function drawStone(stone, { delivered = false } = {}) {
  const [x, y] = toScreen(stone.x, stone.y);
  const r = stonePixelRadius();
  const style = TEAM_STYLE[stone.team];
  // Ice reflection and soft broadcast shadow, then the polished granite body.
  ctx.fillStyle = 'rgba(120,175,225,0.35)';
  ctx.beginPath(); ctx.ellipse(x, y + r * 1.12, r * 0.92, r * 0.34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = style.main + '55';
  ctx.beginPath(); ctx.ellipse(x, y + r * 1.08, r * 0.5, r * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(15,40,70,0.30)';
  ctx.beginPath(); ctx.ellipse(x + r * 0.16, y + r * 0.34, r * 1.02, r * 0.82, 0, 0, Math.PI * 2); ctx.fill();
  const body = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.15, x, y, r * 1.05);
  body.addColorStop(0, '#f2f5f7'); body.addColorStop(0.55, '#c3ccd4'); body.addColorStop(1, '#77828e');
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(40,55,70,0.55)'; ctx.lineWidth = 2; ctx.stroke();
  // Running band + coloured handle a thumbnail can read.
  ctx.strokeStyle = 'rgba(90,105,120,0.7)'; ctx.lineWidth = r * 0.13;
  ctx.beginPath(); ctx.arc(x, y, r * 0.8, 0, Math.PI * 2); ctx.stroke();
  const cap = ctx.createRadialGradient(x - r * 0.18, y - r * 0.2, r * 0.08, x, y, r * 0.62);
  cap.addColorStop(0, style.light); cap.addColorStop(0.6, style.main); cap.addColorStop(1, style.dark);
  ctx.fillStyle = cap;
  ctx.beginPath(); ctx.arc(x, y, r * 0.58, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  // Handle bar, turned by the stone's spin.
  const turn = (stone.spin || 0) * 0.9 + (stone.x * 2.1 + stone.y);
  ctx.strokeStyle = style.dark; ctx.lineWidth = r * 0.2; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - Math.cos(turn) * r * 0.4, y - Math.sin(turn) * r * 0.4);
  ctx.lineTo(x + Math.cos(turn) * r * 0.4, y + Math.sin(turn) * r * 0.4);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath(); ctx.ellipse(x - r * 0.42, y - r * 0.5, r * 0.3, r * 0.16, -0.7, 0, Math.PI * 2); ctx.fill();
  if (delivered) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 3;
    ctx.setLineDash([8, 7]);
    ctx.beginPath(); ctx.arc(x, y, r * 1.22, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
}

// A curler with head, torso, legs in a lunge and a broom — proportioned
// people, not stick figures. `work` 0..1 drives the sweeping stroke.
function drawCurler(x, y, scale, jacket, facing, work, broomSide = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(facing * scale, scale);
  ctx.fillStyle = 'rgba(15,40,70,0.28)';
  ctx.beginPath(); ctx.ellipse(0, 34, 30, 8, 0, 0, Math.PI * 2); ctx.fill();
  // Legs: front leg bent, back leg trailing, slider shoes on the ice.
  ctx.strokeStyle = '#1c2733'; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(16, 20); ctx.lineTo(20, 36); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(-20, 16); ctx.lineTo(-34, 30); ctx.stroke();
  ctx.strokeStyle = '#0d141d'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(16, 38); ctx.lineTo(30, 38); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-38, 32); ctx.lineTo(-26, 34); ctx.stroke();
  // Torso leaning into the work.
  ctx.strokeStyle = jacket; ctx.lineWidth = 17;
  ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(9, -24); ctx.stroke();
  // Head with team cap.
  ctx.fillStyle = '#e8b48c';
  ctx.beginPath(); ctx.arc(13, -36, 10.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = jacket;
  ctx.beginPath(); ctx.arc(13, -39, 10.5, Math.PI, Math.PI * 2); ctx.fill();
  ctx.fillRect(13, -41, 15, 4);
  // Arms down to the broom; broom head scrubs side to side when working.
  const scrub = Math.sin(work * Math.PI * 2) * 9;
  const handX = 26, handY = broomSide > 0 ? -6 : -16;
  ctx.strokeStyle = jacket; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(8, -20); ctx.lineTo(handX, handY); ctx.stroke();
  ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(6, -16); ctx.lineTo(handX - 9, handY + 4); ctx.stroke();
  ctx.fillStyle = '#e8b48c';
  ctx.beginPath(); ctx.arc(handX, handY, 4.2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#5a4632'; ctx.lineWidth = 4.5;
  const headLocal = { x: 40 + scrub, y: broomSide > 0 ? 36 : -30 };
  ctx.beginPath(); ctx.moveTo(handX - 8, handY - 14); ctx.lineTo(headLocal.x, headLocal.y); ctx.stroke();
  ctx.fillStyle = '#274b73';
  ctx.save(); ctx.translate(headLocal.x, headLocal.y); ctx.rotate(0.5);
  ctx.fillRect(-13, -4, 26, 8); ctx.restore();
  ctx.restore();
}

function drawSweepers(stone, t) {
  if (!stone || fullSheet) return;
  const [x, y] = toScreen(stone.x, stone.y);
  const jacket = TEAM_STYLE[stone.team].jacket;
  const working = sweepHeld && phase === 'sliding';
  // Both sweepers run with the stone (screen +x), offset either side of the
  // brush trail and a stride behind it, brooms reaching in toward the line —
  // the glossy trail stays visible between them, never hidden behind bodies.
  const back = stonePixelRadius() * 3.1, side = stonePixelRadius() * 4.0;
  // Once the stone reaches the house the sweepers peel off, so no body ever
  // covers a counting stone.
  if (stone.y < -1.0) {
    drawCurler(x - back, y - side, 1.32, jacket, 1, working ? t * 2.6 : 0.12);
    drawCurler(x - back, y + side, 1.32, jacket, 1, working ? t * 2.6 + 0.5 : 0.6);
  }
  // Skip in the far corner beyond the house, broom on the target.
  drawCurler(W - 92, 158, 1.12, jacket, -1, 0.25);
}

function drawAimGuide() {
  if (phase !== 'aiming' || teamToThrow(match) !== 'red') return;
  const shot = currentShot();
  const { path, rest } = predictPath(match, shot);
  // Thin predicted-curl dotted line: small dots, white halo so they read on
  // both ice and house rings without swamping the stones.
  path.forEach((p) => {
    const [x, y] = toScreen(p.x, p.y);
    if (x < -10 || x > W + 10) return;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(x, y, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(13,60,110,0.92)';
    ctx.beginPath(); ctx.arc(x, y, 2.8, 0, Math.PI * 2); ctx.fill();
  });
  if (rest) {
    // Ghost stone at the predicted rest, label in a pill clamped on-frame
    // above it so it is never clipped by the scorebug or a ring.
    const [x, y] = toScreen(rest.x, rest.y);
    const r = stonePixelRadius();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = TEAM_STYLE.red.main; ctx.lineWidth = 3;
    ctx.setLineDash([7, 6]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = TEAM_STYLE.red.main;
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    const label = SHOT_CALLS[call].label;
    ctx.font = '800 17px system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const lx = Math.max(16, Math.min(W - tw - 40, x - tw / 2 - 12));
    const ly = Math.max(92, y - r - 62);
    ctx.fillStyle = 'rgba(8,22,40,0.92)';
    roundRect(lx, ly, tw + 24, 30, 9); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
    ctx.fillText(label, lx + 12, ly + 21);
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// One clean broadcast scorebug: title, end, hammer, big score, and the shot
// call integrated on the right — no centre banner ever covers a stone, and
// no per-team stone counts that could disagree with the stones on the ice.
function shotCallText() {
  if (match.phase === 'finished') return 'FINAL';
  if (banner && performance.now() <= banner.until) return banner.title;
  if (phase === 'sliding') return sweepHeld ? 'SWEEPING!' : 'HOLD TO SWEEP';
  if (phase === 'ai-thinking') return 'AI SKIP CALLS IT';
  return SHOT_CALLS[call].label;
}
function drawScorebug() {
  const barW = 1180, barX = (W - barW) / 2, barY = 12, barH = 66;
  ctx.fillStyle = 'rgba(8,22,40,0.93)';
  roundRect(barX, barY, barW, barH, 15); ctx.fill();
  ctx.strokeStyle = 'rgba(140,200,255,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 29px system-ui, sans-serif';
  ctx.fillText('HOUSE OF ICE', barX + 24, barY + 33);
  ctx.fillStyle = '#9fd0ff'; ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillText('CHAMPIONSHIP CURLING', barX + 25, barY + 55);
  const endLabel = match.endNumber > match.endsTotal ? 'EXTRA END'
    : `END ${Math.min(match.endNumber, match.endsTotal)}/${match.endsTotal}`;
  ctx.fillStyle = '#ffd34d'; ctx.font = '900 25px system-ui, sans-serif';
  ctx.fillText(endLabel, barX + 330, barY + 33);
  ctx.fillStyle = '#cfe6ff'; ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillText(`HAMMER: ${TEAM_STYLE[match.hammerTeam].name}`, barX + 331, barY + 55);
  // Big score with team chips and names.
  const chip = (cx, team) => {
    ctx.fillStyle = TEAM_STYLE[team].main;
    roundRect(cx, barY + 13, 30, 30, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '900 34px system-ui, sans-serif';
    ctx.fillText(String(match.score[team]), cx + 40, barY + 41);
    ctx.fillStyle = '#9fb8d8'; ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText(TEAM_STYLE[team].name, cx + 1, barY + 59);
  };
  chip(barX + 540, 'red');
  chip(barX + 660, 'yellow');
  // Shot call pill on the right, with whose stone it is.
  const throwing = match.phase === 'finished' ? null : teamToThrow(match);
  const callText = shotCallText();
  ctx.font = '900 21px system-ui, sans-serif';
  const tw = ctx.measureText(callText).width;
  const pillW = tw + 92, pillX = barX + barW - pillW - 16;
  ctx.fillStyle = 'rgba(255,211,77,0.16)';
  roundRect(pillX, barY + 11, pillW, 44, 11); ctx.fill();
  ctx.strokeStyle = 'rgba(255,211,77,0.65)'; ctx.lineWidth = 1.5; ctx.stroke();
  if (throwing) {
    ctx.fillStyle = TEAM_STYLE[throwing].main;
    ctx.beginPath(); ctx.arc(pillX + 24, barY + 33, 11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.fillStyle = '#ffd34d'; ctx.font = '900 21px system-ui, sans-serif';
  ctx.fillText(callText, pillX + 44, barY + 41);
}

function drawBottomStrip() {
  ctx.fillStyle = 'rgba(8,22,40,0.88)';
  roundRect(28, H - 58, W - 56, 42, 11); ctx.fill();
  ctx.fillStyle = '#eaf4ff'; ctx.font = '600 18px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(commentary, 48, H - 31);
}

// Announcements ride as a small pill in the top-left approach corner (the
// shot call itself lives in the scorebug) — nothing big ever sits over the
// house or a counting stone.
function drawBanner(now) {
  if (!banner || now > banner.until || !banner.sub) return;
  ctx.font = '800 17px system-ui, sans-serif';
  const tw = ctx.measureText(banner.sub).width;
  ctx.fillStyle = 'rgba(8,22,40,0.88)';
  roundRect(28, 90, tw + 32, 34, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(140,200,255,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#cfe6ff'; ctx.textAlign = 'left';
  ctx.fillText(banner.sub, 44, 113);
}

function drawHelp() {
  if (!showHelp && !paused) return;
  ctx.fillStyle = 'rgba(6,16,30,0.82)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText(paused ? 'PAUSED' : 'HOW TO PLAY', W / 2, 150);
  ctx.font = '600 23px system-ui, sans-serif'; ctx.fillStyle = '#cfe6ff';
  const lines = [
    'Mouse aims — the dotted line predicts the curl. Wheel / ↑ ↓ trims weight.',
    'A / D chooses the turn. Keys 1–5 call GUARD · DRAW · FREEZE · TAKE-OUT · PEEL.',
    'Click or SPACE delivers. Hold mouse / SPACE while it slides to sweep:',
    'sweeping carries the stone farther and straightens its line.',
    'Closest stone to the button scores; only that team counts, one per stone',
    'closer than the rival best. Scoring team gives up the hammer (last stone).',
    'Hog line and free-guard rules are enforced. Eight ends; tied? Extra end.',
    'P pause · H help · R restart · M mute · F full sheet · 7/8/9 AI level.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, 220 + i * 40));
}

function drawFinished() {
  if (match.phase !== 'finished') return;
  // Result panel over the empty approach ice on the left; the house and the
  // counting stones on the right stay fully visible.
  const winner = TEAM_STYLE[match.winner];
  ctx.fillStyle = 'rgba(8,22,40,0.92)';
  roundRect(44, 196, 484, 268, 20); ctx.fill();
  ctx.strokeStyle = winner.main; ctx.lineWidth = 3; ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = '900 50px system-ui, sans-serif';
  ctx.fillStyle = winner.main;
  ctx.fillText(match.winner === 'red' ? 'CHAMPIONS!' : 'YELLOW WINS', 286, 282);
  ctx.font = '900 38px system-ui, sans-serif'; ctx.fillStyle = '#fff';
  ctx.fillText(`RED ${match.score.red} — ${match.score.yellow} YELLOW`, 286, 348);
  ctx.font = '700 20px system-ui, sans-serif'; ctx.fillStyle = '#cfe6ff';
  ctx.fillText('Eight ends · championship decided', 286, 394);
  ctx.fillText('Press R for a rematch', 286, 428);
}

// ---- game flow -------------------------------------------------------------
function currentShot() {
  const shot = shotForCall(call, aimX, spin);
  shot.speed = Math.max(1.2, shot.speed + weightTrim);
  return shot;
}
function showBanner(title, sub, ms = 1900) {
  banner = { title, sub, until: performance.now() + ms };
}
function deliver(shot, byTeam) {
  sim = beginDelivery(match, shot);
  phase = 'sliding';
  sweepHeld = false;
  audio.slideStart();
  showBanner(SHOT_CALLS[shot.call]?.label || 'DELIVERY',
    byTeam === 'red' ? 'your stone is away' : 'the AI skip calls it', 1300);
}
function afterDelivery() {
  const thrownBy = sim.team;
  const { notes, endSummary } = finishDelivery(match, sim);
  trailFade = sim.brushTrail;
  sim = null;
  audio.slideStop();
  if (notes.includes('hogged')) commentary = 'Hogged! It never crossed the hog line — stone removed.';
  else if (notes.includes('free-guard-restored')) commentary = 'Free-guard violation: the guard is restored, delivered stone removed.';
  else commentary = commentaryForShot(match, thrownBy);
  if (endSummary) {
    commentary = commentaryForEnd(endSummary, match);
    if (match.phase === 'finished') { phase = 'finished'; audio.winChord(); }
    else {
      showBanner(`END ${endSummary.end} DONE`,
        endSummary.team ? `${TEAM_STYLE[endSummary.team].name} scores ${endSummary.points}` : 'blank end — hammer stays', 2200);
      audio.crowdSwell(endSummary.points);
      phase = 'aiming';
    }
  } else phase = 'aiming';
  weightTrim = 0;
  maybeStartAiTurn();
}
function maybeStartAiTurn() {
  if (match.phase !== 'finished' && phase === 'aiming' && teamToThrow(match) === 'yellow') {
    phase = 'ai-thinking';
    aiTimer = performance.now() + 950;
  }
}
function restart() {
  match = createMatch({ seed: (Date.now() % 100000) + 17 });
  phase = 'aiming'; sim = null; trailFade = [];
  commentary = 'New final. You skip RED — good curling!';
  showBanner('HOUSE OF ICE', 'eight ends · hammer with YELLOW', 1800);
  maybeStartAiTurn();
}

// ---- input -----------------------------------------------------------------
canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  // Landscape sheet: the mouse's height on screen is the lateral aim line.
  const py = (e.clientY - rect.top) * (H / rect.height);
  aimX = Math.max(-1.9, Math.min(1.9, (py - SHEET_CENTER_Y) / viewScale()));
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  weightTrim = Math.max(-0.35, Math.min(0.35, weightTrim - Math.sign(e.deltaY) * 0.02));
}, { passive: false });
canvas.addEventListener('mousedown', () => {
  audio.unlock();
  if (phase === 'aiming' && teamToThrow(match) === 'red' && !paused) deliver(currentShot(), 'red');
  else if (phase === 'sliding') sweepHeld = true;
});
window.addEventListener('mouseup', () => { sweepHeld = false; });
const CALL_KEYS = { 1: 'guard', 2: 'draw', 3: 'freeze', 4: 'takeout', 5: 'peel' };
window.addEventListener('keydown', (e) => {
  audio.unlock();
  const key = e.key.toLowerCase();
  if (CALL_KEYS[key]) { call = CALL_KEYS[key]; audio.blip(); }
  else if (key === 'a') spin = 0.75;
  else if (key === 'd') spin = -0.75;
  else if (key === 'arrowup') weightTrim = Math.min(0.35, weightTrim + 0.02);
  else if (key === 'arrowdown') weightTrim = Math.max(-0.35, weightTrim - 0.02);
  else if (key === 'arrowleft') aimX = Math.max(-1.9, aimX - 0.08);
  else if (key === 'arrowright') aimX = Math.min(1.9, aimX + 0.08);
  else if (key === ' ') {
    e.preventDefault();
    if (phase === 'aiming' && teamToThrow(match) === 'red' && !paused) deliver(currentShot(), 'red');
    else if (phase === 'sliding') sweepHeld = true;
  }
  else if (key === 'p') paused = !paused;
  else if (key === 'h') showHelp = !showHelp;
  else if (key === 'r') restart();
  else if (key === 'm') audio.toggleMute();
  else if (key === 'f') fullSheet = !fullSheet;
  else if (key === '7') difficulty = 'club';
  else if (key === '8') difficulty = 'pro';
  else if (key === '9') difficulty = 'champion';
});
window.addEventListener('keyup', (e) => { if (e.key === ' ') sweepHeld = false; });

// ---- demo staging for screenshots (?demo=cover|aim|takeout|result) --------
function stageDemo(name) {
  const stone = (id, team, x, y, spinValue = 0.6) => ({ id, team, x, y, vx: 0, vy: 0, spin: spinValue });
  match.score = { red: 4, yellow: 3 };
  match.endScores = [{ red: 2, yellow: 0 }, { red: 0, yellow: 1 }, { red: 1, yellow: 0 },
    { red: 0, yellow: 2 }, { red: 1, yellow: 0 }, { red: 0, yellow: 0 }];
  match.endNumber = 7; match.hammerTeam = 'red';
  if (name === 'cover') {
    match.stones = [stone('yellow-7-1', 'yellow', 0.34, 0.42, -0.6), stone('red-7-1', 'red', -0.62, -0.3),
      stone('yellow-7-2', 'yellow', -1.05, 0.75, -0.5), stone('red-7-2', 'red', 0.95, -0.85),
      stone('yellow-7-3', 'yellow', 1.35, -3.4, -0.4)];
    match.thrown = { red: 3, yellow: 3 }; match.deliveryIndex = 6;
    sim = beginDelivery(match, shotForCall('draw', -0.1, 0.75));
    const d = sim.stones.find((s) => s.id === sim.deliveredId);
    d.x = -0.28; d.y = -1.55; d.vy = 0.9;
    sim.brushTrail = [{ x: 0.18, y: -5.6 }, { x: 0.05, y: -4.2 }, { x: -0.1, y: -2.9 }, { x: -0.28, y: -1.55 }];
    phase = 'sliding'; sweepHeld = true;
    commentary = 'Sweep it home — RED is curling onto the button!';
    showBanner('DRAW TO THE BUTTON', 'END 7 · RED 4 — 3 YELLOW', 60000);
  } else if (name === 'aim') {
    match.stones = [stone('yellow-7-1', 'yellow', 0.3, 0.25, -0.6), stone('red-7-1', 'red', -0.8, -2.3),
      stone('yellow-7-2', 'yellow', -0.45, -0.9, -0.5)];
    match.thrown = { red: 2, yellow: 2 }; match.deliveryIndex = 4;
    call = 'draw'; aimX = -0.15; spin = 0.75;
    commentary = 'The dotted line is the predicted curl — click to deliver.';
  } else if (name === 'takeout') {
    match.stones = [stone('yellow-7-1', 'yellow', 0.55, 0.3, -0.6), stone('red-7-1', 'red', -0.7, 0.6),
      stone('yellow-7-2', 'yellow', -0.2, -0.75, -0.5)];
    match.thrown = { red: 4, yellow: 4 }; match.deliveryIndex = 8;
    sim = beginDelivery(match, shotForCall('takeout', 0.55, -0.75));
    const d = sim.stones.find((s) => s.id === sim.deliveredId);
    d.x = 0.42; d.y = -0.05; d.vy = 2.4;
    sim.brushTrail = [{ x: -0.3, y: -5.8 }, { x: -0.05, y: -4.0 }, { x: 0.2, y: -2.0 }, { x: 0.42, y: -0.05 }];
    phase = 'sliding';
    commentary = 'Take-out weight — granite is about to meet granite!';
    showBanner('TAKE-OUT!', 'END 7 · RED 4 — 3 YELLOW', 60000);
  } else if (name === 'result') {
    match.score = { red: 6, yellow: 4 }; match.endNumber = 8;
    match.phase = 'finished'; match.winner = 'red'; phase = 'finished';
    match.stones = [stone('red-8-8', 'red', 0.12, 0.1), stone('red-8-7', 'red', -0.5, -0.45),
      stone('yellow-8-8', 'yellow', 0.85, 0.7, -0.6)];
    match.thrown = { red: 8, yellow: 8 }; match.deliveryIndex = 16;
    commentary = 'RED takes the championship 6–4. Press R for a rematch.';
  }
  camScale = ZOOM_SCALE; camOriginX = HOUSE_SCREEN_X; camLong = 0;
}
const demoName = new URLSearchParams(location.search).get('demo');
if (demoName) stageDemo(demoName);
else { showBanner('HOUSE OF ICE', 'eight ends · hammer with YELLOW', 2000); maybeStartAiTurn(); }

// ---- main loop --------------------------------------------------------------
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!paused && !demoName) {
    if (phase === 'ai-thinking' && now >= aiTimer) {
      const { shot } = planAiShot(match, { difficulty });
      call = shot.call;
      deliver(shot, 'yellow');
    }
    if (phase === 'sliding' && sim) {
      const subSteps = 4;
      for (let i = 0; i < subSteps; i++) {
        const events = stepDelivery(sim, dt / subSteps, { sweeping: sweepHeld && sim.team === 'red' });
        for (const ev of events) if (ev.type === 'collision') { audio.clack(ev.impact); audio.crowdSwell(ev.impact); }
      }
      audio.slideLevel(sweepHeld);
      if (deliveryAtRest(sim)) afterDelivery();
    }
  }
  // Camera: wide while the stone is up-sheet (release just in frame), easing
  // into the house zoom as it arrives; F holds the full-sheet view.
  const focus = sim ? sim.stones.find((s) => s.id === sim.deliveredId) : null;
  let target = { scale: ZOOM_SCALE, originX: HOUSE_SCREEN_X, long: 0 };
  if (fullSheet) target = { scale: 88, originX: 640, long: -4.7 };
  else if (focus) {
    const t = Math.max(0, Math.min(1, (focus.y + 6.4) / 4.2));
    const ease = t * t * (3 - 2 * t);
    target = { scale: 92 + (ZOOM_SCALE - 92) * ease,
               originX: 660 + (HOUSE_SCREEN_X - 660) * ease, long: -4.2 + 4.2 * ease };
  }
  const k = demoName ? 1 : Math.min(1, dt * 2.4);
  camScale += (target.scale - camScale) * k;
  camOriginX += (target.originX - camOriginX) * k;
  camLong += (target.long - camLong) * k;

  drawSheet();
  drawBrushTrail(trailFade, 0.5);
  if (sim) drawBrushTrail(sim.brushTrail, 1);
  drawAimGuide();
  const stones = sim ? sim.stones : match.stones;
  const deliveredStone = sim ? stones.find((s) => s.id === sim.deliveredId) : null;
  for (const stone of stones) if (stone !== deliveredStone) drawStone(stone);
  if (deliveredStone) { drawSweepers(deliveredStone, now / 1000); drawStone(deliveredStone, { delivered: true }); }
  drawScorebug();
  drawBottomStrip();
  drawBanner(now);
  drawHelp();
  drawFinished();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
