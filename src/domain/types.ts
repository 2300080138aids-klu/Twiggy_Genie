/**
 * Core domain types. All money is integer rupees; all ids are preserved from data/.
 */

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export const ALLERGEN_VOCABULARY = [
  'peanut',
  'tree_nut',
  'soy',
  'dairy',
  'gluten',
  'egg',
  'shellfish',
] as const;
export type Allergen = (typeof ALLERGEN_VOCABULARY)[number];

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface Profile {
  userId: string;
  email: string;
  addressLine: string;
  lat: number;
  lng: number;
  city: string;
  diet: Diet;
  allergens: Allergen[];
  /** Allergens named by the user that are outside the verified vocabulary. */
  unverifiedAllergens: string[];
  defaultBudget: number | null;
  updatedAt: number;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Stored for data integrity only; never returned by any tool or API. */
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface CartLine {
  dishId: string;
  name: string;
  restaurantId: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  price: number;
  prepMinutes: number;
  quantity: number;
  safetyChecks: string[];
}

export interface Cart {
  id: string;
  userId: string;
  restaurantId: string | null;
  lines: CartLine[];
  updatedAt: number;
}

export interface Confirmation {
  id: string;
  userId: string;
  cartHash: string;
  profileHash: string;
  total: number;
  requiresHighValueAck: boolean;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
}

export interface Order {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  confirmationId: string;
  total: number;
  fees: number;
  etaMinutes: number;
  addressLine: string;
  lat: number;
  lng: number;
  city: string;
  items: CartLine[];
  placedAt: number;
  acceptedAt: number | null;
  preparingAt: number | null;
  outForDeliveryAt: number | null;
  deliveredAt: number | null;
  cancelledAt: number | null;
}

/** Constraints accumulated across a Genie chat session. */
export interface SessionConstraints {
  cuisine?: string;
  query?: string;
  veg?: boolean;
  minSpice?: number;
  maxSpice?: number;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  diet?: Diet;
  allergens?: Allergen[];
  unverifiedAllergens?: string[];
}

export interface GenieSessionState {
  id: string;
  userId: string;
  constraints: SessionConstraints;
  /** Stated spending limit parsed from chat; enforced in preview by server code. */
  statedMaxTotal: number | null;
  pendingPreview: {
    confirmationId: string;
    total: number;
    requiresHighValueAck: boolean;
    highValueQuestionAsked: boolean;
    createdAt: number;
  } | null;
  updatedAt: number;
}
