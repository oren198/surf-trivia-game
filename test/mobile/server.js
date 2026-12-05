// Local static server + the real leaderboard handler on an in-memory store (for browser tests only).
const http = require('http'), fs = require('fs'), path = require('path');
const core = require('../../api/_core');
let board = core.emptyBoard(), version = 0;
const store = {
  async read() { return { board: JSON.parse(JSON.stringify(board)), etag: 'v' + version }; },
  async write(b, etag) { if (etag !== 'v' + version) return false; board = JSON.parse(JSON.stringify(b)); version++; return true; },
};
const api = core.createHandler(store);
const root = path.join(__dirname, '..', '..');
module.exports = function start(port) {
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/api/leaderboard')) {
      let data = ''; req.on('data', (c) => data += c);
      req.on('end', () => { if (data) { try { req.body = JSON.parse(data); } catch (_) { req.body = data; } } api(req, res); });
      return;
    }
    const f = path.join(root, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
    fs.readFile(f, (err, buf) => { if (err) { res.statusCode = 404; return res.end('nf'); } res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(buf); });
  });
  return new Promise((r) => srv.listen(port, () => r(srv)));
};
if (require.main === module) module.exports(8765).then(() => console.log('listening 8765'));
