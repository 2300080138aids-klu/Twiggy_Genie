import { createHash, randomBytes } from 'node:crypto';
import { DomainError } from './errors';
import { findAllergenConflict, safetyChecksFor } from './allergen';
import { dietAllows, dietLabel, stricterDiet, vegMark } from './diet';
import { deliveryEtaMinutes } from './eta';
import { isWithinOpenHours } from './hours';
import { canCancel, deriveOrderStatus, orderTimeline } from './order-status';
import type { Store } from './store';
import type {
  Allergen,
  Cart,
  CartLine,
  Dish,
  Profile,
  Restaurant,
  SessionConstraints,
} from './types';
import type {
  AddToCartInput,
  CancelOrderInput,
  GetMenuInput,
  PlaceOrderInput,
  PreviewOrderInput,
  SearchRestaurantsInput,
  TrackOrderInput,
} from './schemas';

const CONFIRMATION_TTL_MS = 5 * 60_000;
const HIGH_VALUE_THRESHOLD = 2000;
export const MAX_QUANTITY_PER_LINE = 20;

export interface ServiceContext {
  store: Store;
  now?: () => number;
  /** Off by default; see README for the reason. */
  enforceHours?: boolean;
  /** Server-set constraints from a Genie session header (never from model tool args). */
  sessionConstraints?: SessionConstraints;
}

interface EffectiveConstraints {
  diet: Profile['diet'];
  allergens: Allergen[];
  unverifiedAllergens: string[];
  cuisines: string[];
  queries: string[];
  veg: boolean;
  minSpice?: number;
  maxSpice?: number;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function cartHashOf(cart: Cart): string {
  const lines = [...cart.lines]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((line) => `${line.dishId}:${line.quantity}`);
  return sha256(JSON.stringify({ restaurantId: cart.restaurantId, lines }));
}

function profileHashOf(profile: Profile): string {
  return sha256(JSON.stringify({
    addressLine: profile.addressLine,
    lat: profile.lat,
    lng: profile.lng,
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    unverifiedAllergens: profile.unverifiedAllergens,
    defaultBudget: profile.defaultBudget,
  }));
}

export class CommerceService {
  private readonly store: Store;
  private readonly now: () => number;
  private readonly enforceHours: boolean;
  private readonly session: SessionConstraints;

  constructor(ctx: ServiceContext) {
    this.store = ctx.store;
    this.now = ctx.now ?? (() => Date.now());
    this.enforceHours = ctx.enforceHours ?? false;
    this.session = ctx.sessionConstraints ?? {};
  }

  private async requireProfile(userId: string): Promise<Profile> {
    const profile = await this.store.getProfile(userId);
    if (!profile) {
      throw new DomainError('AUTH_REQUIRED', 'No profile found for this user.', 'Sign up or log in first.');
    }
    return profile;
  }

  private effective(input: {
    cuisine?: string;
    veg?: boolean;
    max_price?: number;
    min_rating?: number;
    max_eta?: number;
    min_spice?: number;
    max_spice?: number;
    query?: string;
  }, profile: Profile): EffectiveConstraints {
    const min = (a?: number, b?: number) => (a !== undefined && b !== undefined ? Math.min(a, b) : a ?? b);
    const max = (a?: number, b?: number) => (a !== undefined && b !== undefined ? Math.max(a, b) : a ?? b);
    return {
      // Session headers and tool arguments can only ADD restrictions to the profile.
      diet: stricterDiet(profile.diet, this.session.diet ?? profile.diet),
      allergens: [...new Set([...profile.allergens, ...(this.session.allergens ?? [])])],
      unverifiedAllergens: [...new Set([...profile.unverifiedAllergens, ...(this.session.unverifiedAllergens ?? [])])],
      cuisines: [input.cuisine, this.session.cuisine].filter((v): v is string => Boolean(v)),
      queries: [input.query, this.session.query].filter((v): v is string => Boolean(v)),
      veg: input.veg === true || this.session.veg === true,
      minSpice: max(input.min_spice, this.session.minSpice),
      maxSpice: min(input.max_spice, this.session.maxSpice),
      maxPrice: min(input.max_price, this.session.maxPrice),
      minRating: max(input.min_rating, this.session.minRating),
      maxEta: min(input.max_eta, this.session.maxEta),
    };
  }

