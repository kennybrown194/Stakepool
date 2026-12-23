// Shared records: settings, audit log, notifications, coin ledger entries.
import { run, pipe } from './redis.js';
import { parse } from './util.js';

export const DEFAULT_SETTINGS = {
  signupBonus: 1000, minStake: 10, maxStake: 500, feePercent: 0, turnMinutes: 5,
  stakingEnabled: true, announcement: '',
};
export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...parse(await run('GET', 'settings')) };
}

export const ledgerOp = (userId, amount, reason, matchId = '') =>
  ['LPUSH', `ledger:${userId}`, JSON.stringify({ amount, reason, matchId, at: Date.now() })];
export const notifyOp = (userId, text, matchId = '') =>
  ['LPUSH', `notes:${userId}`, JSON.stringify({ text, matchId, at: Date.now() })];
export const auditOp = (actor, action, detail) =>
  ['LPUSH', 'audit', JSON.stringify({ by: actor.name, action, detail, at: Date.now() })];
export const audit = (actor, action, detail) => pipe([auditOp(actor, action, detail), ['LTRIM', 'audit', 0, 999]]);
export const list = async (key, count = 30) => (await run('LRANGE', key, 0, count - 1)).map(parse);
