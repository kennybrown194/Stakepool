// Moderator and administrator actions.
import { run, pipe, commit } from './redis.js';
import { fail, id, parse, str, int, hash } from './util.js';
import { getSettings, DEFAULT_SETTINGS, ledgerOp, notifyOp, auditOp, audit, list } from './store.js';
import { getUser, balance, publicUser, createResetCode } from './auth.js';
import { load, save, view, summary, loadMany, cancelMatch } from './matches.js';

export async function openDispute(matchId, body, ctx) {
  const { raw, m } = await load(matchId);
  if (!m.players.some(p => p.id === ctx.user.id)) fail(403, 'You are not playing in this match');
  if (m.status !== 'finished') fail(409, 'Only finished matches can be disputed');
  if (Date.now() - m.result.at > 2 * 86400000) fail(409, 'The 48 hour dispute window has closed');
  if (m.dispute) fail(409, 'This match already has a dispute');
  const d = { id: id(), matchId, by: ctx.user.name, byId: ctx.user.id, status: 'open', created: Date.now(),
    reason: str(body.reason, 'Reason', 10, 1000) };
  m.dispute = d.id;
  return view(await save(raw, m, [['SET', `dispute:${d.id}`, JSON.stringify(d)], ['ZADD', 'disputes', d.created, d.id]]), ctx.user);
}

export async function listDisputes() {
  const ids = await run('ZREVRANGE', 'disputes', 0, 49);
  const disputes = (await pipe(ids.map(i => ['GET', `dispute:${i}`]))).map(parse);
  const matches = await loadMany(disputes.map(d => d.matchId));
  return { disputes: disputes.map((d, i) => ({ ...d, match: { ...summary(matches[i]), moves: matches[i].moves?.length,
    scores: matches[i].frame?.scores, payout: matches[i].result?.payout } })) };
}

// Reversal: take back whatever was paid and return both stakes.
function voidOps(m, why) {
  const { winner, payout, fee } = m.result;
  const ops = [];
  m.players.forEach((p, side) => {
    const paid = winner === null ? m.stake : side === winner ? payout : 0;
    const delta = m.stake - paid;
    if (delta) ops.push(['INCRBY', `bal:${p.id}`, delta], ledgerOp(p.id, delta, 'Match voided', m.id));
    const outcome = winner === null ? 'draws' : side === winner ? 'wins' : 'losses';
    ops.push(['HINCRBY', `user:${p.id}`, outcome, -1], notifyOp(p.id, `Match voided: ${why}`, m.id));
    if (outcome === 'wins') ops.push(['ZINCRBY', 'leaderboard', -1, p.id]);
  });
  if (fee) ops.push(['DECRBY', 'stats:fees', fee]);
  m.status = 'void';
  return ops;
}

export async function decideDispute(disputeId, body, ctx) {
  const raw = await run('GET', `dispute:${disputeId}`);
  if (!raw) fail(404, 'Dispute not found');
  const d = JSON.parse(raw);
  if (d.status !== 'open') fail(409, 'This dispute is already closed');
  if (body.decision !== 'uphold' && body.decision !== 'void') fail(400, 'Choose uphold or void');
  const note = str(body.note, 'Note', 3, 500);
  const { raw: matchRaw, m } = await load(d.matchId);
  if (m.players.some(p => p.id === ctx.user.id)) fail(403, 'You cannot judge your own match');
  Object.assign(d, { status: body.decision === 'void' ? 'voided' : 'upheld', note, decidedBy: ctx.user.name, decided: Date.now() });
  const ops = body.decision === 'void' && m.status === 'finished' ? voidOps(m, note)
    : m.players.map(p => notifyOp(p.id, `Dispute closed, result stands: ${note}`, m.id));
  ops.push(['SET', `dispute:${d.id}`, JSON.stringify(d)], auditOp(ctx.user, `dispute ${d.status}`, `match ${m.id}: ${note}`));
  await save(matchRaw, m, ops, [['eq', `dispute:${d.id}`, raw]]);
  return { ok: true };
}

