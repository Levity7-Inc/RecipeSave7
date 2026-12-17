import { Injectable, computed, inject, signal } from '@angular/core';
import { Crop, cropImage } from './crop';
import { DriveService } from './drive.service';
import { ReadVia, ReaderService } from './reader.service';
import { Recipe } from './recipe';
import { scanStore } from './scan-store';
import { SettingsService } from './settings.service';

export type ScanStatus = 'reading' | 'ready' | 'error' | 'saving' | 'saved';

/** One card (or book recipe) from capture to Drive. */
export interface ScanItem {
  id: string;
  createdAt: number;
  /** Card front and back, or book pages, in reading order. Full size, as taken. */
  photos: Blob[];
  /** Per photo: the part to keep (Gemini's guess, adjustable on Review); null keeps it whole. */
  crops?: (Crop | null)[];
  status: ScanStatus;
  /** The source name from Capture, e.g. "Mom's recipe box". */
  source: string;
  recipe?: Recipe;
  /** Chosen types in order; the first holds the Doc, the rest get shortcuts. */
  types: string[];
  labels: string[];
  via?: ReadVia;
  error?: string;
  docUrl?: string;
}

const SOURCE_KEY = 'recipesave.currentSource';
/** Cards read at the same time. More would only queue at Gemini. */
const PARALLEL_READS = 2;

/** The scan queue: cards waiting to be read, reviewed or saved. Kept on this device until saved. */
@Injectable({ providedIn: 'root' })
export class ScanService {
  private readonly reader = inject(ReaderService);
  private readonly drive = inject(DriveService);
  private readonly settings = inject(SettingsService).settings;

  readonly items = signal<ScanItem[]>([]);
  readonly loaded = signal(false);
  /** Cards that still need the user: reading, to review, failed or saving. */
  readonly waiting = computed(() => this.items().filter((i) => i.status !== 'saved').length);
  readonly source = signal(readSource());

  private readonly urls = new WeakMap<Blob, string>();
  /** Cropped preview images, by photo and crop. */
  private readonly previews = signal<Record<string, string>>({});
  private readonly previewsMaking = new Set<string>();
  private readonly persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly readQueue: string[] = [];
  private reading = 0;

  constructor() {
    void this.load();
  }

  setSource(value: string): void {
    this.source.set(value);
    try {
      localStorage.setItem(SOURCE_KEY, value);
    } catch {
      // Not stored; lasts for this visit.
    }
  }

