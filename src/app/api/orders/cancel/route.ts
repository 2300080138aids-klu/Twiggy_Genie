import { cancelOrderInput } from '@/domain/schemas';
import { runTool } from '@/lib/commerce';

export async function POST(request: Request) {
  const input = await request.json().catch(() => ({}));
  return runTool({
    request,
    tool: 'cancel_order',
    schema: cancelOrderInput,
    input,
    run: (service, parsed, userId) => service.cancelOrder(userId, parsed),
  });
}
