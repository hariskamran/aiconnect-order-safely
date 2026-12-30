// Drives the real page and the real AI Connect script in Chrome. Only the visitor's AI is played: a scripted wallet
// asks for the tools a model would, and answers from the results it reads.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createShop } from '../server.mjs';

const http = createShop();
let browser;
let base;
before(async () => {
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  base = `http://127.0.0.1:${http.address().port}`;
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
});
after(async () => { await browser?.close(); http.closeAllConnections(); http.close(); });

// `hasty` plays a model that orders again when a call fails, instead of checking its orders first.
function playedWallet(hasty) {
  const model = 'played';
  let calls = 0;
  const use = (name, args) => ({ message: { role: 'assistant', content: '', toolCalls: [{ id: `c${calls += 1}`, name, arguments: args }] }, finishReason: 'toolCalls', model });
  const say = (content, onEvent) => {
    onEvent?.({ kind: 'start', providerName: 'Claude', model });
    onEvent?.({ kind: 'text', delta: content });
    return { message: { role: 'assistant', content }, finishReason: 'stop', model };
  };
  const chat = ({ messages }, onEvent) => {
    const asked = messages.findLastIndex((message) => message.role === 'user');
    const question = JSON.stringify(messages[asked].content);
    const results = messages.slice(asked + 1).filter((message) => message.role === 'tool').map((message) => String(message.content));
    const last = results.at(-1) ?? '';
    if (question.includes('ramen')) {
      if (results.length === 0) return use('search_products', { use: 'ramen', dishwasher_safe: true });
      if (results.length === 1) return use('set_cart_item', { id: 'ink-ramen', quantity: 2 });
      return say('I added two Ink ramen bowls to your cart.', onEvent);
    }
    if (results.length === 0) return use('view_cart', { delivery: 'standard' });
    if (results.length === 1) return use('place_order', { order: '2 x Ink ramen bowl', delivery: 'standard', total: 98 });
    // AI Connect 0.1.27 gives the model the gateway's error. Later versions say the outcome is unknown.
    const lost = (result) => /outcome is unknown|Bad gateway/.test(result);
    if (lost(last)) return hasty ? use('place_order', { order: '2 x Ink ramen bowl', delivery: 'standard', total: 98 }) : use('list_orders', {});
    if (last.includes('declined')) return say('No problem, I did not order anything.', onEvent);
    if (results.some(lost)) {
      return say(last.includes('KH-1001') ? 'The confirmation got lost, but I checked: order KH-1001 went through once.' : 'The order did not go through.', onEvent);
    }
    return say(last.includes('KH-1001') ? 'Order KH-1001 is placed.' : `Not ordered: ${last}`, onEvent);
  };
  window.aiwallet = {
    isAIWallet: true, host: 'extension', onLink: () => () => undefined,
    request: async (method, params, onEvent) => {
      if (method === 'status' || method === 'connect') return { connected: true, providerName: 'Claude', model };
      return method === 'chat' ? chat(params, onEvent) : {};
    },
  };
}

async function open(options, hasty = false) {
  const page = await (await browser.newContext(options ?? { viewport: { width: 1360, height: 1000 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(playedWallet, hasty);
  await page.goto(base);
  const chat = page.locator('aiconnect-chat');
  const ask = async (question) => {
    await chat.getByRole('textbox', { name: 'Ask about a piece or a gift' }).or(chat.getByRole('textbox')).first().fill(question);
    await chat.getByRole('button', { name: 'Send' }).click();
  };
  const shot = (name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);
  return { page, chat, ask, shot, errors };
}
const answer = async (chat, text) => {
  await chat.locator('.aic-answer', { hasText: text }).waitFor({ timeout: 8_000 }).catch(async () => {
    assert.fail(`No answer with "${text}". The chat shows: ${await chat.evaluate((node) => (node.shadowRoot ?? node).textContent.replace(/[\s\S]*\}/, ''))}`);
  });
};
const approve = (chat, name) => chat.locator('.aic-approval[data-state="pending"]').getByRole('button', { name, exact: true });

test('the cart fills without a card, and the order waits for approval', async () => {
  const { page, chat, ask, shot, errors } = await open();
  await shot('1-start');
  await ask('Two ramen bowls please');
  await answer(chat, 'I added two');
  await page.locator('#cart .total', { hasText: '$98.00' }).waitFor();
  assert.equal(await chat.locator('.aic-approval').count(), 0);
  await ask('Order what is in my cart');
  await approve(chat, 'Approve').waitFor();
  assert.equal(await page.locator('.order').count(), 0);
  await shot('2-approval');
  await page.waitForTimeout(700);
  await approve(chat, 'Approve').click();
  await answer(chat, 'Order KH-1001 is placed.');
  await page.locator('.order', { hasText: 'KH-1001' }).waitFor();
  assert.deepEqual(errors, []);
});

test('a declined order places nothing', async () => {
  const { page, chat, ask } = await open();
  await ask('Two ramen bowls please');
  await answer(chat, 'I added two');
  await ask('Order what is in my cart');
  await approve(chat, 'Decline').waitFor();
  await page.waitForTimeout(700);
  await approve(chat, 'Decline').click();
  await answer(chat, 'did not order anything');
  assert.equal(await page.locator('.order').count(), 0);
});

for (const [name, hasty] of [['checks its orders', false], ['orders again at once', true]]) test(`a lost confirmation leaves one order when the assistant ${name}`, async () => {
  const { page, chat, ask, shot } = await open(undefined, hasty);
  await ask('Two ramen bowls please');
  await answer(chat, 'I added two');
  await page.locator('#lose').click();
  await page.locator('#lose[aria-pressed="true"]').waitFor();
  await ask('Order what is in my cart');
  await approve(chat, 'Approve').waitFor();
  await page.waitForTimeout(700);
  await approve(chat, 'Approve').click();
  if (hasty) {
    await approve(chat, 'Approve').waitFor();
    await page.waitForTimeout(700);
    await approve(chat, 'Approve').click();
  }
  await answer(chat, 'order KH-1001 went through once');
  assert.equal(await page.locator('.order').count(), 1);
  await shot(hasty ? '3-lost-hasty' : '3-lost');
});

test('the page fits a phone', async () => {
  const { page, shot } = await open({ viewport: { width: 390, height: 844 } });
  await page.locator('.products li').first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await shot('4-phone');
});
