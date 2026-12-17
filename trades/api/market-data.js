/* Cotações de ações e ETFs (B3 e EUA) via Yahoo Finance, na mesma origem do site (sem CORS).
 * GET /api/market-data?tipo=spark&symbols=PETR4.SA,AAPL&range=1d   → até 20 ativos por chamada
 * Só aceita formatos de ticker do Yahoo e períodos da lista, para não virar um proxy aberto.
 * Função serverless da Vercel; o dev-server.js usa a mesma lógica localmente. */
const TICKER_OK = /^[\^A-Z0-9][A-Z0-9.=\-^]{0,14}$/;
const RANGES = ['1d', '5d', '1mo', '3mo', '6mo', '1y'];
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36' };

async function marketData(query) {
  const tipo = String(query.tipo || 'spark');
  if (tipo !== 'spark') return { status: 400, body: { error: 'tipo inválido' } };
  const range = RANGES.includes(String(query.range)) ? String(query.range) : '1d';
  const symbols = String(query.symbols || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!symbols.length || symbols.length > 20 || !symbols.every(s => TICKER_OK.test(s))) {
    return { status: 400, body: { error: 'símbolos inválidos (até 20)' } };
  }
  const url = `https://query1.finance.yahoo.com/v8/finance/spark?symbols=${symbols.map(encodeURIComponent).join(',')}&range=${range}&interval=1d`;
  try {
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error('Yahoo HTTP ' + r.status);
    return { status: 200, body: await r.json(), cache: 'public, max-age=15, s-maxage=15' };
  } catch (e) {
    return { status: 502, body: { error: 'fonte indisponível' } };
  }
}

module.exports = async (req, res) => {
  const out = await marketData(req.query || {});
  res.setHeader('Cache-Control', out.cache || 'no-store');
  res.status(out.status).json(out.body);
};
module.exports.marketData = marketData;
