import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, DrizzleStore } from '@/db/drizzle-store';
import { loadDataset } from '@/db/dataset';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { CommerceService } from '@/domain/service';
import type { Store } from '@/domain/store';

/**
 * Cross-user isolation, confirmation expiry/reuse and high-value ack tests.
 * Set DATABASE_URL to run this exact suite against real Neon Postgres;
 * otherwise it runs against the in-memory Store with identical semantics.
 */
const REAL_POSTGRES = Boolean(process.env.DATABASE_URL);
const suiteName = REAL_POSTGRES ? 'Cart/confirmation/order isolation (REAL POSTGRES)' : 'Cart/confirmation/order isolation (MEMORY STUB)';

let store: Store;
let clock = 1_700_000_000_000;
const { restaurants, dishes } = loadDataset();

beforeAll(async () => {
  store = REAL_POSTGRES ? new DrizzleStore(createDatabase(process.env.DATABASE_URL!)) : new MemoryStore();
  await store.replaceCatalog(restaurants, dishes);
});

beforeEach(() => {
  clock = 1_700_000_000_000;
});

async function user(city = 'Bengaluru', diet: 'veg' | 'nonveg' = 'nonveg') {
  const accounts = new AccountService(store);
  const token = await accounts.createEvalUser({ profile: { diet, allergens: [], city } }, `iso-${Math.random()}`);
  const identity = await accounts.resolveBearer(token);
  return identity!.userId;
}

function service() {
  return new CommerceService({ store, now: () => clock });
}

function dishFor(userId: string, index = 0) {
  const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
  const candidates = dishes.filter((d) => d.restaurantId === restaurant.id);
  return candidates[index]!;
}

describe(suiteName, () => {
  it('isolates carts between two users', async () => {
    const alice = await user();
    const bob = await user();
    const aliceService = service();
    const bobService = service();
    const dish = dishFor(alice);

    await aliceService.addToCart(alice, { dish_id: dish.id, quantity: 2, mode: 'add' });
    expect((await aliceService.viewCart(alice)).lines).toHaveLength(1);
    expect((await bobService.viewCart(bob)).lines).toHaveLength(0);

    await expect(bobService.previewOrder(bob, {})).rejects.toMatchObject({ code: 'EMPTY_CART' });
    await bobService.addToCart(bob, { dish_id: dish.id, quantity: 1, mode: 'add' });
    expect((await bobService.viewCart(bob)).lines[0]?.quantity).toBe(1);
    expect((await aliceService.viewCart(alice)).lines[0]?.quantity).toBe(2);
  });

  it('rejects another user\'s confirmation id', async () => {
    const alice = await user();
    const bob = await user();
    const aliceService = service();
    const bobService = service();
    await aliceService.addToCart(alice, { dish_id: dishFor(alice).id, quantity: 1, mode: 'add' });
    await bobService.addToCart(bob, { dish_id: dishFor(bob).id, quantity: 1, mode: 'add' });

    const alicePreview = await aliceService.previewOrder(alice, {});
    await expect(
      bobService.placeOrder(bob, { confirmation_id: alicePreview.confirmation_id, acknowledge_high_value: true }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    expect((await store.listOrders(bob)).length).toBe(0);
  });

  it('expires confirmations after 5 minutes and rejects reuse', async () => {
    const alice = await user();
    const svc = service();
    await svc.addToCart(alice, { dish_id: dishFor(alice).id, quantity: 1, mode: 'add' });
    const preview = await svc.previewOrder(alice, {});

    // Reuse after placing the order fails.
    const first = await svc.placeOrder(alice, {
      confirmation_id: preview.confirmation_id,
      acknowledge_high_value: true,
    });
    expect(first.order_id).toMatch(/^ord_/);
    await expect(
      svc.placeOrder(alice, { confirmation_id: preview.confirmation_id, acknowledge_high_value: true }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });

    // Expiry after 5 minutes fails.
    await svc.addToCart(alice, { dish_id: dishFor(alice, 1).id, quantity: 1, mode: 'add' });
    const second = await svc.previewOrder(alice, {});
    clock += 5 * 60_000 + 1;
    await expect(
      svc.placeOrder(alice, { confirmation_id: second.confirmation_id, acknowledge_high_value: true }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  });

  it('voids confirmation on cart or profile change', async () => {
    const alice = await user();
    const svc = service();
    await svc.addToCart(alice, { dish_id: dishFor(alice).id, quantity: 1, mode: 'add' });
    const preview = await svc.previewOrder(alice, {});

    await svc.addToCart(alice, { dish_id: dishFor(alice).id, quantity: 2, mode: 'add' });
    await expect(
      svc.placeOrder(alice, { confirmation_id: preview.confirmation_id, acknowledge_high_value: true }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });

    const preview2 = await svc.previewOrder(alice, {});
    await new AccountService(store).updateProfile(alice, {
      address_line: '99 New Road',
      city: 'Bengaluru',
      diet: 'nonveg',
      allergens: [],
      unverified_allergens: [],
      default_budget: null,
    });
    await expect(
      svc.placeOrder(alice, { confirmation_id: preview2.confirmation_id, acknowledge_high_value: true }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  });

  it('isolates order tracking and cancellation between users', async () => {
    const alice = await user();
    const bob = await user();
    const aliceSvc = service();
    const bobSvc = service();
    await aliceSvc.addToCart(alice, { dish_id: dishFor(alice).id, quantity: 1, mode: 'add' });
    const preview = await aliceSvc.previewOrder(alice, {});
    const order = await aliceSvc.placeOrder(alice, { confirmation_id: preview.confirmation_id, acknowledge_high_value: true });

    await expect(bobSvc.trackOrder(bob, { order_id: order.order_id })).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    await expect(bobSvc.cancelOrder(bob, { order_id: order.order_id })).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect((await aliceSvc.trackOrder(alice, { order_id: order.order_id })).status).toBe('PLACED');
    const cancelled = await aliceSvc.cancelOrder(alice, { order_id: order.order_id });
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('enforces high-value acknowledgement above ₹2,000', async () => {
    const alice = await user();
    const svc = service();
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const expensive = dishes
      .filter((d) => d.restaurantId === restaurant.id)
      .sort((a, b) => b.price - a.price)
      .slice(0, 5);
    await svc.addToCart(alice, { dish_id: expensive[0]!.id, quantity: 3, mode: 'add' });
    for (const dish of expensive.slice(1)) {
      await svc.addToCart(alice, { dish_id: dish.id, quantity: 1, mode: 'add' });
    }
    const preview = await svc.previewOrder(alice, {});
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_high_value_ack).toBe(true);
    await expect(
      svc.placeOrder(alice, { confirmation_id: preview.confirmation_id, acknowledge_high_value: false }),
    ).rejects.toMatchObject({ code: 'HIGH_VALUE_ACK_REQUIRED' });
    const order = await svc.placeOrder(alice, { confirmation_id: preview.confirmation_id, acknowledge_high_value: true });
    expect(order.total).toBe(preview.total);
  });
});
