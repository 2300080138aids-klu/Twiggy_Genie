import { NextResponse } from 'next/server';
import { AccountService } from '@/domain/accounts';
import { getStore } from '@/db';
import { errorResponse, getIdentity, requireIdentity } from '@/lib/http';

export async function GET(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const profile = await new AccountService(getStore()).getProfile(identity.userId);
    return NextResponse.json({ userId: identity.userId, profile });
  } catch (error) {
    return errorResponse(error);
  }
}
