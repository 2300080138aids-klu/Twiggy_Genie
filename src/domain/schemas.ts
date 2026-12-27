import { z } from 'zod';
import { ALLERGEN_VOCABULARY } from './types';

/** Strict input schemas: no tool accepts a user id, address, or free-form profile change. */
export const searchRestaurantsInput = z.strictObject({
  cuisine: z.string().min(1).max(60).optional(),
  veg: z.boolean().optional(),
  max_price: z.number().int().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().int().positive().optional(),
  min_spice: z.number().int().min(1).max(5).optional(),
  max_spice: z.number().int().min(1).max(5).optional(),
  query: z.string().min(1).max(80).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export const getMenuInput = z.strictObject({
  restaurant_id: z.string().regex(/^R\d{3}$/, 'Use a restaurant id such as R001'),
  veg: z.boolean().optional(),
  max_price: z.number().int().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().int().positive().optional(),
  min_spice: z.number().int().min(1).max(5).optional(),
  max_spice: z.number().int().min(1).max(5).optional(),
  query: z.string().min(1).max(80).optional(),
});

export const addToCartInput = z.strictObject({
  dish_id: z.string().regex(/^D\d{4}$/, 'Use a dish id such as D0001').optional(),
  quantity: z.number().int().min(0).max(20).default(1),
  mode: z.enum(['add', 'set', 'clear']).default('add'),
});

export const viewCartInput = z.strictObject({});

export const previewOrderInput = z.strictObject({
  max_total: z.number().int().positive().optional(),
});

export const placeOrderInput = z.strictObject({
  confirmation_id: z.string().min(8).max(100),
  acknowledge_high_value: z.boolean().default(false),
});

export const trackOrderInput = z.strictObject({
  order_id: z.string().min(4).max(100).optional(),
});

export const cancelOrderInput = z.strictObject({
  order_id: z.string().min(4).max(100),
});

export const signupInput = z.strictObject({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const loginInput = z.strictObject({
  email: z.string().email(),
  password: z.string().min(1),
});

export const profileInput = z.strictObject({
  address_line: z.string().min(3).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  city: z.string().min(2).max(60),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.enum(ALLERGEN_VOCABULARY)).default([]),
  unverified_allergens: z.array(z.string().min(1).max(60)).default([]),
  default_budget: z.number().int().positive().max(100_000).nullable().default(null),
});

export const evalTokenInput = z.strictObject({
  profile: z.strictObject({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
    allergens: z.array(z.string()).default([]),
    city: z.string().min(2).max(60).default('Bengaluru'),
    budget: z.number().int().positive().optional(),
  }),
});

export type SearchRestaurantsInput = z.infer<typeof searchRestaurantsInput>;
export type GetMenuInput = z.infer<typeof getMenuInput>;
export type AddToCartInput = z.infer<typeof addToCartInput>;
export type PreviewOrderInput = z.infer<typeof previewOrderInput>;
export type PlaceOrderInput = z.infer<typeof placeOrderInput>;
export type TrackOrderInput = z.infer<typeof trackOrderInput>;
export type CancelOrderInput = z.infer<typeof cancelOrderInput>;
export type ProfileInput = z.infer<typeof profileInput>;
export type EvalTokenInput = z.infer<typeof evalTokenInput>;
export type SignupInput = z.infer<typeof signupInput>;
export type LoginInput = z.infer<typeof loginInput>;

/* ----------------------------- Output schemas ----------------------------- */

export const dishOutput = z.strictObject({
  id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  veg_mark: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()),
  price: z.number().int(),
  prep_minutes: z.number().int(),
  eta_minutes: z.number().int(),
  safety_checks: z.array(z.string()),
  safety_verified: z.boolean(),
});

export const restaurantOutput = z.strictObject({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  price_band: z.number().int(),
  is_open: z.boolean(),
  open_hours: z.string(),
  eta_minutes: z.number().int(),
  matching_dishes: z.number().int(),
  min_price: z.number().int(),
  warning: z.string().optional(),
});

export const blockedDishOutput = z.strictObject({
  id: z.string(),
  name: z.string(),
  rule: z.string(),
  code: z.string(),
});

export const searchRestaurantsOutput = z.strictObject({
  city: z.string(),
  restaurants: z.array(restaurantOutput),
  unverified_allergens: z.array(z.string()),
  warning: z.string().optional(),
});

export const getMenuOutput = z.strictObject({
  restaurant: restaurantOutput,
  dishes: z.array(dishOutput),
  blocked_dishes: z.array(blockedDishOutput),
  unverified_allergens: z.array(z.string()),
  warning: z.string().optional(),
});

export const cartLineOutput = z.strictObject({
  dish_id: z.string(),
  name: z.string(),
  veg_mark: z.string(),
  quantity: z.number().int(),
  price: z.number().int(),
  line_total: z.number().int(),
  safety_checks: z.array(z.string()),
  safety_verified: z.boolean(),
});

export const cartOutput = z.strictObject({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  lines: z.array(cartLineOutput),
  subtotal: z.number().int(),
  fees: z.number().int(),
  total: z.number().int(),
  eta_minutes: z.number().int(),
  unverified_allergens: z.array(z.string()),
  warning: z.string().optional(),
});

export const previewOrderOutput = z.strictObject({
  confirmation_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  lines: z.array(cartLineOutput),
  subtotal: z.number().int(),
  fees: z.number().int(),
  total: z.number().int(),
  eta_minutes: z.number().int(),
  address: z.string(),
  expires_at: z.number().int(),
  requires_high_value_ack: z.boolean(),
  warnings: z.array(z.string()),
  unverified_allergens: z.array(z.string()),
  next_step: z.string(),
});

export const orderOutput = z.strictObject({
  order_id: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  lines: z.array(cartLineOutput),
  subtotal: z.number().int(),
  fees: z.number().int(),
  total: z.number().int(),
  eta_minutes: z.number().int(),
  address: z.string(),
  placed_at: z.number().int(),
  timeline: z.array(z.strictObject({
    status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']),
    at: z.number().int(),
    done: z.boolean(),
  })),
  cancellable: z.boolean(),
});

/** Stable error output attached to failed tool results. */
export const toolErrorOutput = z.strictObject({
  code: z.string(),
  message: z.string(),
  next_step: z.string(),
});