export async function stats() {
  const [users, matches, open, disputes, fees] = await pipe([['ZCARD', 'users'], ['ZCARD', 'matches:all'],
    ['ZCARD', 'matches:open'], ['ZCARD', 'disputes'], ['GET', 'stats:fees']]);
  const recent = await loadMany(await run('ZREVRANGE', 'matches:all', 0, 19));
  return { users, matches, open, disputes, fees: Number(fees || 0), recent: recent.map(summary) };
}

export async function listUsers(query) {
  const q = (query.q || '').toLowerCase().slice(0, 100);
  // Search covers the newest 500 accounts.
  const ids = await run('ZREVRANGE', 'users', 0, 499);
  const users = (await pipe(ids.map(i => ['HGETALL', `user:${i}`]))).map(hash)
    .filter(u => !q || u.name.toLowerCase().includes(q) || u.email.includes(q)).slice(0, 50);
  const coins = await pipe(users.map(u => ['GET', `bal:${u.id}`]));
  return { users: users.map((u, i) => ({ ...publicUser(u), email: u.email, status: u.status, balance: Number(coins[i] || 0) })) };
}

export async function updateUser(userId, body, ctx) {
  const user = await getUser(userId);
  if (!user) fail(404, 'User not found');
  if (body.action === 'role') {
    if (!['player', 'moderator', 'admin'].includes(body.role)) fail(400, 'Unknown role');
    if (userId === ctx.user.id) fail(409, 'You cannot change your own role');
    await run('HSET', `user:${userId}`, 'role', body.role);
  } else if (body.action === 'status') {
    if (!['active', 'suspended'].includes(body.status)) fail(400, 'Unknown status');
    if (userId === ctx.user.id) fail(409, 'You cannot suspend yourself');
    await pipe([['HSET', `user:${userId}`, 'status', body.status], ['HINCRBY', `user:${userId}`, 'sv', 1]]);
  } else if (body.action === 'coins') {
    const amount = int(body.amount, 'Amount', -100000, 100000);
    if (!amount) fail(400, 'Amount cannot be zero');
    if (await commit(amount < 0 ? [['gte', `bal:${userId}`, -amount]] : [],
      [['INCRBY', `bal:${userId}`, amount], ledgerOp(userId, amount, 'Admin adjustment'),
        notifyOp(userId, `An admin adjusted your coins by ${amount}`)])) fail(409, 'Balance cannot go below zero');
  } else if (body.action === 'reset') {
    await audit(ctx.user, 'issued reset code', user.email);
    return { code: await createResetCode(userId) };
  } else fail(400, 'Unknown action');
  await audit(ctx.user, `user ${body.action}`, `${user.email} ${body.role || body.status || body.amount}`);
  return { ok: true, balance: await balance(userId) };
}

export async function saveSettings(body, ctx) {
  const current = await getSettings();
  const next = {
    signupBonus: int(body.signupBonus, 'Welcome coins', 0, 100000),
    minStake: int(body.minStake, 'Minimum stake', 1, 100000),
    maxStake: int(body.maxStake, 'Maximum stake', 1, 100000),
    feePercent: int(body.feePercent, 'Fee percent', 0, 20),
    turnMinutes: int(body.turnMinutes, 'Minutes per turn', 1, 1440),
    stakingEnabled: body.stakingEnabled === true,
    announcement: typeof body.announcement === 'string' ? body.announcement.slice(0, 200) : current.announcement,
  };
  if (next.minStake > next.maxStake) fail(400, 'Minimum stake is above the maximum');
  await run('SET', 'settings', JSON.stringify(next));
  await audit(ctx.user, 'settings updated', JSON.stringify(next));
  return next;
}

export const auditLog = async () => ({ entries: await list('audit', 100) });
export const adminCancel = async (matchId, ctx) => {
  const result = await cancelMatch(matchId, ctx);
  await audit(ctx.user, 'cancelled open match', matchId);
  return result;
};
export { DEFAULT_SETTINGS };
