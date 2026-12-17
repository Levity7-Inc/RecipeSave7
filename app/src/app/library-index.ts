import type { RecipeDataFile } from './drive.service';
import { sourceKey } from './source-index';

/** One recipe as the Library page shows it. */
export interface LibraryEntry {
  docId: string;
  title: string;
  docUrl: string;
  /** The type folder the Doc is in now, then any other types it was filed under. */
  types: string[];
  labels: string[];
  source: string;
  /** When the recipe was saved (or the Doc made, for Docs without a data file). */
  savedAt: string;
  ingredients: string[];
  /** The first original photo in _Originals, for the thumbnail. */
  photoId: string;
  /** Lower-case text the search box matches against. */
  haystack: string;
}

/** A Google Doc found in one of the library's type folders. */
export interface DocFile {
  id: string;
  name: string;
  parents?: string[];
  webViewLink?: string;
  createdTime?: string;
  description?: string;
}

/** Reads the info line ("Type: Cakes · Labels: Christmas · Source: Mom's box") back into parts. */
export function parseInfoLine(info: string | undefined): {
  types: string[];
  labels: string[];
  source: string;
} {
  const out = { types: [] as string[], labels: [] as string[], source: '' };
  for (const part of (info ?? '').split(' · ')) {
    const m = part.match(/^(Type|Labels|Source): (.*)$/);
    if (!m) continue;
    const list = m[2]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (m[1] === 'Type') out.types = list;
    else if (m[1] === 'Labels') out.labels = list;
    else out.source = m[2].trim();
  }
  return out;
}

/**
 * Joins the Docs in the type folders with their _Data files. The Doc decides what is listed and
 * its title (so renaming or moving a Doc in Drive shows here, and a deleted Doc drops out); the
 * data file adds ingredients, labels and the photo. Docs without one fall back to their description.
 */
export function buildEntries(
  docs: DocFile[],
  folderNames: Map<string, string>,
  dataByDocId: Map<string, RecipeDataFile>,
): LibraryEntry[] {
  const seen = new Set<string>();
  const entries: LibraryEntry[] = [];
  for (const doc of docs) {
    if (seen.has(doc.id)) continue;
    const folder = (doc.parents ?? [])
      .map((p) => folderNames.get(p))
      .find((n): n is string => !!n);
    if (!folder) continue;
    seen.add(doc.id);
    const data = dataByDocId.get(doc.id);
    const info = parseInfoLine(doc.description);
    const types = unique([folder, ...(data?.types ?? info.types)]);
    const labels = data?.labels ?? info.labels;
    const source = data?.source ?? info.source;
    const ingredients = (data?.recipe.ingredients ?? []).filter(
      (i) => !/^\[.*\]$/.test(i.trim()),
    );
    entries.push({
      docId: doc.id,
      title: doc.name,
      docUrl:
        doc.webViewLink || `https://docs.google.com/document/d/${doc.id}/edit`,
      types,
      labels,
      source,
      savedAt: data?.savedAt ?? doc.createdTime ?? '',
      ingredients,
      photoId: data?.originalIds[0] ?? '',
      haystack: [
        doc.name,
        data?.recipe.title,
        ...types,
        ...labels,
        source,
        ...ingredients,
        data?.recipe.notes,
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase(),
    });
  }
  return entries;
}

export type SortOrder = 'newest' | 'title';

/** Entries matching every word of the search, in one type (or any) and with one label (or any). */
export function filterEntries(
  entries: LibraryEntry[],
  search: string,
  type: string,
  label: string,
  sort: SortOrder,
  /** A source name (e.g. "Mom's recipe box"), matched ignoring case and spacing; empty for any. */
  source = '',
): LibraryEntry[] {
  const key = sourceKey(source);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const out = entries.filter(
    (e) =>
      (!type || e.types.includes(type)) &&
      (!label || e.labels.includes(label)) &&
      (!key || sourceKey(e.source) === key) &&
      words.every((w) => e.haystack.includes(w)),
  );
  return out.sort((a, b) =>
    sort === 'title'
      ? a.title.localeCompare(b.title, undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      : b.savedAt.localeCompare(a.savedAt) || a.title.localeCompare(b.title),
  );
}

/** How many entries carry each value, most first then A to Z. */
export function countBy(
  entries: LibraryEntry[],
  pick: (e: LibraryEntry) => string[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries)
    for (const v of pick(e)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function unique(list: string[]): string[] {
  return [...new Set(list.filter(Boolean))];
}
