import type { Diet, Dish, VegType } from './types';

/** Diet vocabulary: veg, jain, eggetarian, nonveg. */
export function dietAllows(diet: Diet, dish: Pick<Dish, 'vegType' | 'jainFriendly'>): boolean {
  switch (diet) {
    case 'veg':
      return dish.vegType === 'veg';
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly === true;
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

/** The stricter of two diets: jain > veg > eggetarian > nonveg. */
export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_STRICTNESS[a] >= DIET_STRICTNESS[b] ? a : b;
}

export function dietLabel(diet: Diet): string {
  switch (diet) {
    case 'veg':
      return 'Vegetarian';
    case 'jain':
      return 'Jain (vegetarian, jain-friendly)';
    case 'eggetarian':
      return 'Eggetarian (vegetarian and egg)';
    case 'nonveg':
      return 'Non-vegetarian (all dishes)';
  }
}

/** Indian veg / non-veg mark shown on kitchen ticket lines. */
export function vegMark(vegType: VegType, jainFriendly: boolean): string {
  if (jainFriendly && vegType === 'veg') return '🟢 Jain';
  return vegType === 'veg' ? '🟢 Veg' : vegType === 'egg' ? '🟡 Egg' : '🔴 Non-veg';
}

export function parseDiet(value: string): Diet | undefined {
  const cleaned = value.trim().toLowerCase();
  if (['veg', 'vegetarian', 'veg only', 'pure veg'].includes(cleaned)) return 'veg';
  if (['jain', 'jain veg', 'jain vegetarian'].includes(cleaned)) return 'jain';
  if (['eggetarian', 'eggetarian', 'egg vegetarian', 'ovo'].includes(cleaned)) return 'eggetarian';
  if (['nonveg', 'non-veg', 'non veg', 'nonvegetarian', 'all'].includes(cleaned)) return 'nonveg';
  return undefined;
}
