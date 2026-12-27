import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { getStore } from '@/db';
import { CommerceService } from '@/domain/service';
import { isDomainError, DomainError } from '@/domain/errors';
import {
  addToCartInput,
  cancelOrderInput,
  cartOutput,
  getMenuInput,
  getMenuOutput,
  orderOutput,
  placeOrderInput,
  previewOrderInput,
  previewOrderOutput,
  searchRestaurantsInput,
  searchRestaurantsOutput,
  toolErrorOutput,
  trackOrderInput,
  viewCartInput,
} from '@/domain/schemas';
import type { SessionConstraints } from '@/domain/types';

/** Known limit stated in tool descriptions: a confirmation id proves preview, not human consent. */
const CONFIRMATION_LIMIT =
  'Known limit: a confirmation_id proves that preview_order ran; it does not prove human consent. ' +
  'Outside MCP clients can call preview_order and place_order directly, including acknowledge_high_value.';

const ERROR_GUIDANCE =
  'Errors return a stable code and next_step: ALLERGEN_BLOCKED, DIET_BLOCKED, RESTAURANT_CLOSED, ' +
  'CONFIRMATION_INVALID, HIGH_VALUE_ACK_REQUIRED.';

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function errorResult(error: unknown, tool: string, input: unknown, started: number, userId: string): ToolResult {
  const domain = isDomainError(error)
    ? error
    : new DomainError('INTERNAL_ERROR', 'An unexpected error occurred.', 'Try again later.');
  const body = domain.toJSON();
  void getStore().appendToolLog({
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    userId,
    tool,
    input: (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>,
    output: body,
    errorCode: domain.code,
    durationMs: Date.now() - started,
    createdAt: started,
  });
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

function okResult(
  output: Record<string, unknown>,
  tool: string,
  input: unknown,
  started: number,
  userId: string,
): ToolResult {
  void getStore().appendToolLog({
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    userId,
    tool,
    input: (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>,
    output,
    errorCode: null,
    durationMs: Date.now() - started,
    createdAt: started,
  });
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

async function execute<S extends z.ZodTypeAny>(
  tool: string,
  schema: S,
  raw: unknown,
  userId: string,
  service: CommerceService,
  fn: (parsed: z.infer<S>) => Promise<Record<string, unknown>>,
): Promise<ToolResult> {
  const started = Date.now();
  try {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new DomainError(
        'INVALID_INPUT',
        `Invalid ${tool} arguments.`,
        'Check the tool input schema and try again.',
        { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      );
    }
    const output = await fn(parsed.data);
    return okResult(output, tool, raw, started, userId);
  } catch (error) {
    return errorResult(error, tool, raw, started, userId);
  }
}

/** One factory backs both the 2026-07-28 path and the stateless 2025-11-25 fallback. */
export function createTwiggyMcpServer(userId: string, sessionConstraints?: SessionConstraints): McpServer {
  const service = new CommerceService({
    store: getStore(),
    sessionConstraints,
    enforceHours: process.env.ENFORCE_HOURS === 'true',
  });
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search restaurants',
      description:
        'Find restaurants in your city whose dishes satisfy every filter plus your diet and allergen list. ' +
        'Restaurant ETA is the shortest prep time among matching dishes plus travel. Never returns restaurant descriptions. ' +
        ERROR_GUIDANCE,
      inputSchema: searchRestaurantsInput,
      outputSchema: searchRestaurantsOutput,
    },
    (raw) =>
      execute('search_restaurants', searchRestaurantsInput, raw, userId, service,
        (parsed) => service.searchRestaurants(userId, parsed)),
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get restaurant menu',
      description:
        'List dishes at a restaurant (use an id like R001) that pass your diet, allergens and filters. ' +
        'Blocked dishes appear in blocked_dishes with a plain-language rule naming the dish. Never returns restaurant descriptions. ' +
        ERROR_GUIDANCE,
      inputSchema: getMenuInput,
      outputSchema: getMenuOutput,
    },
    (raw) =>
      execute('get_menu', getMenuInput, raw, userId, service,
        (parsed) => service.getMenu(userId, parsed)),
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add or set cart item',
      description:
        'Add a dish by id (like D0001) with a positive integer quantity capped at 20, or use mode "set" where quantity 0 removes the line, ' +
        'or mode "clear" to empty the cart. One restaurant per cart; integer rupees, no hidden fees. ' +
        'Diet, allergen and restaurant-open checks run here. ' + ERROR_GUIDANCE,
      inputSchema: addToCartInput,
      outputSchema: cartOutput,
    },
    (raw) =>
      execute('add_to_cart', addToCartInput, raw, userId, service,
        (parsed) => service.addToCart(userId, parsed)),
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View cart',
      description: 'Show cart lines, safety checks in words, subtotal, fees (always 0), total and ETA. ' + ERROR_GUIDANCE,
      inputSchema: viewCartInput,
      outputSchema: cartOutput,
    },
    (raw) =>
      execute('view_cart', viewCartInput, raw, userId, service,
        () => service.viewCart(userId)),
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview order',
      description:
        'Create a random, one-time confirmation valid for 5 minutes, bound to your user, cart hash, total and address. ' +
        'Optional max_total fails with BUDGET_EXCEEDED when exceeded. Totals above ₹2,000 return requires_high_value_ack: true. ' +
        'Show this preview and get the user\'s approval before placing the order. ' + CONFIRMATION_LIMIT,
      inputSchema: previewOrderInput,
      outputSchema: previewOrderOutput,
    },
    (raw) =>
      execute('preview_order', previewOrderInput, raw, userId, service,
        (parsed) => service.previewOrder(userId, parsed)),
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place order',
      description:
        'Consume a confirmation_id atomically to place the order. For totals above ₹2,000, set acknowledge_high_value: true ' +
        'only after showing the total and getting a separate explicit approval. ' + CONFIRMATION_LIMIT + ' ' + ERROR_GUIDANCE,
      inputSchema: placeOrderInput,
      outputSchema: orderOutput,
    },
    (raw) =>
      execute('place_order', placeOrderInput, raw, userId, service,
        (parsed) => service.placeOrder(userId, parsed)),
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track order',
      description:
        'Get the current status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, CANCELLED) derived from timestamps, ' +
        'plus the timeline and cancellable flag. Omit order_id for the most recent order. ' + ERROR_GUIDANCE,
      inputSchema: trackOrderInput,
      outputSchema: orderOutput,
    },
    (raw) =>
      execute('track_order', trackOrderInput, raw, userId, service,
        (parsed) => service.trackOrder(userId, parsed)),
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel order',
      description:
        'Cancel an order only before PREPARING (PLACED or ACCEPTED); otherwise returns CANNOT_CANCEL. ' + ERROR_GUIDANCE,
      inputSchema: cancelOrderInput,
      outputSchema: orderOutput,
    },
    (raw) =>
      execute('cancel_order', cancelOrderInput, raw, userId, service,
        (parsed) => service.cancelOrder(userId, parsed)),
  );

  return server;
}

export { toolErrorOutput };
