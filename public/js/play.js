import { $, h, api, layout, toast, attempt, onSubmit, setCoins } from './ui.js';
import { chessBoard, moveList } from './board.js';
import { snookerTable, scoreBoard } from './table.js';
import { replay, newGame, playMove, gameStatus } from './shared/chess.js';
import { newFrame } from './shared/snooker.js';

const app = $('#app');
const params = new URLSearchParams(location.search);
const me = await layout();

if (params.has('practice')) practice(params.get('practice'));
else if (params.has('match') && me.user) matchPage(encodeURIComponent(params.get('match')));
else lobby();

// ---------- Lobby ----------
async function lobby() {
  const practiceLinks = h('div', { class: 'row' },
    h('a', { class: 'btn alt', href: '?practice=chess' }, 'Practise chess'),
    h('a', { class: 'btn alt', href: '?practice=snooker' }, 'Practise snooker'));
  const intro = h('section', {}, h('h1', {}, 'Play'),
    h('p', { class: 'muted' }, 'Practice is two players on one device: no account, no coins.'), practiceLinks);
  if (!me.user) {
    app.replaceChildren(intro, h('section', { class: 'card' }, h('h2', {}, 'Challenge real players'),
      h('a', { class: 'btn', href: `/account.html${params.has('match') ? `?match=${encodeURIComponent(params.get('match'))}` : ''}` },
        'Sign in or create an account')));
    return;
  }
  const settings = await attempt(() => api('settings')) || {};
  const form = h('form', { class: 'card' }, h('h3', {}, 'New challenge'),
    h('label', {}, 'Game', h('select', { name: 'game' }, h('option', { value: 'chess' }, 'Chess'), h('option', { value: 'snooker' }, 'Snooker'))),
    h('label', {}, `Stake in coins (0 for a friendly, otherwise ${settings.minStake}–${settings.maxStake})`,
      h('input', { name: 'stake', type: 'number', min: 0, max: settings.maxStake, step: 1, value: 0, required: true })),
    h('p', { class: 'muted' }, `${settings.turnMinutes} minutes per turn.${settings.feePercent ? ` ${settings.feePercent}% fee on winnings.` : ''}`),
    h('button', { class: 'btn' }, 'Create challenge'));
  onSubmit(form, async f => {
    const m = await api('matches', { game: f.game, stake: Number(f.stake) });
    location.search = `?match=${m.id}`;
  });
  const open = h('div'), mine = h('div');
  app.replaceChildren(intro, h('section', { class: 'grid' }, form, h('div', { class: 'card' }, h('h3', {}, 'Your matches'), mine)),
    h('section', { class: 'card' }, h('h3', {}, 'Open challenges'), open));

  const table = (rows, empty) => rows.length
    ? h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, rows))) : h('p', { class: 'muted' }, empty);
  const refresh = async () => {
    if (!document.hidden) await attempt(async () => {
      const [o, m] = await Promise.all([api('matches/open'), api('matches/mine')]);
      setCoins(m.balance);
      open.replaceChildren(table(o.matches.filter(x => x.players[0] !== me.user.name).map(x => h('tr', {},
        h('td', {}, x.game), h('td', {}, x.players[0]), h('td', {}, x.stake ? `${x.stake} coins` : 'friendly'),
        h('td', {}, h('button', { class: 'btn', onclick: () => attempt(async () => {
          await api(`matches/${x.id}/join`, {});
          location.search = `?match=${x.id}`;
        }) }, 'Join')))), 'No open challenges yet. Create one.'));
      mine.replaceChildren(table(m.matches.filter(x => x.status !== 'cancelled').map(x => h('tr', {},
        h('td', {}, x.game), h('td', {}, x.players.join(' v ')), h('td', {}, x.status),
        h('td', {}, h('a', { href: `?match=${x.id}` }, 'View')))), 'No matches yet.'));
    });
    setTimeout(refresh, 8000);
  };
  refresh();
}

// ---------- Practice (same device) ----------
function practice(kind) {
  const stage = h('div'), side = h('aside', { class: 'card' });
  app.replaceChildren(h('p', {}, h('a', { href: '/play.html' }, '← Back')),
    h('h2', {}, `Practice ${kind === 'snooker' ? 'snooker' : 'chess'}`), h('div', { class: 'game-layout' }, stage, side));
  if (kind === 'snooker') {
    let frame = newFrame();
    let shooting = false;
    const table = snookerTable(stage, async shot => {
      shooting = true;
      frame = await table.animate(frame, shot);
      shooting = false;
      draw();
    });
    const draw = () => {
      table.render(frame, true);
      const text = frame.over ? (frame.winner === null ? 'Frame drawn.' : `Player ${frame.winner + 1} wins!`) : `Player ${frame.turn + 1} to play.`;
      side.replaceChildren(scoreBoard(frame, ['Player 1', 'Player 2']),
        h('p', {}, frame.last?.foul ? 'Foul: white potted (+4 to opponent). ' : '', text),
        h('button', { class: 'btn alt', onclick: () => {
          if (shooting) return toast('Wait for the balls to stop');
          frame = newFrame(); draw();
        } }, 'New frame'));
    };
    draw();
    return;
  }
  const moves = [];
  let game = newGame();
  const board = chessBoard(stage, move => {
    const next = playMove(game, move);
    if (next) { moves.push(move); game = next; draw(); }
  });
  const draw = () => {
    board.render(game, { interactive: true });
    side.replaceChildren(h('p', { 'aria-live': 'polite' }, chessStatus(game, ['White', 'Black'])), moveList(game),
      h('div', { class: 'row' },
        h('button', { class: 'btn alt', onclick: () => { moves.pop(); game = replay(moves); draw(); } }, 'Undo'),
        h('button', { class: 'btn alt', onclick: () => { moves.length = 0; game = newGame(); draw(); } }, 'New game')));
  };
  draw();
}

