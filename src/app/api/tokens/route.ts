import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AccountService } from '@/domain/accounts';
import { getStore } from '@/db';
import { errorResponse, getIdentity, jsonError, requireIdentity } from '@/lib/http';

const createTokenInput = z.strictObject({ name: z.string().min(1).max(60).default('MCP token') });
const revokeTokenInput = z.strictObject({ id: z.string().min(4).max(60) });

export async function GET(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const tokens = await new AccountService(getStore()).listMcpTokens(identity.userId);
    return NextResponse.json({ tokens });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const parsed = createTokenInput.safeParse(await request.json());
    if (!parsed.success) return jsonError(parsed.error.message);
    const token = await new AccountService(getStore()).createMcpToken(identity.userId, parsed.data.name);
    return NextResponse.json(token, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const identity = requireIdentity(await getIdentity(request));
    const parsed = revokeTokenInput.safeParse(await request.json());
    if (!parsed.success) return jsonError(parsed.error.message);
    await new AccountService(getStore()).revokeMcpToken(identity.userId, parsed.data.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
