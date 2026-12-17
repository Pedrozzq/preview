// Dados de mercado em tempo real (fontes públicas, sem chave):
//  - Binance WebSocket (cripto e PAXG, que acompanha o ouro 1:1 por onça troy)
//  - AwesomeAPI (câmbio USD/BRL, EUR/BRL…), consultada a cada 30 s
window.Market = (() => {
  const OZ_GRAMS = 31.1035;
  const prices = {};          // chave -> { price, change, open, ts }
  const listeners = new Set();
  let ws = null, wsSymbols = [], awesomeTimer = null, awesomeSymbols = [], status = 'connecting';
  let reconnectDelay = 2000;

  const emit = (key) => listeners.forEach(fn => { try { fn(key, prices[key]); } catch (e) { console.error(e); } });
  const setStatus = (s) => { status = s; emit('__status'); };

  function connectBinance(symbols) {
    wsSymbols = [...new Set(symbols.map(s => s.toUpperCase()))];
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    if (!wsSymbols.length) return;
    const streams = wsSymbols.map(s => s.toLowerCase() + '@miniTicker').join('/');
    ws = new WebSocket('wss://data-stream.binance.vision/stream?streams=' + streams);
    ws.onopen = () => { reconnectDelay = 2000; setStatus('on'); };
    ws.onmessage = (ev) => {
      const d = JSON.parse(ev.data).data; if (!d) return;
      const price = +d.c, open = +d.o;
      prices[d.s] = { price, open, change: open ? (price - open) / open : 0, ts: Date.now() };
      emit(d.s);
    };
    ws.onclose = () => {
      setStatus('off');
      setTimeout(() => connectBinance(wsSymbols), reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000);
    };
    ws.onerror = () => ws && ws.close();
  }

  async function pollAwesome() {
    const list = [...new Set(['USD-BRL', ...awesomeSymbols])];
    try {
      const r = await fetch('https://economia.awesomeapi.com.br/json/last/' + list.join(','));
      const j = await r.json();
      Object.values(j).forEach(q => {
        const key = q.code + '-' + q.codein;
        prices[key] = { price: +q.bid, open: +q.bid / (1 + (+q.pctChange) / 100), change: (+q.pctChange) / 100, ts: Date.now() };
        emit(key);
      });
    } catch (e) { console.warn('AwesomeAPI', e); }
  }

  function start(watchlist) {
    const bin = watchlist.filter(w => w.fonte === 'binance').map(w => w.simbolo);
    if (!bin.includes('PAXGUSDT')) bin.push('PAXGUSDT');
    if (!bin.includes('BTCUSDT')) bin.push('BTCUSDT');
    const same = bin.length === wsSymbols.length && bin.every(s => wsSymbols.includes(s.toUpperCase()));
    if (!same) connectBinance(bin);
    awesomeSymbols = watchlist.filter(w => w.fonte === 'awesome').map(w => w.simbolo.toUpperCase());
    clearInterval(awesomeTimer);
    pollAwesome();
    awesomeTimer = setInterval(pollAwesome, 30000);
  }

  // Histórico curto para sparklines
  const histCache = {};
  async function history(item) {
    const k = item.fonte + ':' + item.simbolo;
    if (histCache[k] && Date.now() - histCache[k].ts < 5 * 60e3) return histCache[k].data;
    let data = [];
    try {
      if (item.fonte === 'binance') {
        const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${item.simbolo}&interval=1h&limit=48`);
        data = (await r.json()).map(c => +c[4]);
      } else if (item.fonte === 'awesome') {
        const r = await fetch(`https://economia.awesomeapi.com.br/json/daily/${item.simbolo}/30`);
        data = (await r.json()).map(c => +c.bid).reverse();
      }
    } catch (e) { console.warn('history', e); }
    histCache[k] = { ts: Date.now(), data };
    return data;
  }

  // Ações da B3 via brapi.dev (sem token funcionam PETR4, VALE3, MGLU3 e ITUB4; com token, qualquer ticker)
  let b3Timer = null;
  async function pollB3(tickers, token) {
    if (!tickers.length) return;
    for (const t of tickers) {           // plano gratuito: 1 ticker por requisição
      try {
        const r = await fetch(`https://brapi.dev/api/quote/${encodeURIComponent(t)}${token ? '?token=' + encodeURIComponent(token) : ''}`);
        if (!r.ok) continue;
        const q = (await r.json()).results?.[0]; if (!q) continue;
        prices['B3:' + q.symbol] = { price: +q.regularMarketPrice, change: (+q.regularMarketChangePercent || 0) / 100, ts: Date.now() };
        emit('B3:' + q.symbol);
      } catch (e) { console.warn('brapi', t, e); }
    }
  }
  function startB3(tickers, token) {
    clearInterval(b3Timer);
    const list = [...new Set(tickers.map(t => t.toUpperCase()).filter(Boolean))];
    pollB3(list, token);
    b3Timer = setInterval(() => pollB3(list, token), 60000);
  }

  const usdbrl = () => prices['USD-BRL']?.price || null;
  const goldOzUsd = () => prices['PAXGUSDT']?.price || null;
  const goldGramBrl = () => (usdbrl() && goldOzUsd()) ? goldOzUsd() * usdbrl() / OZ_GRAMS : null;

  return {
    start, startB3, history, prices, usdbrl, goldOzUsd, goldGramBrl,
    get status() { return status; },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
})();
