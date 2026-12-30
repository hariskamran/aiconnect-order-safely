// The shop itself: catalog, carts and orders, with no HTTP or MCP in it.
// Money is kept in cents. Everything lives in memory, because this is a demo and no payment is taken.

export const CATALOG = [
  { id: 'moss-mug', name: 'Moss mug', type: 'mug', price: 2800, glaze: 'moss green', use: ['coffee', 'tea'], dishwasher: true, days: 2, detail: '320 ml, thick wall, keeps coffee hot.' },
  { id: 'dawn-mug', name: 'Dawn mug', type: 'mug', price: 3200, glaze: 'soft pink', use: ['tea', 'gift'], dishwasher: true, days: 2, detail: '280 ml, thin rim, made for tea.' },
  { id: 'ink-espresso', name: 'Ink espresso cup', type: 'cup', price: 1900, glaze: 'deep blue', use: ['coffee', 'gift'], dishwasher: true, days: 2, detail: '90 ml, sold singly.' },
  { id: 'sand-bowl', name: 'Sand breakfast bowl', type: 'bowl', price: 3400, glaze: 'warm sand', use: ['breakfast', 'soup'], dishwasher: true, days: 3, detail: '600 ml, 15 cm wide.' },
  { id: 'ink-ramen', name: 'Ink ramen bowl', type: 'bowl', price: 4600, glaze: 'deep blue', use: ['ramen', 'soup', 'gift'], dishwasher: true, days: 3, detail: '1.1 litres, with a rest for chopsticks.' },
  { id: 'chalk-plate', name: 'Chalk dinner plate', type: 'plate', price: 3800, glaze: 'matte white', use: ['dinner'], dishwasher: true, days: 3, detail: '27 cm, stacks flat.' },
  { id: 'moss-serving', name: 'Moss serving dish', type: 'plate', price: 6800, glaze: 'moss green', use: ['dinner', 'gift'], dishwasher: false, days: 5, detail: '34 cm oval. Hand wash only.' },
  { id: 'clay-vase', name: 'Clay bud vase', type: 'vase', price: 2400, glaze: 'raw terracotta', use: ['flowers', 'gift'], dishwasher: false, days: 2, detail: '14 cm tall, for one to three stems.' },
  { id: 'dawn-teapot', name: 'Dawn teapot', type: 'teapot', price: 8900, glaze: 'soft pink', use: ['tea', 'gift'], dishwasher: false, days: 6, detail: '750 ml, with a steel strainer.' },
];

export const DELIVERY = {
  standard: { label: 'Standard', price: 600, extraDays: 3 },
  express: { label: 'Express', price: 1500, extraDays: 1 },
};
export const MAX_PER_ITEM = 12;

const find = (id) => CATALOG.find((product) => product.id === id);
export const dollars = (cents) => Number((cents / 100).toFixed(2));

export class ShopError extends Error {}

export function searchProducts({ query = '', type, use, max_price, dishwasher_safe } = {}) {
  const words = query.toLowerCase().split(/\W+/).filter((word) => word.length > 2);
  return CATALOG
    .filter((p) => !type || p.type === type)
    .filter((p) => !use || p.use.includes(use))
    .filter((p) => max_price === undefined || p.price <= max_price * 100)
    .filter((p) => !dishwasher_safe || p.dishwasher)
    .map((p) => {
      const text = `${p.name} ${p.type} ${p.glaze} ${p.use.join(' ')} ${p.detail}`.toLowerCase();
      return { p, hits: words.filter((word) => text.includes(word.replace(/s$/, ''))).length };
    })
    .filter(({ hits }) => words.length === 0 || hits > 0)
    .sort((a, b) => b.hits - a.hits || a.p.price - b.p.price)
    .map(({ p }) => describe(p));
}

function describe(p) {
  return {
    id: p.id, name: p.name, type: p.type, price: dollars(p.price), glaze: p.glaze, good_for: p.use,
    dishwasher_safe: p.dishwasher, days_to_make_ready: p.days, detail: p.detail,
  };
}

// One visitor's cart and orders.
export class Visit {
  items = new Map();
  orders = [];
  #byKey = new Map();

  // The quantity is absolute, so a call that arrives twice leaves the same cart.
  setItem(id, quantity) {
    if (!find(id)) throw new ShopError(`No product has the id "${id}". Search the catalog for the right id.`);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_PER_ITEM) {
      throw new ShopError(`The quantity must be a whole number from 0 to ${MAX_PER_ITEM}.`);
    }
    if (quantity === 0) this.items.delete(id);
    else this.items.set(id, quantity);
    return this.cart();
  }

  cart(delivery = 'standard') {
    const option = DELIVERY[delivery];
    if (!option) throw new ShopError('Delivery is standard or express.');
    const lines = [...this.items].map(([id, quantity]) => {
      const { name, price } = find(id);
      return { id, name, quantity, line_total: dollars(price * quantity) };
    });
    const subtotal = [...this.items].reduce((sum, [id, quantity]) => sum + find(id).price * quantity, 0);
    const ready = Math.max(0, ...[...this.items.keys()].map((id) => find(id).days));
    return {
      items: lines,
      // What the approval card shows and what place_order must repeat, in words a customer can read.
      order: lines.map(({ name, quantity }) => `${quantity} x ${name}`).join(', '),
      subtotal: dollars(subtotal),
      delivery: { option: delivery, price: lines.length ? dollars(option.price) : 0 },
      total: lines.length ? dollars(subtotal + option.price) : 0,
      arrives_in_days: lines.length ? ready + option.extraDays : null,
    };
  }

  // The customer approves the exact arguments of this call. The order goes through only when those arguments still
  // describe the cart, so nobody pays for something other than what the approval card showed.
  placeOrder({ order: approved, delivery, total }, key) {
    const earlier = this.#byKey.get(key);
    if (earlier) return { ...earlier, repeated: true };
    const cart = this.cart(delivery);
    if (!cart.items.length) {
      // An assistant that missed a confirmation tries again and lands here, so the refusal names the order it missed.
      const last = this.orders.at(-1);
      throw new ShopError(`This call ordered nothing: the cart is empty. ${last
        ? `The last order is ${last.number}, already placed for $${last.total.toFixed(2)}. Do not order again unless the customer asks for more.`
        : 'No order has been placed yet.'}`);
    }
    if (approved !== cart.order) {
      throw new ShopError(`Nothing was ordered: the cart holds "${cart.order}", not "${approved}". Tell the customer and ask again.`);
    }
    if (Math.round(total * 100) !== Math.round(cart.total * 100)) {
      throw new ShopError(`Nothing was ordered: the total is $${cart.total.toFixed(2)}, not $${total.toFixed(2)}. Tell the customer and ask again.`);
    }
    const order = {
      number: `KH-${1001 + this.orders.length}`, status: 'placed', placed_at: new Date().toISOString(),
      items: cart.items, delivery: cart.delivery, total: cart.total, arrives_in_days: cart.arrives_in_days,
    };
    this.orders.push(order);
    this.#byKey.set(key, order);
    this.items.clear();
    return order;
  }
}
