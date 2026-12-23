import { randomInt } from 'node:crypto';
import { run, pipe, commit } from './redis.js';
import { fail, id, parse, str, int } from './util.js';
import { getSettings, ledgerOp, notifyOp } from './store.js';
import { balance } from './auth.js';
import { replay, playMove, gameStatus } from '../public/js/shared/chess.js';
import { newFrame, takeShot } from '../public/js/shared/snooker.js';

const MAX_LIVE = 5;

async function load(matchId) {
  const raw = await run('GET', `match:${matchId}`);
  if (!raw) fail(404, 'Match not found');
  return { raw, m: JSON.parse(raw) };
}

// Compare-and-set on the whole record: a concurrent change makes this fail cleanly.
async function save(raw, m, ops = [], guards = [], messages = []) {
  m.version += 1;
  m.updated = Date.now();
  const failed = await commit([['eq', `match:${m.id}`, raw], ...guards],
    [['SET', `match:${m.id}`, JSON.stringify(m)], ['SET', `matchver:${m.id}`, m.version], ...ops]);
  if (failed) fail(409, failed === 1 ? 'The match changed. Please try again.' : messages[failed - 2] || 'The match changed. Please try again.');
  return m;
}

const sideOf = (m, userId) => m.players.findIndex(p => p && p.id === userId);
// Chess: players[0] is white. Snooker: players[0] breaks.
function turnSide(m) {
  return m.game === 'chess' ? m.moves.length % 2 : m.frame.turn;
}

const TOO_MANY = `You already have ${MAX_LIVE} open or active matches`;
const liveGuard = userId => ['scard_lt', `live:${userId}`, MAX_LIVE];

export async function createMatch(body, ctx) {
  const settings = await getSettings();
  const game = body.game;
  if (game !== 'chess' && game !== 'snooker') fail(400, 'Choose chess or snooker');
  const stake = body.stake === 0 ? 0 : int(body.stake, 'Stake', settings.minStake, settings.maxStake);
  if (stake && !settings.stakingEnabled) fail(403, 'Staked matches are switched off right now');
  const m = { id: id(), game, stake, fee: settings.feePercent, turnMinutes: settings.turnMinutes, status: 'open',
    version: 1, creator: ctx.user.id, players: [{ id: ctx.user.id, name: ctx.user.name }],
    created: Date.now(), updated: Date.now() };
  const ops = [['SET', `match:${m.id}`, JSON.stringify(m)], ['SET', `matchver:${m.id}`, 1],
    ['ZADD', 'matches:open', m.created, m.id], ['ZADD', 'matches:all', m.created, m.id],
    ['ZADD', `mine:${ctx.user.id}`, m.created, m.id], ['SADD', `live:${ctx.user.id}`, m.id]];
  if (stake) ops.push(['DECRBY', `bal:${ctx.user.id}`, stake], ledgerOp(ctx.user.id, -stake, 'Stake held', m.id));
  const guards = [liveGuard(ctx.user.id)];
  if (stake) guards.push(['gte', `bal:${ctx.user.id}`, stake]);
  const failed = await commit(guards, ops);
  if (failed) fail(409, failed === 1 ? TOO_MANY : 'Not enough coins');
  return view(m, ctx.user);
}

export async function joinMatch(matchId, ctx) {
  const { raw, m } = await load(matchId);
  if (m.status !== 'open') fail(409, 'This match is no longer open');
  if (m.creator === ctx.user.id) fail(409, 'You cannot join your own match');
  if (m.stake && !(await getSettings()).stakingEnabled) fail(403, 'Staked matches are switched off right now');
  const joiner = { id: ctx.user.id, name: ctx.user.name };
  // Random colour / break.
  m.players = randomInt(2) ? [m.players[0], joiner] : [joiner, m.players[0]];
  m.status = 'active';
  if (m.game === 'chess') m.moves = [];
  else m.frame = newFrame();
  m.deadline = Date.now() + m.turnMinutes * 60000;
  const ops = [['ZREM', 'matches:open', m.id], ['ZADD', `mine:${ctx.user.id}`, m.created, m.id],
    ['SADD', `live:${ctx.user.id}`, m.id], notifyOp(m.creator, `${ctx.user.name} joined your ${m.game} match`, m.id)];
  const guards = [liveGuard(ctx.user.id), ['hfield', `user:${m.creator}`, 'status', 'active']];
  const messages = [TOO_MANY, 'That player is not available. Choose another challenge.'];
  if (m.stake) {
    messages.push('Not enough coins');
    guards.push(['gte', `bal:${ctx.user.id}`, m.stake]);
    ops.push(['DECRBY', `bal:${ctx.user.id}`, m.stake], ledgerOp(ctx.user.id, -m.stake, 'Stake held', m.id));
  }
  return view(await save(raw, m, ops, guards, messages), ctx.user);
}

