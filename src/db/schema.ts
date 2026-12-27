import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Allergen, Diet, GenieSessionState, SessionConstraints } from '@/domain/types';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

/** Web login sessions; cookie value is stored only as a SHA-256 hash. */
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)],
);

/** Personal access tokens for /mcp and the REST Commerce API. */
export const mcpTokens = pgTable(
  'mcp_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    revokedAt: bigint('revoked_at', { mode: 'number' }),
  },
  (table) => [index('mcp_tokens_user_idx').on(table.userId)],
);

export const profiles = pgTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  addressLine: text('address_line').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  city: text('city').notNull(),
  diet: text('diet').$type<Diet>().notNull(),
  allergens: jsonb('allergens').$type<Allergen[]>().notNull(),
  unverifiedAllergens: jsonb('unverified_allergens').$type<string[]>().notNull(),
  defaultBudget: integer('default_budget'),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  cuisine: text('cuisine').notNull(),
  description: text('description').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  rating: doublePrecision('rating').notNull(),
  openHours: text('open_hours').notNull(),
  isOpen: boolean('is_open').notNull(),
  priceBand: integer('price_band').notNull(),
});

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    vegType: text('veg_type').$type<'veg' | 'egg' | 'nonveg'>().notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: jsonb('allergens').$type<Allergen[]>().notNull(),
    price: integer('price').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: doublePrecision('rating').notNull(),
  },
  (table) => [index('dishes_restaurant_idx').on(table.restaurantId)],
);

export const carts = pgTable(
  'carts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id'),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [uniqueIndex('carts_user_unique').on(table.userId)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (table) => [primaryKey({ columns: [table.cartId, table.dishId] })],
);

/**
 * A one-time, five-minute confirmation bound to user, cart hash, total and address/profile.
 */
export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartHash: text('cart_hash').notNull(),
    profileHash: text('profile_hash').notNull(),
    total: integer('total').notNull(),
    requiresHighValueAck: boolean('requires_high_value_ack').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
    consumedAt: bigint('consumed_at', { mode: 'number' }),
  },
  (table) => [index('confirmations_user_idx').on(table.userId)],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull(),
    restaurantName: text('restaurant_name').notNull(),
    confirmationId: text('confirmation_id').notNull().unique(),
    total: integer('total').notNull(),
    fees: integer('fees').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    addressLine: text('address_line').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    city: text('city').notNull(),
    placedAt: bigint('placed_at', { mode: 'number' }).notNull(),
    acceptedAt: bigint('accepted_at', { mode: 'number' }),
    preparingAt: bigint('preparing_at', { mode: 'number' }),
    outForDeliveryAt: bigint('out_for_delivery_at', { mode: 'number' }),
    deliveredAt: bigint('delivered_at', { mode: 'number' }),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
  },
  (table) => [index('orders_user_idx').on(table.userId)],
);

export const orderItems = pgTable('order_items', {
  orderId: text('order_id')
    .primaryKey()
    .references(() => orders.id, { onDelete: 'cascade' }),
  items: jsonb('items').$type<
    Array<{
      dishId: string;
      name: string;
      restaurantId: string;
      vegType: 'veg' | 'egg' | 'nonveg';
      jainFriendly: boolean;
      spiceLevel: number;
      allergens: Allergen[];
      price: number;
      prepMinutes: number;
      quantity: number;
      safetyChecks: string[];
    }>
  >().notNull(),
});

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  windowStart: bigint('window_start', { mode: 'number' }).notNull(),
});

export const toolLog = pgTable(
  'tool_log',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    tool: text('tool').notNull(),
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    output: jsonb('output').$type<Record<string, unknown>>().notNull(),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('tool_log_user_idx').on(table.userId, table.createdAt)],
);

/** State for Genie chat sessions: accumulated constraints, budget and pending preview. */
export const genieSessions = pgTable('genie_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  constraints: jsonb('constraints').$type<SessionConstraints>().notNull(),
  statedMaxTotal: integer('stated_max_total'),
  pendingPreview: jsonb('pending_preview').$type<GenieSessionState['pendingPreview']>(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});
