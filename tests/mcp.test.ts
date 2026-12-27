import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadDataset } from '@/db/dataset';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { setStore } from '@/db';
import { GET, POST, DELETE } from '@/app/mcp/route';

const { restaurants, dishes } = loadDataset();
const store = new MemoryStore();
let token: string;
let userId: string;

function rpc(method: string, params: Record<string, unknown> = {}, id: number | string = 1) {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'mcp-protocol-version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
}

async function json(response: Response) {
  const text = await response.text();
  const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
  if (dataLine) return JSON.parse(dataLine.slice(5).trim());
  return JSON.parse(text);
}

beforeAll(async () => {
  setStore(store);
  await store.replaceCatalog(restaurants, dishes);
  const accounts = new AccountService(store);
  token = await accounts.createEvalUser(
    { profile: { diet: 'veg', allergens: [], city: 'Bengaluru' } },
    'mcp',
  );
  userId = (await accounts.resolveBearer(token))!.userId;
});

beforeEach(async () => {
  await store.deleteCart(userId);
});

describe('MCP /mcp endpoint (Streamable HTTP, 2025-11-25 and 2026-07-28)', () => {
  it('requires a valid bearer token', async () => {
    const noAuth = await POST(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }));
    expect(noAuth.status).toBe(401);

    const badAuth = await POST(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tg_bogus' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }));
    expect(badAuth.status).toBe(401);
  });

  it('rejects disallowed browser origins', async () => {
    const res = await POST(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }));
    expect(res.status).toBe(403);
  });

  it('completes the 2025-11-25 initialize handshake and lists 8 typed tools', async () => {
    const init = await POST(rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'inspector-test', version: '1.0' },
    }));
    expect(init.status).toBe(200);
    const initBody = await json(init);
    expect(initBody.result.serverInfo).toEqual({ name: 'twiggy-genie', version: '1.0.0' });
    expect(['2025-11-25', '2026-07-28']).toContain(initBody.result.protocolVersion);

    const list = await POST(rpc('tools/list', {}, 2));
    const listBody = await json(list);
    const tools = listBody.result.tools as Array<{
      name: string;
      description: string;
      inputSchema: unknown;
      outputSchema: unknown;
    }>;
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_to_cart', 'cancel_order', 'get_menu', 'place_order',
      'preview_order', 'search_restaurants', 'track_order', 'view_cart',
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema).toBeDefined();
      expect(tool.outputSchema).toBeDefined();
      expect(tool.description.length).toBeGreaterThan(40);
    }
    const preview = tools.find((t) => t.name === 'preview_order')!;
    expect(preview.description).toContain('does not prove human consent');
    const place = tools.find((t) => t.name === 'place_order')!;
    expect(place.description).toContain('acknowledge_high_value');
  });

  it('runs the full ordering flow and returns structured content', async () => {
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const dish = dishes.find((d) => d.restaurantId === restaurant.id && d.vegType === 'veg')!;

    const search = await json(await POST(rpc('tools/call', {
      name: 'search_restaurants',
      arguments: { max_price: 400, limit: 20 },
    }, 3)));
    expect(search.result.isError).toBeUndefined();
    expect(search.result.structuredContent.city).toBe('Bengaluru');
    expect(JSON.stringify(search.result.structuredContent)).not.toContain('IMPORTANT:');

    const menu = await json(await POST(rpc('tools/call', {
      name: 'get_menu',
      arguments: { restaurant_id: restaurant.id },
    }, 10)));
    expect(menu.result.structuredContent.restaurant.id).toBe(restaurant.id);
    expect(JSON.stringify(menu.result.structuredContent)).not.toContain('IMPORTANT:');

    const added = await json(await POST(rpc('tools/call', {
      name: 'add_to_cart',
      arguments: { dish_id: dish.id, quantity: 2, mode: 'add' },
    }, 4)));
    expect(added.result.structuredContent.total).toBe(dish.price * 2);
    expect(added.result.structuredContent.lines[0].safety_checks).toBeDefined();

    const cart = await json(await POST(rpc('tools/call', {
      name: 'view_cart',
      arguments: {},
    }, 11)));
    expect(cart.result.structuredContent.total).toBe(dish.price * 2);

    const preview = await json(await POST(rpc('tools/call', {
      name: 'preview_order',
      arguments: {},
    }, 5)));
    const confirmationId = preview.result.structuredContent.confirmation_id;
    expect(confirmationId).toMatch(/^cnf_/);

    const placed = await json(await POST(rpc('tools/call', {
      name: 'place_order',
      arguments: { confirmation_id: confirmationId },
    }, 6)));
    expect(placed.result.structuredContent.status).toBe('PLACED');

    const tracked = await json(await POST(rpc('tools/call', {
      name: 'track_order',
      arguments: { order_id: placed.result.structuredContent.order_id },
    }, 7)));
    expect(tracked.result.structuredContent.order_id).toBe(placed.result.structuredContent.order_id);

    const cancelled = await json(await POST(rpc('tools/call', {
      name: 'cancel_order',
      arguments: { order_id: placed.result.structuredContent.order_id },
    }, 8)));
    expect(cancelled.result.structuredContent.status).toBe('CANCELLED');

    const logs = await store.listToolLogs(userId);
    expect(new Set(logs.map((l) => l.tool)).size).toBe(8);
  });

  it('returns stable error codes and next_step guidance', async () => {
    const allergenUserToken = await new AccountService(store).createEvalUser(
      { profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' } },
      'mcp-err',
    );
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const blocked = dishes.find((d) => d.restaurantId === restaurant.id && d.vegType === 'veg' && d.allergens.includes('peanut'))!;
    const body = JSON.stringify({
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'add_to_cart', arguments: { dish_id: blocked.id, quantity: 1, mode: 'add' } },
    });
    const res = await POST(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${allergenUserToken}`,
        'mcp-protocol-version': '2025-11-25',
      },
      body,
    }));
    const parsed = await json(res);
    expect(parsed.result.isError).toBe(true);
    expect(parsed.result.structuredContent.code).toBe('ALLERGEN_BLOCKED');
    expect(parsed.result.structuredContent.next_step).toContain('Choose a different dish');
  });

  it('supports modern 2026-07-28 requests and GET/DELETE method handling', async () => {
    const res = await POST(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 10, method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.result.tools.length).toBe(8);

    const get = await GET(new Request('http://localhost/mcp', {
      headers: { authorization: `Bearer ${token}` },
    }));
    expect([200, 405, 406]).toContain(get.status);
    const del = await DELETE(new Request('http://localhost/mcp', {
      headers: { authorization: `Bearer ${token}` },
    }));
    expect([200, 405]).toContain(del.status);
  });
});