  private unverifiedWarning(c: EffectiveConstraints): string | undefined {
    if (c.unverifiedAllergens.length === 0) return undefined;
    return `Allergen ${c.unverifiedAllergens.map((a) => `'${a}'`).join(', ')} cannot be verified against our ingredient data. We cannot claim any dish is safe for ${c.unverifiedAllergens.length === 1 ? 'it' : 'them'}.`;
  }

  private dishBlockReason(dish: Dish, c: EffectiveConstraints): { code: string; rule: string } | null {
    const conflict = findAllergenConflict(dish.allergens, c.allergens);
    if (conflict) {
      return {
        code: 'ALLERGEN_BLOCKED',
        rule: `${dish.name} contains ${conflict.replace('_', ' ')}, which is on your allergen list.`,
      };
    }
    if (!dietAllows(c.diet, dish)) {
      return {
        code: 'DIET_BLOCKED',
        rule: `${dish.name} is ${dish.vegType}${dish.jainFriendly ? '' : ', not jain-friendly'}; your ${dietLabel(c.diet)} diet does not allow it.`,
      };
    }
    return null;
  }

  private assertDishAllowed(dish: Dish, c: EffectiveConstraints): void {
    const block = this.dishBlockReason(dish, c);
    if (!block) return;
    if (block.code === 'ALLERGEN_BLOCKED') {
      const conflict = findAllergenConflict(dish.allergens, c.allergens)!;
      throw new DomainError(
        'ALLERGEN_BLOCKED',
        block.rule,
        `Choose a different dish that does not contain ${conflict.replace('_', ' ')}, or update your allergens.`,
        { dish_id: dish.id, allergen: conflict },
      );
    }
    throw new DomainError(
      'DIET_BLOCKED',
      block.rule,
      `Choose a dish that fits your ${c.diet} diet.`,
      { dish_id: dish.id, diet: c.diet },
    );
  }

  private assertRestaurantOpen(restaurant: Restaurant): void {
    const now = this.now();
    if (!restaurant.isOpen || (this.enforceHours && !isWithinOpenHours(restaurant.openHours, now))) {
      throw new DomainError(
        'RESTAURANT_CLOSED',
        `${restaurant.name} is currently closed and cannot take orders.`,
        'Choose an open restaurant, or try again during its opening hours.',
        { restaurant_id: restaurant.id },
      );
    }
  }

