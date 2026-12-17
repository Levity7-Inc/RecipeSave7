import type { LibraryEntry } from './library-index';
import type { ScanItem } from './scan.service';

/** One source (a recipe box, a cookbook) with how far along it is, as Capture's source picker shows it. */
export interface SourceSummary {
  /** The source name as first written, e.g. "Mom's recipe box". Empty for recipes with no source. */
  name: string;
  /** Recipes saved to Drive. */
  saved: number;
  /** Cards on this device that Gemini has read and that wait for review. */
  toReview: number;
  /** Cards being read now. */
  reading: number;
  /** Cards whose reading failed. */
  failed: number;
  /** Cards being saved now. */
  saving: number;
  /** saved + everything still on this device. */
  total: number;
  /** Most recent capture or save, in ms since 1970. */
  lastActivity: number;
  /** The source's recipe types, most first. */
  types: { name: string; count: number }[];
}

type QueueItem = Pick<ScanItem, 'source' | 'status' | 'createdAt' | 'docUrl' | 'types'>;

/** The key two spellings of one source share ("Mom's box" and "mom's box "). */
export function sourceKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The Doc id in a Google Docs link. */
export function docIdFromUrl(url: string | undefined): string {
  return url?.match(/\/document\/d\/([^/?#]+)/)?.[1] ?? '';
}

/**
 * Groups the saved recipes (from the Library) and the cards still on this device by source name.
 * A card saved since the Library was last read counts as saved once, not twice.
 * Sources with cards waiting come first, then the most recently used, then recipes with no source.
 */
export function buildSources(entries: LibraryEntry[], items: QueueItem[]): SourceSummary[] {
  const sources = new Map<string, SourceSummary & { typeCounts: Map<string, number> }>();
  const get = (source: string) => {
    const key = sourceKey(source);
    let b = sources.get(key);
    if (!b) {
      b = {
        name: source.trim().replace(/\s+/g, ' '),
        saved: 0,
        toReview: 0,
        reading: 0,
        failed: 0,
        saving: 0,
        total: 0,
        lastActivity: 0,
        types: [],
        typeCounts: new Map(),
      };
      sources.set(key, b);
    }
    return b;
  };
  const addType = (b: { typeCounts: Map<string, number> }, type: string | undefined) => {
    if (type) b.typeCounts.set(type, (b.typeCounts.get(type) ?? 0) + 1);
  };

  const inLibrary = new Set(entries.map((e) => e.docId));
  for (const e of entries) {
    const b = get(e.source);
    b.saved++;
    addType(b, e.types[0]);
    b.lastActivity = Math.max(b.lastActivity, Date.parse(e.savedAt) || 0);
  }

  for (const i of items) {
    if (i.status === 'saved' && inLibrary.has(docIdFromUrl(i.docUrl))) continue;
    const b = get(i.source);
    if (i.status === 'saved') {
      b.saved++;
      addType(b, i.types[0]);
    } else if (i.status === 'ready') b.toReview++;
    else if (i.status === 'reading') b.reading++;
    else if (i.status === 'error') b.failed++;
    else if (i.status === 'saving') b.saving++;
    b.lastActivity = Math.max(b.lastActivity, i.createdAt);
  }

  return [...sources.values()]
    .map(({ typeCounts, ...b }) => ({
      ...b,
      total: b.saved + b.toReview + b.reading + b.failed + b.saving,
      types: [...typeCounts]
        .map(([name, count]) => ({ name, count }))
        .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    }))
    .sort(
      (a, c) =>
        Number(c.total > c.saved) - Number(a.total > a.saved) ||
        Number(!!c.name) - Number(!!a.name) ||
        c.lastActivity - a.lastActivity ||
        a.name.localeCompare(c.name),
    );
}
