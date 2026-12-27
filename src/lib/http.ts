import { NextResponse } from 'next/server';
import { AccountService, type AuthIdentity } from '@/domain/accounts';
import { isDomainError, DomainError } from '@/domain/errors';
import { getStore } from '@/db';

export const SESSION_COOKIE = 'tg_session';

export function clientKey(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'local';
}

export function bearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  if (!header?.toLowerCase().startsWith('bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

/** Identity is derived ONLY from the session cookie or bearer token. */
export async function getIdentity(request: Request): Promise<AuthIdentity | null> {
  const accounts = new AccountService(getStore());
  const cookie = request.headers.get('cookie');
  const session = cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  return (await accounts.resolveSession(session)) ?? (await accounts.resolveBearer(bearerToken(request)));
}

export function errorResponse(error: unknown): NextResponse {
  if (isDomainError(error)) {
    const status = error.code === 'RATE_LIMITED' ? 429 : error.code === 'AUTH_REQUIRED' ? 401 : 400;
    return NextResponse.json(error.toJSON(), { status });
  }
  console.error(error);
  return NextResponse.json(
    { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', next_step: 'Try again later.' },
    { status: 500 },
  );
}

export function requireIdentity(identity: AuthIdentity | null): AuthIdentity {
  if (!identity) {
    throw new DomainError('AUTH_REQUIRED', 'Sign in or provide a bearer token.', 'Log in or create an MCP token on your profile page.');
  }
  return identity;
}

export function setSessionCookie(response: NextResponse, token: string, request: Request): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: new URL(request.url).protocol === 'https:',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
}

export function jsonError(message: string, code = 'INVALID_INPUT', status = 400): NextResponse {
  return NextResponse.json(
    { code, message, next_step: 'Check the request body and try again.' },
    { status },
  );
}
