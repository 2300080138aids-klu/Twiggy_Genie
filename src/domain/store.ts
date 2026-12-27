import type {
  Cart,
  Confirmation,
  Dish,
  GenieSessionState,
  Order,
  Profile,
  Restaurant,
} from './types';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: number;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: number;
  createdAt: number;
}

export interface McpTokenRecord {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  createdAt: number;
  revokedAt: number | null;
}

export interface ToolLogEntry {
  id: string;
  userId: string;
  tool: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  errorCode: string | null;
  durationMs: number;
  createdAt: number;
}

export interface AtomicPlaceOrderParams {
  confirmationId: string;
  userId: string;
  cartHash: string;
  profileHash: string;
  total: number;
  now: number;
  order: Order;
}

/**
 * Persistence contract implemented by Drizzle/Neon (production) and by an
 * in-memory store (tests and local runs without DATABASE_URL).
 * No method accepts a caller-supplied user id for reads except where the
 * authenticated user id has already been derived by auth.
 */
export interface Store {
  createUser(user: UserRecord): Promise<void>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;

  createSession(session: SessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;

  createMcpToken(token: McpTokenRecord): Promise<void>;
  getMcpTokenByHash(tokenHash: string): Promise<McpTokenRecord | null>;
  listMcpTokens(userId: string): Promise<McpTokenRecord[]>;
  revokeMcpToken(tokenId: string, userId: string): Promise<boolean>;

  getProfile(userId: string): Promise<Profile | null>;
  saveProfile(profile: Profile): Promise<void>;

  checkRateLimit(key: string, maxAttempts: number, windowMs: number, now: number): Promise<void>;

  replaceCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void>;
  getRestaurant(id: string): Promise<Restaurant | null>;
  listRestaurants(city?: string): Promise<Restaurant[]>;
  getDish(id: string): Promise<Dish | null>;
  listDishesByRestaurant(restaurantId: string): Promise<Dish[]>;

  getCart(userId: string): Promise<Cart | null>;
  saveCart(cart: Cart): Promise<void>;
  deleteCart(userId: string): Promise<void>;

  createConfirmation(confirmation: Confirmation): Promise<void>;
  getConfirmation(id: string): Promise<Confirmation | null>;

  /** Consumes the one-time confirmation and inserts the order in one transaction. */
  atomicPlaceOrder(params: AtomicPlaceOrderParams): Promise<boolean>;
  getOrder(id: string, userId: string): Promise<Order | null>;
  listOrders(userId: string): Promise<Order[]>;
  updateOrderCancellation(id: string, userId: string, cancelledAt: number): Promise<boolean>;

  appendToolLog(entry: ToolLogEntry): Promise<void>;
  listToolLogs(userId: string): Promise<ToolLogEntry[]>;

  getGenieSession(id: string, userId: string): Promise<GenieSessionState | null>;
  saveGenieSession(state: GenieSessionState): Promise<void>;
}
