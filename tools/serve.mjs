import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import {GET} from '../api/avatar.js'
import {fileURLToPath} from 'node:url'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public')
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png'}
// Те же заголовки, что и на Vercel, чтобы запреты проверялись ещё до выкладки.
const csp = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, '../vercel.json'))).headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]))
const port = Number(process.argv[2] || 4173)
http.createServer(async (q, s) => {
  if (q.url.startsWith('/api/avatar')) { const r = await GET(new Request('http://x' + q.url)); s.writeHead(r.status, Object.fromEntries(r.headers)); return s.end(Buffer.from(await r.arrayBuffer())) }
  const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$|^\/2026$/, '$&/index.html'))
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end('404') }
  s.writeHead(200, {'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store', ...csp}); fs.createReadStream(f).pipe(s)
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port))
