// Two-player snooker-style rules and physics, shared by browser and server.
export const W = 1200, H = 660;
export const TABLE = { x: 74, y: 62, w: 1052, h: 536, r: 30 };
export const BALL_R = 11, POCKET_R = 24, MAX_SHOTS = 60, FOUL_POINTS = 4;
export const VALUES = { red: 1, yellow: 2, green: 3, brown: 4, blue: 5, pink: 6, black: 7 };
export const POCKETS = [
  [TABLE.x, TABLE.y], [TABLE.x + TABLE.w / 2, TABLE.y - 4], [TABLE.x + TABLE.w, TABLE.y],
  [TABLE.x, TABLE.y + TABLE.h], [TABLE.x + TABLE.w / 2, TABLE.y + TABLE.h + 4], [TABLE.x + TABLE.w, TABLE.y + TABLE.h],
];
const SUBSTEPS = 4, FRICTION = 0.986, MAX_TICKS = 3000;
const CUE_SPOT = { x: TABLE.x + TABLE.w * 0.28, y: TABLE.y + TABLE.h * 0.5 };

export function newFrame() {
  const balls = [];
  const add = (type, x, y) => balls.push({ type, x, y, alive: true });
  add('white', CUE_SPOT.x, CUE_SPOT.y);
  const sx = TABLE.x + TABLE.w * 0.72, sy = TABLE.y + TABLE.h * 0.5;
  for (let row = 0; row < 5; row++)
    for (let col = 0; col <= row; col++) add('red', sx + row * 22, sy + (col - row / 2) * 23);
  add('yellow', TABLE.x + TABLE.w * 0.2, TABLE.y + TABLE.h * 0.78);
  add('green', TABLE.x + TABLE.w * 0.2, TABLE.y + TABLE.h * 0.22);
  add('brown', TABLE.x + TABLE.w * 0.2, TABLE.y + TABLE.h * 0.5);
  add('blue', TABLE.x + TABLE.w * 0.5, TABLE.y + TABLE.h * 0.5);
  add('pink', sx - 40, sy);
  add('black', TABLE.x + TABLE.w * 0.87, sy);
  return { balls, scores: [0, 0], turn: 0, shots: 0, over: false, winner: null, last: null };
}

export function validShot(shot) {
  return !!shot && Number.isFinite(shot.angle) && Math.abs(shot.angle) <= 7
    && Number.isFinite(shot.power) && shot.power >= 1 && shot.power <= 100;
}

// A steppable simulation of one stroke. One tick = 1/60 s.
export function createShot(state, shot) {
  const balls = state.balls.map(b => ({ ...b, vx: 0, vy: 0 }));
  const cue = balls[0], force = shot.power * 0.25;
  cue.vx = Math.cos(shot.angle) * force;
  cue.vy = Math.sin(shot.angle) * force;
  const potted = [];
  let ticks = 0;

  function substep(events) {
    for (const b of balls) {
      if (!b.alive) continue;
      b.x += b.vx / SUBSTEPS; b.y += b.vy / SUBSTEPS;
      if (POCKETS.some(([px, py]) => Math.hypot(b.x - px, b.y - py) < POCKET_R)) {
        b.alive = false; b.vx = b.vy = 0; potted.push(b.type); events.push({ pot: b.type });
        continue;
      }
      const l = TABLE.x + BALL_R, r = TABLE.x + TABLE.w - BALL_R, t = TABLE.y + BALL_R, bt = TABLE.y + TABLE.h - BALL_R;
      if (b.x < l) { b.x = l; b.vx = Math.abs(b.vx) * 0.92; events.push({ hit: b.vx }); }
      if (b.x > r) { b.x = r; b.vx = -Math.abs(b.vx) * 0.92; events.push({ hit: -b.vx }); }
      if (b.y < t) { b.y = t; b.vy = Math.abs(b.vy) * 0.92; events.push({ hit: b.vy }); }
      if (b.y > bt) { b.y = bt; b.vy = -Math.abs(b.vy) * 0.92; events.push({ hit: -b.vy }); }
    }
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], b = balls[j];
        if (!a.alive || !b.alive) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (!d || d >= BALL_R * 2) continue;
        const nx = dx / d, ny = dy / d, over = (BALL_R * 2 - d) / 2;
        a.x -= nx * over; a.y -= ny * over; b.x += nx * over; b.y += ny * over;
        const impulse = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (impulse >= 0) continue; // already separating
        a.vx += impulse * nx; a.vy += impulse * ny; b.vx -= impulse * nx; b.vy -= impulse * ny;
        events.push({ hit: -impulse });
      }
    }
  }

  return {
    balls,
    tick() {
      const events = [];
      for (let s = 0; s < SUBSTEPS; s++) substep(events);
      let moving = false;
      for (const b of balls) {
        b.vx *= FRICTION; b.vy *= FRICTION;
        if (Math.abs(b.vx) + Math.abs(b.vy) < 0.03) b.vx = b.vy = 0;
        else moving = true;
      }
      return { moving: moving && ++ticks < MAX_TICKS, events };
    },
    result() {
      const scores = state.scores.slice(), me = state.turn;
      let points = 0;
      for (const type of potted) if (type !== 'white') points += VALUES[type];
      const foul = potted.includes('white');
      scores[me] += points;
      if (foul) scores[1 - me] += FOUL_POINTS;
      const round = n => Math.round(n * 1000) / 1000;
      const next = balls.map(b => ({ type: b.type, x: round(b.x), y: round(b.y), alive: b.alive }));
      if (foul) respot(next);
      const shots = state.shots + 1;
      const over = shots >= MAX_SHOTS || next.every(b => b.type === 'white' || !b.alive);
      const winner = over && scores[0] !== scores[1] ? (scores[0] > scores[1] ? 0 : 1) : null;
      return { balls: next, scores, turn: 1 - me, shots, over, winner, last: { player: me, points, foul } };
    },
  };
}

function respot(balls) {
  const cue = balls[0];
  const blocked = x => balls.some(b => b !== cue && b.alive && Math.hypot(b.x - x, b.y - CUE_SPOT.y) < BALL_R * 2);
  let x = CUE_SPOT.x;
  while (blocked(x) && x > TABLE.x + BALL_R * 2) x -= BALL_R;
  Object.assign(cue, { x, y: CUE_SPOT.y, alive: true });
}

export function takeShot(state, shot) {
  if (state.over || !validShot(shot)) return null;
  const sim = createShot(state, shot);
  while (sim.tick().moving);
  return sim.result();
}