export async function cancelMatch(matchId, ctx) {
  const { raw, m } = await load(matchId);
  if (m.creator !== ctx.user.id && ctx.user.role !== 'admin') fail(403, 'Only the creator can cancel');
  if (m.status !== 'open') fail(409, 'Only open matches can be cancelled');
  m.status = 'cancelled';
  const ops = [['ZREM', 'matches:open', m.id], ['SREM', `live:${m.creator}`, m.id]];
  if (m.stake) ops.push(['INCRBY', `bal:${m.creator}`, m.stake], ledgerOp(m.creator, m.stake, 'Stake returned', m.id));
  return view(await save(raw, m, ops), ctx.user);
}

// Marks the match finished and returns the operations that pay it out, so both happen together.
// winner is a side (0/1) or null for a draw.
function settlement(m, winner, reason) {
  const pot = m.stake * 2, fee = winner === null ? 0 : Math.floor(pot * m.fee / 100);
  m.status = 'finished';
  m.result = { winner, reason, payout: winner === null ? m.stake : pot - fee, fee, at: Date.now() };
  delete m.deadline; delete m.drawOffer;
  const ops = [['ZADD', 'matches:finished', m.result.at, m.id]];
  m.players.forEach((p, side) => {
    const outcome = winner === null ? 'draws' : side === winner ? 'wins' : 'losses';
    const amount = winner === null ? m.stake : side === winner ? m.result.payout : 0;
    ops.push(['SREM', `live:${p.id}`, m.id], ['HINCRBY', `user:${p.id}`, outcome, 1],
      notifyOp(p.id, `Your ${m.game} match ended: ${winner === null ? 'draw' : side === winner ? 'you won' : 'you lost'} (${reason})`, m.id));
    if (amount) ops.push(['INCRBY', `bal:${p.id}`, amount],
      ledgerOp(p.id, amount, winner === null ? 'Stake returned (draw)' : 'Match winnings', m.id));
    if (outcome === 'wins') ops.push(['ZINCRBY', 'leaderboard', 1, p.id]);
  });
  if (fee) ops.push(['INCRBY', 'stats:fees', fee]);
  return ops;
}

// As in chess rules, a side with only its king cannot win on time.
export function onTime(pos, winner) {
  const mine = pos.board.filter(p => p && (p === p.toUpperCase()) === (winner === 0));
  return mine.length > 1 ? winner : null;
}

// A player who lets the clock run out loses. Applied lazily whenever the match is read or acted on.
async function expire(raw, m) {
  if (m.status !== 'active' || Date.now() <= m.deadline) return { raw, m };
  let winner = 1 - turnSide(m);
  if (m.game === 'chess') winner = onTime(replay(m.moves).pos, winner);
  const ops = settlement(m, winner, winner === null ? 'time ran out, but a lone king cannot win' : 'time ran out');
  try { await save(raw, m, ops); } catch (e) { if (e.status !== 409) throw e; }
  return load(m.id);
}

async function activeFor(matchId, user, version) {
  const state = await load(matchId);
  const { raw, m } = await expire(state.raw, state.m);
  const side = sideOf(m, user.id);
  if (side < 0) fail(403, 'You are not playing in this match');
  if (m.status !== 'active') fail(409, 'This match is not active');
  if (version !== undefined && version !== m.version) fail(409, 'The match changed. Please try again.');
  return { raw, m, side };
}

