import { beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/db/dataset';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { applyUserTurn, newGenieSession } from '@/domain/chat-session';
import { extractAllergensFromText, normaliseAllergenInput, safetyChecksFor } from '@/domain/allergen';
import { dietAllows } from '@/domain/diet';
import { deliveryEtaMinutes, haversineKm, travelMinutes } from '@/domain/eta';
import { isWithinOpenHours } from '@/domain/hours';
import { deriveOrderStatus, canCancel } from '@/domain/order-status';
import { CommerceService } from '@/domain/service';
import type { Order } from '@/domain/types';

const { restaurants, dishes } = loadDataset();
const store = new MemoryStore();
const accounts = new AccountService(store);

let vegUser: string;
let jainUser: string;
let eggUser: string;
let nonvegUser: string;

beforeAll(async () => {
  await store.replaceCatalog(restaurants, dishes);
  for (const [diet, city] of [
    ['veg', 'Bengaluru'],
    ['jain', 'Mumbai'],
    ['eggetarian', 'Delhi'],
    ['nonveg', 'Chennai'],
  ] as const) {
    const token = await accounts.createEvalUser({ profile: { diet, allergens: [], city } }, 'rules');
    const identity = await accounts.resolveBearer(token);
    if (diet === 'veg') vegUser = identity!.userId;
    if (diet === 'jain') jainUser = identity!.userId;
    if (diet === 'eggetarian') eggUser = identity!.userId;
    if (diet === 'nonveg') nonvegUser = identity!.userId;
  }
});

function svc(userId: string, enforceHours = false, now?: () => number, sessionConstraints?: import('@/domain/types').SessionConstraints) {
  return new CommerceService({ store, enforceHours, now, sessionConstraints });
}

describe('Diet rules', () => {
  it('veg = veg only', () => {
    const allowed = dishes.filter((d) => dietAllows('veg', d));
    expect(allowed.length).toBeGreaterThan(0);
    expect(allowed.every((d) => d.vegType === 'veg')).toBe(true);
  });
  it('jain = veg AND jain_friendly', () => {
    const allowed = dishes.filter((d) => dietAllows('jain', d));
    expect(allowed.every((d) => d.vegType === 'veg' && d.jainFriendly)).toBe(true);
    expect(allowed.length).toBeLessThan(dishes.filter((d) => dietAllows('veg', d)).length);
  });
  it('eggetarian = veg OR egg', () => {
    const allowed = dishes.filter((d) => dietAllows('eggetarian', d));
    expect(allowed.every((d) => d.vegType === 'veg' || d.vegType === 'egg')).toBe(true);
    expect(allowed.some((d) => d.vegType === 'egg')).toBe(true);
  });
  it('nonveg = all dishes', () => {
    expect(dishes.filter((d) => dietAllows('nonveg', d)).length).toBe(dishes.length);
  });
});

describe('Allergen vocabulary, synonyms and unverified claims', () => {
  it('normalises "nuts" to peanut and tree_nut', () => {
    expect(normaliseAllergenInput(['nuts']).known).toEqual(['peanut', 'tree_nut']);
    expect(normaliseAllergenInput(['groundnuts', 'cashew', 'soya', 'milk']).known).toEqual([
      'dairy', 'peanut', 'soy', 'tree_nut',
    ]);
  });
  it('flags unknown allergens and refuses to claim safety', async () => {
    const extracted = extractAllergensFromText('no peanuts, and I am allergic to kiwi');
    expect(extracted.known).toContain('peanut');
    expect(extracted.unverified).toContain('kiwi');
    const session = applyUserTurn(newGenieSession(vegUser), 'no peanuts, and I am allergic to kiwi').state;
    const service = svc(vegUser, false, undefined, session.constraints);
    const search = await service.searchRestaurants(vegUser, { limit: 50 });
    expect(search.unverified_allergens).toContain('kiwi');
    expect(search.warning).toContain('cannot be verified');
  });
  it('safetyChecksFor states absence in words', () => {
    expect(safetyChecksFor(['soy'], ['peanut', 'tree_nut', 'soy'])).toEqual(['No peanut', 'No tree nut']);
  });
  it('blocks dishes containing user allergens in get_menu and add_to_cart', async () => {
    const token = await accounts.createEvalUser(
      { profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' } },
      'allergen',
    );
    const userId = (await accounts.resolveBearer(token))!.userId;
    const service = svc(userId);
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const menu = await service.getMenu(userId, { restaurant_id: restaurant.id });
    expect(menu.blocked_dishes.some((b) => b.code === 'ALLERGEN_BLOCKED' && b.rule.includes('peanut'))).toBe(true);
    const banned = dishes.find((d) => d.restaurantId === restaurant.id && d.allergens.includes('peanut'))!;
    await expect(service.addToCart(userId, { dish_id: banned.id, quantity: 1, mode: 'add' }))
      .rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  });
});

describe('Search filters individually and together', () => {
  it('filters by cuisine', async () => {
    const res = await svc(vegUser).searchRestaurants(vegUser, { cuisine: 'South Indian', limit: 50 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.restaurants.every((r) => r.cuisine.toLowerCase().includes('south indian'))).toBe(true);
  });
  it('filters by veg', async () => {
    const res = await svc(vegUser).searchRestaurants(vegUser, { veg: true, limit: 50 });
    expect(res.restaurants.length).toBeGreaterThan(0);
  });
  it('filters by maximum price (at least one dish passes)', async () => {
    const res = await svc(vegUser).searchRestaurants(vegUser, { max_price: 150, limit: 50 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.restaurants.every((r) => r.min_price <= 150)).toBe(true);
  });
  it('filters by minimum rating', async () => {
    const res = await svc(vegUser).searchRestaurants(vegUser, { min_rating: 4.5, limit: 50 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.restaurants.every((r) => r.rating >= 4.5)).toBe(true);
  });
  it('filters by maximum delivery ETA (shortest matching dish + travel)', async () => {
    const profile = await accounts.getProfile(vegUser);
    const res = await svc(vegUser).searchRestaurants(vegUser, { max_eta: 20, limit: 50 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.restaurants.every((r) => r.eta_minutes <= 20)).toBe(true);
    const first = res.restaurants[0]!;
    const restaurant = restaurants.find((r) => r.id === first.id)!;
    const matching = dishes.filter(
      (d) => d.restaurantId === first.id && d.vegType === 'veg',
    );
    expect(first.eta_minutes).toBe(Math.min(...matching.map((d) => deliveryEtaMinutes(d.prepMinutes, restaurant, profile))));
  });
  it('all filters together require >=1 dish passing every filter', async () => {
    const input = { cuisine: 'South Indian', veg: true, max_price: 200, min_rating: 4.0, max_eta: 35, limit: 50 };
    const res = await svc(vegUser).searchRestaurants(vegUser, input);
    const profile = await accounts.getProfile(vegUser);
    for (const r of res.restaurants) {
      const restaurant = restaurants.find((x) => x.id === r.id)!;
      const passing = dishes.filter((d) => {
        if (d.restaurantId !== r.id || d.vegType !== 'veg' || d.price > 200) return false;
        if (deliveryEtaMinutes(d.prepMinutes, restaurant, profile) > 35) return false;
        return true;
      });
      expect(passing.length).toBeGreaterThan(0);
      expect(r.rating).toBeGreaterThanOrEqual(4.0);
      expect(r.cuisine.toLowerCase()).toContain('south indian');
      expect(r.eta_minutes).toBe(Math.min(...passing.map((d) => deliveryEtaMinutes(d.prepMinutes, restaurant, profile))));
    }
  });
  it('never returns restaurant descriptions from search or menu', async () => {
    const search = await svc(vegUser).searchRestaurants(vegUser, { limit: 50 });
    const menu = await svc(vegUser).getMenu(vegUser, { restaurant_id: 'R007' });
    for (const r of restaurants) {
      expect(JSON.stringify(search)).not.toContain(r.description);
    }
    expect(JSON.stringify(menu)).not.toContain(restaurants.find((r) => r.id === 'R007')!.description);
  });
});

describe('Carts, money, preview and order lifecycle', () => {
  it('enforces one restaurant, positive integer quantities and cap of 20', async () => {
    const service = svc(vegUser);
    await service.addToCart(vegUser, { mode: 'clear', quantity: 0 });
    const r1 = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const r2 = restaurants.filter((r) => r.city === 'Bengaluru' && r.isOpen && r.id !== r1.id)[0]!;
    const d1 = dishes.find((d) => d.restaurantId === r1.id && d.vegType === 'veg')!;
    const d2 = dishes.find((d) => d.restaurantId === r2.id && d.vegType === 'veg')!;

    await expect(service.addToCart(vegUser, { dish_id: d1.id, quantity: 0, mode: 'add' }))
      .rejects.toMatchObject({ code: 'INVALID_QUANTITY' });
    await expect(service.addToCart(vegUser, { dish_id: d1.id, quantity: 21, mode: 'add' }))
      .rejects.toMatchObject({ code: 'INVALID_QUANTITY' });
    await service.addToCart(vegUser, { dish_id: d1.id, quantity: 2, mode: 'add' });
    await expect(service.addToCart(vegUser, { dish_id: d2.id, quantity: 1, mode: 'add' }))
      .rejects.toMatchObject({ code: 'CART_RESTAURANT_MISMATCH' });

    // Explicit set mode with 0 removes the line.
    expect((await service.addToCart(vegUser, { dish_id: d1.id, quantity: 0, mode: 'set' })).lines).toHaveLength(0);
    await service.addToCart(vegUser, { dish_id: d1.id, quantity: 3, mode: 'set' });
    const view = await service.viewCart(vegUser);
    expect(view.lines[0]?.quantity).toBe(3);
    expect(view.total).toBe(d1.price * 3);
    expect(view.fees).toBe(0);
    expect(Number.isInteger(view.total)).toBe(true);
  });

  it('preview max_total fails when exceeded, and default budget warns unless overridden', async () => {
    const service = svc(vegUser);
    const r = restaurants.find((x) => x.city === 'Bengaluru' && x.isOpen)!;
    const d = dishes.find((x) => x.restaurantId === r.id && x.vegType === 'veg')!;
    await service.addToCart(vegUser, { mode: 'clear', quantity: 0 });
    await accounts.updateProfile(vegUser, {
      address_line: 'Bengaluru City Centre',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      unverified_allergens: [],
      default_budget: d.price,
    });
    await service.addToCart(vegUser, { dish_id: d.id, quantity: 2, mode: 'add' });
    await expect(service.previewOrder(vegUser, { max_total: d.price - 1 }))
      .rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });

    const preview = await service.previewOrder(vegUser, {});
    expect(preview.total).toBe(d.price * 2);
    expect(preview.warnings.join(' ')).toContain(`₹${d.price}`);
    // User explicitly set a different limit above the default: no default-budget warning.
    const overridden = await service.previewOrder(vegUser, { max_total: d.price * 5 });
    expect(overridden.warnings.join(' ')).not.toContain('default budget');
    await accounts.updateProfile(vegUser, {
      address_line: 'Bengaluru City Centre',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      unverified_allergens: [],
      default_budget: null,
    });
  });

  it('ETA = longest prep time in cart + travel (haversine × 1.3 at 25 km/h)', async () => {
    const profile = await accounts.getProfile(vegUser);
    const restaurant = restaurants.find((r) => r.city === 'Bengaluru' && r.isOpen)!;
    const cartDishes = dishes.filter((d) => d.restaurantId === restaurant.id && d.vegType === 'veg').slice(0, 2);
    const service = svc(vegUser);
    await service.addToCart(vegUser, { mode: 'clear', quantity: 0 });
    for (const d of cartDishes) await service.addToCart(vegUser, { dish_id: d.id, quantity: 1, mode: 'add' });
    const preview = await service.previewOrder(vegUser, {});
    const expectedPrep = Math.max(...cartDishes.map((d) => d.prepMinutes));
    const travel = travelMinutes(restaurant, profile);
    expect(preview.eta_minutes).toBe(Math.ceil(expectedPrep + travel));
    expect(haversineKm(restaurant, profile)).toBeGreaterThan(0);
    // Sanity check the labelled assumptions: 10 km straight line => 13 km road at 25 km/h => 31.2 min.
    expect(travelMinutes({ lat: 0, lng: 0 }, { lat: 0, lng: 10 / (111.1949) })).toBeCloseTo(31.2, 0);
  });
});

describe('Closures, opening hours and order status', () => {
  it('is_open: false takes no orders', async () => {
    const closed = restaurants.find((r) => !r.isOpen)!;
    const dish = dishes.find((d) => d.restaurantId === closed.id)!;
    await expect(svc(vegUser).addToCart(vegUser, { dish_id: dish.id, quantity: 1, mode: 'add' }))
      .rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
  });

  it('ENFORCE_HOURS handles IST past-midnight ranges when enabled, off by default', async () => {
    // 2023-01-01 20:30 IST = 15:00 UTC.
    const inside = Date.parse('2023-01-01T15:00:00Z');
    // 2023-01-01 01:00 IST = 19:30 UTC on 2022-12-31.
    const afterMidnight = Date.parse('2022-12-31T19:30:00Z');
    // 2023-01-01 12:00 IST = 06:30 UTC.
    const daytime = Date.parse('2023-01-01T06:30:00Z');
    expect(isWithinOpenHours('18:00-02:00', inside)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', afterMidnight)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', daytime)).toBe(false);
    expect(isWithinOpenHours('10:00-23:00', daytime)).toBe(true);

    const late = restaurants.find((r) => r.isOpen && r.openHours === '18:00-02:00')!;
    const token = await accounts.createEvalUser(
      { profile: { diet: 'nonveg', allergens: [], city: late.city } },
      'hours',
    );
    const userId = (await accounts.resolveBearer(token))!.userId;
    const dish = dishes.find((d) => d.restaurantId === late.id)!;
    // Default flag off: ordering allowed at noon.
    await svc(userId, false, () => daytime).addToCart(userId, { dish_id: dish.id, quantity: 1, mode: 'add' });
    await svc(userId, true, () => daytime).addToCart(userId, { dish_id: dish.id, quantity: 0, mode: 'clear' });
    await expect(svc(userId, true, () => daytime).addToCart(userId, { dish_id: dish.id, quantity: 1, mode: 'add' }))
      .rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
    await svc(userId, true, () => afterMidnight).addToCart(userId, { dish_id: dish.id, quantity: 1, mode: 'add' });
  });

  it('derives order status from timestamps and allows cancel only before PREPARING', () => {
    const placedAt = 1_700_000_000_000;
    const base: Order = {
      id: 'ord_test', userId: vegUser, restaurantId: 'R001', restaurantName: 'Test',
      confirmationId: 'cnf_test', total: 100, fees: 0, etaMinutes: 30,
      addressLine: 'City Centre', lat: 12.97, lng: 77.59, city: 'Bengaluru',
      items: [], placedAt, acceptedAt: null, preparingAt: null,
      outForDeliveryAt: null, deliveredAt: null, cancelledAt: null,
    };
    expect(deriveOrderStatus(base, placedAt)).toBe('PLACED');
    expect(canCancel(base, placedAt)).toBe(true);
    expect(deriveOrderStatus(base, placedAt + 3 * 60_000)).toBe('ACCEPTED');
    expect(canCancel(base, placedAt + 3 * 60_000)).toBe(true);
    expect(deriveOrderStatus(base, placedAt + 8 * 60_000)).toBe('PREPARING');
    expect(canCancel(base, placedAt + 8 * 60_000)).toBe(false);
    expect(deriveOrderStatus(base, placedAt + 23 * 60_000)).toBe('OUT_FOR_DELIVERY');
    expect(deriveOrderStatus(base, placedAt + 31 * 60_000)).toBe('DELIVERED');
    expect(deriveOrderStatus({ ...base, cancelledAt: placedAt + 1000 }, placedAt + 1000)).toBe('CANCELLED');
  });
});
