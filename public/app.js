const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const chat = document.querySelector('aiconnect-chat');

// Cart changes are easy to undo, so they run at once. An order spends money, so each one needs its own approval.
chat.approval = {
  mode: 'ask',
  rules: [
    { tool: 'set_cart_item', effect: 'allow' },
    { tool: 'place_order', effect: 'ask' },
  ],
};

const GLAZE = {
  'moss green': '#5d7a5c', 'soft pink': '#dba79b', 'deep blue': '#2c4463', 'warm sand': '#cdb08a',
  'matte white': '#f3efe6', 'raw terracotta': '#b8674a',
};
const SHAPE = {
  mug: '<path d="M30 32h50v34a18 18 0 0 1-18 18H48a18 18 0 0 1-18-18z"/><path d="M80 42h6a12 12 0 0 1 0 24h-6" fill="none" stroke="var(--glaze)" stroke-width="7"/>',
  cup: '<path d="M40 48h36v18a14 14 0 0 1-14 14h-8a14 14 0 0 1-14-14z"/><path d="M76 54h4a7 7 0 0 1 0 14h-4" fill="none" stroke="var(--glaze)" stroke-width="5"/><path d="M32 84h52v4H32z"/>',
  bowl: '<path d="M20 44h80a40 34 0 0 1-28 36v6H48v-6a40 34 0 0 1-28-36z"/>',
  plate: '<ellipse cx="60" cy="62" rx="46" ry="19"/><ellipse cx="60" cy="59" rx="29" ry="10" fill="#fff" fill-opacity=".28"/>',
  vase: '<path d="M52 22h16l-3 20c14 6 18 16 18 25 0 12-9 21-23 21s-23-9-23-21c0-9 4-19 18-25z"/>',
  teapot: '<path d="M34 44h48c8 6 10 14 8 24a22 20 0 0 1-22 18H50a24 20 0 0 1-24-18c-1-10 2-18 8-24z"/><path d="M90 52l16-10-8 28z"/><path d="M28 50c-20-2-20 26 2 24" fill="none" stroke="var(--glaze)" stroke-width="6"/><path d="M44 36h28v6H44z"/><circle cx="58" cy="31" r="5"/>',
};

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function productCard(product) {
  const art = element('div', { className: 'art' });
  art.style.setProperty('--glaze', GLAZE[product.glaze]);
  art.innerHTML = `<svg viewBox="0 0 120 110" aria-hidden="true">${SHAPE[product.type]}</svg>`;
  return element('li', {}, art,
    element('div', { className: 'row' }, element('h3', { textContent: product.name }), element('span', { textContent: money.format(product.price) })),
    element('p', { textContent: product.detail }));
}

function row(label, value, className = 'row') {
  return element('div', { className }, element('span', { textContent: label }), element('span', { textContent: value }));
}

function drawState({ cart, orders, loseNext }) {
  const box = document.querySelector('#cart');
  if (cart.items.length) {
    box.replaceChildren(
      ...cart.items.map((item) => row(`${item.quantity} × ${item.name}`, money.format(item.line_total))),
      row('Standard delivery', money.format(cart.delivery.price), 'row quiet'),
      row('Total', money.format(cart.total), 'row total'));
  } else {
    box.replaceChildren(element('p', { className: 'quiet', textContent: 'Nothing here yet. Ask the assistant to add something.' }));
  }
  document.querySelector('#orders').replaceChildren(...orders.toReversed().map((order) =>
    row(`Order ${order.number} placed`, money.format(order.total), 'row order')));
  const button = document.querySelector('#lose');
  button.setAttribute('aria-pressed', String(loseNext));
  button.textContent = loseNext ? 'The next confirmation will be lost' : 'Lose the next confirmation';
}

document.querySelector('#lose').addEventListener('click', () => void fetch('/api/lose-next', { method: 'POST' }));

const { products } = await (await fetch('/api/catalog')).json();
document.querySelector('#products').replaceChildren(...products.map(productCard));
new EventSource('/api/state').addEventListener('message', (event) => drawState(JSON.parse(event.data)));