  /** Adds a card and starts reading it. */
  addCard(photos: Blob[]): ScanItem {
    const item: ScanItem = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      photos,
      status: 'reading',
      source: this.source().trim(),
      types: [],
      labels: [...this.settings().defaultLabels],
    };
    this.items.update((list) => [...list, item]);
    void scanStore.put(item).catch(() => undefined);
    this.queueRead(item.id);
    return item;
  }

  /** Reads a card again, replacing any edits. */
  readAgain(id: string): void {
    this.patch(id, { status: 'reading', error: undefined }, true);
    this.queueRead(id);
  }

  /** Changes a card's fields (the review form calls this on every edit). */
  patch(id: string, changes: Partial<ScanItem>, now = false): void {
    this.items.update((list) => list.map((i) => (i.id === id ? { ...i, ...changes } : i)));
    this.persist(id, now);
  }

  editRecipe(id: string, changes: Partial<Recipe>): void {
    const item = this.get(id);
    if (item?.recipe) this.patch(id, { recipe: { ...item.recipe, ...changes } });
  }

  remove(id: string): void {
    const item = this.get(id);
    item?.photos.forEach((p) => {
      const url = this.urls.get(p);
      if (url) URL.revokeObjectURL(url);
    });
    this.items.update((list) => list.filter((i) => i.id !== id));
    clearTimeout(this.persistTimers.get(id));
    void scanStore.delete(id).catch(() => undefined);
  }

  clearSaved(): void {
    this.items()
      .filter((i) => i.status === 'saved')
      .forEach((i) => this.remove(i.id));
  }

  /**
   * Saves the reviewed recipe to Drive. Call straight from a click: Drive may need a fresh
   * Google token, and browsers only allow that popup during a user action.
   */
  async save(id: string): Promise<void> {
    const item = this.get(id);
    const libraryId = this.settings().libraryFolderId;
    if (!item?.recipe) return;
    if (!libraryId) throw new Error('Choose a library folder in Settings first.');
    const recipe = tidy(item.recipe);
    const photosReady = Promise.all(item.photos.map((p, i) => cropImage(p, item.crops?.[i])));
    // Ask for a fresh Drive token now, while the click still counts as a user action.
    const tokenReady = this.drive.ready();
    this.patch(id, { status: 'saving', error: undefined, recipe }, true);
    try {
      await tokenReady;
      const saved = await this.drive.saveRecipe(libraryId, {
        recipe,
        types: item.types,
        labels: item.labels.map((l) => l.trim()).filter(Boolean),
        source: item.source.trim(),
        photos: await photosReady,
      });
      this.patch(id, { status: 'saved', docUrl: saved.docUrl }, true);
    } catch (err) {
      this.patch(id, { status: 'ready', error: err instanceof Error ? err.message : String(err) }, true);
      throw err;
    }
  }

  get(id: string): ScanItem | undefined {
    return this.items().find((i) => i.id === id);
  }

  /** The photo as it will be saved: cropped, shrunk for the screen. Shows the whole photo until ready. */
  previewUrl(photo: Blob, crop: Crop | null | undefined): string {
    if (!crop) return this.photoUrl(photo);
    const key = `${this.photoUrl(photo)}|${crop.x},${crop.y},${crop.width},${crop.height}`;
    const ready = this.previews()[key];
    if (ready) return ready;
    if (!this.previewsMaking.has(key)) {
      this.previewsMaking.add(key);
      cropImage(photo, crop, 1200)
        .then((b) => this.previews.update((m) => ({ ...m, [key]: URL.createObjectURL(b) })))
        .catch(() => undefined)
        .finally(() => this.previewsMaking.delete(key));
    }
    return this.photoUrl(photo);
  }

  /** An object URL for showing a photo; made once per photo. */
  photoUrl(photo: Blob): string {
    let url = this.urls.get(photo);
    if (!url) {
      url = URL.createObjectURL(photo);
      this.urls.set(photo, url);
    }
    return url;
  }

  // ---------- Reading ----------

  private queueRead(id: string): void {
    this.readQueue.push(id);
    this.pump();
  }

  private pump(): void {
    while (this.reading < PARALLEL_READS && this.readQueue.length) {
      const id = this.readQueue.shift()!;
      const item = this.get(id);
      if (!item) continue;
      this.reading++;
      this.reader
        .read(item.photos)
        .then(({ recipe, via, crops }) => {
          if (!this.get(id)) return;
          const types = recipe.suggestedTypes.slice(0, 2);
          const source = this.get(id)!.source || recipe.source;
          this.patch(id, { status: 'ready', recipe, via, crops, types, source, error: undefined }, true);
        })
        .catch((err) => {
          if (this.get(id)) this.patch(id, { status: 'error', error: err instanceof Error ? err.message : String(err) }, true);
        })
        .finally(() => {
          this.reading--;
          this.pump();
        });
    }
  }

  // ---------- Storage ----------

  private async load(): Promise<void> {
    try {
      const stored = await scanStore.all<ScanItem>();
      stored.sort((a, b) => a.createdAt - b.createdAt);
      // Anything mid-read or mid-save when the app closed has to be started again.
      const fixed = stored.map((i): ScanItem => {
        if (i.status === 'reading') return { ...i, status: 'error', error: 'Reading stopped when the app closed. Read it again.' };
        if (i.status === 'saving') return { ...i, status: 'ready', error: 'Saving stopped when the app closed. Check Drive before saving again.' };
        return i;
      });
      // Keep cards added while loading.
      this.items.update((now) => [...fixed.filter((f) => !now.some((n) => n.id === f.id)), ...now]);
    } catch {
      // No IndexedDB (some private modes): the queue lasts for this visit only.
    } finally {
      this.loaded.set(true);
    }
  }

  private persist(id: string, now: boolean): void {
    clearTimeout(this.persistTimers.get(id));
    const write = () => {
      this.persistTimers.delete(id);
      const item = this.get(id);
      if (item) void scanStore.put(item).catch(() => undefined);
    };
    if (now) write();
    else this.persistTimers.set(id, setTimeout(write, 400));
  }
}

/** Drops blank lines and stray spaces before saving. */
function tidy(r: Recipe): Recipe {
  const list = (l: string[]) => l.map((s) => s.trim()).filter(Boolean);
  return { ...r, title: r.title.trim(), ingredients: list(r.ingredients), instructions: list(r.instructions), notes: r.notes.trim() };
}

function readSource(): string {
  try {
    return localStorage.getItem(SOURCE_KEY) ?? '';
  } catch {
    return '';
  }
}
