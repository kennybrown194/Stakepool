// Local server: static files from public/ plus the same API handler Vercel runs.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler } from './server/app.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
if (existsSync('.env')) process.loadEnvFile('.env');
const csp = JSON.parse(readFileSync(path.join(root, '..', 'vercel.json'))).headers[0].headers;

export const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api')) return handler(req, res);
  for (const h of csp) res.setHeader(h.key, h.value);
  let name = req.url.split('?')[0];
  if (name === '/') name = '/index.html';
  const file = path.join(root, path.normalize(name));
  try {
    if (!file.startsWith(root + path.sep)) throw new Error('outside root');
    const data = await readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`http://localhost:${port}`));
}
