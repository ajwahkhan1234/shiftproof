#!/usr/bin/env node
/**
 * Local development server.
 *
 * Serves public/ as static files and hands everything under /api to the same
 * handler Vercel runs, so what works here works deployed. `vercel dev` also
 * works; this exists so the app can be run with plain node.
 *
 *   node --env-file=.env.local scripts/dev-server.js
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(here, '..', 'public');
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
};

const { default: apiHandler } = await import("../api/index.js");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname.startsWith('/api/')) {
    // Mirror the shape Vercel gives the function: query.path plus search params.
    req.query = Object.fromEntries(url.searchParams.entries());
    req.query.path = url.pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
    try {
      await apiHandler(req, res);
    } catch (err) {
      console.error(err);
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    }
    return;
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith('/')) pathname += 'index.html';
  // `cleanUrls` on Vercel means /onboard also serves onboard.html, and /play serves play/index.html
  if (!extname(pathname)) {
    try { await stat(join(PUBLIC, pathname + '.html')); pathname += '.html'; }
    catch { pathname += '/index.html'; }
  }

  const filePath = join(PUBLIC, normalize(pathname).replace(/^(\.\.[/\\])+/, ''));

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(filePath);
    res.setHeader('Content-Type', TYPES[extname(filePath)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<h1>404</h1><p><a href="/">Back to ShiftProof</a></p>');
  }
});

server.listen(PORT, () => {
  console.log(`ShiftProof running at http://localhost:${PORT}`);
  if (!process.env.DATABASE_URL) {
    console.warn('  DATABASE_URL is not set — API calls will return 503.');
  }
});
