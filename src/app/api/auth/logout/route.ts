import { NextResponse } from 'next/server';
import { AccountService } from '@/domain/accounts';
import { getStore } from '@/db';
import { errorResponse, getIdentity, SESSION_COOKIE } from '@/lib/http';

export async function POST(request: Request) {
  try {
    const identity = await getIdentity(request);
    if (identity) await new AccountService(getStore()).logout(identity);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
