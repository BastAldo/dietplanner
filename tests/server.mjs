// Server statico che serve il repo sotto /dietplanner/, come GitHub Pages.
// Uso: node tests/server.mjs [porta]   (oppure import { avvia } per i test)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RADICE = resolve(fileURLToPath(import.meta.url), '../..');
export const PREFISSO = '/dietplanner/';

const TIPI = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

export function avvia(porta = 0) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(PREFISSO)) {
      res.writeHead(302, { Location: PREFISSO });
      return res.end();
    }
    let rel = decodeURIComponent(url.pathname.slice(PREFISSO.length)) || 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const percorso = normalize(join(RADICE, rel));
    if (!percorso.startsWith(RADICE) || /(^|\/)(node_modules|\.git|out)(\/|$)/.test(rel)) {
      res.writeHead(403);
      return res.end();
    }
    try {
      const dati = await readFile(percorso);
      res.writeHead(200, { 'Content-Type': TIPI[extname(percorso)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(dati);
    } catch {
      res.writeHead(404);
      res.end('non trovato');
    }
  });
  return new Promise((ok) => server.listen(porta, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await avvia(Number(process.argv[2]) || 8080);
  console.log(`http://127.0.0.1:${server.address().port}${PREFISSO}`);
}
