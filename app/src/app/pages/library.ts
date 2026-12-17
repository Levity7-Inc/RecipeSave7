import { Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '../auth.service';
import { SortOrder, countBy, filterEntries } from '../library-index';
import { LibraryService } from '../library.service';
import { buildSources } from '../source-index';
import { SettingsService } from '../settings.service';

/** Library: browse and search the recipes saved in the Drive library folder. */
@Component({
  selector: 'app-library',
  imports: [RouterLink],
  template: `
    <div class="head">
      <h1>Library</h1>
      @if (ready()) {
        <button type="button" (click)="refresh()" [disabled]="library.loading()">
          {{ library.loading() ? 'Reading Drive…' : 'Refresh' }}
        </button>
      }
    </div>

    @if (!auth.ready()) {
      <p class="muted">Loading…</p>
    } @else if (!ready()) {
      <p class="warn">To see your recipes, sign in and choose a library folder in <a routerLink="/settings">Settings</a>.</p>
    } @else {
      <p class="muted">
        In <a [href]="folderUrl()" target="_blank" rel="noopener">{{ settings().libraryFolderName || 'your library folder' }}</a>
        on Google Drive.
        @if (!library.refreshedAt() && library.entries().length && !library.loading()) {
          Showing the copy on this device; Refresh to check Drive.
        }
      </p>

      @if (library.error()) {
        <p class="error" role="alert">{{ library.error() }}</p>
      }

      @if (library.entries().length) {
        <div class="filters">
          <input type="search" placeholder="Search titles, ingredients, labels…" aria-label="Search recipes" [value]="search()" (input)="search.set($any($event.target).value)" />
          @if (sources().length) {
            <select aria-label="Source" [value]="source()" (change)="source.set($any($event.target).value)">
              <option value="">Any source</option>
              @for (s of sources(); track s.name) {
                <option [value]="s.name">{{ s.name }} ({{ s.saved }})</option>
              }
            </select>
          }
          <select aria-label="Label" [value]="label()" (change)="label.set($any($event.target).value)">
            <option value="">Any label</option>
            @for (l of labels(); track l.name) {
              <option [value]="l.name">{{ l.name }} ({{ l.count }})</option>
            }
          </select>
          <select aria-label="Sort" [value]="sort()" (change)="sort.set($any($event.target).value)">
            <option value="newest">Newest first</option>
            <option value="title">A to Z</option>
          </select>
        </div>

        <div class="chips" role="group" aria-label="Recipe type">
          <button type="button" class="chip" [class.on]="!type()" [attr.aria-pressed]="!type()" (click)="type.set('')">
            All <span class="n">{{ library.entries().length }}</span>
          </button>
          @for (t of types(); track t.name) {
            <button type="button" class="chip" [class.on]="type() === t.name" [attr.aria-pressed]="type() === t.name" (click)="type.set(type() === t.name ? '' : t.name)">
              {{ t.name }} <span class="n">{{ t.count }}</span>
            </button>
          }
        </div>

        <p class="muted" role="status">
          {{ shown().length }} {{ shown().length === 1 ? 'recipe' : 'recipes' }}
          @if (filtered()) {
            <button type="button" class="link" (click)="clear()">Clear filters</button>
          }
        </p>

        <ul class="grid">
          @for (e of shown(); track e.docId) {
            <li>
              <a class="card" [href]="e.docUrl" target="_blank" rel="noopener" [title]="'Open ' + e.title + ' in Google Docs'">
                @if (library.thumbs().get(e.photoId); as src) {
                  <img [src]="src" alt="" loading="lazy" referrerpolicy="no-referrer" (error)="library.thumbFailed(e.photoId)" />
                } @else {
                  <span class="noimg" aria-hidden="true">{{ (e.title || '?')[0] }}</span>
                }
                <span class="title">{{ e.title }}</span>
                <span class="meta">{{ e.types.join(', ') }}</span>
                @if (e.labels.length) {
                  <span class="labels">{{ e.labels.join(' · ') }}</span>
                }
              </a>
              @if (e.photoId) {
                <a class="photo" [href]="'https://drive.google.com/file/d/' + e.photoId + '/view'" target="_blank" rel="noopener">Original photo</a>
              }
            </li>
          }
        </ul>
      } @else if (library.loading()) {
        <p class="muted" role="status">Reading your library from Drive…</p>
      } @else if (library.refreshedAt()) {
        <p class="muted">No recipes saved yet. <a routerLink="/capture">Capture some cards.</a></p>
      } @else if (!library.error()) {
        <p><button type="button" class="primary" (click)="refresh()">Open my library</button></p>
      }
    }
  `,
  styles: `
    .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .muted { color: var(--muted); }
    .warn { color: var(--accent); }
    .error { color: #c0262d; white-space: pre-wrap; }
    button { font: inherit; padding: 0.4rem 0.8rem; border: 1px solid var(--line); border-radius: 0.5rem; background: var(--bg); color: var(--fg); cursor: pointer; }
    button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    button.link { border: 0; padding: 0 0.25rem; background: none; color: var(--accent); text-decoration: underline; }
    .filters { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.75rem; }
    .filters input { flex: 1 1 14rem; }
    .filters select { flex: 0 1 auto; max-width: 14rem; }
    .filters input, .filters select { font: inherit; padding: 0.45rem 0.6rem; border: 1px solid var(--line); border-radius: 0.5rem; background: var(--bg); color: var(--fg); min-width: 0; }
    @media (max-width: 30rem) { .filters select { flex: 1 1 40%; max-width: none; } }
    .chips { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .chip { border-radius: 999px; padding: 0.25rem 0.7rem; font-size: 0.9rem; }
    .chip.on { background: var(--brand); border-color: var(--brand); color: var(--bg); }
    .chip .n { opacity: 0.7; font-size: 0.8rem; }
    .grid { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: 0.9rem; }
    .grid li { display: flex; flex-direction: column; gap: 0.2rem; }
    .card { display: flex; flex-direction: column; gap: 0.2rem; color: inherit; text-decoration: none; }
    .card img, .noimg { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 0.5rem; border: 1px solid var(--line); background: var(--line); }
    .noimg { display: grid; place-items: center; font-size: 2.2rem; color: var(--muted); text-transform: uppercase; }
    .card:hover .title { text-decoration: underline; }
    .title { font-weight: 600; line-height: 1.25; }
    .meta { font-size: 0.85rem; color: var(--brand); }
    .labels { font-size: 0.8rem; color: var(--muted); }
    .photo { font-size: 0.8rem; color: var(--muted); }
  `,
})
export class LibraryPage {
  protected readonly auth = inject(AuthService);
  protected readonly library = inject(LibraryService);
  private readonly settingsService = inject(SettingsService);
  protected readonly settings = this.settingsService.settings;

  protected readonly search = signal('');
  protected readonly type = signal('');
  protected readonly label = signal('');
  protected readonly sort = signal<SortOrder>('newest');
  /** The source (recipe box, cookbook) to show; ?source= in the link sets it. Later: export one source to RecipeSage. */
  protected readonly source = signal('');
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);

  protected readonly ready = computed(() => !!this.auth.user() && !!this.settings().libraryFolderId);
  protected readonly folderUrl = computed(() => `https://drive.google.com/drive/folders/${this.settings().libraryFolderId}`);
  protected readonly types = computed(() => countBy(this.library.entries(), (e) => e.types));
  protected readonly labels = computed(() => countBy(this.library.entries(), (e) => e.labels));
  /** Named sources, spellings merged, with how many recipes each has. */
  protected readonly sources = computed(() =>
    buildSources(this.library.entries(), [])
      .filter((s) => s.name)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  );
  protected readonly shown = computed(() =>
    filterEntries(this.library.entries(), this.search(), this.type(), this.label(), this.sort(), this.source()),
  );
  protected readonly filtered = computed(() => !!(this.search() || this.type() || this.label() || this.source()));

  constructor() {
    effect(() => this.source.set(this.query()?.get('source') ?? ''));
    // Show the copy kept on this device at once; read Drive too when that needs no sign-in popup.
    effect(async () => {
      if (!this.ready()) return;
      const id = this.settings().libraryFolderId;
      await this.library.showCached(id);
      if (this.auth.hasDriveToken() && !this.library.refreshedAt()) await this.library.refresh(id);
    });
  }

  protected refresh(): void {
    void this.library.refresh(this.settings().libraryFolderId);
  }

  protected clear(): void {
    this.search.set('');
    this.type.set('');
    this.label.set('');
    this.source.set('');
  }
}
