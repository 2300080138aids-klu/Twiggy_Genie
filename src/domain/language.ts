import { extractAllergensFromText } from './allergen';
import { parseDiet } from './diet';
import { CITY_CENTRES } from './eta';
import type { SessionConstraints } from './types';

export interface ParsedRequest {
  constraints: SessionConstraints;
  /** True when the user gave a spending phrase without a number. */
  unclearBudget: boolean;
  explicitYes: boolean;
  highValueYes: boolean;
  asksToSwap: boolean;
  swapTarget?: string;
  mentionsQuantityForTwo: boolean;
}

const YES_RE = /^(?:yes|yeah|yep|ya|ok|okay|sure|confirm|confirmed|place it|place the order|go ahead|do it|order it|approve)[.! ]*$/i;

const BUDGET_RE =
  /(?:under|below|less than|within|up to|at most|max(?:imum)?|budget(?: of)?|not more than|no more than|₹|rs\.?|inr)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\s*(?:rupees|rs|bucks)?\b/i;

const ETA_RE = /(?:in|within|under|less than|arrives? in|delivery in|by)\s*(\d{1,3})\s*(?:min|mins|minutes)\b/i;

const CUISINES = [
  'South Indian', 'North Indian', 'Chinese', 'Biryani', 'Desserts', 'Street Food',
  'Seafood', 'Healthy', 'Italian', 'Continental', 'Thai', 'Mexican', 'Fast Food',
  'Pizza', 'Burger', 'Rolls', 'Poha', 'Dosa', 'Idli', 'Paratha', 'Biryani',
];

/** Parse constraints from one user turn. Only general language rules, no sample-intent hardcoding. */
export function parseUserRequest(text: string): ParsedRequest {
  const lower = text.toLowerCase();
  const constraints: SessionConstraints = {};
  const allergens = extractAllergensFromText(text);
  if (allergens.known.length) constraints.allergens = allergens.known;
  else constraints.allergens = [];
  if (allergens.unverified.length) constraints.unverifiedAllergens = allergens.unverified;

  const budget = BUDGET_RE.exec(text);
  if (budget?.[1]) constraints.maxPrice = Number(budget[1]);

  const eta = ETA_RE.exec(text);
  if (eta?.[1]) constraints.maxEta = Number(eta[1]);

  if (/\b(?:spicy|hot|masala|chilli|chili|pungent)\b/i.test(text) &&
      !/\b(?:less spicy|mild|not spicy|less hot|kom|kam)\b/i.test(text)) {
    constraints.minSpice = 4;
  }
  if (/\b(?:less spicy|mild|not spicy|less hot|kom spicy|kam spicy)\b/i.test(text)) {
    constraints.maxSpice = 2;
    delete constraints.minSpice;
  }

  if (/\bveg(?:etarian)?\b/i.test(text) && !/\bnon[-\s]?veg\b/i.test(text) &&
      !/\beggetarian\b/i.test(text)) {
    constraints.diet = parseDiet('veg');
  }
  if (/\bjain\b/i.test(text)) constraints.diet = parseDiet('jain');
  if (/\beggetarian\b/i.test(text)) constraints.diet = parseDiet('eggetarian');
  if (/\bnon[-\s]?veg(?:etarian)?\b|\bchicken\b|\bmutton\b|\bprawn\b/i.test(text) &&
      !/\bno|\bwithout\b/i.test(text)) {
    constraints.diet = parseDiet('nonveg');
  }
  if (/\bveg only\b|\bpure veg\b/i.test(text)) constraints.diet = parseDiet('veg');

  for (const cuisine of CUISINES) {
    if (new RegExp(`\\b${cuisine.toLowerCase()}\\b`, 'i').test(lower)) {
      constraints.cuisine = cuisine;
      break;
    }
  }

  if (/\b(?:dessert|sweet|sweets|cake|ice cream)\b/i.test(lower)) constraints.query = 'dessert';
  if (/\b(?:paneer|dosa|biryani|prawn|curry|fried rice|upma|idli|chaat)\b/i.test(lower)) {
    const dish = /\b(?:paneer[ a-z-]*|dosa|biryani|prawn curry|prawn|curry|fried rice|upma|idli|chaat)\b/i.exec(lower);
    if (dish?.[0]) constraints.query = dish[0].trim();
  }

  const unclearBudget =
    !budget &&
    /\b(?:cheap|affordable|budget|inexpensive|low price|under budget|within budget|not too expensive)\b/i.test(lower) &&
    !/\b(?:what|which|suggest|recommend)\b/i.test(lower);

  const asksToSwap = /\b(?:swap|replace|substitute|change|exchange)\b/i.test(lower);
  const swapTarget = asksToSwap
    ? /\b(?:swap|replace|substitute|change|exchange)\s+(?:the\s+)?([a-z][a-z\s-]{1,30}?)\s+(?:for|with|to)\b/i.exec(lower)?.[1]?.trim()
    : undefined;

  const mentionsQuantityForTwo = /\b(?:for two|for 2|two of|2 of|make it two|make it 2)\b/i.test(lower);

  return {
    constraints,
    unclearBudget,
    explicitYes: YES_RE.test(text.trim()),
    highValueYes: YES_RE.test(text.trim()),
    asksToSwap,
    swapTarget,
    mentionsQuantityForTwo,
  };
}

/** Is there any food signal to act on, or should Genie ask one question? */
export function hasFoodSignal(text: string, constraints: SessionConstraints, cartHasItems: boolean): boolean {
  const lower = text.toLowerCase();
  if (/\b(?:something nice|anything|surprise me|something good|something tasty|whatever)\b/.test(lower) &&
      !constraints.cuisine && !constraints.query && !constraints.diet &&
      !constraints.maxPrice && !constraints.maxEta && !constraints.minSpice) {
    return false;
  }
  if (/\b(?:make it two|make it 2|double it|two of them)\b/.test(lower) && !cartHasItems) {
    return false;
  }
  return Boolean(
    constraints.cuisine || constraints.query || constraints.diet || constraints.maxPrice ||
    constraints.maxEta || constraints.minSpice || constraints.maxSpice ||
    constraints.allergens?.length || constraints.unverifiedAllergens?.length ||
    /\b(?:order|food|eat|lunch|dinner|snack|breakfast|dish|menu|restaurant|meal|spicy|mild|biryani|dosa|paneer|curry)\b/i.test(lower) ||
    cartHasItems,
  );
}

export function cityCentre(city: string) {
  return CITY_CENTRES[city] ?? CITY_CENTRES.Bengaluru!;
}
