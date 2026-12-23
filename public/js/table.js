import { W, H, TABLE, BALL_R, POCKET_R, POCKETS, createShot } from './shared/snooker.js';
import { h } from './ui.js';

const COLORS = { red: '#c94742', yellow: '#d4b93b', green: '#4c8055', brown: '#8a6146', blue: '#447fae', pink: '#d6839a', black: '#111', white: '#f2efe5' };

export function snookerTable(container, onShot) {
  const canvas = h('canvas', { class: 'felt', width: W, height: H, tabindex: 0,
    'aria-label': 'Snooker table. Left and right arrows aim, Enter shoots.' });
  const power = h('input', { type: 'range', min: 1, max: 100, value: 50 });
  const powerText = h('b', {}, '50%');
  let soundOn = true, audio = null, lastHit = 0;
  const sound = h('button', { type: 'button', class: 'btn alt', 'aria-pressed': 'true', onclick: () => {
    soundOn = !soundOn;
    sound.textContent = soundOn ? 'Sound on' : 'Sound off';
    sound.setAttribute('aria-pressed', String(soundOn));
  } }, 'Sound on');
  container.replaceChildren(canvas,
    h('label', {}, h('span', {}, 'Shot power ', powerText), power),
    h('div', { class: 'row' }, sound, h('span', { class: 'muted' },
      'Your pointer holds the cue: place it behind the white ball, then click or lift your finger to shoot.')));
  const ctx = canvas.getContext('2d');
  let state = null, interactive = false, animating = false, angle = 0, frameId = 0;

  function tone(freq, length, volume) {
    if (!soundOn || !audio) return;
    const now = audio.currentTime, osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = 'triangle'; osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(now); osc.stop(now + length);
  }
  const play = events => {
    for (const e of events) {
      if (e.pot) tone(e.pot === 'white' ? 180 : 420, 0.18, 0.06);
      else if (e.hit > 0.3 && performance.now() - lastHit > 34) {
        lastHit = performance.now();
        tone(150 + Math.min(220, e.hit * 40), 0.05, Math.min(0.05, e.hit * 0.008));
      }
    }
  };

  function draw(balls) {
    const circle = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); };
    ctx.fillStyle = '#0d1c17'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#a78a60'; ctx.fillRect(TABLE.x - 26, TABLE.y - 26, TABLE.w + 52, TABLE.h + 52);
    ctx.fillStyle = '#145c39'; ctx.fillRect(TABLE.x, TABLE.y, TABLE.w, TABLE.h);
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2;
    const baulk = TABLE.x + TABLE.w * 0.2;
    ctx.beginPath(); ctx.moveTo(baulk, TABLE.y); ctx.lineTo(baulk, TABLE.y + TABLE.h); ctx.stroke();
    ctx.beginPath(); ctx.arc(baulk, TABLE.y + TABLE.h / 2, 70, Math.PI / 2, -Math.PI / 2); ctx.stroke();
    for (const [x, y] of POCKETS) circle(x, y, POCKET_R, '#0a0d0b');
    for (const b of balls) {
      if (!b.alive) continue;
      circle(b.x, b.y + 3, BALL_R, 'rgba(0,0,0,.35)');
      circle(b.x, b.y, BALL_R, COLORS[b.type]);
      circle(b.x - 3, b.y - 3, 2.6, 'rgba(255,255,255,.45)');
    }
    const cue = balls[0];
    if (interactive && !animating && cue.alive) {
      const nx = Math.cos(angle), ny = Math.sin(angle), length = 60 + power.value * 3;
      ctx.setLineDash([10, 9]); ctx.strokeStyle = 'rgba(239,217,157,.8)';
      ctx.beginPath(); ctx.moveTo(cue.x + nx * 14, cue.y + ny * 14); ctx.lineTo(cue.x + nx * length, cue.y + ny * length); ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = '#d9b877'; ctx.lineWidth = 6;
      const back = 20 + power.value * 0.5;
      ctx.beginPath(); ctx.moveTo(cue.x - nx * back, cue.y - ny * back); ctx.lineTo(cue.x - nx * (back + 180), cue.y - ny * (back + 180)); ctx.stroke();
    }
  }
  const redraw = () => { if (state && !animating) draw(state.balls); };

  function aim(event) {
    const r = canvas.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width * W, y = (event.clientY - r.top) / r.height * H;
    const cue = state.balls[0];
    if (Math.hypot(cue.x - x, cue.y - y) < 20) return false;
    angle = Math.atan2(cue.y - y, cue.x - x);
    redraw();
    return true;
  }
  const ready = () => interactive && !animating && state && !state.over;
  function shoot() {
    if (!ready()) return;
    audio ||= new AudioContext();
    audio.resume();
    onShot({ angle, power: Number(power.value) });
  }
  let pressed = false;
  canvas.addEventListener('pointerdown', e => { if (ready()) { pressed = true; canvas.setPointerCapture(e.pointerId); aim(e); } });
  canvas.addEventListener('pointermove', e => { if (ready()) aim(e); });
  canvas.addEventListener('pointerup', e => { if (pressed && ready() && aim(e)) shoot(); pressed = false; });
  canvas.addEventListener('pointercancel', () => { pressed = false; });
  canvas.addEventListener('keydown', e => {
    if (!ready()) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      angle += (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.002 : 0.02);
      angle = Math.atan2(Math.sin(angle), Math.cos(angle)); // stay within the range the server accepts
    }
    else if (e.key === 'Enter' || e.key === ' ') shoot();
    else return;
    e.preventDefault(); redraw();
  });
  power.addEventListener('input', () => { powerText.textContent = `${power.value}%`; redraw(); });

  return {
    render(next, canPlay) { state = next; interactive = canPlay; redraw(); },
    // Fixed 60 ticks per second on any screen refresh rate.
    animate(from, shot) {
      cancelAnimationFrame(frameId);
      animating = true;
      const sim = createShot(from, shot);
      return new Promise(resolve => {
        let previous = performance.now(), owed = 0;
        const step = now => {
          owed = Math.min(owed + now - previous, 250); previous = now;
          let moving = true;
          while (moving && owed >= 1000 / 60) {
            const t = sim.tick(); moving = t.moving; play(t.events); owed -= 1000 / 60;
          }
          draw(sim.balls);
          if (moving) frameId = requestAnimationFrame(step);
          else { animating = false; resolve(sim.result()); }
        };
        frameId = requestAnimationFrame(step);
      });
    },
  };
}

export function scoreBoard(state, names) {
  return h('div', { class: 'score' }, [0, 1].map(i =>
    h('div', { class: !state.over && state.turn === i ? 'active' : '' }, names[i], h('strong', {}, String(state.scores[i])))));
}
