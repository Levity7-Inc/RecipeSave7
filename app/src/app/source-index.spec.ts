import { buildSources, docIdFromUrl, sourceKey } from './source-index';
import type { LibraryEntry } from './library-index';

const entry = (docId: string, source: string, type = 'Cakes', savedAt = '2026-12-01T10:00:00Z'): LibraryEntry => ({
  docId,
  title: docId,
  docUrl: `https://docs.google.com/document/d/${docId}/edit`,
  types: [type],
  labels: [],
  source,
  savedAt,
  ingredients: [],
  photoId: '',
  haystack: '',
});

describe('source-index', () => {
  it('matches source names regardless of case and spacing', () => {
    expect(sourceKey("  Mom's  Recipe box ")).toBe(sourceKey("mom's recipe box"));
  });

  it('finds the Doc id in a Docs link', () => {
    expect(docIdFromUrl('https://docs.google.com/document/d/abc_123-x/edit?usp=drivesdk')).toBe('abc_123-x');
    expect(docIdFromUrl(undefined)).toBe('');
  });

  it('counts saved recipes and waiting cards per source', () => {
    const sources = buildSources(
      [entry('d1', "Mom's box"), entry('d2', "mom's box", 'Meats'), entry('d3', "Mom's box"), entry('d4', 'Joy of Cooking')],
      [
        { source: "Mom's box", status: 'ready', createdAt: 5, types: [] },
        { source: "Mom's box ", status: 'reading', createdAt: 6, types: [] },
        { source: "Mom's box", status: 'error', createdAt: 7, types: [] },
        // Saved since the Library was read: counts once.
        { source: "Mom's box", status: 'saved', createdAt: 8, types: ['Pies'], docUrl: 'https://docs.google.com/document/d/d9/edit' },
        // Saved and already in the Library: not counted again.
        { source: "Mom's box", status: 'saved', createdAt: 9, types: ['Cakes'], docUrl: 'https://docs.google.com/document/d/d1/edit' },
      ],
    );
    expect(sources.map((b) => b.name)).toEqual(["Mom's box", 'Joy of Cooking']);
    const mom = sources[0];
    expect(mom).toMatchObject({ saved: 4, toReview: 1, reading: 1, failed: 1, saving: 0, total: 7 });
    expect(mom.types).toEqual([
      { name: 'Cakes', count: 2 },
      { name: 'Meats', count: 1 },
      { name: 'Pies', count: 1 },
    ]);
  });

  it('puts sources with waiting cards first, then the most recent, and no source last', () => {
    const sources = buildSources(
      [entry('a', 'Old box', 'Cakes', '2026-01-01T00:00:00Z'), entry('b', 'New box', 'Cakes', '2026-11-01T00:00:00Z'), entry('c', '')],
      [{ source: 'Busy box', status: 'ready', createdAt: 1, types: [] }],
    );
    expect(sources.map((b) => b.name)).toEqual(['Busy box', 'New box', 'Old box', '']);
  });
});
