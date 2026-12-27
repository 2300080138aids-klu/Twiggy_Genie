/**
 * Stable error codes shared by the domain service, REST API and MCP tools.
 * Every error tells the caller what to do next.
 */

export const ERROR_CODES = [
  'ALLERGEN_BLOCKED',
  'ALLERGEN_UNVERIFIED',
  'DIET_BLOCKED',
  'RESTAURANT_CLOSED',
  'RESTAURANT_NOT_FOUND',
  'DISH_NOT_FOUND',
  'ORDER_NOT_FOUND',
  'EMPTY_CART',
  'CART_RESTAURANT_MISMATCH',
  'INVALID_QUANTITY',
  'BUDGET_EXCEEDED',
  'CONFIRMATION_INVALID',
  'HIGH_VALUE_ACK_REQUIRED',
  'CANNOT_CANCEL',
  'AUTH_REQUIRED',
  'RATE_LIMITED',
  'UNKNOWN_ALLERGEN',
  'INTERNAL_ERROR',
  'INVALID_INPUT',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly nextStep: string;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, nextStep: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.nextStep = nextStep;
    this.details = details;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      next_step: this.nextStep,
      ...(this.details ?? {}),
    };
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
