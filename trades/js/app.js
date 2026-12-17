/* trade/26 — CRM no formato da planilha "Trade 2026": Day Trade (aba B3) e Patrimônio (PATRIMÔNIO, POSITION, TRADE RESERV, CALCULADORA). */
(() => {
  'use strict';
  const KEY = 'trade2026.crm.v2';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const MES3 = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const DARK = { lime: '#c8ff3d', violet: '#8b7bff', up: '#3ee08f', down: '#ff5d78', warn: '#ffc24b', muted: '#8a92a6', dim: '#5b6275', line: 'rgba(255,255,255,.07)', text: '#eef1f6' };
  const APPLE = { lime: '#0071e3', violet: '#af52de', up: '#34c759', down: '#ff3b30', warn: '#ff9f0a', muted: '#6e6e73', dim: '#86868b', line: 'rgba(0,0,0,.06)', text: '#1d1d1f' };
  const C = { ...DARK };
  const PAL = ['#0071e3', '#34c759', '#af52de', '#ff9f0a', '#5ac8fa', '#ff3b30', '#ff2d55', '#8e8e93'];

  // ---------- Estado ----------
  const clone = o => JSON.parse(JSON.stringify(o));
  let state;
  try { state = JSON.parse(localStorage.getItem(KEY)); } catch { state = null; }
  if (!state || state.version !== 2) state = clone(window.SEED);
  if (!state.migr3) {   // patrimônio zerado, swing no novo formato, stop diário em %
    state.patrimonio.forEach(p => { p.valor = 0; p.qtd = 0; });
    state.compras = []; state.swing = [];
    state.historicoAnual.forEach(h => { h.resultado = 0; });
    state.divisoes.forEach(d => { d.valor = 0; });
    state.config.tradeReserv = 0;
    state.migr3 = true;
  }
  if (!state.migr6) { if (state.config.metaPatrimonio === 30000) { state.config.metaPatrimonio = null; state.config.metaData = ''; } state.migr6 = true; }
  if (!state.migr5) { state.divisoes.forEach(d => { d.valor = null; d.partes = []; }); state.contas = []; state.migr5 = true; }
  if (!state.migr4) { for (const m in state.meses) { const mm = state.meses[m]; if (!mm.capLock && mm.capital === 3000) mm.capital = null; } state.migr4 = true; }
  for (const m in state.meses) { const mm = state.meses[m]; mm.stopPct = Math.min(0.05, Math.max(0.005, mm.stopPct ?? 0.01)); }
  state.topbar ||= clone(window.SEED.topbar);
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  save();
  const cfg = () => state.config;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- Formatação ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = d => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const num = (v, d = 2) => v == null || !isFinite(v) ? '—' : nf(d).format(v);
  const sign = v => v < 0 ? '−' : '';
  const money = (v, d = 2) => v == null || !isFinite(v) ? '—' : `${sign(v)}${cfg().moeda}${nf(d).format(Math.abs(v))}`;
  const brl = (v, d = 2) => v == null || !isFinite(v) ? '—' : `${sign(v)}R$ ${nf(d).format(Math.abs(v))}`;
  const pct = (v, d = 2) => v == null || !isFinite(v) ? '—' : `${v > 0 ? '+' : sign(v)}${nf(d).format(Math.abs(v * 100))}%`;
  const pctp = (v, d = 1) => v == null || !isFinite(v) ? '—' : `${nf(d).format(v * 100)}%`;
  const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
  const pxd = p => p < 20 ? 4 : 2;
  const dBR = iso => iso ? iso.split('-').reverse().join('/') : '—';
  const pad = n => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const sum = (a, f = x => x) => a.reduce((s, x) => s + (+f(x) || 0), 0);

  // Resultado do dia escrito como na célula da planilha: "-50-11+27" (o "=" inicial é opcional)
  function evalExpr(raw) {
    const s = String(raw ?? '').trim().replace(/^=/, '').replace(/\s/g, '').replace(/,/g, '.');
    if (!s) return null;
    if (!/^[-+0-9.]+$/.test(s)) return { bad: true, total: 0, n: 0, w: 0, l: 0, vals: [] };
    const vals = (s.match(/[+-]?\d*\.?\d+/g) || []).map(Number).filter(v => isFinite(v));
    return { total: sum(vals), n: vals.length, w: vals.filter(v => v > 0).length, l: vals.filter(v => v < 0).length, vals };
  }

  // ---------- Cálculos (Day Trade) ----------
  const daysIn = m => new Date(cfg().ano, m, 0).getDate();
  const iso = (m, d) => `${cfg().ano}-${pad(m)}-${pad(d)}`;
  function monthStats(m) {
    const mm = state.meses[m];
    const days = [];
    for (let d = 1; d <= daysIn(m); d++) {
      const k = iso(m, d), e = state.dias[k] || {}, ex = evalExpr(e.expr);
      days.push({ k, d, dow: new Date(cfg().ano, m - 1, d).getDay(), e, ex, total: ex ? ex.total : 0 });
    }
    const op = days.filter(x => x.ex && x.total !== 0);
    const pnl = sum(op, x => x.total);
    const trades = sum(op, x => x.ex.n), tw = sum(op, x => x.ex.w);
    let acc = 0;
    return {
      m, mm, days, pnl, pct: mm.capital ? pnl / mm.capital : null,
      diasOp: op.length, gain: op.filter(x => x.total > 0).length, loss: op.filter(x => x.total < 0).length,
      hit: op.length ? op.filter(x => x.total > 0).length / op.length : 0,
      trades, tradeHit: trades ? tw / trades : 0,
      stopVal: mm.capital ? mm.capital * (mm.stopPct ?? 0.01) : null,
      breaches: mm.capital ? op.filter(x => x.total <= -(mm.capital * (mm.stopPct ?? 0.01))).length : 0,
      curve: days.map(x => (acc += x.total)),
      best: op.reduce((b, x) => !b || x.total > b.total ? x : b, null),
      worst: op.reduce((b, x) => !b || x.total < b.total ? x : b, null)
    };
  }
  function yearStats() {
    const ms = Array.from({ length: 12 }, (_, i) => monthStats(i + 1));
    const op = ms.flatMap(m => m.days.filter(x => x.ex && x.total !== 0));
    const pnl = sum(ms, m => m.pnl), pctY = sum(ms, m => m.pct), cdi = sum(ms, m => m.mm.cdi);
    return {
      ms, pnl, pct: pctY, cdi, diasOp: op.length,
      gain: op.filter(x => x.total > 0).length, loss: op.filter(x => x.total < 0).length,
      hit: op.length ? op.filter(x => x.total > 0).length / op.length : 0,
      trades: sum(op, x => x.ex.n),
      best: op.reduce((b, x) => !b || x.total > b.total ? x : b, null),
      worst: op.reduce((b, x) => !b || x.total < b.total ? x : b, null),
      lastMonth: Math.max(0, ...ms.filter(m => m.diasOp).map(m => m.m))
    };
  }

  // ---------- Mercado ----------
  const usd = () => Market.usdbrl() || cfg().dolarManual;
  const ouroG = () => Market.goldGramBrl() || cfg().ouroManual;
  const CRYPTO = ['BTC', 'ETH', 'ADA', 'SOL', 'XRP', 'BNB', 'DOGE', 'DOT', 'LINK', 'AVAX', 'MATIC', 'LTC', 'TRX', 'PEPE'];
  const clean = a => String(a || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/USDT$/, '');
  const isB3 = a => /^[A-Z]{4}\d{1,2}$/.test(clean(a));
  const isCrypto = a => CRYPTO.includes(clean(a));
  function tvSym(a) {
    const A = clean(a);
    if (!A) return 'OANDA:XAUUSD';
    if (A.includes('XAU') || A === 'OURO' || A === 'GOLD') return 'OANDA:XAUUSD';
    if (A === 'USDBRL' || A === 'DOLAR') return 'FX_IDC:USDBRL';
    if (A === 'IBOV') return 'BMFBOVESPA:IBOV';
    if (isB3(A)) return 'BMFBOVESPA:' + A;
    if (isCrypto(A)) return 'BINANCE:' + A + 'USDT';
    return A;
  }
  function livePriceBRL(ativo) {
    const A = clean(ativo);
    if (isB3(A)) return Market.prices['B3:' + A]?.price ?? null;
    if (isCrypto(A)) { const q = Market.prices[A + 'USDT']; return q && Market.usdbrl() ? q.price * Market.usdbrl() : null; }
    return null;
  }
  function patValue(p) {
    if (p.link === 'gold_g') return { v: (+p.qtd || 0) * ouroG(), live: !!Market.goldGramBrl() };
    if (p.link === 'usd') return { v: (+p.qtd || 0) * usd(), live: !!Market.usdbrl() };
    if (p.link === 'swing') return { v: window.Swing ? Swing.totais().atual : 0, live: true };
    return { v: +p.valor || 0, live: false };
  }
  const patTotal = () => sum(state.patrimonio, p => patValue(p).v);
  function startMarket() {
    const crypto = new Set(['PAXGUSDT', 'BTCUSDT', 'ADAUSDT', 'ETHUSDT']);
    Market.start([...crypto].map(s => ({ fonte: 'binance', simbolo: s })));
    window.BRAPI_TOKEN = cfg().brapiToken;
    Quotes.assinar('topbar', state.topbar);
    Swing.assinar();
  }

  // ---------- Live ----------
  const live = {};
  let liveQ = false;
  function refreshLive() {
    liveQ = false;
    $$('[data-live]').forEach(el => {
      const f = live[el.dataset.live]; if (!f) return;
      const [h, c] = f(); if (el._h !== h) { if (el.contains(document.activeElement) && el.querySelector('input')) return; el._h = h; el.innerHTML = h; }
      if (c !== undefined) { el.classList.remove('up', 'down'); c && el.classList.add(c); }
    });
    renderTickers();
  }
  Market.on(k => {
    if (k === '__status') {
      const el = $('#live'); el.className = 'live ' + Market.status;
      $('em', el).textContent = Market.status === 'on' ? 'ao vivo' : Market.status === 'off' ? 'reconectando' : 'conectando';
      return;
    }
    if (!liveQ) { liveQ = true; setTimeout(refreshLive, 600); }
  });
  // Barra superior: ativos escolhidos pelo usuário (padrão: só BTC) + botão para adicionar
  Quotes.on(() => { if (!liveQ) { liveQ = true; setTimeout(() => { refreshLive(); if (route.sec === 'patrimonio') checkMeta(); }, 300); } });
  function renderTickers() {
    const cur = { BRL: 'R$ ', USD: '$' };
    const chips = state.topbar.map((t, i) => {
      const q = Quotes.cot[t.simbolo], ch = q && q.anterior ? q.preco / q.anterior - 1 : null;
      return `<a class="tk" data-act="chart" data-sym="${esc(t.ativo)}" title="${esc(Quotes.nome(t.ativo) || t.ativo)}"><span>${esc(t.ativo)}</span><b>${q ? (cur[t.moeda] || '') + num(q.preco, q.preco < 1 ? 4 : 2) : '—'}</b>${ch != null ? `<em class="${cls(ch)}">${pct(ch)}</em>` : ''}<i class="tk-x" data-act="tkDel" data-i="${i}" title="Remover">✕</i></a>`;
    }).join('');
    $('#tickers').innerHTML = chips + `<a class="tk tk-add" data-act="tkAdd" title="Escolher um ativo para ver no topo">+ Adicionar ativo</a>`;
  }
  function openTickerPicker() {
    openModal('Adicionar ativo ao topo', `
      <label class="f">Busque por código ou nome<input id="tkq" placeholder="Ex.: PETR4, Apple, ETH" autocomplete="off" style="text-transform:uppercase"></label>
      <ul class="sug sug-static" id="tkList"></ul>
      <p class="hint" id="tkMsg">Cripto em tempo real (Binance). Ações da B3 e dos EUA atualizam a cada 20 s.</p>`);
    const inp = $('#tkq'), ul = $('#tkList');
    const lista = () => {
      const q = inp.value.trim();
      const itens = q ? Quotes.buscar(q, 10) : Quotes.SUGESTOES.filter(a => ['BTC', 'ETH', 'SOL', 'PETR4', 'VALE3', 'ITUB4', 'BOVA11', 'AAPL', 'NVDA', 'GOLD11'].includes(a[0]));
      const livre = q && !itens.some(a => a[0] === q.toUpperCase()) ? [[q.toUpperCase().replace(/\s+/g, ''), 'Buscar este código', '']] : [];
      ul.innerHTML = [...itens, ...livre].map(a => `<li data-c="${esc(a[0])}"><b>${esc(a[0])}</b><span>${esc(a[1])}</span>${a[2] ? `<em class="m-${a[2] === 'B3' ? 'b3' : a[2] === 'EUA' ? 'eua' : 'cr'}">${a[2]}</em>` : ''}</li>`).join('');
    };
    lista(); inp.focus();
    inp.oninput = lista;
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ul.querySelector('li')?.click(); } };
    ul.onclick = async e => {
      const li = e.target.closest('li'); if (!li) return;
      const msg = $('#tkMsg'); msg.textContent = 'Buscando cotação de ' + li.dataset.c + '…';
      try {
        const r = await Quotes.resolver(li.dataset.c);
        if (state.topbar.some(t => t.simbolo === r.simbolo)) { msg.textContent = r.ativo + ' já está no topo.'; return; }
        state.topbar.push({ ativo: r.ativo, fonte: r.fonte, simbolo: r.simbolo, moeda: r.moeda });
        save(); Quotes.assinar('topbar', state.topbar); renderTickers(); closeModal(); toast(r.ativo + ' adicionado ao topo');
      } catch (err) { msg.innerHTML = `<span class="down">${esc(err.message)}</span>`; }
    };
  }

  // ---------- Gráficos ----------
  let charts = [];
  const kill = () => { charts.forEach(c => c.destroy()); charts = []; };
  if (window.Chart) {
    Object.assign(Chart.defaults, { color: C.muted, borderColor: C.line });
    Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
    Chart.defaults.font.size = 11;
    Object.assign(Chart.defaults.plugins.tooltip, { backgroundColor: '#1b1f2a', borderColor: 'rgba(255,255,255,.12)', borderWidth: 1, cornerRadius: 10, padding: 10, titleColor: C.text, bodyColor: C.text });
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    Chart.defaults.plugins.legend.labels.boxWidth = 6;
  }
  function chart(id, conf) {
    const el = document.getElementById(id); if (!el || !window.Chart) return;
    conf.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: { duration: 600 } }, conf.options || {});
    charts.push(new Chart(el, conf));
  }
  const grad = (ctx, color) => { const { chart: c } = ctx; const { ctx: g, chartArea: a } = c; if (!a) return color + '22'; const gr = g.createLinearGradient(0, a.top, 0, a.bottom); gr.addColorStop(0, color + '55'); gr.addColorStop(1, color + '00'); return gr; };
  const axPct = { ticks: { callback: v => nf(0).format(v * 100) + '%' }, grid: { color: C.line } };
  const noX = { grid: { display: false } };

  function tvEmbed(el, symbol) {
    el.innerHTML = '';
    const c = document.createElement('div'); c.className = 'tradingview-widget-container'; c.style.height = '100%';
    const w = document.createElement('div'); w.className = 'tradingview-widget-container__widget'; w.style.height = '100%';
    const s = document.createElement('script'); s.async = true;
    s.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    s.textContent = JSON.stringify({ autosize: true, symbol, interval: '15', timezone: 'America/Sao_Paulo', theme: 'dark', style: '1', locale: 'br', allow_symbol_change: true, backgroundColor: '#0f1117', gridColor: 'rgba(255,255,255,0.05)', hide_side_toolbar: false, save_image: false });
    c.append(w, s); el.appendChild(c);
  }

  // ---------- Modal ----------
  const modal = $('#modal');
  function openModal(title, html, wide = false) {
    $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html;
    $('#modalCard').classList.toggle('wide', wide); modal.hidden = false;
  }
  const closeModal = () => { modal.hidden = true; $('#modalBody').innerHTML = ''; };
  modal.addEventListener('click', e => { if (modal.dataset.lock) return; if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden && !modal.dataset.lock) closeModal(); });
  let tT;
  const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(tT); tT = setTimeout(() => t.classList.remove('show'), 1800); };

  function openChart(sym) {
    const syms = [...new Set(['XAUUSD', 'BTC', 'ADA', 'ETH', 'USDBRL', 'IBOV', ...state.swing.filter(s => !s.fechado).map(s => clean(s.ativo)), sym && clean(sym)].filter(Boolean))];
    openModal('Gráfico em tempo real', `
      <div class="chips" id="tvChips" style="margin-bottom:14px">${syms.map(s => `<span class="chip ${clean(sym || 'XAUUSD') === s ? 'on' : ''}" data-s="${s}">${s}</span>`).join('')}</div>
      <div class="tv" id="tvBox"></div>
      <p class="hint">Gráfico do TradingView: troque o tempo gráfico, desenhe e adicione indicadores pela própria barra do gráfico.</p>`, true);
    tvEmbed($('#tvBox'), tvSym(sym || 'XAUUSD'));
    $('#tvChips').onclick = e => { const c = e.target.closest('.chip'); if (!c) return; $$('.chip', $('#tvChips')).forEach(x => x.classList.toggle('on', x === c)); tvEmbed($('#tvBox'), tvSym(c.dataset.s)); };
  }

  // ---------- Edição inline (data-k="coleção|id|campo|tipo") ----------
  function parse(type, raw) {
    if (type === 'num') { if (raw === '') return null; let t = String(raw).trim(); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const v = parseFloat(t); return isFinite(v) ? v : null; }
    if (type === 'pct') return raw === '' ? null : parseFloat(String(raw).replace(',', '.')) / 100;
    return raw;
  }
  function setField(k, raw) {
    const [coll, id, field, type] = k.split('|');
    const v = parse(type, raw);
    if (coll === 'config' || coll === 'tools') state[coll][field] = v;
    else if (coll === 'meses') { if (field.startsWith('calc.')) state.meses[id].calc[+field.slice(5)] = v; else state.meses[id][field] = v; }
    else if (coll === 'dias') {
      const e = state.dias[id] || (state.dias[id] = { ativo: '', expr: '', notas: '' });
      e[field] = v;
      if (!e.ativo && !e.expr && !e.notas) delete state.dias[id];
    }
    else if (coll === 'divparts') { const [d, i] = id.split(':'); state.divisoes.find(x => x.id === d).partes[+i][field] = v; }
    else if (coll === 'historicoAnual') { const it = state.historicoAnual.find(x => String(x.ano) === id); if (it) it[field] = v; }
    else { const it = state[coll].find(x => x.id === id); if (it) it[field] = v; }
    save();
    if (coll === 'config' && field === 'brapiToken') startMarket();
  }
  const cellIn = (k, value, { type = 'text', ph = '', cls: c = 'cell', col = '', style = '' } = {}) => {
    const [, , , t] = k.split('|');
    const shown = t === 'pct' ? (value == null ? '' : +(value * 100).toFixed(4)) : (value ?? '');
    const it = t === 'num' || t === 'pct' ? 'number' : type;
    return `<input class="${c}" type="${it}" ${it === 'number' ? 'step="any"' : ''} data-k="${esc(k)}" ${col ? `data-col="${col}"` : ''} value="${esc(shown)}" placeholder="${esc(ph)}" ${style ? `style="${style}"` : ''} autocomplete="off">`;
  };
  const app = $('#app');
  app.addEventListener('change', e => {
    const el = e.target; if (!el.dataset.k) return;
    setField(el.dataset.k, el.value);
    setTimeout(() => {   // re-renderiza depois que o foco foi para a próxima célula e o devolve a ela
      const a = document.activeElement, ak = a?.dataset?.k, sel = a && 'selectionStart' in a ? a.selectionStart : null;
      const y = scrollY; render(); scrollTo(0, y);
      if (ak) { const n = $(`[data-k="${CSS.escape(ak)}"]`); if (n) { n.focus(); try { if (sel != null) n.setSelectionRange(sel, sel); } catch { } } }
    }, 0);
  });
  app.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.dataset.col) return;
    e.preventDefault();
    const col = e.target.dataset.col, all = $$(`[data-col="${col}"]`), i = all.indexOf(e.target);
    (all[i + (e.shiftKey ? -1 : 1)] || e.target).focus();
    if (all[i + 1] === undefined) e.target.blur();
  });
  app.addEventListener('input', e => { if (e.target.dataset.k?.startsWith('tools|')) { setField(e.target.dataset.k, e.target.value); refreshTools(); } });
  document.addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const [coll, id] = del.dataset.del.split('|');
      if (!confirm('Excluir esta linha?')) return;
      state[coll] = state[coll].filter(x => x.id !== id); save(); render(); toast('Linha excluída'); return;
    }
    const a = e.target.closest('[data-act]');
    if (a && actions[a.dataset.act]) { e.preventDefault(); actions[a.dataset.act](a); }
  });

  // ---------- Rotas ----------
  let route = { sec: 'daytrade', sub: null };
  function parseHash() {
    const [sec, sub] = location.hash.slice(1).split('/');
    route = { sec: sec === 'patrimonio' ? 'patrimonio' : 'daytrade', sub: sub || null };
  }
  function defaultMonth() {
    const now = new Date();
    return now.getFullYear() === +cfg().ano ? now.getMonth() + 1 : (yearStats().lastMonth || 1);
  }

  const pages = {};

  // ======================= DAY TRADE (aba B3) =======================
  pages.daytrade = () => {
    const m = Math.min(12, Math.max(1, +route.sub || defaultMonth()));
    const Y = yearStats(), S = Y.ms[m - 1], mm = S.mm, today = todayISO();
    ['spx', 'ibov', 'btc'].forEach(k => {
      live['b_' + k] = () => {
        const v = benchPerf(k, m);
        if (v === undefined) return ['<span class="dim">…</span>'];
        if (v === null) return ['<span class="dim">sem dados</span>'];
        return [`<b class="${cls(v)}">${pct(v)}</b><small class="dim" style="display:block;font-size:11px">${S.pct == null ? "" : "você " + pct(S.pct - v)}</small>`];
      };
    });
    loadBench().then(refreshLive);
    live.fechBRL = () => [`≈ ${brl(Y.pnl * usd())} <span class="dim">no câmbio de agora</span>`];

    app.innerHTML = `
    <section class="page-head fade-in">
      <div>
        <span class="eyebrow">Day Trade · gestão de risco diária</span>
        <h1>${MESES[m - 1]} ${cfg().ano}</h1>
        <p>Coloque aqui as suas operações diárias e tenha controle e acesso em qualquer lugar.</p>
      </div>
      <div class="row"><button class="btn" data-act="tour" data-tour-btn>Ver tour</button><button class="btn" data-act="chart" data-sym="XAUUSD">Abrir gráfico</button><button class="btn lime" data-act="today">Lançar hoje</button></div>
    </section>

    <section class="control fade-in">
      <fieldset class="fs-contents" ${mm.fechado ? 'disabled' : ''}><div class="ctl-in">
        <div class="ctl ctl-cap ${mm.capLock ? 'locked' : ''}"><span>${mm.capLock ? '🔒 Capital de risco' : 'Defina seu capital de risco'}</span><span class="cur-pre cap" data-c="${esc(cfg().moeda.trim())}">${mm.capLock ? `<div class="ctl-input ctl-fixed">${num(mm.capital)}</div>` : `<input class="ctl-input" type="text" inputmode="decimal" data-k="meses|${m}|capital|num" data-money value="${mm.capital ? num(mm.capital) : ''}" placeholder="0,00" autocomplete="off">`}</span>
          <div class="cur-row"><div class="cur-seg" role="group" aria-label="Moeda">${[['R$ ', 'R$'], ['$', '$']].map(([v, l]) => `<button data-act="setCur" data-cur="${v}" class="cur-${l === '$' ? 'usd' : 'brl'}" aria-pressed="${cfg().moeda.trim() === l}">${l}</button>`).join('')}</div><small>Defina a sua moeda</small></div>
          ${mm.capLock
            ? `<button class="btn sm stop-btn" data-act="capUnlock" data-m="${m}">Mudar capital de risco</button>`
            : `<button class="btn sm lime stop-btn" data-act="capLock" data-m="${m}">Definir capital de risco</button>`}</div>
        <div class="ctl ctl-stop ${mm.stopLock ? 'locked' : ''}" style="--risk:${riskColor(mm.stopPct)}">
          <span>${mm.stopLock ? '🔒 Stop diário' : 'Defina seu stop diário'} <em class="risk-lbl">${riskLabel(mm.stopPct)}</em></span>
          <div class="stop-pct" id="stopPctOut">${pctp(mm.stopPct, 1)}</div>
          <input type="range" class="risk-range" min="0.5" max="5" step="0.1" value="${+(mm.stopPct * 100).toFixed(1)}" data-stop="${m}" ${mm.stopLock ? 'disabled' : ''} style="--fill:${(mm.stopPct * 100 - 0.5) / 4.5 * 100}%" aria-label="Stop diário em % do capital">
          <div class="range-scale"><i>0,5%</i><i>2,5%</i><i>5%</i></div>
          ${mm.stopLock
            ? `<button class="btn sm stop-btn" data-act="stopUnlock" data-m="${m}">Mudar stop diário</button>`
            : `<button class="btn sm lime stop-btn" data-act="stopLock" data-m="${m}">Definir stop diário</button>`}
        </div>
        <div class="ctl ctl-calc" style="--risk:${riskColor(mm.stopPct)}"><span>Valor do stop</span><b id="stopValOut">${money(S.stopVal)}</b><small>perda máxima do dia</small></div>
      </div>
      </fieldset><div class="ctl-out">
        <div class="ctl-res"><span>PNL atual</span><b class="${cls(S.pnl)}">${money(S.pnl)}</b><small>soma dos dias do mês</small></div>
        <div class="ctl-res"><span>% atual</span><b class="${cls(S.pct)}">${pct(S.pct)}</b><small>PNL ÷ capital</small></div>
        <div class="ctl-res"><span>Dias no stop</span><b class="${S.breaches ? 'down' : 'up'}">${S.breaches}</b>
          <div class="meter risk" style="margin-top:6px"><i style="width:${S.diasOp ? S.breaches / S.diasOp * 100 : 0}%"></i></div>
          <small>de ${S.diasOp} dias operados, perderam mais que ${money(S.stopVal)}</small></div>
        <div class="ctl-res"><span>Assertividade</span><b>${pctp(S.hit)}</b><small><span class="up">${S.gain} ${S.gain === 1 ? 'ganho' : 'ganhos'}</span> · <span class="down">${S.loss} ${S.loss === 1 ? 'perda' : 'perdas'}</span></small></div>
      </div>
    </section>

    <nav class="tabs fade-in">${Y.ms.map(x => `<a class="tab ${x.m === m ? 'on' : ''}" href="#daytrade/${x.m}"><i class="dot ${x.diasOp ? cls(x.pnl) : ''}"></i>${MES3[x.m - 1]}${x.diasOp ? `<small>${pct(x.pct, 1)}</small>` : ''}</a>`).join('')}</nav>

    <section class="grid split fade-in">
      <div class="card ${mm.fechado ? 'mes-fechado' : ''}" style="padding:0;overflow:hidden">
        <div class="card-h" style="padding:18px 20px 0">
          <div><h2>Diário de ${MESES[m - 1].toLowerCase()} ${mm.fechado ? '<span class="tag-fechado">🔒 Mês fechado</span>' : ''}</h2><p>Enter desce para o dia seguinte. A linha fica vermelha quando a perda do dia passa do stop diário (${money(S.stopVal)}).</p></div>
        </div>
        <fieldset class="fs-contents" ${mm.fechado ? 'disabled' : ''}><div class="sheet-wrap" style="border:0;border-top:1px solid var(--line);border-radius:0;margin-top:14px;max-height:none">
          <table class="sheet">
            <thead><tr>
              <th><span class="col">A</span>Data</th>
              <th><span class="col">B</span>Ativo / hábitos</th>
              <th class="num"><span class="col">C</span>Resultado (${esc(cfg().moeda)})</th>
              <th class="num"><span class="col">D</span>% dia</th>
              <th><span class="col">E</span>Risco do dia</th>
              <th><span class="col">F</span>Anotações</th>
            </tr></thead>
            <tbody>${S.days.map(x => {
              const ex = x.ex, t = x.total, wk = x.dow === 0 || x.dow === 6;
              const breach = ex && S.stopVal > 0 && t <= -S.stopVal;
              const riskUse = ex && t < 0 && S.stopVal ? Math.min(1, -t / S.stopVal) : 0;
              return `<tr class="${wk ? 'weekend' : ''} ${x.k === today ? 'today' : ''} ${breach ? 'breach' : ''}">
                <td class="d"><b>${pad(x.d)}</b>${SEM[x.dow]}</td>
                <td>${cellIn(`dias|${x.k}|ativo|text`, x.e.ativo, { ph: '—', col: 'a', style: 'min-width:90px' })}</td>
                <td class="num res ${ex?.bad ? 'warn' : cls(t)}" style="width:150px"><span class="cur-pre" data-c="${esc(cfg().moeda.trim())}">${cellIn(`dias|${x.k}|expr|text`, ex && !ex.bad ? String(+t.toFixed(2)).replace('.', ',') : x.e.expr, { ph: wk ? '' : '0,00', col: 'e', cls: 'cell res-in' })}</span></td>
                <td class="num ${cls(t)}">${ex && !ex.bad && mm.capital ? pct(t / mm.capital) : ''}</td>
                <td style="width:130px">${ex && !ex.bad ? (t >= 0 ? '<span class="tag up">dentro</span>' : breach ? '<span class="tag down">stop estourado</span>' : `<div class="meter risk" style="margin:0" title="${pctp(riskUse)} do stop diário"><i style="width:${riskUse * 100}%"></i></div>`) : ''}</td>
                <td>${cellIn(`dias|${x.k}|notas|text`, x.e.notas, { ph: '', col: 'n', style: 'min-width:200px' })}</td>
              </tr>`;
            }).join('')}</tbody>
            <tfoot><tr><td colspan="2">Total de ${MESES[m - 1].toLowerCase()}</td><td class="num ${cls(S.pnl)}">${money(S.pnl)}</td><td class="num ${cls(S.pct)}">${pct(S.pct)}</td><td colspan="2" class="muted">${S.breaches ? `${S.breaches} dia(s) acima do stop diário` : 'Nenhum stop diário estourado'}</td></tr></tfoot>
          </table>
        </div></fieldset>
        <div class="mes-acao">
          ${mm.fechado
            ? `<div><b>🔒 ${MESES[m - 1]} está fechado${mm.fechadoEm ? ' desde ' + dBR(mm.fechadoEm) : ''}.</b><span>A planilha fica só para leitura.</span></div><button class="btn" data-act="mesEditar" data-m="${m}">Editar novamente</button>`
            : `<div><b>Terminou o mês?</b><span>Feche para travar a planilha e não alterar mais os resultados.</span></div><button class="btn mes-fechar" data-act="mesFechar" data-m="${m}">Fechar mês</button>`}
        </div>
      </div>

      <aside class="card sticky">
        <div class="panel-sec">Comparação no mês</div>
        <div class="kv">
          <div class="kv-row"><div class="l">Você<small>% atual do mês</small></div><div class="r ${cls(S.pct)}"><b>${pct(S.pct)}</b></div></div>
          ${[['spx', 'S&P 500', 'Yahoo · EUA'], ['ibov', 'Ibovespa', 'Yahoo · B3'], ['btc', 'Bitcoin', 'Binance · tempo real']].map(([k, l, f]) => `<div class="kv-row"><div class="l">${l}<small>${f}</small></div><div class="r" data-live="b_${k}">…</div></div>`).join('')}
        </div>
        <p class="hint" style="margin-top:6px">Variação do fechamento do mês anterior até agora (ou até o fim do mês escolhido).</p>
        <div class="chart sm" style="margin-top:10px"><canvas id="cMonth"></canvas></div>

        <div class="panel-sec">Dias</div>
        <div class="kv">
          <div class="kv-row"><div class="l">Dias operados</div><div class="r">${S.diasOp}</div></div>
          <div class="kv-row"><div class="l">Melhor dia</div><div class="r up">${S.best ? money(S.best.total) : '—'}</div></div>
          <div class="kv-row"><div class="l">Pior dia</div><div class="r down">${S.worst ? money(S.worst.total) : '—'}</div></div>
        </div>

        <div class="panel-sec">Calculadora %</div>
        <div class="kv">${mm.calc.map((c, i) => `<div class="kv-row"><div class="l">${cellIn(`meses|${m}|calc.${i}|pct`, c, { cls: '', style: 'width:80px;text-align:left' })} <small>do capital</small></div><div class="r">${money(mm.capital ? mm.capital * c : null)}</div></div>`).join('')}</div>
      </aside>
    </section>

    <section class="grid g4 fade-in">
      <div class="metric hero"><div class="k">Fechamento do ano</div><div class="v ${cls(Y.pnl)}">${money(Y.pnl)}</div><div class="h" data-live="fechBRL"></div></div>
      <div class="metric"><div class="k">Fechamento em %</div><div class="v ${cls(Y.pct)}">${pct(Y.pct)}</div><div class="h">Soma dos % de cada mês. CDI no ano: <b class="mono">${pct(Y.cdi)}</b></div></div>
      <div class="metric"><div class="k">Assertividade do ano</div><div class="v">${pctp(Y.hit)}</div><div class="h">${Y.gain} dias de ganho e ${Y.loss} de perda em ${Y.diasOp} dias operados</div></div>
      <div class="metric"><div class="k">Melhor e pior dia</div><div class="v" style="font-size:22px"><span class="up">${Y.best ? money(Y.best.total) : '—'}</span> <span class="dim">/</span> <span class="down">${Y.worst ? money(Y.worst.total) : '—'}</span></div><div class="h">${Y.best ? dBR(Y.best.k) : ''}${Y.worst ? ' · ' + dBR(Y.worst.k) : ''}</div></div>
    </section>

    <section class="grid g2 fade-in">
      <div class="card">
        <div class="card-h"><div><h2>Fechamento anual</h2><p>Resumo dos 12 blocos, como no fim da aba B3: resultado, % e CDI de cada mês.</p></div></div>
        <div class="sheet-wrap"><table class="sheet">
          <thead><tr><th>Mês</th><th class="num">Fechamento</th><th class="num">%</th><th class="num">CDI</th><th class="num">Dias</th><th class="num">Acerto</th></tr></thead>
          <tbody>${Y.ms.map(x => `<tr style="cursor:pointer" data-act="month" data-m="${x.m}"><td>${MESES[x.m - 1]}</td><td class="num ${cls(x.pnl)}">${x.diasOp ? money(x.pnl) : '<span class="dim">—</span>'}</td><td class="num ${cls(x.pct)}">${x.diasOp ? pct(x.pct) : ''}</td><td class="num">${x.mm.cdi ? pct(x.mm.cdi) : ''}</td><td class="num">${x.diasOp || ''}</td><td class="num">${x.diasOp ? pctp(x.hit, 0) : ''}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Fechamento</td><td class="num ${cls(Y.pnl)}">${money(Y.pnl)}</td><td class="num ${cls(Y.pct)}">${pct(Y.pct)}</td><td class="num">${pct(Y.cdi)}</td><td class="num">${Y.diasOp}</td><td class="num">${pctp(Y.hit, 0)}</td></tr></tfoot>
        </table></div>
      </div>
      <div class="grid" style="align-content:start">
        <div class="card"><div class="card-h"><div><h2>Performance mês a mês</h2><p>% de resultado de cada mês sobre o capital. Pontos verdes: meses no lucro; vermelhos: no prejuízo.</p></div></div><div class="chart"><canvas id="cYear"></canvas></div></div>
        <div class="card">
          <div class="card-h"><div><h2>Calculadora de lotes</h2><p>Da aba CARTEIRA: lotes = valor a arriscar ÷ (entrada − stop) ÷ valor do pip.</p></div></div>
          <div class="form">
            <label class="f">Valor a arriscar (${esc(cfg().moeda)})${cellIn('tools||risco|num', state.tools.risco, { cls: '' })}</label>
            <label class="f">Entrada − stop${cellIn('tools||dist|num', state.tools.dist, { cls: '' })}</label>
            <label class="f">Valor do pip${cellIn('tools||pip|num', state.tools.pip, { cls: '' })}</label>
            <div class="metric" style="padding:12px 16px"><div class="k">Valor em lotes</div><div class="v lime" id="outLotes" style="font-size:24px;margin:6px 0 0">—</div></div>
          </div>
        </div>
      </div>
    </section>`;

    refreshTools();
    chart('cMonth', {
      type: 'line',
      data: { labels: S.days.map(x => x.d), datasets: [{ data: S.curve, borderColor: S.pnl >= 0 ? C.up : C.down, backgroundColor: c => grad(c, S.pnl >= 0 ? C.up : C.down), fill: true, borderWidth: 2, pointRadius: 0, tension: .3 }] },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => `Dia ${i[0].label}`, label: i => 'Acumulado ' + money(i.parsed.y) } } }, scales: { x: { display: false }, y: { grid: { color: C.line }, ticks: { maxTicksLimit: 4, callback: v => money(v, 0) } } } }
    });
    chart('cYear', {
      type: 'line',
      data: { labels: MES3, datasets: [{
        label: 'Performance', data: Y.ms.map(x => x.diasOp && x.pct != null ? x.pct : null), spanGaps: true,
        borderColor: C.lime, backgroundColor: c => grad(c, C.lime), fill: { target: 'origin' }, borderWidth: 2.5, tension: .35,
        pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#fff', pointBorderWidth: 2,
        pointBackgroundColor: Y.ms.map(x => (x.pct ?? 0) >= 0 ? C.up : C.down)
      }] },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: i => 'Resultado: ' + pct(i.parsed.y) } } },
        scales: { x: noX, y: { ...axPct, grid: { color: c => c.tick.value === 0 ? 'rgba(0,0,0,.25)' : C.line } } } }
    });
  };
  // Desempenho mensal de S&P 500 e Ibovespa (Yahoo, via /api/market-data) e do Bitcoin (Binance)
  let bench = null, benchAt = 0, benchBusy = null;
  async function loadBench() {
    if (bench && Date.now() - benchAt < 60000) return bench;
    if (benchBusy) return benchBusy;
    benchBusy = (async () => {
      const out = bench || {};
      try {
        const r = await fetch('/api/market-data?tipo=spark&range=1y&symbols=' + encodeURIComponent('^GSPC,^BVSP'));
        if (r.ok) {
          const j = await r.json();
          [['spx', '^GSPC'], ['ibov', '^BVSP']].forEach(([k, sy]) => { const d = j[sy]; if (d?.timestamp) out[k] = d.timestamp.map((t, i) => [t * 1000, d.close[i]]).filter(x => x[1] != null); });
        }
      } catch { }
      try {
        const r = await fetch('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=400');
        if (r.ok) out.btc = (await r.json()).map(c => [c[0], +c[4]]);
      } catch { }
      out.done = true; bench = out; benchAt = Date.now(); benchBusy = null;
      return out;
    })();
    return benchBusy;
  }
  function benchPerf(k, m) {
    if (!bench) return undefined;
    const ser = bench[k]; if (!ser?.length) return null;
    // velas da Binance abrem 00:00 UTC; pregões do Yahoo vêm com o horário de abertura
    const ini = k === 'btc' ? Date.UTC(cfg().ano, m - 1, 1) : new Date(cfg().ano, m - 1, 1).getTime();
    const fim = k === 'btc' ? Date.UTC(cfg().ano, m, 1) : new Date(cfg().ano, m, 1).getTime();
    let base = null, last = null;
    for (const [t, c] of ser) { if (t < ini) base = c; else if (t < fim) last = c; }
    if (k === 'btc' && Quotes.cot.BTCUSDT && Date.now() < fim && Date.now() >= ini) last = Quotes.cot.BTCUSDT.preco;
    return base && last ? last / base - 1 : null;
  }
  const riskColor = p => p <= 0.01 ? '#34c759' : p <= 0.02 ? '#0071e3' : p <= 0.035 ? '#ff9f0a' : '#ff3b30';
  const riskLabel = p => p <= 0.01 ? 'risco baixo' : p <= 0.02 ? 'risco moderado' : p <= 0.035 ? 'risco alto' : 'risco muito alto';
  app.addEventListener('input', e => {
    const r = e.target.closest('[data-stop]'); if (!r) return;
    const p = (+r.value) / 100, mm = state.meses[r.dataset.stop];
    const col = riskColor(p), box = r.closest('.ctl-stop');
    box.style.setProperty('--risk', col); $('.ctl-calc').style.setProperty('--risk', col);
    $('#stopPctOut').textContent = pctp(p, 1); $('.risk-lbl', box).textContent = riskLabel(p);
    $('#stopValOut').textContent = money(mm.capital ? mm.capital * p : null);
    r.style.setProperty('--fill', ((+r.value - 0.5) / 4.5 * 100) + '%');
  });
  app.addEventListener('change', e => {
    const r = e.target.closest('[data-stop]'); if (!r) return;
    state.meses[r.dataset.stop].stopPct = (+r.value) / 100; save();
    const y = scrollY; render(); scrollTo(0, y);
  });
  function refreshTools() {
    const t = state.tools, el = $('#outLotes');
    if (el) el.textContent = t.dist && t.pip ? num(t.risco / t.dist / t.pip) : '—';
  }

  // ======================= PATRIMÔNIO =======================
  const SUBS = [['alocacao', 'Alocação'], ['swing', 'Posições'], ['performance', 'Performance'], ['calculadoras', 'Calculadoras']];
  pages.patrimonio = () => {
    const sub = SUBS.find(s => s[0] === route.sub) ? route.sub : 'alocacao';
    const head = {
      alocacao: ['Patrimônio · alocação', 'Alocação da carteira', 'Montada automaticamente com as posições que você adiciona: quanto há em cada classe, o peso e o resultado em tempo real.'],
      swing: ['Patrimônio · posições', 'Suas posições', 'Adicione o ativo que você comprou (B3, EUA ou cripto) e acompanhe a cotação e o resultado em tempo real.'],
      performance: ['Patrimônio · performance', 'Acompanhamento de performance', 'Da aba TRADE RESERV: desempenho mês a mês e por trimestre, comparado aos grandes gestores, ao CDI e à inflação.'],
      calculadoras: ['Patrimônio · calculadoras', 'Divisão do dinheiro', 'Da aba CALCULADORA: como dividir salário e lucro entre as contas.']
    }[sub];
    app.innerHTML = `
      <section class="page-head fade-in"><div><span class="eyebrow">${head[0]}</span><h1>${head[1]}</h1>
        <p>Monte sua carteira de investimentos e acompanhe a performance em tempo real dos seus ativos.</p>
        <p class="dim" style="margin-top:6px;font-size:13px">${head[2]}</p></div><div class="row"><button class="btn" data-act="tour" data-tour-btn>Ver tour</button></div></section>
      <nav class="tabs fade-in">${SUBS.map(s => `<a class="tab ${s[0] === sub ? 'on' : ''}" href="#patrimonio/${s[0]}">${s[1]}</a>`).join('')}</nav>
      <div id="sub" class="grid fade-in" style="gap:22px"></div>`;
    subs[sub]($('#sub'));
  };
  const subs = {};

  const CLASSES = ['Ações B3', 'FIIs e ETFs (B3)', 'Exterior (EUA)', 'Cripto'];
  function alocDados() {
    const pos = window.Swing ? Swing.resumo() : [];
    const tot = sum(pos, x => x.atual), inv = sum(pos, x => x.investido);
    const cl = CLASSES.map(c => {
      const it = pos.filter(x => x.classe === c);
      return { c, n: it.length, atual: sum(it, x => x.atual), inv: sum(it, x => x.investido), meta: (state.metasClasse || {})[c] || 0 };
    });
    return { pos, tot, inv, cl };
  }
  function metaHtml() {
    const c = cfg(), meta = c.metaPatrimonio, tot = alocDados().tot;
    if (!(meta > 0)) return [`<div class="meta-def"><div class="k">Sua meta de patrimônio</div>
      <div class="meta-in"><span>R$</span><input type="text" inputmode="numeric" data-metaval data-money placeholder="0,00" autocomplete="off"></div>
      <div class="h">Digite só os números e tecle Enter</div></div>`];
    const p = Math.min(1, tot / meta), ok = tot >= meta;
    return [`<div class="meta-row ${ok ? 'ok' : ''}">
      <div class="ring" style="--p:${p * 100}" data-l="${ok ? '✓' : pctp(p, 0)}"></div>
      <div class="meta-txt"><div class="k">${ok ? '🎉 Meta cumprida!' : 'Meta'} <button class="meta-edit" data-act="metaEdit" title="Alterar meta">editar</button></div>
        <div class="v">${brl(meta, meta % 1 ? 2 : 0)}</div>
        <div class="h">${ok ? 'Você passou da meta em ' + brl(tot - meta, 0) : 'faltam ' + brl(meta - tot, 0)}${c.metaData ? ' · até ' + dBR(c.metaData) : ''}</div></div></div>`];
  }
  function checkMeta() {
    const meta = cfg().metaPatrimonio; if (!(meta > 0) || !window.Swing || !modal.hidden || window.Tour?.active) return;
    const tot = alocDados().tot;
    if (tot >= meta && state.metaAvisada !== meta) {
      state.metaAvisada = meta; save();
      openModal('Meta cumprida! 🎉', `<div class="meta-sucesso"><div class="meta-sucesso-ic">🏆</div>
        <h3>Parabéns, você bateu sua meta!</h3>
        <p>Seu patrimônio em posições chegou a <b>${brl(tot)}</b> e passou a meta de <b>${brl(meta, 0)}</b>.</p>
        <p class="muted">Que tal definir a próxima meta?</p>
        <div class="row" style="justify-content:center;gap:8px;margin-top:14px"><button class="btn" data-close>Fechar</button><button class="btn lime" data-act="metaEdit">Definir nova meta</button></div></div>`);
    }
  }
  // máscara de dinheiro: a pessoa digita só números e os pontos e a vírgula entram sozinhos (centavos à direita)
  document.addEventListener('input', e => {
    const i = e.target.closest?.('[data-money]'); if (!i) return;
    const dig = i.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 13);
    i.value = dig ? nf(2).format(+dig / 100) : '';
    i.setSelectionRange(i.value.length, i.value.length);
  });
  app.addEventListener('keydown', e => {
    const i = e.target.closest('[data-metaval]'); if (!i || e.key !== 'Enter') return;
    e.preventDefault(); i.blur();
  });
  app.addEventListener('change', e => {
    const i = e.target.closest('[data-metaval]'); if (!i) return;
    const v = parse('num', i.value); if (!(v > 0)) return toast('Digite um valor maior que zero.');
    state.config.metaPatrimonio = v; save(); refreshLive(); toast('Meta definida: ' + brl(v, 0)); checkMeta();
  });
  subs.alocacao = (el) => {
    const D = alocDados();
    const metaSum = sum(D.cl, x => x.meta);
    if (!D.pos.length) {
      el.innerHTML = `<section class="card aloc-vazio">
        <div class="aloc-vazio-ic">◔</div>
        <h2>Sua alocação aparece aqui</h2>
        <p>Assim que você adicionar ativos em <b>Posições</b>, esta tela mostra sozinha quanto você tem em cada classe (ações, FIIs/ETFs, exterior e cripto), o peso de cada uma e o resultado em tempo real.</p>
        <a class="btn lime" href="#patrimonio/swing">Adicionar minha primeira posição</a></section>`;
      return;
    }
    const L = (k, f) => { live[k] = f; return `<span data-live="${k}">${f()[0]}</span>`; };
    const A = () => alocDados();
    el.innerHTML = `
      <section class="grid g4">
        <div class="metric hero"><div class="k">Patrimônio em posições</div><div class="v">${L('al_tot', () => [brl(A().tot)])}</div><div class="h">${D.pos.length} ativo(s) · ao vivo</div></div>
        <div class="metric"><div class="k">Investido</div><div class="v">${L('al_inv', () => [brl(A().inv)])}</div><div class="h">soma das compras</div></div>
        <div class="metric"><div class="k">Resultado</div><div class="v">${L('al_res', () => { const d = A(); return [`<span class="${cls(d.tot - d.inv)}">${(d.tot - d.inv >= 0 ? '+' : '−') + brl(Math.abs(d.tot - d.inv))}</span>`]; })}</div><div class="h">${L('al_resp', () => { const d = A(); return [d.inv ? pct(d.tot / d.inv - 1) + ' sobre o investido' : '—']; })}</div></div>
        <div class="metric meta-card" data-live-box="meta">${L('al_meta', metaHtml)}</div>
      </section>

      <section class="grid split">
        <div class="card">
          <div class="card-h"><div><h2>Alocação por classe</h2><p>Montada automaticamente com as suas posições. Defina a meta % de cada classe para ver quanto falta ou sobra.</p></div><a class="btn sm" href="#patrimonio/swing">+ Posição</a></div>
          <div class="sheet-wrap"><table class="sheet">
            <thead><tr><th>Classe</th><th class="num">Ativos</th><th class="num">Valor atual</th><th class="num">% carteira</th><th class="num">Resultado</th><th class="num">Meta %</th><th class="num">Ajuste</th></tr></thead>
            <tbody>${D.cl.map((x, i) => `<tr class="${x.n ? '' : 'aloc-off'}">
              <td><i class="aloc-dot" style="background:${PAL[i]}"></i>${x.c}</td>
              <td class="num">${x.n || '—'}</td>
              <td class="num">${L('al_v' + i, () => [brl(A().cl[i].atual)])}</td>
              <td class="num">${L('al_p' + i, () => { const d = A(); return [pctp(d.tot ? d.cl[i].atual / d.tot : 0)]; })}</td>
              <td class="num">${L('al_r' + i, () => { const y = A().cl[i], r = y.atual - y.inv; return [y.n ? `<span class="${cls(r)}">${y.inv ? pct(y.atual / y.inv - 1) : '—'}</span>` : '']; })}</td>
              <td class="num"><input class="cell" type="number" step="any" data-meta="${x.c}" value="${x.meta ? +(x.meta * 100).toFixed(2) : ''}" placeholder="—" style="width:64px;text-align:right"></td>
              <td class="num">${L('al_a' + i, () => { const d = A(), y = d.cl[i]; if (!y.meta) return ['']; const diff = y.meta * d.tot - y.atual; return [`<span class="${cls(diff)}">${(diff >= 0 ? '+' : '−') + brl(Math.abs(diff), 0)}</span>`]; })}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td colspan="2">Total</td><td class="num">${L('al_t2', () => [brl(A().tot)])}</td><td class="num">100%</td><td></td><td class="num ${metaSum && Math.abs(metaSum - 1) > .001 ? 'warn' : ''}">${metaSum ? pctp(metaSum, 0) : ''}</td><td></td></tr></tfoot>
          </table></div>
          ${metaSum && Math.abs(metaSum - 1) > .001 ? `<p class="warn" style="font-size:12px;margin:10px 0 0">As metas somam ${pctp(metaSum, 0)}; o ideal é 100%.</p>` : ''}
        </div>
        <aside class="card"><div class="card-h"><div><h2>Composição</h2><p>Peso de cada classe hoje, ao vivo.</p></div></div>${L('al_pie', () => {
          const d = A(), ok = d.cl.map((x, i) => ({ ...x, cor: PAL[i] })).filter(x => x.atual > 0);
          let acc = 0; const stops = ok.map(x => { const a0 = acc; acc += d.tot ? x.atual / d.tot * 100 : 0; return `${x.cor} ${a0}% ${acc}%`; }).join(', ');
          return [`<div class="donut" style="background:conic-gradient(${stops || 'var(--s3) 0 100%'})"><div><b>${brl(d.tot, 0)}</b><span>total</span></div></div>
            <ul class="donut-leg">${ok.map(x => `<li><i style="background:${x.cor}"></i><span>${x.c}</span><b>${pctp(d.tot ? x.atual / d.tot : 0, 1)}</b><em>${brl(x.atual, 0)}</em></li>`).join('')}</ul>`];
        })}</aside>
      </section>

      <section class="card">
        <div class="card-h"><div><h2>Ativos na carteira</h2><p>Resumo das suas posições abertas. Para comprar mais, vender ou excluir, use a aba Posições.</p></div></div>
        <div class="sheet-wrap"><table class="sheet">
          <thead><tr><th>Ativo</th><th>Classe</th><th class="num">Qtd</th><th class="num">Investido</th><th class="num">Valor atual</th><th class="num">Resultado</th><th class="num">% carteira</th></tr></thead>
          <tbody>${D.pos.map((x, i) => `<tr><td class="mono"><b>${esc(x.ativo)}</b></td><td class="muted">${x.classe}</td><td class="num">${num(x.qtd, x.qtd % 1 ? 6 : 0)}</td><td class="num">${brl(x.investido)}</td>
            <td class="num">${L('ap_v' + i, () => { const y = A().pos[i]; return [y ? brl(y.atual) : '']; })}</td>
            <td class="num">${L('ap_r' + i, () => { const y = A().pos[i]; return [y ? `<span class="${cls(y.resultado)}">${(y.resultado >= 0 ? '+' : '−') + brl(Math.abs(y.resultado))} · ${y.investido ? pct(y.atual / y.investido - 1) : '—'}</span>` : '']; })}</td>
            <td class="num">${L('ap_p' + i, () => { const d = A(), y = d.pos[i]; return [y && d.tot ? pctp(y.atual / d.tot) : '']; })}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    setTimeout(checkMeta, 1500);
  };
  app.addEventListener('change', e => {
    const m = e.target.closest('[data-meta]'); if (!m) return;
    state.metasClasse ||= {};
    const v = parseFloat(String(m.value).replace(',', '.'));
    state.metasClasse[m.dataset.meta] = isFinite(v) ? v / 100 : 0; save();
    const y = scrollY; render(); scrollTo(0, y);
  });

  subs.swing = (el) => Swing.mount(el);

  subs.performance = (el) => {
    const Y = yearStats(), ms = Y.ms;
    const q = i => ms.slice(i * 3, i * 3 + 3);
    const youQ = [0, 1, 2, 3].map(i => q(i).some(m => m.diasOp) ? sum(q(i), m => m.pct) : null);
    const youT = sum(youQ);
    const rows = [...state.benchmarks.map(b => ({ b, tot: sum([b.q1, b.q2, b.q3, b.q4]) })), { you: true, tot: youT }].sort((a, b) => b.tot - a.tot);
    const reserv = cfg().tradeReserv;
    let acc = 0, accC = 0;
    const accY = ms.map(m => (acc += m.pct || 0, m.m <= (Y.lastMonth || 12) ? acc : null));
    const accCdi = ms.map(m => (accC += m.mm.cdi, m.m <= (Y.lastMonth || 12) ? accC : null));
    const ipca = state.indices.find(i => i.nome === 'IPCA'), ipcaT = ipca ? sum([ipca.q1, ipca.q2, ipca.q3, ipca.q4]) : 0;
    const hist = [...state.historicoAnual].sort((a, b) => a.ano - b.ano);
    const pnlBRL = Y.pnl * usd();
    live.y26 = () => [brl(Y.pnl * usd())];
    el.innerHTML = `
      <section class="grid g4">
        <div class="metric hero"><div class="k">Performance anual</div><div class="v ${cls(Y.pct)}">${pct(Y.pct)}</div><div class="h">${money(Y.pnl)} · <span data-live="y26"></span></div></div>
        <div class="metric"><div class="k">CDI no ano</div><div class="v">${pct(Y.cdi)}</div><div class="h">Você ${Y.pct >= Y.cdi ? 'está acima' : 'está abaixo'} do CDI em <b class="${cls(Y.pct - Y.cdi)}">${pct(Y.pct - Y.cdi)}</b></div></div>
        <div class="metric"><div class="k">IPCA no ano</div><div class="v">${pct(ipcaT)}</div><div class="h">Ganho real: <b class="${cls(Y.pct - ipcaT)}">${pct(Y.pct - ipcaT)}</b></div></div>
        <div class="metric"><div class="k">Posição no ranking</div><div class="v">${rows.findIndex(r => r.you) + 1}º <span class="dim" style="font-size:16px">de ${rows.length}</span></div><div class="h">entre os gestores acompanhados</div></div>
      </section>

      <section class="grid g2">
        <div class="card">
          <div class="card-h"><div><h2>Trading performance ${cfg().ano}</h2><p>Puxado automaticamente do Day Trade. "Acumulada" soma os meses, como na coluna AU da planilha.</p></div></div>
          <div class="sheet-wrap"><table class="sheet">
            <thead><tr><th>Mês</th><th class="num">Performance %</th><th class="num">Resultado</th><th class="num">Acumulada</th></tr></thead>
            <tbody>${ms.map((m, i) => `<tr><td>${MESES[m.m - 1]}</td><td class="num ${cls(m.pct)}">${m.diasOp ? pct(m.pct) : ''}</td><td class="num ${cls(m.pnl)}">${m.diasOp ? money(m.pnl) : ''}</td><td class="num ${cls(accY[i])}">${accY[i] != null && m.m <= Y.lastMonth ? pct(accY[i]) : ''}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td>Performance anual</td><td class="num ${cls(Y.pct)}">${pct(Y.pct)}</td><td class="num ${cls(Y.pnl)}">${money(Y.pnl)}</td><td></td></tr></tfoot>
          </table></div>
          <div class="grid g4" style="margin-top:14px;gap:10px">${youQ.map((v, i) => `<div class="metric" style="padding:12px 14px"><div class="k">${i + 1}º tri</div><div class="v ${cls(v)}" style="font-size:20px;margin:6px 0 0">${pct(v)}</div></div>`).join('')}</div>
        </div>
        <div class="grid" style="align-content:start">
          <div class="card"><div class="card-h"><div><h2>Acumulado contra o CDI</h2><p>Sua curva (verde) contra o CDI acumulado (roxo).</p></div></div><div class="chart lg"><canvas id="cAcc"></canvas></div></div>
          <div class="card">
            <div class="card-h"><div><h2>Trade Reserv</h2><p>Limites de risco calculados sobre a reserva para trade.</p></div></div>
            <div class="kv">
              <div class="kv-row"><div class="l">Trade Reserv</div>${cellIn('config||tradeReserv|num', reserv, { cls: '' })}</div>
              <div class="kv-row"><div class="l">Stop diário · ${cellIn('config||stopDiarioPct|pct', cfg().stopDiarioPct, { cls: '', style: 'width:60px;text-align:left' })}</div><div class="r">${brl(reserv * cfg().stopDiarioPct)}</div></div>
              <div class="kv-row"><div class="l">Stop mensal · ${cellIn('config||stopMensalPct|pct', cfg().stopMensalPct, { cls: '', style: 'width:60px;text-align:left' })}</div><div class="r">${brl(reserv * cfg().stopMensalPct)}</div></div>
            </div>
          </div>
        </div>
      </section>

      <section class="grid split">
        <div class="card">
          <div class="card-h"><div><h2>Hedge funds × você</h2><p>Retorno de cada trimestre (%). Total = soma dos trimestres. Deixe em branco o que ainda não saiu.</p></div><button class="btn sm" data-act="addBench">+ Gestor</button></div>
          <div class="sheet-wrap"><table class="sheet">
            <thead><tr><th class="num">#</th><th>Gestor</th><th class="num">1º tri</th><th class="num">2º tri</th><th class="num">3º tri</th><th class="num">4º tri</th><th class="num">Total</th><th>Patrimônio</th><th></th></tr></thead>
            <tbody>${rows.map((r, i) => r.you
              ? `<tr style="background:rgba(200,255,61,.06)"><td class="num lime">${i + 1}</td><td><b class="lime">Você</b></td>${youQ.map(v => `<td class="num ${cls(v)}">${pct(v)}</td>`).join('')}<td class="num ${cls(youT)}"><b>${pct(youT)}</b></td><td class="mono">${brl(patTotal(), 0)}</td><td></td></tr>`
              : `<tr><td class="num dim">${i + 1}</td><td>${cellIn(`benchmarks|${r.b.id}|nome|text`, r.b.nome, { style: 'min-width:120px' })}</td>${['q1', 'q2', 'q3', 'q4'].map(k => `<td class="num">${cellIn(`benchmarks|${r.b.id}|${k}|pct`, r.b[k], { style: 'width:70px' })}</td>`).join('')}<td class="num ${cls(r.tot)}">${pct(r.tot)}</td><td>${cellIn(`benchmarks|${r.b.id}|patrimonio|text`, r.b.patrimonio, { style: 'width:120px' })}</td><td><button class="x" data-del="benchmarks|${r.b.id}">✕</button></td></tr>`).join('')}</tbody>
          </table></div>
          <div class="sheet-wrap" style="margin-top:14px"><table class="sheet">
            <thead><tr><th>Índice</th><th class="num">1º tri</th><th class="num">2º tri</th><th class="num">3º tri</th><th class="num">4º tri</th><th class="num">Total</th></tr></thead>
            <tbody>${state.indices.map(x => `<tr><td>${esc(x.nome)}</td>${['q1', 'q2', 'q3', 'q4'].map(k => `<td class="num">${cellIn(`indices|${x.id}|${k}|pct`, x[k], { style: 'width:70px' })}</td>`).join('')}<td class="num ${cls(sum([x.q1, x.q2, x.q3, x.q4]))}">${pct(sum([x.q1, x.q2, x.q3, x.q4]))}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>
        <aside class="card sticky"><div class="card-h"><div><h2>Ranking</h2><p>Total do ano por gestor.</p></div></div><div class="chart" style="height:${Math.max(280, rows.length * 26)}px"><canvas id="cRank"></canvas></div></aside>
      </section>

      <section class="grid g2">
        <div class="card">
          <div class="card-h"><div><h2>Preço da faculdade</h2><p>O custo do aprendizado no trading, ano a ano, em reais. ${cfg().ano} segue aberto e é convertido pelo dólar de agora.</p></div></div>
          <div class="sheet-wrap"><table class="sheet">
            <thead><tr><th>Ano</th><th class="num">Resultado</th><th class="num">Por mês</th><th>Situação</th><th></th></tr></thead>
            <tbody>${hist.map((h, i) => `<tr><td>${h.ano}</td><td class="num ${cls(h.resultado)}">${cellIn(`historicoAnual|${h.ano}|resultado|num`, h.resultado, { style: 'width:110px;color:inherit' })}</td><td class="num ${cls(h.resultado)}">${brl(h.resultado / 12)}</td><td><span class="tag">fechado</span></td><td class="dim">${i + 1}º ano</td></tr>`).join('')}
              <tr><td>${cfg().ano}</td><td class="num ${cls(pnlBRL)}" data-live="y26"></td><td class="num ${cls(pnlBRL)}">${brl(pnlBRL / 12)}</td><td><span class="tag lime">aberto</span></td><td class="dim">${hist.length + 1}º ano</td></tr></tbody>
            <tfoot><tr><td>Total</td><td class="num ${cls(sum(hist, h => h.resultado) + pnlBRL)}">${brl(sum(hist, h => h.resultado) + pnlBRL)}</td><td colspan="3"></td></tr></tfoot>
          </table></div>
        </div>
        <div class="card"><div class="card-h"><div><h2>Evolução anual</h2><p>A perda vem diminuindo a cada ano.</p></div></div><div class="chart lg"><canvas id="cHist"></canvas></div></div>
      </section>`;

    chart('cAcc', {
      type: 'line', data: { labels: MES3, datasets: [
        { label: 'Você', data: accY, borderColor: C.lime, backgroundColor: c => grad(c, C.lime), fill: true, borderWidth: 2, pointRadius: 2, tension: .3 },
        { label: 'CDI', data: accCdi, borderColor: C.violet, borderDash: [5, 4], borderWidth: 2, pointRadius: 0, tension: .3 }
      ] },
      options: { plugins: { tooltip: { callbacks: { label: i => `${i.dataset.label}: ${pct(i.parsed.y)}` } } }, scales: { x: noX, y: axPct } }
    });
    chart('cRank', {
      type: 'bar', data: { labels: rows.map(r => r.you ? 'Você' : r.b.nome), datasets: [{ data: rows.map(r => r.tot), backgroundColor: rows.map(r => r.you ? C.lime : r.tot >= 0 ? 'rgba(139,123,255,.75)' : 'rgba(255,93,120,.75)'), borderRadius: 5, maxBarThickness: 16 }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: i => pct(i.parsed.x) } } }, scales: { x: axPct, y: { grid: { display: false } } } }
    });
    chart('cHist', {
      type: 'bar', data: { labels: [...hist.map(h => h.ano), cfg().ano], datasets: [{ data: [...hist.map(h => h.resultado), pnlBRL], backgroundColor: [...hist.map(h => h.resultado >= 0 ? C.up : 'rgba(255,93,120,.8)'), C.lime], borderRadius: 8, maxBarThickness: 46 }] },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: i => brl(i.parsed.y) } } }, scales: { x: noX, y: { grid: { color: C.line }, ticks: { callback: v => brl(v, 0) } } } }
    });
  };

  subs.calculadoras = (el) => {
    el.innerHTML = `
      <section class="grid g2">${state.divisoes.map(d => {
        const tp = sum(d.partes, p => p.pct);
        return `<div class="card">
          <div class="card-h"><div><h2>${esc(d.titulo)}</h2><p>Digite o valor e a divisão: o aporte de cada conta sai na hora.</p></div></div>
          <label class="f">Valor (R$)${cellIn(`divisoes|${d.id}|valor|num`, d.valor, { cls: '', ph: 'Ex.: 5000' })}</label>
          <div class="sheet-wrap" style="margin-top:14px"><table class="sheet">
            <thead><tr><th>Destino</th><th class="num">Divisão</th><th class="num">Aporte</th><th></th></tr></thead>
            <tbody>${d.partes.map((p, i) => `<tr><td>${cellIn(`divparts|${d.id}:${i}|nome|text`, p.nome, { ph: 'Ex.: Reserva' })}</td><td class="num">${cellIn(`divparts|${d.id}:${i}|pct|pct`, p.pct, { style: 'width:60px', ph: '%' })}</td><td class="num lime">${brl((d.valor || 0) * (p.pct || 0))}</td><td><button class="x" data-act="delParte" data-id="${d.id}" data-i="${i}" aria-label="Remover">✕</button></td></tr>`).join('') || `<tr><td colspan="4" class="sw-vazio">Nenhum destino ainda. Clique em <b>+ Destino</b> e informe para onde vai cada parte (ex.: Reserva 50%).</td></tr>`}</tbody>
            <tfoot><tr><td>Total</td><td class="num ${d.partes.length && Math.abs(tp - 1) > .001 ? 'warn' : ''}">${pctp(tp, 0)}</td><td class="num">${brl((d.valor || 0) * tp)}</td><td></td></tr></tfoot>
          </table></div>
          <div class="row" style="margin-top:10px"><button class="btn sm" data-act="addParte" data-id="${d.id}">+ Destino</button></div>
        </div>`;
      }).join('')}</section>
      <section class="grid g2">
        <div class="card">
          <div class="card-h"><div><h2>Contas</h2><p>Para que serve cada conta.</p></div><button class="btn sm" data-act="addConta">+ Conta</button></div>
          <div class="sheet-wrap"><table class="sheet"><thead><tr><th>Conta</th><th>Uso</th><th></th></tr></thead><tbody>
            ${state.contas.map(k => `<tr><td>${cellIn(`contas|${k.id}|nome|text`, k.nome, { ph: 'Ex.: Nubank' })}</td><td>${cellIn(`contas|${k.id}|uso|text`, k.uso, { style: 'min-width:240px', ph: 'Ex.: gastos pessoais' })}</td><td><button class="x" data-del="contas|${k.id}">✕</button></td></tr>`).join('') || '<tr><td colspan="3" class="sw-vazio">Nenhuma conta ainda. Clique em <b>+ Conta</b> para anotar para que serve cada uma.</td></tr>'}
          </tbody></table></div>
        </div>
        <div class="callout" style="align-self:start"><span>📅</span><div><b>Regra do mês</b><br>Todo dia 31 do mês, fazer a diversificação do patrimônio. Use a aba <a href="#patrimonio/alocacao" style="text-decoration:underline">Alocação</a> para ver quanto falta em cada classe.</div></div>
      </section>`;
  };

  // ---------- Configurações ----------
  function openConfig() {
    const c = cfg(), f = (k, l, v, t = 'text') => `<label class="f">${l}<input data-cfg="${k}" data-t="${t}" type="${t === 'num' || t === 'pct' ? 'number' : t}" step="any" value="${esc(t === 'pct' ? +(v * 100).toFixed(4) : v)}"></label>`;
    openModal('Configurações', `
      <div class="form">
        ${f('ano', 'Ano', c.ano, 'num')}<label class="f">Moeda do day trade<select data-cfg="moeda" data-t="text"><option value="R$ " ${c.moeda.trim() === 'R$' ? 'selected' : ''}>Real (R$)</option><option value="$" ${c.moeda.trim() !== 'R$' ? 'selected' : ''}>Dólar ($)</option></select></label>
        ${f('metaPatrimonio', 'Meta de patrimônio (R$)', c.metaPatrimonio, 'num')}${f('metaData', 'Data da meta', c.metaData, 'date')}
        ${f('selic', 'Taxa de juros (% a.a.)', c.selic, 'pct')}${f('dolarManual', 'Dólar sem conexão (R$)', c.dolarManual, 'num')}
        ${f('ouroManual', 'Ouro por grama sem conexão (R$)', c.ouroManual, 'num')}${f('brapiToken', 'Token brapi.dev (opcional)', c.brapiToken)}
        <label class="f full">Objetivo<input data-cfg="objetivo" data-t="text" value="${esc(c.objetivo)}"></label>
      </div>
      <div class="modal-actions"><button class="btn lime" data-act="saveCfg">Salvar</button></div>
      <div style="border-top:1px solid var(--line);margin-top:22px;padding-top:18px">
        <div class="card-h" style="margin-bottom:10px"><div><h2>Backup</h2><p>Os dados ficam salvos neste navegador. Exporte um backup de vez em quando.</p></div></div>
        <div class="row"><button class="btn" data-act="exportJson">Exportar backup</button><button class="btn" data-act="importJson">Importar backup</button><span class="spacer"></span><button class="btn danger" data-act="reset">Voltar aos dados da planilha</button></div>
        <input type="file" id="fileIn" accept=".json" hidden>
      </div>`);
    $('#fileIn').onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      try { const d = JSON.parse(await file.text()); if (d.version !== 2 || !d.dias) throw 0; state = d; save(); closeModal(); startMarket(); render(); toast('Backup importado'); }
      catch { toast('Arquivo inválido'); }
    };
  }

  // ---------- Ações ----------
  const dl = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); };
  const actions = {
    chart: a => openChart(a.dataset.sym),
    tkAdd: () => openTickerPicker(),
    tour: () => startTour(true),
    metaEdit: () => {
      if (!modal.hidden) closeModal();
      const c = cfg();
      openModal('Sua meta de patrimônio', `<div class="form">
        <label class="f">Valor da meta (R$)<input id="mVal" type="text" inputmode="numeric" data-money value="${c.metaPatrimonio > 0 ? num(c.metaPatrimonio) : ''}" placeholder="0,00" autocomplete="off"></label>
        <label class="f">Até quando (opcional)<input id="mData" type="date" value="${c.metaData || ''}"></label>
        <div class="row" style="justify-content:flex-end;gap:8px;margin-top:6px"><button class="btn" data-close>Cancelar</button><button class="btn lime" id="mSave">Salvar meta</button></div></div>`);
      $('#mVal').focus(); $('#mVal').select();
      $('#mSave').onclick = () => {
        const v = parse('num', $('#mVal').value); if (!(v > 0)) return toast('Digite um valor maior que zero.');
        state.config.metaPatrimonio = v; state.config.metaData = $('#mData').value || ''; save(); closeModal();
        const y = scrollY; render(); scrollTo(0, y); toast('Meta salva: ' + brl(v, 0)); checkMeta();
      };
    },
    mesFechar: a => { const mm = state.meses[a.dataset.m]; mm.fechado = true; mm.fechadoEm = todayISO(); save(); const y = scrollY; render(); scrollTo(0, y); toast(MESES[a.dataset.m - 1] + ' fechado. Para alterar, clique em Editar novamente.'); },
    mesEditar: a => { const mm = state.meses[a.dataset.m]; mm.fechado = false; delete mm.fechadoEm; save(); const y = scrollY; render(); scrollTo(0, y); toast(MESES[a.dataset.m - 1] + ' liberado para edição.'); },
    setCur: a => { if (state.config.moeda === a.dataset.cur) return; state.config.moeda = a.dataset.cur; save(); const y = scrollY; render(); scrollTo(0, y); },
    capLock: a => {
      const mm = state.meses[a.dataset.m], inp = $('.ctl-cap input');
      if (inp) { const v = parse('num', inp.value); if (v > 0) mm.capital = v; }
      if (!(mm.capital > 0)) return toast('Digite um capital maior que zero.');
      mm.capLock = true; save(); const y = scrollY; render(); scrollTo(0, y);
      toast('Capital de risco do mês definido: ' + money(mm.capital));
    },
    capUnlock: a => {
      const mm = state.meses[a.dataset.m];
      openModal('Mudar capital de risco', `
        <p style="margin:0 0 6px;font-size:17px;font-weight:600">Você deseja realmente mudar o seu capital de risco?</p>
        <p class="muted" style="margin:0 0 20px;line-height:1.5">O capital deste mês está travado em ${money(mm.capital)}. Ele é a base do % de cada dia e do valor do stop.</p>
        <div class="row" style="justify-content:flex-end;gap:8px">
          <button class="btn" data-close>Não, manter</button>
          <button class="btn danger" id="capYes">Sim, quero mudar</button>
        </div>`);
      $('#capYes').onclick = () => {
        mm.capLock = false; save(); closeModal();
        const y = scrollY; render(); scrollTo(0, y);
        toast('Capital liberado: altere o valor e clique em Definir.');
      };
    },
    stopLock: a => {
      const mm = state.meses[a.dataset.m], r = $('[data-stop]');
      if (r) mm.stopPct = (+r.value) / 100;
      mm.stopLock = true; save(); const y = scrollY; render(); scrollTo(0, y);
      toast('Stop diário definido em ' + pctp(mm.stopPct, 1) + ' (' + money(mm.capital * mm.stopPct) + ')');
    },
    stopUnlock: a => {
      const m = a.dataset.m, mm = state.meses[m];
      openModal('Mudar stop diário', `
        <p style="margin:0 0 6px;font-size:17px;font-weight:600">Você deseja realmente mudar o seu stop diário?</p>
        <p class="muted" style="margin:0 0 20px;line-height:1.5">Seu stop atual é ${pctp(mm.stopPct, 1)} do capital (${money(mm.capital * mm.stopPct)} por dia). Mudar o stop no meio do caminho costuma ser decisão de emoção, não de plano.</p>
        <div class="row" style="justify-content:flex-end;gap:8px">
          <button class="btn" data-close>Não, manter</button>
          <button class="btn danger" id="stopYes">Sim, quero mudar</button>
        </div>`);
      $('#stopYes').onclick = () => {
        mm.stopLock = false; save(); closeModal();
        const y = scrollY; render(); scrollTo(0, y);
        toast('Stop liberado: arraste a barra e clique em Definir.');
      };
    },
    tkDel: a => { state.topbar.splice(+a.dataset.i, 1); save(); Quotes.assinar('topbar', state.topbar); renderTickers(); },
    month: a => { location.hash = '#daytrade/' + a.dataset.m; },
    today: () => {
      const t = todayISO(), [y, m] = t.split('-');
      if (+y !== +cfg().ano) return toast(`O ano configurado é ${cfg().ano}`);
      if (state.meses[+m]?.fechado) { if (route.sec !== 'daytrade' || +route.sub !== +m) location.hash = '#daytrade/' + (+m); return toast('Este mês está fechado. Clique em Editar novamente no fim da planilha.'); }
      if (route.sec !== 'daytrade' || +route.sub !== +m) { location.hash = '#daytrade/' + (+m); setTimeout(() => $(`[data-k="dias|${t}|expr|text"]`)?.focus(), 80); }
      else $(`[data-k="dias|${t}|expr|text"]`)?.focus();
    },
    addPat: () => { state.patrimonio.push({ id: uid(), nome: 'Nova classe', valor: 0, meta: 0, link: '', qtd: 0 }); save(); render(); },
    addCompra: () => { state.compras.push({ id: uid(), data: todayISO(), item: '', preco: 0 }); save(); render(); },
    addBench: () => { state.benchmarks.push({ id: uid(), nome: 'Novo gestor', q1: null, q2: null, q3: null, q4: null, patrimonio: '' }); save(); render(); },
    addConta: () => { state.contas.push({ id: uid(), nome: '', uso: '' }); save(); render(); },
    addParte: a => { state.divisoes.find(d => d.id === a.dataset.id).partes.push({ nome: '', pct: null }); save(); render(); },
    delParte: a => { state.divisoes.find(d => d.id === a.dataset.id).partes.splice(+a.dataset.i, 1); save(); render(); },
    saveCfg: () => {
      $$('[data-cfg]').forEach(i => { const t = i.dataset.t; state.config[i.dataset.cfg] = t === 'num' ? parseFloat(i.value) || 0 : t === 'pct' ? (parseFloat(i.value) || 0) / 100 : i.value; });
      save(); closeModal(); startMarket(); render(); toast('Configurações salvas');
    },
    exportJson: () => dl(`trade-${cfg().ano}-backup-${todayISO()}.json`, JSON.stringify(state, null, 2)),
    importJson: () => $('#fileIn').click(),
    reset: () => { if (!confirm('Apagar todas as edições e voltar aos dados originais da planilha?')) return; state = clone(window.SEED); save(); closeModal(); startMarket(); render(); toast('Dados restaurados'); }
  };

  // ---------- Render ----------
  function moveSeg() {
    const on = $(`#seg a[data-sec="${route.sec}"]`), pill = $('.seg-pill');
    $$('#seg a').forEach(a => a.classList.toggle('on', a === on));
    if (on) { pill.style.left = on.offsetLeft + 'px'; pill.style.width = on.offsetWidth + 'px'; }
  }
  function render() {
    kill(); Swing.unmount(); Object.keys(live).forEach(k => delete live[k]);
    const apple = true;
    document.body.classList.toggle('apple', apple);
    document.querySelector('meta[name="theme-color"]').content = apple ? '#f5f5f7' : '#08090d';
    if (window.Chart) {
      Chart.defaults.color = apple ? '#6e6e73' : C.muted;
      Chart.defaults.borderColor = apple ? 'rgba(0,0,0,.06)' : C.line;
    }
    Object.assign(C, apple ? APPLE : DARK);
    pages[route.sec]();
    moveSeg(); refreshLive();
  }
  $('#seg').addEventListener('click', e => { const a = e.target.closest('a[data-sec]'); if (a) location.hash = '#' + a.dataset.sec; });
  $('#cfgBtn').onclick = openConfig;
  window.addEventListener('hashchange', () => { parseHash(); render(); scrollTo(0, 0); startTour(false); });
  window.addEventListener('resize', moveSeg);
  // telas com valores ao vivo dentro das tabelas são redesenhadas a cada 60 s (sem interromper edição)
  setInterval(() => { if (route.sec === 'patrimonio' && route.sub !== 'swing' && !document.activeElement?.dataset?.k && modal.hidden) { const y = scrollY; render(); scrollTo(0, y); } }, 60000);

  Swing.init({ state: () => state, save, toast, openChart, openModal, closeModal });

  // ---------- Boas-vindas: moeda antes de configurar, depois o tour de cada seção ----------
  const card = t => () => [...document.querySelectorAll('#app .card h2')].find(h => h.textContent.trim().startsWith(t))?.closest('.card, aside');
  const TOURS = {
    daytrade: [
      { el: '#seg', title: 'Duas áreas', text: '<b>Day Trade</b> é o controle das suas operações do dia. <b>Patrimônio</b> é a sua carteira de investimentos. Troque por aqui.' },
      { el: '.ctl-cap', title: 'Capital de risco', text: 'Digite o valor da sua banca do mês, escolha <b>R$ ou $</b> e clique em <b>Definir capital de risco</b> para travar. Ele é a base do % de cada dia e do valor do stop. Para mudar, use <b>Mudar capital de risco</b> e confirme.' },
      { el: '.ctl-stop', title: 'Defina seu stop diário', text: 'Arraste a barra de 0,5% a 5% para escolher quanto do capital você aceita perder por dia (a cor mostra o risco) e clique em <b>Definir stop diário</b> para travar. Para mudar depois, use <b>Mudar stop diário</b> e confirme.' },
      { el: '.ctl-calc', title: 'Valor do stop', text: 'Calculado sozinho (capital × stop diário). É a perda máxima do dia: passou disso, pare de operar.' },
      { el: '.ctl-out', title: 'Resultado do mês', text: 'PNL, % sobre o capital, quantos dias passaram do stop e sua assertividade. Tudo se atualiza a cada lançamento.' },
      { el: '#app .tabs', title: 'Meses', text: 'Cada aba é um mês, como os blocos da planilha. O % do mês aparece na própria aba.' },
      { el: card('Diário de'), title: 'Diário de operações', text: 'Lance o resultado de cada dia na coluna <b>Resultado</b> (ex.: 120 ou -45). Enter desce para o dia seguinte. A linha fica vermelha se a perda passar do stop.' },
      { el: () => document.querySelector('#app aside.sticky'), title: 'Comparação no mês', text: 'Seu % do mês ao lado do S&P 500, do Ibovespa e do Bitcoin no mesmo período, além do gráfico do mês e da calculadora de %.' },
      { el: card('Fechamento anual'), title: 'Fechamento anual', text: 'O resumo dos 12 meses. Clique em um mês para abri-lo.' },
      { el: '#tickers', title: 'Cotações no topo', text: 'Acompanhe ativos em tempo real. Use <b>Adicionar ativo</b> para escolher o que ver aqui e clique em um ativo para abrir o gráfico.' },
      { el: '[data-tour-btn]', title: 'Quando quiser', text: 'Clique em <b>Ver tour</b> para rever esta explicação. A engrenagem no topo guarda moeda, metas e backup.' }
    ],
      alocacao: [
      { el: '#sub .grid.g4', title: 'Resumo do patrimônio', text: 'Quanto suas posições valem agora, quanto você investiu, o resultado e o progresso da sua meta.' },
      { el: card('Alocação por classe'), title: 'Alocação automática', text: 'Montada sozinha com os ativos da aba <b>Posições</b>: ações, FIIs/ETFs, exterior e cripto. Defina a meta % de cada classe e veja na coluna Ajuste quanto falta ou sobra.' },
      { el: card('Composição'), title: 'Composição', text: 'O peso de cada classe na carteira, atualizado em tempo real.' },
      { el: card('Ativos na carteira'), title: 'Ativos na carteira', text: 'Cada posição aberta com valor atual, resultado e peso. Para comprar, vender ou excluir, use a aba Posições.' },
      { el: () => document.querySelector('.aloc-vazio'), title: 'Comece por Posições', text: 'A alocação é montada a partir dos ativos que você adiciona em <b>Posições</b>.' }
    ],
    swing: [
      { el: '#sw-sec-nova', title: 'Adicione um ativo', text: 'Digite o código ou o nome (PETR4, Apple, BTC). A cotação de agora aparece ao lado: toque nela para usar como preço de compra. Informe a quantidade e adicione.' },
      { el: '#sw-resumo', title: 'Resumo da carteira', text: 'Quanto você investiu, quanto vale agora e o resultado em R$ e em %.' },
      { el: () => document.querySelector('#sw-abertas')?.closest('.card'), title: 'Posições abertas', text: 'A cotação pisca quando muda. Cripto em tempo real; ações da B3 e dos EUA a cada 20 s. Use <b>Encerrar</b> para registrar a venda.' },
      { el: card('Resultado geral'), title: 'Resultado geral', text: 'Realizado e em aberto, taxa de acerto, ganho e perda médios, melhor e pior trade.' },
      { el: card('Histórico de posições'), title: 'Histórico', text: 'Todas as compras e vendas, da mais recente para a mais antiga.' }
    ],
    performance: [
      { el: '#sub .grid.g4', title: 'Sua performance', text: 'Resultado do ano comparado ao CDI e à inflação, e sua posição no ranking de gestores.' },
      { el: card('Trading performance'), title: 'Mês a mês', text: 'Vem automaticamente do Day Trade: % de cada mês, resultado e acumulado, mais os quatro trimestres.' },
      { el: card('Hedge funds'), title: 'Você contra os grandes', text: 'Compare seus trimestres com os maiores gestores do mundo e com os índices. Os valores dos gestores são editáveis.' },
      { el: card('Trade Reserv'), title: 'Trade Reserv', text: 'Informe sua reserva para trade e veja os limites de stop diário e mensal sobre ela.' },
      { el: card('Preço da faculdade'), title: 'Preço da faculdade', text: 'Quanto o aprendizado custou (ou rendeu) a cada ano. Preencha os anos anteriores.' }
    ],
    calculadoras: [
      { el: () => document.querySelector('#sub .card'), title: 'Divisão do dinheiro', text: 'Digite o valor (salário ou lucro) e a divisão em %: o app mostra quanto vai para cada conta.' },
      { el: card('Contas'), title: 'Contas', text: 'Anote para que serve cada conta e mantenha o dinheiro organizado.' }
    ]
  };
  const tourKey = () => route.sec === 'daytrade' ? 'daytrade' : (route.sub && TOURS[route.sub] ? route.sub : 'alocacao');
  function startTour(force) {
    const k = tourKey();
    state.tours ||= {};
    if (!force && (state.tours[k] || !state.onboarded)) return;
    setTimeout(() => Tour.start(TOURS[k], () => { state.tours[k] = true; save(); }), force ? 0 : 500);
  }
  function askCurrency() {
    openModal('Bem-vindo ao trade/26', `
      <p class="muted" style="margin:0 0 18px;line-height:1.55">Antes de começar: em qual moeda você opera no day trade? Ela aparece nos resultados, no stop e no capital. Dá para trocar depois na engrenagem.</p>
      <div class="cur-pick">
        <button class="cur-opt" data-cur="R$ "><b>R$</b><span>Real brasileiro</span><small>B3, mini-índice, mini-dólar</small></button>
        <button class="cur-opt" data-cur="$"><b>$</b><span>Dólar americano</span><small>Forex, cripto, mercado americano</small></button>
      </div>`);
    modal.dataset.lock = '1';
    $('.cur-pick').onclick = e => {
      const b = e.target.closest('[data-cur]'); if (!b) return;
      state.config.moeda = b.dataset.cur; state.onboarded = true; save();
      delete modal.dataset.lock; closeModal(); render(); toast('Moeda definida: ' + b.dataset.cur.trim());
      startTour(false);
    };
  }
  parseHash();
  startMarket();
  render();
  document.fonts?.ready.then(moveSeg);
  if (!state.onboarded) askCurrency(); else startTour(false);
})();
