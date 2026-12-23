// Chess rules shared by the browser and the server. No dependencies.
// Board index 0 = a8, 63 = h1. White pieces are upper case.
const FILES = 'abcdefgh';
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const squareName = i => FILES[i % 8] + (8 - Math.floor(i / 8));
export const squareIndex = s => (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]);
const colorOf = p => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);
const other = c => (c === 'w' ? 'b' : 'w');

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ALL = [...DIAG, ...ORTHO];

export function fromFEN(fen) {
  const [placement, turn, castling, ep, half, full] = fen.split(' ');
  const board = [];
  for (const ch of placement.replace(/\//g, '')) {
    if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) board.push('');
    else board.push(ch);
  }
  return { board, turn, castling: castling === '-' ? '' : castling,
    ep: ep === '-' ? -1 : squareIndex(ep), half: Number(half || 0), full: Number(full || 1) };
}

function attacked(board, sq, by) {
  const r = Math.floor(sq / 8), f = sq % 8;
  const at = (dr, df) => {
    const nr = r + dr, nf = f + df;
    return nr < 0 || nr > 7 || nf < 0 || nf > 7 ? null : board[nr * 8 + nf];
  };
  const mine = t => (by === 'w' ? t.toUpperCase() : t);
  const pawnRow = by === 'w' ? 1 : -1;
  if (at(pawnRow, -1) === mine('p') || at(pawnRow, 1) === mine('p')) return true;
  if (KNIGHT.some(([dr, df]) => at(dr, df) === mine('n'))) return true;
  if (ALL.some(([dr, df]) => at(dr, df) === mine('k'))) return true;
  for (const [dirs, pieces] of [[DIAG, ['b', 'q']], [ORTHO, ['r', 'q']]]) {
    for (const [dr, df] of dirs) {
      for (let n = 1; n < 8; n++) {
        const p = at(dr * n, df * n);
        if (p === null) break;
        if (p) { if (pieces.some(t => mine(t) === p)) return true; break; }
      }
    }
  }
  return false;
}

export function inCheck(pos, color = pos.turn) {
  const king = pos.board.indexOf(color === 'w' ? 'K' : 'k');
  return attacked(pos.board, king, other(color));
}

function pseudoMoves(pos) {
  const { board, turn } = pos, moves = [];
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || colorOf(piece) !== turn) continue;
    const r = Math.floor(from / 8), f = from % 8, type = piece.toLowerCase();
    const add = (to, extra = {}) => moves.push({ from, to, piece: type, ...extra });
    if (type === 'p') {
      const dir = turn === 'w' ? -1 : 1, start = turn === 'w' ? 6 : 1, last = turn === 'w' ? 0 : 7;
      const push = (to, extra) => {
        if (Math.floor(to / 8) === last) for (const promotion of 'qrbn') add(to, { ...extra, promotion });
        else add(to, extra);
      };
      const one = from + dir * 8;
      if (!board[one]) {
        push(one, {});
        if (r === start && !board[one + dir * 8]) add(one + dir * 8, { double: true });
      }
      for (const df of [-1, 1]) {
        if (f + df < 0 || f + df > 7) continue;
        const to = one + df;
        if (board[to] && colorOf(board[to]) !== turn) push(to, { capture: true });
        else if (to === pos.ep) add(to, { capture: true, enPassant: true });
      }
      continue;
    }
    const sliding = type === 'b' || type === 'r' || type === 'q';
    const dirs = type === 'n' ? KNIGHT : type === 'b' ? DIAG : type === 'r' ? ORTHO : ALL;
    for (const [dr, df] of dirs) {
      for (let n = 1; n < 8; n++) {
        const nr = r + dr * n, nf = f + df * n;
        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) break;
        const to = nr * 8 + nf, target = board[to];
        if (colorOf(target) === turn) break;
        add(to, target ? { capture: true } : {});
        if (target || !sliding) break;
      }
    }
    if (type === 'k') {
      const home = turn === 'w' ? 60 : 4, enemy = other(turn);
      if (from !== home || attacked(board, home, enemy)) continue;
      const rook = turn === 'w' ? 'R' : 'r';
      const [K, Q] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
      if (pos.castling.includes(K) && board[home + 3] === rook && !board[home + 1] && !board[home + 2]
        && !attacked(board, home + 1, enemy)) add(home + 2, { castle: 'k' });
      if (pos.castling.includes(Q) && board[home - 4] === rook && !board[home - 1] && !board[home - 2]
        && !board[home - 3] && !attacked(board, home - 1, enemy)) add(home - 2, { castle: 'q' });
    }
  }
  return moves;
}

