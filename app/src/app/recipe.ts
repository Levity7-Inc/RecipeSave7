/** A recipe as Gemini reads it from a card or page, and as the review screen edits it. */
export interface Recipe {
  title: string;
  yield: string;
  prepTime: string;
  cookTime: string;
  totalTime: string;
  ovenTemperature: string;
  /** One per line, exactly as written. A sub-heading is a line in square brackets: "[Frosting]". */
  ingredients: string[];
  /** One step per line, in order. Sub-headings in square brackets, as for ingredients. */
  instructions: string[];
  notes: string;
  source: string;
  suggestedTypes: string[];
  uncertainWords: string[];
  handwritten: boolean;
}

/** What the user approves on the review screen: the recipe plus where and how to file it. */
export interface RecipeToSave {
  recipe: Recipe;
  /** First type holds the Doc; each extra type gets a Drive shortcut to it. */
  types: string[];
  labels: string[];
  /** The source name, e.g. "Mom's recipe box". Also added as a label. */
  source: string;
  /** Card front and back, or book pages, in reading order. */
  photos: Blob[];
}

export function emptyRecipe(): Recipe {
  return {
    title: '',
    yield: '',
    prepTime: '',
    cookTime: '',
    totalTime: '',
    ovenTemperature: '',
    ingredients: [],
    instructions: [],
    notes: '',
    source: '',
    suggestedTypes: [],
    uncertainWords: [],
    handwritten: false,
  };
}

/**
 * Turns whatever the reader returned into a complete Recipe: missing fields become empty,
 * list items are trimmed, and suggested types are kept only if they are in the user's list
 * (matched without regard to case, written as the list writes them).
 */
export function normalizeRecipe(raw: unknown, types: readonly string[]): Recipe {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
  const list = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);
  const byLower = new Map(types.map((t) => [t.toLowerCase(), t]));
  const suggested = list(r['suggestedTypes'])
    .map((t) => byLower.get(t.toLowerCase()))
    .filter((t): t is string => !!t);
  return {
    title: text(r['title']),
    yield: text(r['yield']),
    prepTime: text(r['prepTime']),
    cookTime: text(r['cookTime']),
    totalTime: text(r['totalTime']),
    ovenTemperature: text(r['ovenTemperature']),
    ingredients: list(r['ingredients']),
    instructions: list(r['instructions']),
    notes: text(r['notes']),
    source: text(r['source']),
    suggestedTypes: [...new Set(suggested)],
    uncertainWords: [...new Set(list(r['uncertainWords']))],
    handwritten: r['handwritten'] === true,
  };
}
