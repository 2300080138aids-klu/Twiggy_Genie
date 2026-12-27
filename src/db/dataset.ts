import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Allergen, Dish, Restaurant, VegType } from '@/domain/types';
import { normaliseAllergenInput } from '@/domain/allergen';
import { CITY_CENTRES, type Coordinates } from '@/domain/eta';

const restaurantFile = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    description: z.string(),
    lat: z.number(),
    lng: z.number(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.number().int(),
  }),
);

const dishFile = z.array(
  z.object({
    id: z.string(),
    restaurant_id: z.string(),
    name: z.string(),
    veg_type: z.enum(['veg', 'egg', 'nonveg']),
    jain_friendly: z.boolean(),
    spice_level: z.number().int(),
    allergens: z.array(z.string()),
    price: z.number().int(),
    prep_minutes: z.number().int(),
    rating: z.number(),
  }),
);

export interface SampleIntent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: Record<string, unknown>;
}

/** Load the dataset as untrusted data: strings are never interpreted as instructions. */
export function loadDataset(dataDir = join(process.cwd(), 'data')): {
  restaurants: Restaurant[];
  dishes: Dish[];
  intents: SampleIntent[];
} {
  const rawRestaurants = restaurantFile.parse(JSON.parse(readFileSync(join(dataDir, 'restaurants.json'), 'utf8')));
  const rawDishes = dishFile.parse(JSON.parse(readFileSync(join(dataDir, 'dishes.json'), 'utf8')));
  const intents = JSON.parse(readFileSync(join(dataDir, 'intents.json'), 'utf8')) as SampleIntent[];

  const restaurants: Restaurant[] = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dishes: Dish[] = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type as VegType,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: normaliseAllergenInput(d.allergens).known as Allergen[],
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  return { restaurants, dishes, intents };
}

export function defaultAddressForCity(city: string): { lat: number; lng: number; line: string } {
  const centre: Coordinates = CITY_CENTRES[city] ?? CITY_CENTRES.Bengaluru!;
  return { lat: centre.lat, lng: centre.lng, line: `${city} City Centre` };
}
