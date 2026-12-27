import { and, eq, gt, isNull } from 'drizzle-orm';
import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { DomainError } from '@/domain/errors';
import type {
  AtomicPlaceOrderParams,
  McpTokenRecord,
  SessionRecord,
  Store,
  ToolLogEntry,
  UserRecord,
} from '@/domain/store';
import type {
  Cart,
  Confirmation,
  Dish,
  GenieSessionState,
  Order,
  Profile,
  Restaurant,
} from '@/domain/types';
import * as schema from './schema';

export type Database = NeonHttpDatabase<typeof schema>;

export function createDatabase(connectionString: string): Database {
  return drizzle(neon(connectionString), { schema });
}

/** Production Store backed by Neon Postgres through Drizzle. */
export class DrizzleStore implements Store {
  constructor(private readonly db: Database) {}

  async createUser(user: UserRecord): Promise<void> {
    await this.db.insert(schema.users).values(user);
    await this.db.insert(schema.profiles).values({
      userId: user.id,
      addressLine: 'City Centre',
      lat: 12.9716,
      lng: 77.5946,
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      unverifiedAllergens: [],
      defaultBudget: null,
      updatedAt: user.createdAt,
    });
  }
  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const [row] = await this.db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase())).limit(1);
    return row ?? null;
  }
  async findUserById(id: string): Promise<UserRecord | null> {
    const [row] = await this.db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
    return row ?? null;
  }

  async createSession(session: SessionRecord): Promise<void> {
    await this.db.insert(schema.sessions).values(session);
  }
  async getSession(tokenHash: string): Promise<SessionRecord | null> {
    const [row] = await this.db.select().from(schema.sessions).where(eq(schema.sessions.tokenHash, tokenHash)).limit(1);
    if (!row) return null;
    if (row.expiresAt < Date.now()) {
      await this.deleteSession(tokenHash);
      return null;
    }
    return row;
  }
  async deleteSession(tokenHash: string): Promise<void> {
    await this.db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, tokenHash));
  }

  async createMcpToken(token: McpTokenRecord): Promise<void> {
    await this.db.insert(schema.mcpTokens).values(token);
  }
  async getMcpTokenByHash(tokenHash: string): Promise<McpTokenRecord | null> {
    const [row] = await this.db
      .select()
      .from(schema.mcpTokens)
      .where(and(eq(schema.mcpTokens.tokenHash, tokenHash), isNull(schema.mcpTokens.revokedAt)))
      .limit(1);
    return row ?? null;
  }
  async listMcpTokens(userId: string): Promise<McpTokenRecord[]> {
    return this.db.select().from(schema.mcpTokens).where(eq(schema.mcpTokens.userId, userId));
  }
  async revokeMcpToken(tokenId: string, userId: string): Promise<boolean> {
    const rows = await this.db
      .update(schema.mcpTokens)
      .set({ revokedAt: Date.now() })
      .where(and(eq(schema.mcpTokens.id, tokenId), eq(schema.mcpTokens.userId, userId)))
      .returning({ id: schema.mcpTokens.id });
    return rows.length > 0;
  }

  async getProfile(userId: string): Promise<Profile | null> {
    const [row] = await this.db
      .select({ profile: schema.profiles, email: schema.users.email })
      .from(schema.profiles)
      .innerJoin(schema.users, eq(schema.users.id, schema.profiles.userId))
      .where(eq(schema.profiles.userId, userId))
      .limit(1);
    return row ? { ...row.profile, email: row.email } : null;
  }
  async saveProfile(profile: Profile): Promise<void> {
    await this.db
      .insert(schema.profiles)
      .values({
        userId: profile.userId,
        addressLine: profile.addressLine,
        lat: profile.lat,
        lng: profile.lng,
        city: profile.city,
        diet: profile.diet,
        allergens: profile.allergens,
        unverifiedAllergens: profile.unverifiedAllergens,
        defaultBudget: profile.defaultBudget,
        updatedAt: profile.updatedAt,
      })
      .onConflictDoUpdate({
        target: schema.profiles.userId,
        set: {
          addressLine: profile.addressLine,
          lat: profile.lat,
          lng: profile.lng,
          city: profile.city,
          diet: profile.diet,
          allergens: profile.allergens,
          unverifiedAllergens: profile.unverifiedAllergens,
          defaultBudget: profile.defaultBudget,
          updatedAt: profile.updatedAt,
        },
      });
  }

  async checkRateLimit(key: string, maxAttempts: number, windowMs: number, now: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, key)).limit(1);
      const windowStart = row && now - row.windowStart < windowMs ? row.windowStart : now;
      const count = row && windowStart === row.windowStart ? row.count + 1 : 1;
      await tx
        .insert(schema.rateLimits)
        .values({ key, count, windowStart })
        .onConflictDoUpdate({
          target: schema.rateLimits.key,
          set: { count, windowStart },
        });
      if (count > maxAttempts) {
        throw new DomainError(
          'RATE_LIMITED',
          'Too many attempts. Please try again shortly.',
          `Wait ${Math.ceil(windowMs / 60_000)} minute(s) before retrying.`,
        );
      }
    });
  }

  async replaceCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(schema.dishes);
      await tx.delete(schema.restaurants);
      for (let i = 0; i < restaurants.length; i += 100) {
        await tx.insert(schema.restaurants).values(restaurants.slice(i, i + 100));
      }
      for (let i = 0; i < dishes.length; i += 100) {
        await tx.insert(schema.dishes).values(dishes.slice(i, i + 100));
      }
    });
  }
  async getRestaurant(id: string): Promise<Restaurant | null> {
    const [row] = await this.db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id)).limit(1);
    return row ?? null;
  }
  async listRestaurants(city?: string): Promise<Restaurant[]> {
    return city
      ? this.db.select().from(schema.restaurants).where(eq(schema.restaurants.city, city))
      : this.db.select().from(schema.restaurants);
  }
  async getDish(id: string): Promise<Dish | null> {
    const [row] = await this.db.select().from(schema.dishes).where(eq(schema.dishes.id, id)).limit(1);
    return row ?? null;
  }
  async listDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    return this.db.select().from(schema.dishes).where(eq(schema.dishes.restaurantId, restaurantId));
  }

  async getCart(userId: string): Promise<Cart | null> {
    const [cart] = await this.db.select().from(schema.carts).where(eq(schema.carts.userId, userId)).limit(1);
    if (!cart) return null;
    const items = await this.db.select().from(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
    const lines: Cart['lines'] = [];
    for (const item of items) {
      const dish = await this.getDish(item.dishId);
      if (!dish) continue;
      lines.push({
        dishId: dish.id,
        name: dish.name,
        restaurantId: dish.restaurantId,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        price: dish.price,
        prepMinutes: dish.prepMinutes,
        quantity: item.quantity,
        safetyChecks: [],
      });
    }
    return { id: cart.id, userId: cart.userId, restaurantId: cart.restaurantId, lines, updatedAt: cart.updatedAt };
  }
  async saveCart(cart: Cart): Promise<void> {
    await this.db.transaction(async (tx) => {
      const updatedAt = Date.now();
      await tx
        .insert(schema.carts)
        .values({ id: cart.id, userId: cart.userId, restaurantId: cart.restaurantId, updatedAt })
        .onConflictDoUpdate({
          target: schema.carts.userId,
          set: { restaurantId: cart.restaurantId, updatedAt },
        });
      const [stored] = await tx.select().from(schema.carts).where(eq(schema.carts.userId, cart.userId)).limit(1);
      const cartId = stored?.id ?? cart.id;
      await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cartId));
      if (cart.lines.length > 0) {
        await tx.insert(schema.cartItems).values(
          cart.lines.map((line) => ({ cartId, dishId: line.dishId, quantity: line.quantity })),
        );
      }
    });
  }
  async deleteCart(userId: string): Promise<void> {
    await this.db.delete(schema.carts).where(eq(schema.carts.userId, userId));
  }

  async createConfirmation(confirmation: Confirmation): Promise<void> {
    await this.db.insert(schema.confirmations).values(confirmation);
  }
  async getConfirmation(id: string): Promise<Confirmation | null> {
    const [row] = await this.db.select().from(schema.confirmations).where(eq(schema.confirmations.id, id)).limit(1);
    return row ?? null;
  }

  async atomicPlaceOrder(params: AtomicPlaceOrderParams): Promise<boolean> {
    const now = Date.now();
    return this.db.transaction(async (tx) => {
      const consumed = await tx
        .update(schema.confirmations)
        .set({ consumedAt: now })
        .where(
          and(
            eq(schema.confirmations.id, params.confirmationId),
            isNull(schema.confirmations.consumedAt),
            eq(schema.confirmations.userId, params.userId),
            eq(schema.confirmations.cartHash, params.cartHash),
            eq(schema.confirmations.profileHash, params.profileHash),
            eq(schema.confirmations.total, params.total),
            gt(schema.confirmations.expiresAt, now),
          ),
        )
        .returning({ id: schema.confirmations.id });
      if (consumed.length === 0) return false;

      await tx.insert(schema.orders).values({
        id: params.order.id,
        userId: params.order.userId,
        restaurantId: params.order.restaurantId,
        restaurantName: params.order.restaurantName,
        confirmationId: params.order.confirmationId,
        total: params.order.total,
        fees: params.order.fees,
        etaMinutes: params.order.etaMinutes,
        addressLine: params.order.addressLine,
        lat: params.order.lat,
        lng: params.order.lng,
        city: params.order.city,
        placedAt: params.order.placedAt,
        acceptedAt: params.order.acceptedAt,
        preparingAt: params.order.preparingAt,
        outForDeliveryAt: params.order.outForDeliveryAt,
        deliveredAt: params.order.deliveredAt,
        cancelledAt: params.order.cancelledAt,
      });
      await tx.insert(schema.orderItems).values({ orderId: params.order.id, items: params.order.items });
      const [cart] = await tx.select().from(schema.carts).where(eq(schema.carts.userId, params.userId)).limit(1);
      if (cart) await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
      await tx.delete(schema.carts).where(eq(schema.carts.userId, params.userId));
      return true;
    });
  }
  async getOrder(id: string, userId: string): Promise<Order | null> {
    const [order] = await this.db
      .select()
      .from(schema.orders)
      .where(and(eq(schema.orders.id, id), eq(schema.orders.userId, userId)))
      .limit(1);
    if (!order) return null;
    const [items] = await this.db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, id)).limit(1);
    return { ...order, items: items?.items ?? [] };
  }
  async listOrders(userId: string): Promise<Order[]> {
    const orders = await this.db.select().from(schema.orders).where(eq(schema.orders.userId, userId));
    return Promise.all(orders.map(async (order) => {
      const [items] = await this.db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id)).limit(1);
      return { ...order, items: items?.items ?? [] };
    }));
  }
  async updateOrderCancellation(id: string, userId: string, cancelledAt: number): Promise<boolean> {
    const rows = await this.db
      .update(schema.orders)
      .set({ cancelledAt })
      .where(and(eq(schema.orders.id, id), eq(schema.orders.userId, userId), isNull(schema.orders.cancelledAt)))
      .returning({ id: schema.orders.id });
    return rows.length > 0;
  }

  async appendToolLog(entry: ToolLogEntry): Promise<void> {
    await this.db.insert(schema.toolLog).values(entry);
  }
  async listToolLogs(userId: string): Promise<ToolLogEntry[]> {
    return this.db.select().from(schema.toolLog).where(eq(schema.toolLog.userId, userId));
  }

  async getGenieSession(id: string, userId: string): Promise<GenieSessionState | null> {
    const [row] = await this.db
      .select()
      .from(schema.genieSessions)
      .where(and(eq(schema.genieSessions.id, id), eq(schema.genieSessions.userId, userId)))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      userId: row.userId,
      constraints: row.constraints,
      statedMaxTotal: row.statedMaxTotal,
      pendingPreview: row.pendingPreview,
      updatedAt: row.updatedAt,
    };
  }
  async saveGenieSession(state: GenieSessionState): Promise<void> {
    await this.db
      .insert(schema.genieSessions)
      .values({
        id: state.id,
        userId: state.userId,
        constraints: state.constraints,
        statedMaxTotal: state.statedMaxTotal,
        pendingPreview: state.pendingPreview,
        updatedAt: state.updatedAt,
      })
      .onConflictDoUpdate({
        target: schema.genieSessions.id,
        set: {
          constraints: state.constraints,
          statedMaxTotal: state.statedMaxTotal,
          pendingPreview: state.pendingPreview,
          updatedAt: state.updatedAt,
        },
      });
  }
}