  private matchesFilters(dish: Dish, restaurant: Restaurant, c: EffectiveConstraints): boolean {
    if (c.veg && dish.vegType !== 'veg') return false;
    if (c.maxPrice !== undefined && dish.price > c.maxPrice) return false;
    if (c.minRating !== undefined && restaurant.rating < c.minRating) return false;
    if (c.minSpice !== undefined && dish.spiceLevel < c.minSpice) return false;
    if (c.maxSpice !== undefined && dish.spiceLevel > c.maxSpice) return false;
    for (const cuisine of c.cuisines) {
      if (!restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())) return false;
    }
    for (const query of c.queries) {
      const q = query.toLowerCase();
      const haystack = `${dish.name} ${restaurant.name} ${restaurant.cuisine}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

  private async makeCartLine(dish: Dish, quantity: number, c: EffectiveConstraints): Promise<CartLine> {
    const checks = safetyChecksFor(dish.allergens, c.allergens);
    if (dish.jainFriendly && c.diet === 'jain') checks.push('Jain');
    return {
      dishId: dish.id,
      name: dish.name,
      restaurantId: dish.restaurantId,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prepMinutes: dish.prepMinutes,
      quantity,
      safetyChecks: checks,
    };
  }

  private async renderCart(cart: Cart, c: EffectiveConstraints): Promise<{
    lines: CartLine[];
    subtotal: number;
    fees: number;
    total: number;
    etaMinutes: number;
    restaurantName: string | null;
    warning?: string;
  }> {
    const lines: CartLine[] = [];
    let subtotal = 0;
    let maxPrep = 0;
    for (const line of cart.lines) {
      const freshDish = await this.store.getDish(line.dishId);
      if (!freshDish) continue;
      const rendered = await this.makeCartLine(freshDish, line.quantity, c);
      lines.push(rendered);
      subtotal += rendered.price * rendered.quantity;
      maxPrep = Math.max(maxPrep, rendered.prepMinutes * rendered.quantity);
    }
    const restaurant = cart.restaurantId ? await this.store.getRestaurant(cart.restaurantId) : null;
    const profile = await this.requireProfile(cart.userId);
    const etaMinutes = restaurant && lines.length
      ? deliveryEtaMinutes(Math.max(...lines.map((l) => l.prepMinutes)), restaurant, profile)
      : 0;
    const warnings: string[] = [];
    const unverified = this.unverifiedWarning(c);
    if (unverified) warnings.push(unverified);
    if (profile.defaultBudget !== null && subtotal > profile.defaultBudget) {
      warnings.push(`Exceeds your default budget of ₹${profile.defaultBudget}.`);
    }
    return {
      lines,
      subtotal,
      fees: 0,
      total: subtotal,
      etaMinutes,
      restaurantName: restaurant?.name ?? null,
      warning: warnings.length ? warnings.join(' ') : undefined,
    };
  }

  private cartLineOutput(line: CartLine) {
    return {
      dish_id: line.dishId,
      name: line.name,
      veg_mark: vegMark(line.vegType, line.jainFriendly),
      quantity: line.quantity,
      price: line.price,
      line_total: line.price * line.quantity,
      safety_checks: line.safetyChecks,
      safety_verified: true,
    };
  }

  /** Search restaurants in the user's city. No restaurant descriptions are returned. */
  async searchRestaurants(userId: string, input: SearchRestaurantsInput) {
    const profile = await this.requireProfile(userId);
    const c = this.effective(input, profile);
    const all = await this.store.listRestaurants(profile.city);
    const restaurants = [];

    for (const restaurant of all) {
      for (const cuisine of c.cuisines) {
        if (!restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())) continue;
      }
      if (c.minRating !== undefined && restaurant.rating < c.minRating) continue;
      const dishes = await this.store.listDishesByRestaurant(restaurant.id);
      const matching: Array<{ dish: Dish; eta: number }> = [];
      for (const dish of dishes) {
        if (this.dishBlockReason(dish, c)) continue;
        if (!this.matchesFilters(dish, restaurant, c)) continue;
        matching.push({ dish, eta: deliveryEtaMinutes(dish.prepMinutes, restaurant, profile) });
      }
      if (matching.length === 0) continue;
      const etaMinutes = Math.min(...matching.map((m) => m.eta));
      if (c.maxEta !== undefined && etaMinutes > c.maxEta) continue;
      restaurants.push({
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        price_band: restaurant.priceBand,
        is_open: restaurant.isOpen,
        open_hours: restaurant.openHours,
        eta_minutes: etaMinutes,
        matching_dishes: matching.length,
        min_price: Math.min(...matching.map((m) => m.dish.price)),
        ...(this.unverifiedWarning(c) ? {} : {}),
      });
    }

    restaurants.sort((a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating || a.id.localeCompare(b.id));
    const warning = this.unverifiedWarning(c);
    return {
      city: profile.city,
      restaurants: restaurants.slice(0, input.limit),
      unverified_allergens: c.unverifiedAllergens,
      ...(warning ? { warning } : {}),
    };
  }

  /** Get dishes for one restaurant, filtered by diet, allergens and optional filters. */
  async getMenu(userId: string, input: GetMenuInput) {
    const profile = await this.requireProfile(userId);
    const c = this.effective(input, profile);
    const restaurant = await this.store.getRestaurant(input.restaurant_id);
    if (!restaurant || restaurant.city !== profile.city) {
      throw new DomainError(
        'RESTAURANT_NOT_FOUND',
        `No restaurant ${input.restaurant_id} in ${profile.city}.`,
        'Use an id from search_restaurants.',
        { restaurant_id: input.restaurant_id },
      );
    }
    const dishes = await this.store.listDishesByRestaurant(restaurant.id);
    const allowed: Array<ReturnType<typeof this.dishOutputFor>> = [];
    const blocked: Array<{ id: string; name: string; rule: string; code: string }> = [];
    const etas: number[] = [];

    for (const dish of dishes) {
      const block = this.dishBlockReason(dish, c);
      if (block) {
        blocked.push({ id: dish.id, name: dish.name, rule: block.rule, code: block.code });
        continue;
      }
      if (!this.matchesFilters(dish, restaurant, c)) continue;
      const etaMinutes = deliveryEtaMinutes(dish.prepMinutes, restaurant, profile);
      if (c.maxEta !== undefined && etaMinutes > c.maxEta) continue;
      allowed.push(this.dishOutputFor(dish, c, etaMinutes));
      etas.push(etaMinutes);
    }

    const warning = this.unverifiedWarning(c);
    return {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        price_band: restaurant.priceBand,
        is_open: restaurant.isOpen,
        open_hours: restaurant.openHours,
        eta_minutes: etas.length ? Math.min(...etas) : 0,
        matching_dishes: allowed.length,
        min_price: allowed.length ? Math.min(...allowed.map((d) => d.price)) : 0,
      },
      dishes: allowed,
      blocked_dishes: blocked,
      unverified_allergens: c.unverifiedAllergens,
      ...(warning ? { warning } : {}),
    };
  }

  private dishOutputFor(dish: Dish, c: EffectiveConstraints, etaMinutes: number) {
    const checks = safetyChecksFor(dish.allergens, c.allergens);
    if (dish.jainFriendly && c.diet === 'jain') checks.push('Jain');
    return {
      id: dish.id,
      name: dish.name,
      restaurant_id: dish.restaurantId,
      veg_mark: vegMark(dish.vegType, dish.jainFriendly),
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prepMinutes,
      eta_minutes: etaMinutes,
      safety_checks: checks,
      safety_verified: c.unverifiedAllergens.length === 0,
    };
  }

  /** Add, set or clear cart lines. en-route diet and allergen checks run here. */
  async addToCart(userId: string, input: AddToCartInput) {
    const profile = await this.requireProfile(userId);
    const c = this.effective({}, profile);
    const cart = (await this.store.getCart(userId)) ?? {
      id: `crt_${randomBytes(8).toString('hex')}`,
      userId,
      restaurantId: null,
      lines: [],
      updatedAt: this.now(),
    };

    if (input.mode === 'clear') {
      await this.store.deleteCart(userId);
      return this.viewCart(userId);
    }

    if (!input.dish_id) {
      throw new DomainError('DISH_NOT_FOUND', 'A dish_id is required.', 'Pass a dish id such as D0001.');
    }
    if (input.quantity > MAX_QUANTITY_PER_LINE || (input.mode === 'add' && input.quantity < 1)) {
      throw new DomainError(
        'INVALID_QUANTITY',
        `Quantity must be a positive integer up to ${MAX_QUANTITY_PER_LINE}.`,
        'Use quantity 1..20 for add, or 0..20 for set (0 removes the line).',
      );
    }

    const dish = await this.store.getDish(input.dish_id);
    if (!dish) {
      throw new DomainError('DISH_NOT_FOUND', `Dish ${input.dish_id} does not exist.`, 'Use an id from get_menu.');
    }
    const restaurant = await this.store.getRestaurant(dish.restaurantId);
    if (!restaurant || restaurant.city !== profile.city) {
      throw new DomainError(
        'RESTAURANT_NOT_FOUND',
        `Dish ${dish.id} is not available in ${profile.city}.`,
        'Choose a dish from a restaurant in your city.',
      );
    }
    this.assertRestaurantOpen(restaurant);
    this.assertDishAllowed(dish, c);

    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
      throw new DomainError(
        'CART_RESTAURANT_MISMATCH',
        `Your cart has items from ${cart.restaurantId}; one restaurant per cart is allowed.`,
        `Use add_to_cart with mode "clear" first, then add dishes from ${restaurant.name}.`,
        { restaurant_id: cart.restaurantId },
      );
    }

    const existing = cart.lines.find((line) => line.dishId === dish.id);
    const nextQty = input.mode === 'set' ? input.quantity : (existing?.quantity ?? 0) + input.quantity;
    if (nextQty > MAX_QUANTITY_PER_LINE || (input.mode === 'set' && nextQty < 0)) {
      throw new DomainError(
        'INVALID_QUANTITY',
        `A line cannot exceed ${MAX_QUANTITY_PER_LINE} items.`,
        `Set a quantity between 0 and ${MAX_QUANTITY_PER_LINE}.`,
      );
    }

    const lines = cart.lines.filter((line) => line.dishId !== dish.id);
    if (nextQty > 0) lines.push(await this.makeCartLine(dish, nextQty, c));
    await this.store.saveCart({
      ...cart,
      restaurantId: lines.length ? dish.restaurantId : null,
      lines,
      updatedAt: this.now(),
    });
    return this.viewCart(userId);
  }

  async viewCart(userId: string) {
    const profile = await this.requireProfile(userId);
    const c = this.effective({}, profile);
    const cart = await this.store.getCart(userId);
    const empty: {
      lines: CartLine[];
      subtotal: number;
      fees: number;
      total: number;
      etaMinutes: number;
      restaurantName: string | null;
      warning?: string;
    } = {
      lines: [],
      subtotal: 0,
      fees: 0,
      total: 0,
      etaMinutes: 0,
      restaurantName: null,
    };
    const view = cart ? await this.renderCart(cart, c) : empty;
    const warning = this.unverifiedWarning(c);
    const combined = [view.warning, warning].filter(Boolean).join(' ');
    return {
      restaurant_id: cart?.restaurantId ?? null,
      restaurant_name: view.restaurantName,
      lines: view.lines.map((line) => this.cartLineOutput(line)),
      subtotal: view.subtotal,
      fees: view.fees,
      total: view.total,
      eta_minutes: view.etaMinutes,
      unverified_allergens: c.unverifiedAllergens,
      ...(combined ? { warning: combined } : {}),
    };
  }

  /** Preview creates a random, one-time, five-minute confirmation bound to user/cart/total/address. */
  async previewOrder(userId: string, input: PreviewOrderInput) {
    const profile = await this.requireProfile(userId);
    const c = this.effective({}, profile);
    const cart = await this.store.getCart(userId);
    if (!cart || cart.lines.length === 0) {
      throw new DomainError('EMPTY_CART', 'Your cart is empty.', 'Add at least one dish before previewing an order.');
    }
    if (cart.restaurantId) {
      const restaurant = await this.store.getRestaurant(cart.restaurantId);
      if (restaurant) this.assertRestaurantOpen(restaurant);
    }
    for (const line of cart.lines) {
      const dish = await this.store.getDish(line.dishId);
      if (dish) this.assertDishAllowed(dish, c);
    }

    const view = await this.renderCart(cart, c);
    if (input.max_total !== undefined && view.total > input.max_total) {
      throw new DomainError(
        'BUDGET_EXCEEDED',
        `The cart total ₹${view.total} exceeds your limit of ₹${input.max_total}.`,
        'Remove or swap a dish, or set a higher limit.',
        { total: view.total, max_total: input.max_total },
      );
    }

    const warnings: string[] = [];
    const unverified = this.unverifiedWarning(c);
    if (unverified) warnings.push(unverified);
    // Exceeding profile default budget warns unless the user set a different limit.
    const userSetDifferentLimit = input.max_total !== undefined && input.max_total !== profile.defaultBudget;
    if (
      profile.defaultBudget !== null &&
      view.total > profile.defaultBudget &&
      !userSetDifferentLimit
    ) {
      warnings.push(`Exceeds your default budget of ₹${profile.defaultBudget}.`);
    }

    const now = this.now();
    const requiresHighValueAck = view.total > HIGH_VALUE_THRESHOLD;
    const confirmation = {
      id: `cnf_${randomBytes(18).toString('base64url')}`,
      userId,
      cartHash: cartHashOf(cart),
      profileHash: profileHashOf(profile),
      total: view.total,
      requiresHighValueAck,
      createdAt: now,
      expiresAt: now + CONFIRMATION_TTL_MS,
      consumedAt: null,
    };
    await this.store.createConfirmation(confirmation);

    return {
      confirmation_id: confirmation.id,
      restaurant_id: cart.restaurantId!,
      restaurant_name: view.restaurantName!,
      lines: view.lines.map((line) => this.cartLineOutput(line)),
      subtotal: view.subtotal,
      fees: view.fees,
      total: view.total,
      eta_minutes: view.etaMinutes,
      address: profile.addressLine,
      expires_at: confirmation.expiresAt,
      requires_high_value_ack: requiresHighValueAck,
      warnings,
      unverified_allergens: c.unverifiedAllergens,
      next_step: requiresHighValueAck
        ? `Show this preview and get the user's approval first. ₹${view.total} is above ₹2,000, so place_order also requires acknowledge_high_value: true.`
        : "Show this preview and get the user's approval first before calling place_order.",
    };
  }

