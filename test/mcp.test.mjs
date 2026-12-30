import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { IDEMPOTENCY_KEY } from '../mcp.mjs';
import { createShop } from '../server.mjs';

let base;
const http = createShop();
before(async () => { http.listen(0, '127.0.0.1'); await once(http, 'listening'); base = `http://127.0.0.1:${http.address().port}`; });
after(() => { http.closeAllConnections(); http.close(); });

async function visitor() {
  const cookie = (await fetch(base)).headers.get('set-cookie').split(';')[0];
  const post = (path, body, headers = {}) => fetch(base + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { cookie, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  });
  const raw = (name, args, key = crypto.randomUUID()) => post('/api/mcp', {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { [IDEMPOTENCY_KEY]: key } },
  });
  const call = async (...args) => {
    const { result } = await (await raw(...args)).json();
    return { isError: result.isError, text: result.content[0].text };
  };
  return { post, raw, call };
}
const ORDER = { order: '1 x Dawn mug', delivery: 'express', total: 47 };

test('five copies of one approved call, sent together, place one order', async () => {
  const { raw, call } = await visitor();
  await call('set_cart_item', { id: 'dawn-mug', quantity: 1 });
  const answers = await Promise.all(Array.from({ length: 5 }, () => raw('place_order', ORDER, 'same-key')));
  for (const answer of answers) assert.match((await answer.json()).result.content[0].text, /KH-1001/);
  assert.equal(JSON.parse((await call('list_orders', {})).text).orders.length, 1);
});

test('a lost confirmation still leaves one order that list_orders finds', async () => {
  const { post, raw, call } = await visitor();
  await call('set_cart_item', { id: 'dawn-mug', quantity: 1 });
  await post('/api/lose-next', {});
  const lost = await raw('place_order', ORDER);
  assert.equal(lost.status, 502);
  assert.equal(await lost.text(), 'Bad gateway');
  assert.equal(JSON.parse((await call('list_orders', {})).text).orders.length, 1);
  assert.match((await call('place_order', ORDER)).text, /cart is empty/);
});

test('a refused order does not use up the lost confirmation', async () => {
  const { post, raw, call } = await visitor();
  await call('set_cart_item', { id: 'dawn-mug', quantity: 1 });
  await post('/api/lose-next', {});
  assert.equal((await call('place_order', { ...ORDER, total: 1 })).isError, true);
  assert.equal((await raw('place_order', ORDER)).status, 502);
});

test('visitors do not see each other, and another site is refused', async () => {
  const [a, b] = [await visitor(), await visitor()];
  await a.call('set_cart_item', { id: 'dawn-mug', quantity: 1 });
  assert.equal(JSON.parse((await b.call('view_cart', {})).text).total, 0);
  assert.equal((await a.post('/api/mcp', {}, { origin: 'https://evil.example' })).status, 403);
});
