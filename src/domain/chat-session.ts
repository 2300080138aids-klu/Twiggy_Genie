import { newId } from './auth';
import { extractAllergensFromText } from './allergen';
import { parseUserRequest, type ParsedRequest } from './language';
import type { Allergen, GenieSessionState, SessionConstraints } from './types';

export function newGenieSession(userId: string): GenieSessionState {
  return {
    id: `gsn_${newId('').slice(1)}`,
    userId,
    constraints: {},
    statedMaxTotal: null,
    pendingPreview: null,
    updatedAt: Date.now(),
  };
}

function mergeConstraints(base: SessionConstraints, extra: SessionConstraints): SessionConstraints {
  const merged: SessionConstraints = { ...base, ...extra };
  merged.allergens = [...new Set<Allergen>([...(base.allergens ?? []), ...(extra.allergens ?? [])])];
  merged.unverifiedAllergens = [...new Set([...(base.unverifiedAllergens ?? []), ...(extra.unverifiedAllergens ?? [])])];
  // Keep the stricter of successive spice/price/rating/ETA constraints.
  if (base.minSpice !== undefined && extra.minSpice !== undefined) {
    merged.minSpice = Math.max(base.minSpice, extra.minSpice);
  }
  if (base.maxSpice !== undefined && extra.maxSpice !== undefined) {
    merged.maxSpice = Math.min(base.maxSpice, extra.maxSpice);
  }
  if (base.maxPrice !== undefined && extra.maxPrice !== undefined) {
    merged.maxPrice = Math.min(base.maxPrice, extra.maxPrice);
  }
  if (base.maxEta !== undefined && extra.maxEta !== undefined) {
    merged.maxEta = Math.min(base.maxEta, extra.maxEta);
  }
  if (base.minRating !== undefined && extra.minRating !== undefined) {
    merged.minRating = Math.max(base.minRating, extra.minRating);
  }
  return merged;
}

/**
 * Applies one user turn to the session immediately. Chat-mentioned allergies,
 * diet, budget, spice, cuisine and ETA persist across turns. Clear "swap"
 * instructions adjust spice/diet constraints for the next turn.
 */
export function applyUserTurn(
  state: GenieSessionState,
  text: string,
): { state: GenieSessionState; parsed: ParsedRequest } {
  const parsed = parseUserRequest(text);
  const allergens = extractAllergensFromText(text);
  const extra: SessionConstraints = {
    ...parsed.constraints,
    allergens: [...new Set([...(parsed.constraints.allergens ?? []), ...allergens.known])],
  };
  if (allergens.unverified.length) extra.unverifiedAllergens = allergens.unverified;

  // Explicit "nonveg"/"all" relaxes a prior veg constraint in this session.
  if (/\b(?:non[-\s]?veg|all dishes|anything)\b/i.test(text) && !/\bno\b/i.test(text)) {
    delete extra.diet;
    if (state.constraints.diet === 'veg' || state.constraints.diet === 'jain') {
      delete state.constraints.diet;
    }
  }
  // A swap to "less spicy" relaxes a previous min_spice constraint.
  if (parsed.constraints.maxSpice !== undefined) {
    delete state.constraints.minSpice;
    delete extra.minSpice;
  }

  const next: GenieSessionState = {
    ...state,
    constraints: mergeConstraints(state.constraints, extra),
    statedMaxTotal: extra.maxPrice !== undefined
      ? extra.maxPrice
      : state.statedMaxTotal,
    updatedAt: Date.now(),
  };
  return { state: next, parsed };
}
