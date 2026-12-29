// Static server for the test pages, with a strict Content-Security-Policy (no inline scripts or styles),
// so the checks are proven to work on sites that use one. Run on its own: node tests/fixtures/server.mjs [port]
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'";

export function serve(port = 0) {
  const server = createServer(async (request, response) => {
    let file = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    if (file === '/account.html') { response.writeHead(302, {Location: '/he.html'}).end(); return; }   // as a page behind a sign-in does
    if (file === '/never.woff2') return;   // no answer, ever
    if (file.endsWith('/')) file += 'index.html';
    const full = path.join(root, path.normalize(file));
    if (!full.startsWith(root + path.sep) || full.endsWith('.mjs')) { response.writeHead(404).end('Not found'); return; }
    try {
      const body = await readFile(full);
      response.writeHead(200, {'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store'}).end(body);
    } catch {
      response.writeHead(404, {'Content-Type': 'text/plain'}).end('Not found');
    }
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve(Number(process.argv[2] || process.env.PORT) || 8799);
  console.log(`Test pages: http://127.0.0.1:${server.address().port}/`);
}