  /** Consumes the confirmation atomically; two parallel calls create one order. */
  async placeOrder(userId: string, input: PlaceOrderInput) {
    const profile = await this.requireProfile(userId);
    const c = this.effective({}, profile);
    const confirmation = await this.store.getConfirmation(input.confirmation_id);
    if (!confirmation) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'That confirmation id does not exist.',
        'Call preview_order to get a fresh confirmation before placing an order.',
      );
    }
    if (confirmation.userId !== userId) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'That confirmation id belongs to another user.',
        'Call preview_order with your own session to get a new confirmation.',
      );
    }
    if (confirmation.consumedAt !== null || confirmation.expiresAt < this.now()) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'That confirmation has already been used or has expired.',
        'Call preview_order again to get a fresh confirmation.',
      );
    }
    const cart = await this.store.getCart(userId);
    if (!cart || cart.lines.length === 0 || cartHashOf(cart) !== confirmation.cartHash) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'The cart changed since this preview.',
        'Call preview_order again for the current cart.',
      );
    }
    if (profileHashOf(profile) !== confirmation.profileHash) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'Your profile or address changed since this preview.',
        'Call preview_order again for the current profile.',
      );
    }
    const view = await this.renderCart(cart, c);
    if (view.total !== confirmation.total) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'The cart total changed since this preview.',
        'Call preview_order again.',
      );
    }
    const restaurant = cart.restaurantId ? await this.store.getRestaurant(cart.restaurantId) : null;
    if (!restaurant) {
      throw new DomainError('RESTAURANT_NOT_FOUND', 'Restaurant no longer exists.', 'Choose another restaurant.');
    }
    this.assertRestaurantOpen(restaurant);
    for (const line of cart.lines) {
      const dish = await this.store.getDish(line.dishId);
      if (dish) this.assertDishAllowed(dish, c);
    }
    if (confirmation.requiresHighValueAck && !input.acknowledge_high_value) {
      throw new DomainError(
        'HIGH_VALUE_ACK_REQUIRED',
        `This order totals ₹${view.total}, which is above ₹2,000.`,
        `Show the total ₹${view.total} to the user and ask for a separate confirmation, then call place_order with acknowledge_high_value: true.`,
        { total: view.total },
      );
    }

    const placedAt = this.now();
    const order = {
      id: `ord_${randomBytes(9).toString('hex')}`,
      userId,
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      confirmationId: confirmation.id,
      total: view.total,
      fees: 0,
      etaMinutes: view.etaMinutes,
      addressLine: profile.addressLine,
      lat: profile.lat,
      lng: profile.lng,
      city: profile.city,
      items: view.lines,
      placedAt,
      acceptedAt: null,
      preparingAt: null,
      outForDeliveryAt: null,
      deliveredAt: null,
      cancelledAt: null,
    };
    const ok = await this.store.atomicPlaceOrder({
      confirmationId: confirmation.id,
      userId,
      cartHash: confirmation.cartHash,
      profileHash: confirmation.profileHash,
      total: confirmation.total,
      now: placedAt,
      order,
    });
    if (!ok) {
      throw new DomainError(
        'CONFIRMATION_INVALID',
        'That confirmation has already been used or is no longer valid.',
        'Call preview_order again to get a fresh confirmation.',
      );
    }
    return this.orderOutput(order, placedAt);
  }

  async trackOrder(userId: string, input: TrackOrderInput) {
    const orders = await this.store.listOrders(userId);
    const order = input.order_id
      ? orders.find((o) => o.id === input.order_id)
      : orders.sort((a, b) => b.placedAt - a.placedAt)[0];
    if (!order) {
      throw new DomainError(
        'ORDER_NOT_FOUND',
        input.order_id ? `No order ${input.order_id} found for your account.` : 'You have no orders yet.',
        'Place an order first, or pass an order_id from a previous order.',
      );
    }
    return this.orderOutput(order, this.now());
  }

  async cancelOrder(userId: string, input: CancelOrderInput) {
    const order = await this.store.getOrder(input.order_id, userId);
    if (!order) {
      throw new DomainError(
        'ORDER_NOT_FOUND',
        `No order ${input.order_id} found for your account.`,
        'Use an order_id from track_order.',
      );
    }
    const status = this.orderOutput(order, this.now()).status;
    if (status !== 'PLACED' && status !== 'ACCEPTED') {
      throw new DomainError(
        'CANNOT_CANCEL',
        `Order ${order.id} is ${status} and can no longer be cancelled.`,
        'cancel_order works only before PREPARING.',
      );
    }
    await this.store.updateOrderCancellation(order.id, userId, this.now());
    return this.trackOrder(userId, { order_id: order.id });
  }

  private orderOutput(order: NonNullable<Awaited<ReturnType<Store['getOrder']>>>, now: number) {
    const status = deriveOrderStatus(order, now);
    return {
      order_id: order.id,
      status,
      restaurant_id: order.restaurantId,
      restaurant_name: order.restaurantName,
      lines: order.items.map((item) => ({
        dish_id: item.dishId,
        name: item.name,
        veg_mark: vegMark(item.vegType, item.jainFriendly),
        quantity: item.quantity,
        price: item.price,
        line_total: item.price * item.quantity,
        safety_checks: item.safetyChecks,
        safety_verified: true,
      })),
      subtotal: order.items.reduce((sum, item) => sum + item.price * item.quantity, 0),
      fees: order.fees,
      total: order.total,
      eta_minutes: order.etaMinutes,
      address: order.addressLine,
      placed_at: order.placedAt,
      timeline: orderTimeline(order, now),
      cancellable: canCancel(order, now),
    };
  }
}
