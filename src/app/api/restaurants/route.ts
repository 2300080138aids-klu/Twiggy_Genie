import { searchRestaurantsInput } from '@/domain/schemas';
import { queryToInput, runTool } from '@/lib/commerce';

export async function GET(request: Request) {
  const input = queryToInput(new URL(request.url).searchParams);
  return runTool({
    request,
    tool: 'search_restaurants',
    schema: searchRestaurantsInput,
    input,
    run: (service, parsed, userId) => service.searchRestaurants(userId, parsed),
  });
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => ({}));
  return runTool({
    request,
    tool: 'search_restaurants',
    schema: searchRestaurantsInput,
    input,
    run: (service, parsed, userId) => service.searchRestaurants(userId, parsed),
  });
}
