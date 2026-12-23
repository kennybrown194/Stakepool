import { legalMoves, squareName, gameStatus } from './shared/chess.js';
import { h } from './ui.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

// render(game, {interactive, flip}) draws the board; onMove receives {from,to,promotion}.
export function chessBoard(container, onMove) {
  const grid = h('div', { class: 'board', role: 'group', 'aria-label': 'Chess board' });
  const promo = h('div', { class: 'row promo', hidden: true });
  container.replaceChildren(grid, promo);
  let game, options = {}, selected = null;

  function draw() {
    const focused = document.activeElement?.dataset?.square;
    const moves = options.interactive && !gameStatus(game).over ? legalMoves(game.pos) : [];
    const targets = moves.filter(m => m.from === selected);
    grid.replaceChildren();
    for (let n = 0; n < 64; n++) {
      const i = options.flip ? 63 - n : n;
      const piece = game.pos.board[i], name = squareName(i);
      const color = piece && (piece === piece.toUpperCase() ? 'w' : 'b');
      const classes = ['square', (Math.floor(i / 8) + i % 8) % 2 ? 'dark' : 'light'];
      if (piece) classes.push(color);
      if (i === selected) classes.push('selected');
      if (targets.some(m => m.to === i)) classes.push('possible', piece ? 'capture' : 'quiet');
      grid.append(h('button', {
        type: 'button', class: classes.join(' '), 'data-square': name,
        'aria-label': `${name}, ${piece ? `${color === 'w' ? 'white' : 'black'} ${NAMES[piece.toLowerCase()]}` : 'empty'}`,
        onclick: () => click(i, moves),
      }, piece ? GLYPH[piece.toLowerCase()] : ''));
    }
    if (focused) grid.querySelector(`[data-square="${focused}"]`)?.focus();
  }

  function click(i, moves) {
    promo.hidden = true;
    const choices = moves.filter(m => m.from === selected && m.to === i);
    if (choices.length) {
      const move = { from: squareName(selected), to: squareName(i) };
      selected = null;
      if (choices[0].promotion) {
        promo.hidden = false;
        promo.replaceChildren('Promote to: ', ...['q', 'r', 'b', 'n'].map(p => h('button', {
          type: 'button', class: 'btn alt', onclick: () => { promo.hidden = true; onMove({ ...move, promotion: p }); },
        }, NAMES[p])));
      } else onMove(move);
    } else selected = moves.some(m => m.from === i) ? i : null;
    draw();
  }

  return {
    render(nextGame, nextOptions) {
      if (nextGame.san.join() !== game?.san.join()) { selected = null; promo.hidden = true; }
      game = nextGame; options = nextOptions; draw();
    },
  };
}

export function moveList(game) {
  const items = [];
  for (let i = 0; i < game.san.length; i += 2) items.push(h('li', {}, `${game.san[i]} ${game.san[i + 1] || ''}`));
  return items.length ? h('ol', { class: 'history' }, items) : h('p', { class: 'muted' }, 'Moves will appear here.');
}
