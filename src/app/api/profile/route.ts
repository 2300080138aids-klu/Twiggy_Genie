import { NextResponse } from 'next/server';
import { AccountService } from '@/domain/accounts';
import { profileInput } from '@/domain/schemas';
import { getStore } from '@/db';
import { errorResponse, getIdentity, jsonError, requireIdentity } from '@/lib/http';

export async function GET(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const profile = await new AccountService(getStore()).getProfile(identity.userId);
    return NextResponse.json(profile);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const parsed = profileInput.safeParse(await request.json());
    if (!parsed.success) return jsonError(parsed.error.message);
    const profile = await new AccountService(getStore()).updateProfile(identity.userId, parsed.data);
    return NextResponse.json(profile);
  } catch (error) {
    return errorResponse(error);
  }
}
