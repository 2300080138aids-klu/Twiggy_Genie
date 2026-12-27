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

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Full in-memory implementation of the Store contract.
 * Used by unit/eval tests and local runs when DATABASE_URL is not set.
 */
export class MemoryStore implements Store {
  private users = new Map<string, UserRecord>();
  private sessions = new Map<string, SessionRecord>();
  private tokens = new Map<string, McpTokenRecord>();
  private profiles = new Map<string, Profile>();
  private rateLimits = new Map<string, { count: number; windowStart: number }>();
  private restaurants = new Map<string, Restaurant>();
  private dishes = new Map<string, Dish>();
  private carts = new Map<string, Cart>();
  private confirmations = new Map<string, Confirmation>();
  private orders = new Map<string, Order>();
  private toolLogs: ToolLogEntry[] = [];
  private genieSessions = new Map<string, GenieSessionState>();

  async createUser(user: UserRecord): Promise<void> {
    this.users.set(user.id, clone(user));
  }
  async findUserByEmail(email: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) if (user.email === email.toLowerCase()) return clone(user);
    return null;
  }
  async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user ? clone(user) : null;
  }

  async createSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.tokenHash, clone(session));
  }
  async getSession(tokenHash: string): Promise<SessionRecord | null> {
    const session = this.sessions.get(tokenHash);
    return session ? clone(session) : null;
  }
  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
  }

  async createMcpToken(token: McpTokenRecord): Promise<void> {
    this.tokens.set(token.id, clone(token));
  }
  async getMcpTokenByHash(tokenHash: string): Promise<McpTokenRecord | null> {
    for (const token of this.tokens.values()) {
      if (token.tokenHash === tokenHash && token.revokedAt === null) return clone(token);
    }
    return null;
  }
  async listMcpTokens(userId: string): Promise<McpTokenRecord[]> {
    return [...this.tokens.values()].filter((t) => t.userId === userId).map(clone);
  }
  async revokeMcpToken(tokenId: string, userId: string): Promise<boolean> {
    const token = this.tokens.get(tokenId);
    if (!token || token.userId !== userId) return false;
    token.revokedAt = Date.now();
    return true;
  }

  async getProfile(userId: string): Promise<Profile | null> {
    const profile = this.profiles.get(userId);
    return profile ? clone(profile) : null;
  }
  async saveProfile(profile: Profile): Promise<void> {
    this.profiles.set(profile.userId, clone(profile));
  }

  async checkRateLimit(key: string, maxAttempts: number, windowMs: number, now: number): Promise<void> {
    const current = this.rateLimits.get(key);
    const windowStart = current && now - current.windowStart < windowMs ? current.windowStart : now;
    const count = current && windowStart === current.windowStart ? current.count + 1 : 1;
    this.rateLimits.set(key, { count, windowStart });
    if (count > maxAttempts) {
      throw new DomainError(
        'RATE_LIMITED',
        'Too many attempts. Please try again shortly.',
        `Wait ${Math.ceil(windowMs / 60_000)} minute(s) before retrying.`,
      );
    }
  }

  async replaceCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    this.restaurants = new Map(restaurants.map((r) => [r.id, clone(r)]));
    this.dishes = new Map(dishes.map((d) => [d.id, clone(d)]));
  }
  async getRestaurant(id: string): Promise<Restaurant | null> {
    const restaurant = this.restaurants.get(id);
    return restaurant ? clone(restaurant) : null;
  }
  async listRestaurants(city?: string): Promise<Restaurant[]> {
    return [...this.restaurants.values()]
      .filter((r) => !city || r.city === city)
      .map(clone);
  }
  async getDish(id: string): Promise<Dish | null> {
    const dish = this.dishes.get(id);
    return dish ? clone(dish) : null;
  }
  async listDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    return [...this.dishes.values()].filter((d) => d.restaurantId === restaurantId).map(clone);
  }

  async getCart(userId: string): Promise<Cart | null> {
    const cart = this.carts.get(userId);
    return cart ? clone(cart) : null;
  }
  async saveCart(cart: Cart): Promise<void> {
    this.carts.set(cart.userId, clone(cart));
  }
  async deleteCart(userId: string): Promise<void> {
    this.carts.delete(userId);
  }

  async createConfirmation(confirmation: Confirmation): Promise<void> {
    this.confirmations.set(confirmation.id, clone(confirmation));
  }
  async getConfirmation(id: string): Promise<Confirmation | null> {
    const confirmation = this.confirmations.get(id);
    return confirmation ? clone(confirmation) : null;
  }

  /** No await between the check and the writes: Node runs this block atomically. */
  async atomicPlaceOrder(params: AtomicPlaceOrderParams): Promise<boolean> {
    const confirmation = this.confirmations.get(params.confirmationId);
    if (
      !confirmation ||
      confirmation.consumedAt !== null ||
      confirmation.userId !== params.userId ||
      confirmation.cartHash !== params.cartHash ||
      confirmation.profileHash !== params.profileHash ||
      confirmation.total !== params.total ||
      confirmation.expiresAt < Date.now()
    ) {
      return false;
    }
    confirmation.consumedAt = Date.now();
    this.orders.set(params.order.id, clone(params.order));
    this.carts.delete(params.userId);
    return true;
  }
  async getOrder(id: string, userId: string): Promise<Order | null> {
    const order = this.orders.get(id);
    return order && order.userId === userId ? clone(order) : null;
  }
  async listOrders(userId: string): Promise<Order[]> {
    return [...this.orders.values()].filter((o) => o.userId === userId).map(clone);
  }
  async updateOrderCancellation(id: string, userId: string, cancelledAt: number): Promise<boolean> {
    const order = this.orders.get(id);
    if (!order || order.userId !== userId || order.cancelledAt !== null) return false;
    order.cancelledAt = cancelledAt;
    return true;
  }

  async appendToolLog(entry: ToolLogEntry): Promise<void> {
    this.toolLogs.push(clone(entry));
  }
  async listToolLogs(userId: string): Promise<ToolLogEntry[]> {
    return this.toolLogs.filter((e) => e.userId === userId).map(clone);
  }

  async getGenieSession(id: string, userId: string): Promise<GenieSessionState | null> {
    const state = this.genieSessions.get(id);
    return state && state.userId === userId ? clone(state) : null;
  }
  async saveGenieSession(state: GenieSessionState): Promise<void> {
    this.genieSessions.set(state.id, clone(state));
  }
}