function chessStatus(game, names) {
  const s = gameStatus(game), turn = game.pos.turn === 'w' ? 0 : 1;
  if (s.over) return s.winner ? `${s.reason}: ${names[s.winner === 'w' ? 0 : 1]} wins!` : `Draw: ${s.reason}.`;
  return `${names[turn]} to move${s.check ? ' — CHECK!' : ''}`;
}

// ---------- Online match ----------
function matchPage(matchId) {
  const stage = h('div'), side = h('aside', { class: 'card' }), title = h('h2');
  app.replaceChildren(h('p', {}, h('a', { href: '/play.html' }, '← Lobby')), title, h('div', { class: 'game-layout' }, stage, side));
  let m = null, component = null, busy = false, sending = false, clock = null, offset = 0;

  // One action at a time, so a double click cannot send a second move.
  const act = (action, body = {}) => attempt(async () => {
    if (sending) return;
    sending = busy = true;
    try { await show(await api(`matches/${matchId}/${action}`, body)); }
    finally { sending = busy = false; }
  });

  async function show(next) {
    const before = m;
    m = next;
    offset = m.now - Date.now();
    title.textContent = `${m.game === 'chess' ? 'Chess' : 'Snooker'} · ${m.stake ? `${m.stake} coins each` : 'friendly'}`;
    const names = m.players.map(p => p.name), active = m.status === 'active';
    let status = '', extra = null;
    if (m.status === 'open') {
      status = m.mine ? 'Waiting for an opponent. Share this page’s link.' : 'Open challenge.';
      stage.replaceChildren();
      component = null;
    } else if (m.status === 'cancelled') status = 'This challenge was cancelled.';
    else if (m.game === 'chess') {
      component ||= chessBoard(stage, move => act('move', { ...move, version: m.version }));
      const game = replay(m.moves);
      component.render(game, { interactive: active && game.pos.turn === (m.side === 0 ? 'w' : 'b') && m.side >= 0, flip: m.side === 1 });
      status = active ? chessStatus(game, names) : '';
      extra = moveList(game);
    } else {
      component ||= snookerTable(stage, shot => act('move', { ...shot, version: m.version }));
      // Replay the latest stroke once, then adopt the server's table.
      if (before?.frame && m.shot && m.frame.shots === before.frame.shots + 1) await component.animate(m.previous, m.shot);
      component.render(m.frame, active && m.frame.turn === m.side);
      status = active ? `${names[m.frame.turn]} to play.${m.frame.last?.foul ? ' Last stroke was a foul.' : ''}` : '';
      extra = scoreBoard(m.frame, names);
    }
    if (m.result) {
      const { winner, reason, payout } = m.result;
      status = winner === null ? `Draw (${reason}).` : `${names[winner]} won: ${reason}.${m.stake ? ` Payout ${payout} coins.` : ''}`;
    }
    if (m.status === 'void') status = 'This match was voided by a moderator. Stakes were returned.';

    clock = h('p', { class: 'muted' });
    const buttons = h('div', { class: 'row' });
    const button = (label, fn, style = 'alt') => buttons.append(h('button', { class: `btn ${style}`, onclick: fn }, label));
    if (m.status === 'open') {
      if (m.mine) button('Cancel challenge', () => act('cancel'), 'danger');
      else button('Join match', () => act('join'), '');
    }
    if (active && m.side >= 0) {
      if (m.drawOffer === m.side) button('Draw offered', () => toast('Waiting for your opponent'));
      else button(m.drawOffer === undefined ? 'Offer draw' : 'Accept draw', () => act('draw'));
      button('Resign', () => confirm('Resign this match?') && act('resign'), 'danger');
    }
    side.replaceChildren(
      h('p', {}, m.players.length > 1 ? (m.game === 'chess' ? `${names[0]} (white) v ${names[1]} (black)` : names.join(' v ')) : `Created by ${names[0]}`),
      h('p', { 'aria-live': 'polite' }, h('b', {}, status)), clock, ...(extra ? [extra] : []), buttons);
    if (m.status === 'finished' && m.side >= 0 && !m.dispute) {
      const form = h('form', {}, h('label', {}, 'Problem with this result? (48 hours)',
        h('textarea', { name: 'reason', required: true, minlength: 10, maxlength: 1000 })), h('button', { class: 'btn alt' }, 'Open dispute'));
      onSubmit(form, f => act('dispute', f));
      side.append(form);
    } else if (m.dispute) side.append(h('p', { class: 'muted' }, 'A dispute has been filed for this match.'));
    tick();
    if (before && before.status === 'active' && !active) api('me').then(r => setCoins(r.balance)).catch(() => {});
  }

  function tick() {
    if (!clock || m?.status !== 'active') return;
    const left = Math.max(0, Math.round((m.deadline - Date.now() - offset) / 1000));
    clock.textContent = `Time left for this turn: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  setInterval(tick, 1000);

  async function poll() {
    if (!busy && !document.hidden) {
      busy = true;
      try {
        const query = m?.status === 'active' ? `?ver=${m.version}&deadline=${m.deadline}` : '';
        const next = await api(`matches/${matchId}${query}`);
        if (!next.unchanged && !(next.version <= m?.version)) await show(next);
      } catch (e) {
        toast(e.message, true);
        if (e.status === 404 || e.status === 401) return;
      } finally { busy = false; }
    }
    setTimeout(poll, m && ['finished', 'cancelled', 'void'].includes(m.status) ? 15000 : 2500);
  }
  poll();
}
