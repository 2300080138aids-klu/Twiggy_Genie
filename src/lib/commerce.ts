import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getStore } from '@/db';
import { CommerceService } from '@/domain/service';
import { isDomainError } from '@/domain/errors';
import type { SessionConstraints } from '@/domain/types';
import { errorResponse, getIdentity, requireIdentity } from './http';
import { resolveGenieSession, sessionConstraints } from './genie-session';

interface ToolRunOptions<S extends z.ZodTypeAny, O> {
  request: Request;
  tool: string;
  schema: S;
  input: unknown;
  run: (service: CommerceService, parsed: z.infer<S>, userId: string, statedMaxTotal: number | null) => Promise<O>;
}

/** Thin adapter: identity, validation, server-side constraints, tool log, structured JSON. */
export async function runTool<S extends z.ZodTypeAny, O>({
  request,
  tool,
  schema,
  input,
  run,
}: ToolRunOptions<S, O>): Promise<NextResponse> {
  const started = Date.now();
  let userId = 'anonymous';
  let errorCode: string | null = null;
  let output: Record<string, unknown> = {};
  const logInput = (typeof input === 'object' && input !== null ? input : { input }) as Record<string, unknown>;

  try {
    const identity = requireIdentity(await getIdentity(request));
    userId = identity.userId;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      errorCode = 'INVALID_INPUT';
      return NextResponse.json(
        {
          code: 'INVALID_INPUT',
          message: 'Invalid tool input.',
          next_step: 'Check the input schema and try again.',
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        { status: 400 },
      );
    }

    const state = await resolveGenieSession(request.headers.get('x-genie-session') ?? undefined, userId);
    const constraints: SessionConstraints | undefined = sessionConstraints(state);
    const service = new CommerceService({
      store: getStore(),
      sessionConstraints: constraints,
      enforceHours: process.env.ENFORCE_HOURS === 'true',
    });
    const result = await run(service, parsed.data, userId, state?.statedMaxTotal ?? null);
    output = result as unknown as Record<string, unknown>;
    return NextResponse.json(result);
  } catch (error) {
    errorCode = isDomainError(error) ? error.code : 'INTERNAL_ERROR';
    return errorResponse(error);
  } finally {
    try {
      await getStore().appendToolLog({
        id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
        userId,
        tool,
        input: logInput,
        output,
        errorCode,
        durationMs: Date.now() - started,
        createdAt: started,
      });
    } catch (logError) {
      console.error('Failed to append tool log', logError);
    }
  }
}

/** Parse URLSearchParams into a plain object, converting numeric booleans/numbers. */
export function queryToInput(params: URLSearchParams): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    if (value === 'true') result[key] = true;
    else if (value === 'false') result[key] = false;
    else if (/^-?\d+(\.\d+)?$/.test(value)) result[key] = Number(value);
    else result[key] = value;
  }
  return result;
}
