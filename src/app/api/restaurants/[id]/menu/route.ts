import { getMenuInput } from '@/domain/schemas';
import { queryToInput, runTool } from '@/lib/commerce';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const input = { restaurant_id: id, ...queryToInput(new URL(request.url).searchParams) };
  return runTool({
    request,
    tool: 'get_menu',
    schema: getMenuInput,
    input,
    run: (service, parsed, userId) => service.getMenu(userId, parsed),
  });
}
