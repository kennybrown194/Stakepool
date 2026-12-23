import { layout } from './ui.js';
layout();
const observer = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); observer.unobserve(e.target); }
});
document.querySelectorAll('.reveal').forEach(n => observer.observe(n));
if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  for (const card of document.querySelectorAll('.arena')) {
    card.addEventListener('pointermove', e => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = `perspective(800px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  }
}
