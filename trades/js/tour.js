/* Tour guiado: destaca um elemento por vez com um balão explicativo.
 * Tour.start([{ el: '.seletor' | () => Element, title, text }], onDone) */
window.Tour = (() => {
  let steps = [], i = 0, done = null, root = null, spot = null, tip = null;
  const resolve = s => typeof s.el === 'function' ? s.el() : document.querySelector(s.el);

  function build() {
    root = document.createElement('div'); root.className = 'tour';
    root.innerHTML = `<div class="tour-spot"></div><div class="tour-tip" role="dialog" aria-live="polite"></div>`;
    document.body.appendChild(root);
    spot = root.querySelector('.tour-spot'); tip = root.querySelector('.tour-tip');
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b) return;
      if (b.dataset.t === 'next') go(i + 1); else if (b.dataset.t === 'prev') go(i - 1); else end();
    });
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    document.addEventListener('keydown', key);
  }
  function key(e) {
    if (!root) return;
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowLeft') go(i - 1);
  }
  function go(n) {
    if (n >= steps.length) return end();
    if (n < 0) return;
    // pula passos cujo elemento não existe na tela
    const dir = n >= i ? 1 : -1;
    while (n >= 0 && n < steps.length && !resolve(steps[n])) n += dir;
    if (n >= steps.length) return end();
    if (n < 0) return;
    i = n;
    const s = steps[i], el = resolve(s);
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const total = steps.length;
    tip.innerHTML = `
      <div class="tour-count">${i + 1} de ${total}</div>
      <h4>${s.title}</h4><p>${s.text}</p>
      <div class="tour-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="tour-act"><button class="tour-skip" data-t="end">${i === total - 1 ? 'Fechar' : 'Pular tour'}</button><span></span>
        ${i > 0 ? '<button class="tour-btn ghost" data-t="prev">Voltar</button>' : ''}
        <button class="tour-btn" data-t="next">${i === total - 1 ? 'Concluir' : 'Próximo'}</button></div>`;
    setTimeout(place, 320); place();
    tip.querySelector('[data-t="next"]').focus({ preventScroll: true });
  }
  function place() {
    if (!root || !steps[i]) return;
    const el = resolve(steps[i]); if (!el) return;
    const r = el.getBoundingClientRect(), pad = 8;
    Object.assign(spot.style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const tw = Math.min(360, innerWidth - 24), th = tip.offsetHeight || 200;
    let top = r.bottom + 16, left = r.left + r.width / 2 - tw / 2;
    if (top + th > innerHeight - 12) top = r.top - th - 16;          // não cabe embaixo: vai para cima
    if (top < 12) top = Math.min(innerHeight - th - 12, Math.max(12, r.top + 16)); // elemento grande: dentro dele
    left = Math.max(12, Math.min(left, innerWidth - tw - 12));
    Object.assign(tip.style, { top: top + 'px', left: left + 'px', width: tw + 'px' });
  }
  function end() {
    if (!root) return;
    window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
    document.removeEventListener('keydown', key);
    root.remove(); root = null;
    const d = done; done = null; d && d();
  }
  return {
    start(list, onDone) { if (root) end(); steps = list; i = 0; done = onDone; build(); go(0); },
    get active() { return !!root; }
  };
})();
