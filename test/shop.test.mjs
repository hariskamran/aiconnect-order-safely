import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShopError, Visit, searchProducts } from '../shop.mjs';

const RAMEN = { order: '2 x Ink ramen bowl', delivery: 'standard', total: 98 };
function withRamen() {
  const visit = new Visit();
  visit.setItem('ink-ramen', 2);
  return visit;
}

test('search filters by use, price and dishwasher safety', () => {
  const found = searchProducts({ use: 'gift', max_price: 40, dishwasher_safe: true }).map((p) => p.id);
  assert.deepEqual(found, ['ink-espresso', 'dawn-mug']);
  assert.deepEqual(searchProducts({ query: 'ramen bowls' }).map((p) => p.id)[0], 'ink-ramen');
  assert.deepEqual(searchProducts({ query: 'laptop' }), []);
});

test('setting the same quantity twice leaves one cart line', () => {
  const visit = withRamen();
  assert.equal(visit.setItem('ink-ramen', 2).items[0].quantity, 2);
  assert.equal(visit.setItem('ink-ramen', 0).total, 0);
});

test('bad ids and quantities are refused', () => {
  const visit = new Visit();
  for (const [id, quantity] of [['nope', 1], ['ink-ramen', -1], ['ink-ramen', 1.5], ['ink-ramen', 13]]) {
    assert.throws(() => visit.setItem(id, quantity), ShopError);
  }
});

test('an order needs the exact items and total the customer approved', () => {
  const visit = withRamen();
  assert.throws(() => visit.placeOrder({ ...RAMEN, total: 92 }, 'a'), /the total is \$98\.00/);
  assert.throws(() => visit.placeOrder({ ...RAMEN, order: '1 x Ink ramen bowl' }, 'b'), /the cart holds/);
  visit.setItem('clay-vase', 1);
  assert.throws(() => visit.placeOrder(RAMEN, 'c'), /the cart holds/);
  assert.equal(visit.orders.length, 0);
});

test('one key places one order, and a new key finds the cart empty', () => {
  const visit = withRamen();
  const first = visit.placeOrder(RAMEN, 'k');
  assert.equal(visit.placeOrder(RAMEN, 'k').number, first.number);
  assert.throws(() => visit.placeOrder(RAMEN, 'other'), /cart is empty/);
  assert.equal(visit.orders.length, 1);
});
