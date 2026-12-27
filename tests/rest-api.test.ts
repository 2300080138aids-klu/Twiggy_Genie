import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadDataset } from '@/db/dataset';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { newGenieSession } from '@/domain/chat-session';
import { setStore } from '@/db';
import { GET as searchGet, POST as searchPost } from '@/app/api/restaurants/route';
import { GET as menuGet } from '@/app/api/restaurants/[id]/menu/route';
import { GET as cartGet, POST as cartPost } from '@/app/api/cart/route';
import { POST as previewPost } from '@/app/api/preview/route';
import { GET as ordersGet, POST as ordersPost } from '@/app/api/orders/route';
import { POST as cancelPost } from '@/app/api/orders/cancel/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';

const { restaurants, dishes } = loadDataset();
const store = new MemoryStore();
let token: string;
let userId: string;

const auth = () => ({ authorization: `Bearer ${token}` });
const req = (path: string, init: RequestInit = {}) =>
  new Request(`http://localhost${path}`, init);

beforeAll(async () => {
  setStore(store);
  await store.replaceCatalog(restaurants, dishes);
  token = await new AccountService(store).createEvalUser(
    { profile: { diet: 'veg', allergens: [], city: 'Bengaluru' } },
    'rest',
  );
  userId = (await new AccountService(store).resolveBearer(token))!.userId;
});

beforeEach(async () => {
  await store.deleteCart(userId);
});

describe('REST Commerce API (thin adapters over domain)', () => {
  it('requires authentication and returns stable error codes', async () => {
    const res = await searchGet(req('/api/restaurants'));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('AUTH_REQUIRED');
  });

  it('rejects extra fields such as user_id via strict schemas', async () => {
    const res = await searchPost(req('/api/restaurants', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify({ max_price: 200, user_id: 'usr_someone_else' }),
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('INVALID_INPUT');
  });

  it('serves search and menu with diet/allergen filtering and no descriptions', async () => {
    const res = await searchGet(req('/api/restaurants?cuisine=South%20Indian&max_price=300&limit=50', { headers: auth() }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.city).toBe('Bengaluru');
    expect(body.restaurants.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain('IMPORTANT:');

    const menu = await menuGet(
      req('/api/restaurants/R007/menu', { headers: auth() }),
      { params: Promise.resolve({ id: 'R007' }) },
    );
    expect(menu.status).toBe(200);
    const menuBody = await menu.json();
    expect(menuBody.restaurant.id).toBe('R007');
    expect(JSON.stringify(menuBody)).not.toContain('221B Baker Street');
  });

  it('serves cart, preview, place and cancel with a server-side session budget', async () => {
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const dish = dishes.find((d) => d.restaurantId === restaurant.id && d.vegType === 'veg')!;

    const added = await cartPost(req('/api/cart', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify({ dish_id: dish.id, quantity: 2, mode: 'add' }),
    }));
    expect(added.status).toBe(200);
    expect((await added.json()).total).toBe(dish.price * 2);

    // Stated budget from chat is stored in the Genie session, never in tool args.
    const session = newGenieSession(userId);
    session.statedMaxTotal = dish.price;
    await store.saveGenieSession(session);
    const blocked = await previewPost(req('/api/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth(), 'x-genie-session': session.id },
      body: JSON.stringify({}),
    }));
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).code).toBe('BUDGET_EXCEEDED');

    // Without the chat budget, preview succeeds and place_order consumes it.
    const preview = await previewPost(req('/api/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify({}),
    }));
    expect(preview.status).toBe(200);
    const previewBody = await preview.json();
    expect(previewBody.confirmation_id).toMatch(/^cnf_/);
    expect(previewBody.requires_high_value_ack).toBe(false);

    const placed = await ordersPost(req('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify({ confirmation_id: previewBody.confirmation_id }),
    }));
    expect(placed.status).toBe(200);
    const order = await placed.json();
    expect(order.status).toBe('PLACED');
    expect(order.total).toBe(dish.price * 2);

    const tracked = await ordersGet(req(`/api/orders?order_id=${order.order_id}`, { headers: auth() }));
    expect((await tracked.json()).status).toBe('PLACED');

    const cancelled = await cancelPost(req('/api/orders/cancel', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify({ order_id: order.order_id }),
    }));
    expect((await cancelled.json()).status).toBe('CANCELLED');
  });

  it('POST /api/eval/token returns exactly {"token": "..."}', async () => {
    const res = await evalTokenPost(req('/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profile: { diet: 'jain', allergens: ['nuts'], city: 'Pune' } }),
    }));
    expect(res.status).toBe(201);
    expect(Object.keys(await res.json())).toEqual(['token']);
  });

  it('logs every tool call with duration and error code', async () => {
    const logs = await store.listToolLogs(userId);
    const tools = logs.map((l) => l.tool);
    expect(tools).toContain('search_restaurants');
    expect(tools).toContain('get_menu');
    expect(tools).toContain('add_to_cart');
    expect(tools).toContain('preview_order');
    expect(tools).toContain('place_order');
    expect(tools).toContain('track_order');
    expect(tools).toContain('cancel_order');
    expect(logs.every((l) => l.durationMs >= 0)).toBe(true);
    expect(logs.some((l) => l.errorCode === 'BUDGET_EXCEEDED')).toBe(true);
    expect((await store.listToolLogs('anonymous')).some((l) => l.errorCode === 'AUTH_REQUIRED')).toBe(true);
  });
});
