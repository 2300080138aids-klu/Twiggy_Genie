import { createMcpHandler } from '@modelcontextprotocol/server';
import { AccountService } from '@/domain/accounts';
import { getStore, assertProductionDatabaseUrl } from '@/db';
import { bearerToken } from '@/lib/http';
import { resolveGenieSession, sessionConstraints } from '@/lib/genie-session';
import { createTwiggyMcpServer } from '@/mcp/tools';

export const runtime = 'nodejs';

// Fail fast in production if DATABASE_URL is missing.
if (process.env.NODE_ENV === 'production') {
  assertProductionDatabaseUrl();
}

function allowedOrigin(origin: string | null): boolean {
  if (!origin) return true; // Non-browser clients (Claude Desktop, Cursor, Inspector CLI).
  const configured = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:6274,http://127.0.0.1:6274')
    .split(',')
    .map((s) => s.trim());
  return configured.includes(origin);
}

async function handle(request: Request): Promise<Response> {
  const origin = request.headers.get('origin');
  if (!allowedOrigin(origin)) {
    return Response.json(
      { error: 'origin_not_allowed', message: `Origin ${origin} is not allowed.` },
      { status: 403 },
    );
  }

  const token = bearerToken(request);
  if (!token) {
    return Response.json(
      { error: 'unauthorized', message: 'Provide a bearer token created on your profile page.' },
      { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="twiggy-genie"' } },
    );
  }
  const identity = await new AccountService(getStore()).resolveBearer(token);
  if (!identity) {
    return Response.json(
      { error: 'unauthorized', message: 'Invalid or revoked bearer token.' },
      { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="twiggy-genie", error="invalid_token"' } },
    );
  }

  const session = await resolveGenieSession(request.headers.get('x-genie-session') ?? undefined, identity.userId);
  const constraints = sessionConstraints(session);
  const handler = createMcpHandler(
    () => createTwiggyMcpServer(identity.userId, constraints),
    { legacy: 'stateless' },
  );

  return handler.fetch(request, {
    authInfo: {
      token,
      clientId: identity.userId,
      scopes: [],
    },
  });
}

export async function POST(request: Request) {
  return handle(request);
}

export async function GET(request: Request) {
  return handle(request);
}

export async function DELETE(request: Request) {
  return handle(request);
}
