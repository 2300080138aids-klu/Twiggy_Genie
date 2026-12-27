import { NextResponse } from 'next/server';
import { AccountService } from '@/domain/accounts';
import { signupInput } from '@/domain/schemas';
import { getStore } from '@/db';
import { clientKey, errorResponse, jsonError, setSessionCookie } from '@/lib/http';

export async function POST(request: Request) {
  try {
    const parsed = signupInput.safeParse(await request.json());
    if (!parsed.success) return jsonError(parsed.error.message);
    const accounts = new AccountService(getStore());
    const { sessionToken } = await accounts.signup(parsed.data, clientKey(request));
    const response = NextResponse.json({ ok: true });
    setSessionCookie(response, sessionToken, request);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
