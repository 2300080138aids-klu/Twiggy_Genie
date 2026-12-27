import { placeOrderInput, trackOrderInput } from '@/domain/schemas';
import { queryToInput, runTool } from '@/lib/commerce';

export async function POST(request: Request) {
  const input = await request.json().catch(() => ({}));
  return runTool({
    request,
    tool: 'place_order',
    schema: placeOrderInput,
    input,
    run: (service, parsed, userId) => service.placeOrder(userId, parsed),
  });
}

export async function GET(request: Request) {
  const input = queryToInput(new URL(request.url).searchParams);
  return runTool({
    request,
    tool: 'track_order',
    schema: trackOrderInput,
    input,
    run: (service, parsed, userId) => service.trackOrder(userId, parsed),
  });
}
