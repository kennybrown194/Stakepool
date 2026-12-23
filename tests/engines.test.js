import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFEN, perft, START_FEN, newGame, playMove, gameStatus, replay } from '../public/js/shared/chess.js';
import { newFrame, takeShot, MAX_SHOTS, TABLE } from '../public/js/shared/snooker.js';

test('chess move generation matches published perft counts', () => {
  assert.equal(perft(fromFEN(START_FEN), 4), 197281);
  assert.equal(perft(fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), 3), 97862);
  assert.equal(perft(fromFEN('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 4), 43238);
  assert.equal(perft(fromFEN('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8'), 3), 62379);
});

const moves = s => s.split(' ').map(m => ({ from: m.slice(0, 2), to: m.slice(2, 4) }));

test('checkmate, illegal moves, repetition', () => {
  const mate = replay(moves('f2f3 e7e5 g2g4 d8h4'));
  assert.deepEqual(gameStatus(mate), { over: true, winner: 'b', reason: 'checkmate', check: true });
  assert.equal(mate.san.at(-1), 'Qh4#');
  assert.equal(playMove(newGame(), { from: 'e2', to: 'e5' }), null);
  const rep = replay(moves('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8'));
  assert.equal(gameStatus(rep).reason, 'threefold repetition');
});

test('snooker shots are deterministic and stay on the table', () => {
  const a = takeShot(newFrame(), { angle: 0, power: 100 });
  assert.deepEqual(a, takeShot(newFrame(), { angle: 0, power: 100 }));
  assert.equal(a.turn, 1);
  for (const b of a.balls.filter(b => b.alive)) {
    assert.ok(b.x > TABLE.x && b.x < TABLE.x + TABLE.w && b.y > TABLE.y && b.y < TABLE.y + TABLE.h);
  }
  assert.equal(takeShot(newFrame(), { angle: NaN, power: 50 }), null);
});

test('a frame always ends', () => {
  let s = newFrame(), i = 0;
  while (!s.over) s = takeShot(s, { angle: (i++ * 2.4) % 6.28, power: 70 });
  assert.ok(s.shots <= MAX_SHOTS);
});
