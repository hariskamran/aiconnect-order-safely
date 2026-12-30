// Serves the page, the shop's MCP server at /api/mcp and the live cart at /api/state.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CATALOG, DELIVERY, Visit, dollars } from './shop.mjs';
import { shopServer } from './mcp.mjs';

const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
};
const VISIT_HOURS = 2;
const MAX_VISITS = 2000;

export function createShop({ siteKey = '' } = {}) {
  const visits = new Map();

  // Each browser gets its own cart through a cookie. The oldest visits leave first, so memory stays bounded.
  function visitOf(request, response) {
    const id = /(?:^|;\s*)visit=([a-f0-9]{32})/.exec(request.headers.cookie ?? '')?.[1];
    const now = Date.now();
    let entry = id && visits.get(id);
    if (!entry || now - entry.seen > VISIT_HOURS * 3600_000) {
      const fresh = randomBytes(16).toString('hex');
      entry = { id: fresh, shop: new Visit(), loseNext: false, listeners: new Set() };
      const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      response.setHeader('set-cookie', `visit=${fresh}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${VISIT_HOURS * 3600}${secure}`);
    }
    entry.seen = now;
    visits.delete(entry.id);
    visits.set(entry.id, entry);
    if (visits.size > MAX_VISITS) visits.delete(visits.keys().next().value);
    return entry;
  }

  const stateOf = ({ shop, loseNext }) => ({ cart: shop.cart(), orders: shop.orders, loseNext });
  const publish = (visit) => {
    for (const listener of visit.listeners) listener.write(`data: ${JSON.stringify(stateOf(visit))}\n\n`);
  };

  async function mcp(request, response, visit) {
    let lost = false;
    const server = shopServer(visit.shop, {
      changed: () => publish(visit),
      // The demo's fault switch: the order is placed, then its answer is lost behind a gateway error.
      orderPlaced: () => {
        if (!visit.loseNext) return;
        visit.loseNext = false;
        lost = true;
        publish(visit);
      },
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const writeHead = response.writeHead.bind(response);
    const write = response.write.bind(response);
    const end = response.end.bind(response);
    response.writeHead = (...args) => (lost ? writeHead(502, { 'content-type': 'text/plain' }) : writeHead(...args));
    response.write = (...args) => (lost ? true : write(...args));
    response.end = (...args) => (lost ? end('Bad gateway') : end(...args));
    response.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(request, response);
  }

  function sameSite(request) {
    const { origin, host } = request.headers;
    if (!origin) return true;
    try { return new URL(origin).host === host; } catch { return false; }
  }

  async function route(request, response) {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const json = (status, value) => response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));

    if (pathname.startsWith('/api/')) {
      if (!sameSite(request)) return json(403, { error: 'Another site cannot call this shop.' });
      const visit = visitOf(request, response);
      if (pathname === '/api/mcp') {
        if (request.method !== 'POST') return response.writeHead(405, { allow: 'POST' }).end();
        return mcp(request, response, visit);
      }
      if (pathname === '/api/catalog') {
        return json(200, { products: CATALOG.map((p) => ({ ...p, price: dollars(p.price) })), delivery: DELIVERY });
      }
      if (pathname === '/api/state') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        response.write(`data: ${JSON.stringify(stateOf(visit))}\n\n`);
        visit.listeners.add(response);
        request.on('close', () => visit.listeners.delete(response));
        return undefined;
      }
      if (pathname === '/api/lose-next' && request.method === 'POST') {
        visit.loseNext = !visit.loseNext;
        publish(visit);
        return json(200, { loseNext: visit.loseNext });
      }
      return json(404, { error: 'Not found' });
    }

    const file = FILES[pathname];
    if (!file) return response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    // The page sets the visit's cookie, so the page's first calls all share one cart.
    if (pathname === '/') visitOf(request, response);
    let body = await readFile(new URL(`./public/${file[0]}`, import.meta.url), 'utf8');
    if (pathname === '/') body = body.replace('%SITE_KEY%', /^tpk_[\w-]+$/.test(siteKey) ? siteKey : '');
    return response.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(body);
  }

  return createServer((request, response) => {
    route(request, response).catch((error) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 7110);
  createShop({ siteKey: process.env.TENSORPASS_SITE_KEY }).listen(port, () => console.log(`Kiln House on http://localhost:${port}`));
}
