/* Servidor local para testar o site com as cotações de ações: node dev-server.js  →  http://localhost:5507
 * Serve os arquivos estáticos e a rota /api/market-data (mesma lógica da função da Vercel). Sem dependências. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { marketData } = require('./api/market-data.js');

const ROOT = __dirname;
const PORT = +process.env.PORT || 5507;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/market-data') {
    const out = await marketData(Object.fromEntries(url.searchParams));
    res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(out.body));
  }
  let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`trade/26 em http://localhost:${PORT}`));