function apply(pos, m) {
  const board = pos.board.slice(), piece = board[m.from];
  board[m.to] = m.promotion ? (pos.turn === 'w' ? m.promotion.toUpperCase() : m.promotion) : piece;
  board[m.from] = '';
  if (m.enPassant) board[m.to + (pos.turn === 'w' ? 8 : -8)] = '';
  if (m.castle) {
    const [a, b] = m.castle === 'k' ? [m.to + 1, m.to - 1] : [m.to - 2, m.to + 1];
    board[b] = board[a]; board[a] = '';
  }
  let castling = pos.castling;
  const strip = chars => { for (const c of chars) castling = castling.replace(c, ''); };
  for (const sq of [m.from, m.to]) {
    if (sq === 60) strip('KQ'); if (sq === 4) strip('kq');
    if (sq === 63) strip('K'); if (sq === 56) strip('Q');
    if (sq === 7) strip('k'); if (sq === 0) strip('q');
  }
  return { board, turn: other(pos.turn), castling, ep: m.double ? (m.from + m.to) / 2 : -1,
    half: m.piece === 'p' || m.capture ? 0 : pos.half + 1, full: pos.full + (pos.turn === 'b' ? 1 : 0) };
}

export function legalMoves(pos) {
  return pseudoMoves(pos).filter(m => !inCheck(apply(pos, m), pos.turn));
}

export function perft(pos, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legalMoves(pos)) n += perft(apply(pos, m), depth - 1);
  return n;
}

// Position identity for threefold repetition.
function positionKey(pos) {
  const epUsable = pos.ep >= 0 && legalMoves(pos).some(m => m.enPassant);
  return `${pos.board.map(p => p || '.').join('')} ${pos.turn} ${pos.castling} ${epUsable ? pos.ep : '-'}`;
}

function san(pos, m, legal, next) {
  let s;
  if (m.castle) s = m.castle === 'k' ? 'O-O' : 'O-O-O';
  else {
    const to = squareName(m.to);
    if (m.piece === 'p') s = (m.capture ? squareName(m.from)[0] + 'x' : '') + to
      + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
    else {
      const rivals = legal.filter(o => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      const from = squareName(m.from);
      let dis = '';
      if (rivals.length) {
        if (!rivals.some(o => o.from % 8 === m.from % 8)) dis = from[0];
        else if (!rivals.some(o => Math.floor(o.from / 8) === Math.floor(m.from / 8))) dis = from[1];
        else dis = from;
      }
      s = m.piece.toUpperCase() + dis + (m.capture ? 'x' : '') + to;
    }
  }
  if (inCheck(next)) s += legalMoves(next).length ? '+' : '#';
  return s;
}

export function newGame() {
  const pos = fromFEN(START_FEN);
  return { pos, seen: { [positionKey(pos)]: 1 }, san: [] };
}

// Returns a new game, or null when the move is illegal.
export function playMove(game, { from, to, promotion }) {
  if (gameStatus(game).over) return null;
  const legal = legalMoves(game.pos);
  const m = legal.find(x => squareName(x.from) === from && squareName(x.to) === to
    && (!x.promotion || x.promotion === (promotion || 'q')));
  if (!m) return null;
  const pos = apply(game.pos, m), key = positionKey(pos);
  return { pos, seen: { ...game.seen, [key]: (game.seen[key] || 0) + 1 },
    san: [...game.san, san(game.pos, m, legal, pos)] };
}

// Rebuild a game from its move list (this is what gets stored).
export function replay(moves) {
  let game = newGame();
  for (const mv of moves) {
    game = playMove(game, mv);
    if (!game) throw new Error('Corrupt move list');
  }
  return game;
}

function insufficient(board) {
  const rest = board.map((p, i) => ({ p: p.toLowerCase(), i })).filter(x => x.p && x.p !== 'k');
  if (rest.length === 0) return true;
  if (rest.length === 1) return rest[0].p === 'b' || rest[0].p === 'n';
  const shade = x => (Math.floor(x.i / 8) + (x.i % 8)) % 2;
  return rest.every(x => x.p === 'b' && shade(x) === shade(rest[0]));
}

export function gameStatus(game) {
  const { pos } = game, check = inCheck(pos);
  if (!legalMoves(pos).length) {
    return check ? { over: true, winner: other(pos.turn), reason: 'checkmate', check }
      : { over: true, winner: null, reason: 'stalemate', check };
  }
  const draw = insufficient(pos.board) ? 'insufficient material'
    : pos.half >= 100 ? 'fifty-move rule'
    : game.seen[positionKey(pos)] >= 3 ? 'threefold repetition' : null;
  return draw ? { over: true, winner: null, reason: draw, check } : { over: false, check };
}