export async function makeMove(matchId, body, ctx) {
  const { raw, m, side } = await activeFor(matchId, ctx.user, body.version);
  if (turnSide(m) !== side) fail(409, 'It is not your turn');
  let ops = [];
  if (m.game === 'chess') {
    const move = { from: str(body.from, 'From', 2, 2), to: str(body.to, 'To', 2, 2) };
    if (body.promotion) {
      if (!['q', 'r', 'b', 'n'].includes(body.promotion)) fail(400, 'Invalid promotion piece');
      move.promotion = body.promotion;
    }
    const next = playMove(replay(m.moves), move);
    if (!next) fail(400, 'That move is not legal');
    m.moves.push(move);
    const status = gameStatus(next);
    if (status.over) ops = settlement(m, status.winner === null ? null : status.winner === 'w' ? 0 : 1, status.reason);
  } else {
    const shot = { angle: body.angle, power: body.power };
    const frame = takeShot(m.frame, shot);
    if (!frame) fail(400, 'Invalid shot');
    m.previous = m.frame; m.shot = shot; m.frame = frame;
    if (frame.over) ops = settlement(m, frame.winner, 'frame complete');
  }
  if (m.status === 'active') {
    m.deadline = Date.now() + m.turnMinutes * 60000;
    if (m.drawOffer !== undefined && m.drawOffer !== side) delete m.drawOffer;
  }
  return view(await save(raw, m, ops), ctx.user);
}

export async function resignMatch(matchId, ctx) {
  const { raw, m, side } = await activeFor(matchId, ctx.user);
  return view(await save(raw, m, settlement(m, 1 - side, 'resignation')), ctx.user);
}

export async function drawMatch(matchId, ctx) {
  const { raw, m, side } = await activeFor(matchId, ctx.user);
  if (m.drawOffer === side) fail(409, 'You have already offered a draw');
  if (m.drawOffer === 1 - side) return view(await save(raw, m, settlement(m, null, 'agreement')), ctx.user);
  m.drawOffer = side;
  return view(await save(raw, m, [notifyOp(m.players[1 - side].id, `${ctx.user.name} offers a draw`, m.id)]), ctx.user);
}

function view(m, user) {
  const side = user ? sideOf(m, user.id) : -1;
  const out = { ...m, side, now: Date.now() };
  delete out.creator;
  out.mine = !!user && m.creator === user.id;
  out.players = m.players.map(p => ({ id: p.id, name: p.name }));
  return out;
}

export async function getMatch(matchId, ctx, query) {
  // Cheap poll: nothing to send while the version and clock are unchanged.
  if (query.ver && query.ver === await run('GET', `matchver:${matchId}`)
    && Number(query.deadline || 0) > Date.now()) return { unchanged: true };
  const state = await load(matchId);
  const { m } = await expire(state.raw, state.m);
  return view(m, ctx.user);
}

async function loadMany(ids) {
  const rows = await pipe(ids.map(i => ['GET', `match:${i}`]));
  return rows.map(parse).filter(Boolean);
}
const summary = m => ({ id: m.id, game: m.game, stake: m.stake, status: m.status, created: m.created,
  players: m.players.map(p => p.name), winner: m.result?.winner ?? null, reason: m.result?.reason });

export async function openMatches() {
  return { matches: (await loadMany(await run('ZREVRANGE', 'matches:open', 0, 49))).map(summary) };
}

export async function myMatches(ctx) {
  // Unfinished matches are always listed, however old they are.
  const [live, recent] = await pipe([['SMEMBERS', `live:${ctx.user.id}`], ['ZREVRANGE', `mine:${ctx.user.id}`, 0, 29]]);
  const matches = await loadMany([...new Set([...live, ...recent])]);
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.status === 'active' && Date.now() > m.deadline) matches[i] = (await expire(JSON.stringify(m), m)).m;
  }
  return { matches: matches.map(summary), balance: await balance(ctx.user.id) };
}

export { load, save, view, summary, loadMany };
