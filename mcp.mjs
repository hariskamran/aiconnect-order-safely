// The shop's MCP server. Reading and cart tools run at once. place_order is the one that spends money, so the page
// gives it an `ask` rule and the shop checks its arguments again here.

import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DELIVERY, MAX_PER_ITEM, ShopError, searchProducts } from './shop.mjs';

// The key AI Connect sends with each call. Every copy of one call carries the same key.
export const IDEMPOTENCY_KEY = 'app.tensorpass/idempotencyKey';

const delivery = z.enum(Object.keys(DELIVERY));
const quantity = z.number().int().min(0).max(MAX_PER_ITEM);

function answer(run) {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(run()) }] };
  } catch (error) {
    if (!(error instanceof ShopError)) throw error;
    return { isError: true, content: [{ type: 'text', text: error.message }] };
  }
}

export function shopServer(visit, { changed = () => {}, orderPlaced = () => {} } = {}) {
  const server = new McpServer({ name: 'kiln-house', version: '0.1.0' });

  server.registerTool('search_products', {
    title: 'Search the shop',
    description: 'Finds ceramics by words, type, use, highest price in dollars or dishwasher safety. No filters returns everything.',
    inputSchema: {
      query: z.string().max(200).optional(),
      type: z.enum(['mug', 'cup', 'bowl', 'plate', 'vase', 'teapot']).optional(),
      use: z.enum(['coffee', 'tea', 'gift', 'breakfast', 'soup', 'ramen', 'dinner', 'flowers']).optional(),
      max_price: z.number().positive().optional(),
      dishwasher_safe: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true },
  }, async (args) => answer(() => ({ products: searchProducts(args) })));

  server.registerTool('view_cart', {
    title: 'Read the cart',
    description: 'Returns the cart with its total and arrival time for a delivery option.',
    inputSchema: { delivery: delivery.default('standard') },
    annotations: { readOnlyHint: true },
  }, async (args) => answer(() => visit.cart(args.delivery)));

  server.registerTool('set_cart_item', {
    title: 'Change the cart',
    description: 'Sets how many of one product are in the cart. The quantity replaces the old one; 0 removes the product.',
    inputSchema: { id: z.string().max(60), quantity },
    annotations: { idempotentHint: true, destructiveHint: false },
  }, async ({ id, quantity: wanted }) => {
    const result = answer(() => visit.setItem(id, wanted));
    changed();
    return result;
  });

  server.registerTool('place_order', {
    title: 'Place the order',
    description: 'Orders the cart. Call view_cart first and pass its order text, delivery option and total unchanged. The customer approves these exact values.',
    inputSchema: {
      order: z.string().min(1).max(600).describe('The order text from view_cart, copied exactly'),
      delivery,
      total: z.number().positive(),
    },
    annotations: { destructiveHint: true, idempotentHint: false },
  }, async (args, extra) => {
    const key = String(extra._meta?.[IDEMPOTENCY_KEY] ?? randomUUID());
    const result = answer(() => visit.placeOrder(args, key));
    changed();
    if (!result.isError) orderPlaced();
    return result;
  });

  server.registerTool('list_orders', {
    title: 'Check past orders',
    description: 'Lists the orders this customer has placed. Use it whenever place_order fails or its outcome is unknown, since the order may exist.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => answer(() => ({ orders: visit.orders })));

  return server;
}
