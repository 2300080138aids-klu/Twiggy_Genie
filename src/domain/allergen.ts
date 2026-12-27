import { ALLERGEN_VOCABULARY, type Allergen } from './types';
import { DomainError } from './errors';

/**
 * Synonym map for allergen names used in chat or profile forms.
 * "nuts" intentionally expands to both peanut and tree_nut.
 */
const SYNONYMS: Record<string, Allergen[]> = {
  peanut: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  'peanut butter': ['peanut'],
  tree_nut: ['tree_nut'],
  'tree nuts': ['tree_nut'],
  'tree nut': ['tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  nut: ['peanut', 'tree_nut'],
  almond: ['tree_nut'],
  almonds: ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  walnut: ['tree_nut'],
  pistachio: ['tree_nut'],
  soy: ['soy'],
  soya: ['soy'],
  soybean: ['soy'],
  'soy beans': ['soy'],
  dairy: ['dairy'],
  milk: ['dairy'],
  cheese: ['dairy'],
  paneer: ['dairy'],
  ghee: ['dairy'],
  butter: ['dairy'],
  yoghurt: ['dairy'],
  yogurt: ['dairy'],
  gluten: ['gluten'],
  wheat: ['gluten'],
  maida: ['gluten'],
  bread: ['gluten'],
  egg: ['egg'],
  eggs: ['egg'],
  shellfish: ['shellfish'],
  'shell fish': ['shellfish'],
  prawn: ['shellfish'],
  prawns: ['shellfish'],
  shrimp: ['shellfish'],
  crab: ['shellfish'],
  seafood: ['shellfish'],
};

export interface AllergenNormalisation {
  known: Allergen[];
  unverified: string[];
}

/** Normalise free-text allergen names into canonical vocabulary plus unverified names. */
export function normaliseAllergenInput(names: string[]): AllergenNormalisation {
  const known = new Set<Allergen>();
  const unverified = new Set<string>();

  for (const raw of names) {
    const name = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    if (!name) continue;

    const canonicalDirect = name.replace(/ /g, '_');
    if ((ALLERGEN_VOCABULARY as readonly string[]).includes(canonicalDirect)) {
      known.add(canonicalDirect as Allergen);
      continue;
    }
    const mapped = SYNONYMS[name];
    if (mapped) {
      mapped.forEach((item) => known.add(item));
      continue;
    }
    unverified.add(raw.trim());
  }

  return { known: [...known].sort(), unverified: [...unverified] };
}

const AVOIDANCE_CUES =
  '(?:no|without|not|avoid|allergic to|allergy to|free of|free from|can\'t have|cannot eat|cant have|exclude)';

const STOPWORDS = new Set([
  'spicy', 'hot', 'mild', 'meat', 'veg', 'non', 'vegetarian', 'nonveg', 'onion', 'onions',
  'garlic', 'oil', 'sugar', 'salt', 'chilli', 'chili', 'pepper', 'and', 'or', 'i', 'am', 'im',
  'please', 'food', 'dishes', 'anything', 'something', 'that', 'with', 'the', 'a', 'an', 'any',
  'order', 'want', 'need', 'dinner', 'lunch', 'dessert', 'under', 'within', 'budget',
]);

const ALLERGEN_TERMS = [...new Set([...Object.keys(SYNONYMS), ...ALLERGEN_VOCABULARY])]
  .map((term) => term.replace(/_/g, ' '))
  .sort((a, b) => b.length - a.length);

/** Extract allergen mentions from natural language chat text. */
export function extractAllergensFromText(text: string): AllergenNormalisation {
  const lower = text.toLowerCase();
  const found: string[] = [];

  // Avoidance clauses: "no peanuts", "without dairy", "allergic to soy", "gluten free".
  // Stop at the next clause boundary so several mentions in one sentence are all seen.
  const cue = new RegExp(
    `${AVOIDANCE_CUES}\\s+([a-z][a-z\\s,/-]{0,90}?)(?=\\s+(?:and\\s+)?(?:i\\s+am|i'm|i\\s+have|but|under|below|within|in|that|please|also|with)\\b|[.;!?]|$)`,
    'gi',
  );
  for (const match of lower.matchAll(cue)) {
    const clause = (match[1] ?? '')
      .split(/\s+(?:under|below|within|in|that|please|i am|i'm|and i|that arrives|with a|also)\b|[.;!?]/i)[0]
      ?.split(/\s+and\s+(?:i\s+am|i'm|i\s+have|also)\b/i)[0]
      ?.trim() ?? '';
    // Split lists like "peanuts, dairy and soy".
    for (const part of clause.split(/,|\s+and\s+|\s+or\s+/i)) {
      const phrase = part.trim().replace(/^(?:any|the|a|an)\s+/, '');
      if (!phrase) continue;
      const matchedTerm = ALLERGEN_TERMS.find((term) =>
        new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(phrase),
      );
      if (matchedTerm) {
        found.push(matchedTerm);
      } else {
        const words = phrase.split(/\s+/).filter(Boolean);
        if (words.length <= 2 && words.every((w) => /^[a-z]{3,}$/.test(w) && !STOPWORDS.has(w))) {
          found.push(words.join(' '));
        }
      }
    }
  }

  const freePattern = new RegExp(`\\b([a-z][a-z\\s_-]{1,20}?)[-\\s]free\\b`, 'gi');
  for (const match of lower.matchAll(freePattern)) {
    found.push((match[1] ?? '').trim());
  }

  return normaliseAllergenInput(found);
}

/** Human words describing which allergens are absent from a dish. */
export function safetyChecksFor(dishAllergens: Allergen[], checkedAllergens: Allergen[]): string[] {
  return checkedAllergens
    .filter((allergen) => !dishAllergens.includes(allergen))
    .map((allergen) => `No ${allergen.replace('_', ' ')}`);
}

/** Returns the allergen in conflict with the user's list, if any. */
export function findAllergenConflict(
  dishAllergens: Allergen[],
  userAllergens: Allergen[],
): Allergen | undefined {
  return dishAllergens.find((allergen) => userAllergens.includes(allergen));
}

export function assertVerifiedAllergens(userAllergens: Allergen[]): void {
  for (const allergen of userAllergens) {
    if (!(ALLERGEN_VOCABULARY as readonly string[]).includes(allergen)) {
      throw new DomainError(
        'UNKNOWN_ALLERGEN',
        `Allergen '${allergen}' is outside the verified vocabulary.`,
        'Remove the unverified allergen or say that safety for it cannot be confirmed.',
      );
    }
  }
}
