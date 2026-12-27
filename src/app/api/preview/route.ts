import { previewOrderInput } from '@/domain/schemas';
import { runTool } from '@/lib/commerce';

export async function POST(request: Request) {
  const input = await request.json().catch(() => ({}));
  return runTool({
    request,
    tool: 'preview_order',
    schema: previewOrderInput,
    input,
    run: (service, parsed, userId, statedMaxTotal) => {
      // Server-side stated budget from chat is passed to preview_order itself.
      const maxTotal = statedMaxTotal !== null
        ? Math.min(statedMaxTotal, parsed.max_total ?? Infinity)
        : parsed.max_total;
      return service.previewOrder(userId, { max_total: maxTotal });
    },
  });
}
