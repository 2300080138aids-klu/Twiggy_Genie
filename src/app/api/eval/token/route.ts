import { NextResponse } from 'next/server';
import { AccountService } from '@/domain/accounts';
import { evalTokenInput } from '@/domain/schemas';
import { getStore } from '@/db';
import { clientKey, errorResponse, jsonError } from '@/lib/http';

/** Creates a fresh user with the given profile, address at city centre, returns {"token": "..."}. */
export async function POST(request: Request) {
  try {
    const parsed = evalTokenInput.safeParse(await request.json());
    if (!parsed.success) return jsonError(parsed.error.message);
    const token = await new AccountService(getStore()).createEvalUser(parsed.data, clientKey(request));
    return NextResponse.json({ token }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
