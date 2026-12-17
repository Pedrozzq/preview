/* Motor de cotações compartilhado (barra superior e swing trade), no mesmo modelo do meu-dashboard:
 *  - Cripto: Binance por WebSocket, em tempo real (par em reais, ex.: BTCBRL, ou em dólar, ex.: …USDT)
 *  - Ações e ETFs da B3 e dos EUA: /api/market-data (Yahoo) a cada 20 s; reserva: brapi.dev para a B3
 *    (a B3 pode ter até 15 min de atraso)
 */
window.Quotes = (() => {
  const SUGESTOES = [
    ['PETR4', 'Petrobras PN', 'B3'], ['PETR3', 'Petrobras ON', 'B3'], ['VALE3', 'Vale ON', 'B3'], ['ITUB4', 'Itaú Unibanco PN', 'B3'], ['BBDC4', 'Bradesco PN', 'B3'],
    ['BBAS3', 'Banco do Brasil ON', 'B3'], ['B3SA3', 'B3 ON', 'B3'], ['ABEV3', 'Ambev ON', 'B3'], ['WEGE3', 'WEG ON', 'B3'], ['ITSA4', 'Itaúsa PN', 'B3'],
    ['BPAC11', 'BTG Pactual Unit', 'B3'], ['SANB11', 'Santander Unit', 'B3'], ['RENT3', 'Localiza ON', 'B3'], ['SUZB3', 'Suzano ON', 'B3'], ['GGBR4', 'Gerdau PN', 'B3'],
    ['CSNA3', 'CSN ON', 'B3'], ['USIM5', 'Usiminas PNA', 'B3'], ['PRIO3', 'PRIO ON', 'B3'], ['ELET3', 'Eletrobras ON', 'B3'], ['ELET6', 'Eletrobras PNB', 'B3'],
    ['EQTL3', 'Equatorial ON', 'B3'], ['CMIG4', 'Cemig PN', 'B3'], ['TAEE11', 'Taesa Unit', 'B3'], ['EGIE3', 'Engie Brasil ON', 'B3'], ['SBSP3', 'Sabesp ON', 'B3'],
    ['CPLE6', 'Copel PNB', 'B3'], ['RADL3', 'Raia Drogasil ON', 'B3'], ['RDOR3', "Rede D'Or ON", 'B3'], ['HAPV3', 'Hapvida ON', 'B3'], ['LREN3', 'Lojas Renner ON', 'B3'],
    ['MGLU3', 'Magazine Luiza ON', 'B3'], ['VIVT3', 'Telefônica Vivo ON', 'B3'], ['TIMS3', 'TIM ON', 'B3'], ['JBSS3', 'JBS ON', 'B3'], ['BRFS3', 'BRF ON', 'B3'],
    ['BEEF3', 'Minerva ON', 'B3'], ['EMBR3', 'Embraer ON', 'B3'], ['AZUL4', 'Azul PN', 'B3'], ['CYRE3', 'Cyrela ON', 'B3'], ['MRVE3', 'MRV ON', 'B3'],
    ['CSAN3', 'Cosan ON', 'B3'], ['RAIZ4', 'Raízen PN', 'B3'], ['UGPA3', 'Ultrapar ON', 'B3'], ['VBBR3', 'Vibra Energia ON', 'B3'], ['KLBN11', 'Klabin Unit', 'B3'],
    ['TOTS3', 'Totvs ON', 'B3'], ['BBSE3', 'BB Seguridade ON', 'B3'], ['CXSE3', 'Caixa Seguridade ON', 'B3'], ['ASAI3', 'Assaí ON', 'B3'], ['GOAU4', 'Metalúrgica Gerdau PN', 'B3'],
    ['CMIN3', 'CSN Mineração ON', 'B3'], ['BOVA11', 'ETF Ibovespa', 'B3'], ['SMAL11', 'ETF Small Caps', 'B3'], ['IVVB11', 'ETF S&P 500', 'B3'], ['HASH11', 'ETF Cripto', 'B3'],
    ['GOLD11', 'ETF Ouro', 'B3'], ['DIVO11', 'ETF Dividendos', 'B3'], ['MXRF11', 'FII Maxi Renda', 'B3'], ['HGLG11', 'FII CSHG Logística', 'B3'], ['KNRI11', 'FII Kinea Renda', 'B3'],
    ['XPML11', 'FII XP Malls', 'B3'],
    ['AAPL', 'Apple', 'EUA'], ['MSFT', 'Microsoft', 'EUA'], ['NVDA', 'Nvidia', 'EUA'], ['AMZN', 'Amazon', 'EUA'], ['GOOGL', 'Alphabet (Google)', 'EUA'],
    ['META', 'Meta (Facebook)', 'EUA'], ['TSLA', 'Tesla', 'EUA'], ['AVGO', 'Broadcom', 'EUA'], ['AMD', 'AMD', 'EUA'], ['NFLX', 'Netflix', 'EUA'],
    ['INTC', 'Intel', 'EUA'], ['ORCL', 'Oracle', 'EUA'], ['CRM', 'Salesforce', 'EUA'], ['ADBE', 'Adobe', 'EUA'], ['PLTR', 'Palantir', 'EUA'],
    ['JPM', 'JPMorgan', 'EUA'], ['BAC', 'Bank of America', 'EUA'], ['V', 'Visa', 'EUA'], ['MA', 'Mastercard', 'EUA'], ['KO', 'Coca-Cola', 'EUA'],
    ['PEP', 'PepsiCo', 'EUA'], ['MCD', "McDonald's", 'EUA'], ['DIS', 'Disney', 'EUA'], ['NKE', 'Nike', 'EUA'], ['WMT', 'Walmart', 'EUA'],
    ['COST', 'Costco', 'EUA'], ['JNJ', 'Johnson & Johnson', 'EUA'], ['PFE', 'Pfizer', 'EUA'], ['LLY', 'Eli Lilly', 'EUA'], ['XOM', 'ExxonMobil', 'EUA'],
    ['CVX', 'Chevron', 'EUA'], ['BA', 'Boeing', 'EUA'], ['UBER', 'Uber', 'EUA'], ['COIN', 'Coinbase', 'EUA'], ['MSTR', 'MicroStrategy', 'EUA'],
    ['PBR', 'Petrobras ADR', 'EUA'], ['NU', 'Nubank', 'EUA'], ['MELI', 'Mercado Livre', 'EUA'], ['SPY', 'ETF S&P 500', 'EUA'], ['QQQ', 'ETF Nasdaq 100', 'EUA'],
    ['DIA', 'ETF Dow Jones', 'EUA'], ['IWM', 'ETF Russell 2000', 'EUA'], ['GLD', 'ETF Ouro', 'EUA'],
    ['BTC', 'Bitcoin', 'Cripto'], ['ETH', 'Ethereum', 'Cripto'], ['SOL', 'Solana', 'Cripto'], ['BNB', 'BNB', 'Cripto'], ['XRP', 'XRP', 'Cripto'],
    ['DOGE', 'Dogecoin', 'Cripto'], ['ADA', 'Cardano', 'Cripto'], ['AVAX', 'Avalanche', 'Cripto'], ['LINK', 'Chainlink', 'Cripto'], ['DOT', 'Polkadot', 'Cripto'],
    ['LTC', 'Litecoin', 'Cripto'], ['TRX', 'Tron', 'Cripto'], ['TON', 'Toncoin', 'Cripto'], ['SUI', 'Sui', 'Cripto'], ['PEPE', 'Pepe', 'Cripto'],
    ['SHIB', 'Shiba Inu', 'Cripto'], ['POL', 'Polygon', 'Cripto'], ['NEAR', 'Near', 'Cripto'], ['ATOM', 'Cosmos', 'Cripto'], ['UNI', 'Uniswap', 'Cripto'],
    ['AAVE', 'Aave', 'Cripto'], ['ARB', 'Arbitrum', 'Cripto'], ['OP', 'Optimism', 'Cripto'], ['USDT', 'Tether (dólar)', 'Cripto']
  ];
  const CRIPTO = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'LTC', 'TRX', 'TON', 'SUI', 'PEPE', 'SHIB', 'MATIC', 'POL', 'NEAR', 'ATOM', 'UNI', 'AAVE', 'ARB', 'OP', 'USDT', 'USDC'];
  const semAcento = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

  const cot = {};             // simbolo -> { preco, anterior, em }
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } });
  let usdbrl = null, erro = '';
  const fontes = new Map();   // "dono" -> [{fonte, simbolo}] (barra, swing…)

  // Sugestões para o campo de busca
  function buscar(q, n = 8) {
    q = semAcento(String(q || '').trim());
    if (!q) return [];
    const pontua = a => { const c = a[0], nm = semAcento(a[1]); return c === q ? 0 : c.startsWith(q) ? 1 : nm.startsWith(q) ? 2 : c.includes(q) ? 3 : nm.includes(q) ? 4 : 9; };
    return SUGESTOES.map(a => [a, pontua(a)]).filter(x => x[1] < 9).sort((x, y) => x[1] - y[1]).slice(0, n).map(x => x[0]);
  }
  const nome = (cod) => (SUGESTOES.find(a => a[0] === cod) || [])[1] || '';
  const doTexto = (t) => { t = String(t || '').trim(); const s = SUGESTOES.find(a => semAcento(a[1]) === semAcento(t)); return s ? s[0] : t.toUpperCase().replace(/\s+/g, ''); };

  // ---------- Yahoo (via /api/market-data) com reserva na brapi ----------
  async function yahoo(lista) {
    const out = {};
    for (let i = 0; i < lista.length; i += 20) {
      const parte = lista.slice(i, i + 20);
      const r = await fetch('/api/market-data?tipo=spark&range=1d&symbols=' + encodeURIComponent(parte.join(',')));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      for (const s of parte) {
        const d = j[s]; if (!d) continue;
        const fech = (d.close || []).filter(v => v != null);
        const preco = fech.length ? fech[fech.length - 1] : d.fulldayPrice;
        if (preco > 0) out[s] = { preco, anterior: d.chartPreviousClose || null, em: Date.now() };
      }
    }
    return out;
  }
  async function brapi(lista) {
    const out = {}, token = window.BRAPI_TOKEN || '';
    for (const s of lista) {
      if (!s.endsWith('.SA')) continue;
      try {
        const r = await fetch(`https://brapi.dev/api/quote/${encodeURIComponent(s.slice(0, -3))}${token ? '?token=' + encodeURIComponent(token) : ''}`);
        if (!r.ok) continue;
        const q = (await r.json()).results?.[0];
        if (q?.regularMarketPrice > 0) out[s] = { preco: +q.regularMarketPrice, anterior: +q.regularMarketPreviousClose || null, em: Date.now() };
      } catch { }
    }
    return out;
  }
  async function cotacoes(lista) {
    try { return await yahoo(lista); }
    catch (e) {
      const b = await brapi(lista);
      if (!Object.keys(b).length) throw new Error('Cotações de ações indisponíveis agora.');
      return b;
    }
  }

  async function cambio() {
    if (window.Market?.usdbrl()) return (usdbrl = window.Market.usdbrl());
    if (usdbrl) return usdbrl;
    try { const q = await cotacoes(['BRL=X']); if (q['BRL=X']) usdbrl = q['BRL=X'].preco; } catch { }
    return usdbrl;
  }

  // ---------- código digitado → fonte de cotação ----------
  async function resolver(texto, pref) {
    const t = doTexto(texto).replace(/^BMFBOVESPA:|^BINANCE:/, '');
    if (!t || !/^[A-Z0-9.\-^=]{1,15}$/.test(t)) throw new Error('Código inválido. Ex.: PETR4, BOVA11, AAPL, BTC.');
    const base = t.replace(/(BRL|USDT)$/, '');
    if (CRIPTO.includes(base)) {
      const pares = [[base + 'BRL', 'BRL'], [base + 'USDT', 'USD']];
      if (pref === 'USD') pares.reverse();
      for (const [par, m] of pares) {
        try {
          const r = await fetch('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=' + par);
          if (r.ok) { const j = await r.json(); if (+j.lastPrice > 0) { cot[par] = cot[par] || { preco: +j.lastPrice, anterior: +j.openPrice || null, em: Date.now() }; return { ativo: base, fonte: 'binance', simbolo: par, moeda: m, preco: +j.lastPrice }; } }
        } catch { }
      }
      throw new Error('Não encontrei ' + base + ' na Binance.');
    }
    const b3 = /^[A-Z]{4}\d{1,2}F?$/.test(t);
    const simbolo = b3 ? t.replace(/F$/, '') + '.SA' : t;
    const p = (await cotacoes([simbolo]))[simbolo];
    if (!p || !(p.preco > 0)) throw new Error('Não encontrei a cotação de ' + t + '. Confira o código.');
    cot[simbolo] = p;
    return { ativo: b3 ? t.replace(/F$/, '') : t, fonte: 'yahoo', simbolo, moeda: simbolo.endsWith('.SA') ? 'BRL' : 'USD', preco: p.preco };
  }

  // ---------- assinaturas ----------
  let ws = null, wsChave = '', wsTimer = null, yTimer = null;
  function todas() { return [...fontes.values()].flat(); }
  function ligarBinance() {
    const pares = [...new Set(todas().filter(f => f.fonte === 'binance').map(f => f.simbolo.toLowerCase()))].sort();
    const chave = pares.join('/');
    if (chave === wsChave && ws && ws.readyState <= 1) return;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { } ws = null; }
    wsChave = chave;
    if (!pares.length) return;
    ws = new WebSocket('wss://data-stream.binance.vision/stream?streams=' + pares.map(p => p + '@miniTicker').join('/'));
    ws.onmessage = e => {
      try { const d = JSON.parse(e.data).data; if (!d?.s) return; cot[d.s] = { preco: +d.c, anterior: +d.o, em: Date.now() }; agendar(); } catch { }
    };
    ws.onclose = () => { clearTimeout(wsTimer); wsTimer = setTimeout(() => { wsChave = ''; ligarBinance(); }, 3000); };
  }
  async function atualizarYahoo() {
    const simbs = [...new Set(todas().filter(f => f.fonte === 'yahoo').map(f => f.simbolo))];
    if (todas().some(f => f.moeda === 'USD') && !window.Market?.usdbrl()) simbs.push('BRL=X');
    if (!simbs.length) return;
    try { Object.assign(cot, await cotacoes(simbs)); if (cot['BRL=X']) usdbrl = cot['BRL=X'].preco; erro = ''; }
    catch (e) { erro = e.message; }
    emit();
  }
  let raf = false;
  const agendar = () => { if (raf) return; raf = true; requestAnimationFrame(() => { raf = false; emit(); }); };
  function assinar(dono, lista) {
    fontes.set(dono, lista.filter(f => f && f.simbolo));
    ligarBinance();
    atualizarYahoo();
    clearInterval(yTimer);
    yTimer = setInterval(() => { if (!document.hidden) atualizarYahoo(); }, 20000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarYahoo(); });

  return {
    SUGESTOES, buscar, nome, resolver, cambio, assinar, cot,
    get usdbrl() { return window.Market?.usdbrl() || usdbrl; },
    get erro() { return erro; },
    on(f) { listeners.add(f); return () => listeners.delete(f); }
  };
})();
