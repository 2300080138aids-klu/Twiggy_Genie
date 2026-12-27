import { addToCartInput, viewCartInput } from '@/domain/schemas';
import { runTool } from '@/lib/commerce';

export async function GET(request: Request) {
  return runTool({
    request,
    tool: 'view_cart',
    schema: viewCartInput,
    input: {},
    run: (service, _parsed, userId) => service.viewCart(userId),
  });
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => ({}));
  return runTool({
    request,
    tool: 'add_to_cart',
    schema: addToCartInput,
    input,
    run: (service, parsed, userId) => service.addToCart(userId, parsed),
  });
}

export async function DELETE(request: Request) {
  return runTool({
    request,
    tool: 'add_to_cart',
    schema: addToCartInput,
    input: { mode: 'clear', quantity: 0 },
    run: (service, _parsed, userId) => service.addToCart(userId, { mode: 'clear', quantity: 0 }),
  });
}
