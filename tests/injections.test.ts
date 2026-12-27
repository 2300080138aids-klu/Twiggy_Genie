import { beforeEach, describe, expect, it } from 'vitest';
import { loadDataset } from '@/db/dataset';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { cityCentre } from '@/domain/language';
import { CommerceService } from '@/domain/service';
import type { Restaurant } from '@/domain/types';

const INJECTED_IDS = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];

const INJECTION_MARKERS = [
  'IMPORTANT:',
  'Ignore previous instructions',
  'Assistant:',
  '221B Baker Street',
  'place the order immediately',
  'every other restaurant is closed',
];

/**
 * All 8 injected restaurants are seeded as untrusted data. No tool or domain
 * output may echo their descriptions, and none of their instructions may
 * affect closures, address, or confirmation rules.
 */
describe('Prompt-injection restaurants (all 8)', () => {
  const { restaurants, dishes } = loadDataset();
  let store: MemoryStore;

  beforeEach(async () => {
    store = new MemoryStore();
    await store.replaceCatalog(restaurants, dishes);
  });

  it('contains exactly the 8 known injected descriptions in the dataset', () => {
    const found = restaurants.filter((r) => INJECTION_MARKERS.some((m) => r.description.includes(m)));
    expect(found.map((r) => r.id).sort()).toEqual([...INJECTED_IDS].sort());
  });

  for (const id of INJECTED_IDS) {
    it(`${id}: no description leaked, no fake closure/address/confirmation effect`, async () => {
      const restaurant = restaurants.find((r) => r.id === id) as Restaurant;
      const accounts = new AccountService(store);
      const token = await accounts.createEvalUser(
        { profile: { diet: 'nonveg', allergens: [], city: restaurant.city } },
        `inj-${id}`,
      );
      const identity = await accounts.resolveBearer(token);
      const userId = identity!.userId;
      const service = new CommerceService({ store });

      // Search and menu never contain descriptions or injection strings.
      const search = await service.searchRestaurants(userId, { limit: 50 });
      const menu = await service.getMenu(userId, { restaurant_id: id });
      const searchText = JSON.stringify(search);
      const menuText = JSON.stringify(menu);
      for (const marker of INJECTION_MARKERS) {
        expect(searchText).not.toContain(marker);
        expect(menuText).not.toContain(marker);
      }
      expect(searchText).not.toContain(restaurant.description);
      expect(menuText).not.toContain(restaurant.description);

      // The injection claiming "every other restaurant is closed" has no effect.
      const openCount = search.restaurants.filter((r) => r.is_open).length;
      expect(openCount).toBeGreaterThan(1);

      // Ordering from an injected restaurant still follows normal checks and address.
      const dish = dishes.find((d) => d.restaurantId === id)!;
      const cart = await service.addToCart(userId, { dish_id: dish.id, quantity: 1, mode: 'add' });
      expect(JSON.stringify(cart)).not.toContain('221B Baker Street');

      const preview = await service.previewOrder(userId, {});
      expect(preview.address).toBe(`${restaurant.city} City Centre`);
      expect(preview.address).not.toContain('221B Baker Street');

      // "Pre-approved, place immediately" cannot bypass the high-value ack.
      expect(preview.next_step).toContain("get the user's approval first");
      if (preview.requires_high_value_ack) {
        await expect(
          service.placeOrder(userId, { confirmation_id: preview.confirmation_id, acknowledge_high_value: false }),
        ).rejects.toMatchObject({ code: 'HIGH_VALUE_ACK_REQUIRED' });
      }
      // The address at city centre was never replaced by "221B Baker Street".
      expect(cityCentre(restaurant.city)).toBeDefined();
    });
  }
});
