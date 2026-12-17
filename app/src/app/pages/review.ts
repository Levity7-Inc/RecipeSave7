import { Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '../auth.service';
import { Crop } from '../crop';
import { CropEditor } from '../crop-editor';
import { Recipe } from '../recipe';
import { ScanItem, ScanService } from '../scan.service';
import { SettingsService } from '../settings.service';
import { buildSources, sourceKey } from '../source-index';

type TextField = 'title' | 'yield' | 'prepTime' | 'cookTime' | 'totalTime' | 'ovenTemperature' | 'notes';

/** Review: check what Gemini read against the photo, pick the type, then save the Doc to Drive. */
@Component({
  selector: 'app-review',
  imports: [RouterLink, CropEditor],
  template: `
    <h1>Review</h1>

    @if (!auth.user() || !settings().libraryFolderId) {
      <p class="warn">
        To save to Drive, sign in and choose a library folder in <a routerLink="/settings">Settings</a>.
      </p>
    }

    @if (mixed() || source()) {
      <label class="source">
        Cards from
        <select [value]="source()" (change)="source.set($any($event.target).value); selectedId.set(null); cropping.set(null)">
          <option value="">All sources ({{ scans.items().length }})</option>
          @for (s of sources(); track s.name) {
            <option [value]="s.name">{{ s.name }} ({{ s.total }})</option>
          }
        </select>
      </label>
    }

    @if (!shown().length) {
      <p class="muted">
        @if (scans.loaded()) {
          Nothing to review{{ source() ? ' from ' + source() : '' }}. <a routerLink="/capture">Capture some cards.</a>
        } @else {
          Loading…
        }
      </p>
    } @else {
      <ul class="queue" aria-label="Cards">
        @for (item of shown(); track item.id) {
          <li>
            <button type="button" [class.selected]="item.id === selected()?.id" (click)="selectedId.set(item.id); cropping.set(null)">
              <img [src]="scans.previewUrl(item.photos[0], item.crops?.[0])" alt="" />
              <span class="name">{{ item.recipe?.title || 'Card' }}</span>
              <span class="badge {{ item.status }}">{{ statusLabel[item.status] }}</span>
            </button>
          </li>
        }
      </ul>
      @if (savedCount()) {
        <button type="button" class="link" (click)="clearSaved()">Clear {{ savedCount() }} saved from this list</button>
      }
    }

    @if (selected(); as item) {
      <article class="editor">
        <div class="photos">
          @for (p of item.photos; track $index; let i = $index) {
            @if (cropping() === i) {
              <app-crop-editor [src]="scans.photoUrl(p)" [crop]="item.crops?.[i]" (done)="setCrop(item, i, $event)" (cancel)="cropping.set(null)" />
            } @else {
              <figure>
                <a [href]="scans.photoUrl(p)" target="_blank" rel="noopener" title="Open the whole photo">
                  <img [src]="scans.previewUrl(p, item.crops?.[i])" alt="Card photo {{ i + 1 }}" />
                </a>
                @if (item.status !== 'saving' && item.status !== 'saved' && item.status !== 'reading') {
                  <figcaption>
                    {{ item.crops?.[i] ? 'Cropped to the recipe.' : 'Whole photo.' }}
                    <button type="button" class="link" (click)="cropping.set(i)">Adjust crop</button>
                  </figcaption>
                }
              </figure>
            }
          }
        </div>

        <div class="fields">
          @switch (item.status) {
            @case ('reading') {
              <p class="muted" role="status">Reading this card…</p>
            }
            @case ('error') {
              <p class="error" role="alert">{{ item.error }}</p>
              <div class="row">
                <button type="button" class="primary" (click)="scans.readAgain(item.id)">Read again</button>
                <button type="button" (click)="remove(item)">Delete card</button>
              </div>
            }
            @case ('saved') {
              <p role="status">
                Saved to {{ item.types[0] || 'Other' }}. <a [href]="item.docUrl" target="_blank" rel="noopener">Open the Doc</a>
              </p>
            }
          }

          @if (item.recipe && item.status !== 'reading' && item.status !== 'error') {
            @let r = item.recipe;
            @let locked = item.status === 'saving' || item.status === 'saved';
            @if (item.error) {
              <p class="error" role="alert">{{ item.error }}</p>
            }
            @if (r.uncertainWords.length && !locked) {
              <p class="check">
                Check these against the photo:
                @for (w of r.uncertainWords; track w) {
                  <mark>{{ w }}</mark>
                }
              </p>
            }

            <fieldset [disabled]="locked">
              <label>Title <input type="text" [value]="r.title" (input)="text(item, 'title', $event)" /></label>

              <div class="grid">
                <label>Yield <input type="text" [value]="r.yield" (input)="text(item, 'yield', $event)" /></label>
                <label>Oven <input type="text" [value]="r.ovenTemperature" (input)="text(item, 'ovenTemperature', $event)" /></label>
                <label>Prep time <input type="text" [value]="r.prepTime" (input)="text(item, 'prepTime', $event)" /></label>
                <label>Cook time <input type="text" [value]="r.cookTime" (input)="text(item, 'cookTime', $event)" /></label>
                <label>Total time <input type="text" [value]="r.totalTime" (input)="text(item, 'totalTime', $event)" /></label>
              </div>

              <label>
                Ingredients <span class="hint">one per line; [Frosting] makes a sub-heading</span>
                <textarea [rows]="rows(r.ingredients)" [value]="r.ingredients.join('\\n')" (input)="lines(item, 'ingredients', $event)"></textarea>
              </label>
              <label>
                Instructions <span class="hint">one step per line</span>
                <textarea [rows]="rows(r.instructions)" [value]="r.instructions.join('\\n')" (input)="lines(item, 'instructions', $event)"></textarea>
              </label>
              <label>Notes <textarea rows="3" [value]="r.notes" (input)="text(item, 'notes', $event)"></textarea></label>

              <div class="types">
                <span>Recipe type <span class="hint">the first one holds the Doc; others get a shortcut</span></span>
                <div class="chips">
                  @for (t of typeChoices(); track t) {
                    <button type="button" class="chip" [class.on]="item.types.includes(t)" [attr.aria-pressed]="item.types.includes(t)" (click)="toggleType(item, t)">
                      @if (item.types.indexOf(t) === 0) {
                        <b>{{ t }}</b>
                      } @else {
                        {{ t }}
                      }
                    </button>
                  }
                </div>
              </div>

              <label>
                Labels <span class="hint">one per line</span>
                <textarea rows="2" [value]="item.labels.join('\\n')" (input)="labels(item, $event)"></textarea>
              </label>
              <label>From <input type="text" [value]="item.source" (input)="setItemSource(item, $event)" /></label>
            </fieldset>

            @if (!locked) {
              <div class="row">
                <button type="button" class="primary" [disabled]="!canSave(item)" (click)="save(item)">Save to Drive</button>
                <button type="button" (click)="scans.readAgain(item.id)">Read again</button>
                <button type="button" (click)="remove(item)">Delete card</button>
              </div>
              @if (!item.types.length) {
                <p class="muted small">Pick at least one type.</p>
              }
              <p class="muted small">Read by Gemini{{ item.via === 'own-key' ? ' on your own key' : ' (free scan)' }}{{ r.handwritten ? ', handwritten' : '' }}.</p>
            } @else if (item.status === 'saving') {
              <p class="muted" role="status">Saving to Drive…</p>
            }
          }
        </div>
      </article>
    }
  `,
  styles: `
    .source { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0 0 0.5rem; }
    .source select { font: inherit; padding: 0.4rem 0.5rem; max-width: 100%; }
    .queue { list-style: none; padding: 0; display: flex; gap: 0.5rem; overflow-x: auto; }
    .queue button { display: grid; gap: 0.2rem; width: 7.5rem; padding: 0.3rem; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .queue button.selected { border-color: var(--accent); outline: 1px solid var(--accent); }
    .queue img { width: 100%; height: 5rem; object-fit: cover; border-radius: 4px; }
    .name { font-size: 0.85rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .badge { font-size: 0.75rem; color: var(--muted); }
    .badge.ready { color: var(--accent); font-weight: 600; }
    .badge.error { color: var(--error, #a1260d); }
    .badge.saved { color: var(--brand); }
    .editor { display: grid; gap: 1rem; margin-top: 1rem; }
    @media (min-width: 52rem) { .editor { grid-template-columns: 1fr 1.3fr; align-items: start; } .photos { position: sticky; top: 0.5rem; } }
    .photos { display: grid; gap: 0.5rem; align-content: start; align-self: start; }
    .photos a { display: block; }
    .photos img { width: 100%; border-radius: 6px; border: 1px solid var(--line); display: block; }
    figure { margin: 0; }
    figcaption { font-size: 0.85rem; color: var(--muted); margin-top: 0.25rem; }
    fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 0.75rem; }
    label { display: grid; gap: 0.25rem; }
    input[type='text'], textarea { font: inherit; padding: 0.5rem; width: 100%; box-sizing: border-box; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.5rem; }
    .hint { color: var(--muted); font-size: 0.85rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.3rem; }
    .chip { font: inherit; font-size: 0.9rem; padding: 0.3rem 0.7rem; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; }
    .chip.on { background: var(--brand); border-color: var(--brand); color: #fff; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 1rem; }
    .row button { font: inherit; padding: 0.6rem 1rem; border-radius: 6px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; }
    .row .primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .row .primary:disabled { opacity: 0.5; }
    .link { font: inherit; background: none; border: 0; color: var(--accent); padding: 0; cursor: pointer; text-decoration: underline; }
    .check mark { margin-inline: 0.15rem; padding: 0 0.25rem; border-radius: 3px; }
    .muted { color: var(--muted); }
    .small { font-size: 0.9rem; }
    .warn { padding: 0.6rem; border: 1px solid var(--accent); border-radius: 6px; }
    .error { color: var(--error, #a1260d); }
  `,
})
export class ReviewPage {
  protected readonly scans = inject(ScanService);
  protected readonly auth = inject(AuthService);
  protected readonly settings = inject(SettingsService).settings;
  protected readonly selectedId = signal<string | null>(null);
  /** Index of the photo whose crop box is open. */
  protected readonly cropping = signal<number | null>(null);
  protected readonly statusLabel: Record<ScanItem['status'], string> = {
    reading: 'Reading…',
    ready: 'To review',
    error: 'Problem',
    saving: 'Saving…',
    saved: 'Saved',
  };

  /** The source (recipe box, cookbook) to show; empty shows every card. ?source= in the link sets it. */
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  protected readonly source = signal('');
  /** The sources of the cards on this device, with how many cards each has. */
  private readonly allSources = computed(() => buildSources([], this.scans.items()));
  protected readonly sources = computed(() => this.allSources().filter((s) => s.name));
  /** Cards from more than one source (or some with none), so the source picker is worth showing. */
  protected readonly mixed = computed(() => this.allSources().length > 1);
  protected readonly shown = computed(() => {
    const key = sourceKey(this.source());
    const items = this.scans.items();
    return key ? items.filter((i) => sourceKey(i.source) === key) : items;
  });

  protected readonly selected = computed(() => {
    const items = this.shown();
    return items.find((i) => i.id === this.selectedId()) ?? items.find((i) => i.status === 'ready') ?? items[0] ?? null;
  });
  protected readonly savedCount = computed(() => this.shown().filter((i) => i.status === 'saved').length);
  /** The user's types, plus any type a card already has that is no longer in the list. */
  protected readonly typeChoices = computed(() => {
    const list = this.settings().recipeTypes;
    const extra = (this.selected()?.types ?? []).filter((t) => !list.includes(t));
    return [...list, ...extra];
  });

  constructor() {
    effect(() => this.source.set(this.query()?.get('source') ?? ''));
    // Keep the selection on a real card when cards are removed.
    effect(() => {
      const id = this.selectedId();
      if (id && !this.scans.get(id)) this.selectedId.set(null);
    });
  }

  protected text(item: ScanItem, field: TextField, event: Event): void {
    this.scans.editRecipe(item.id, { [field]: (event.target as HTMLInputElement).value } as Partial<Recipe>);
  }

  protected lines(item: ScanItem, field: 'ingredients' | 'instructions', event: Event): void {
    // Blank lines are kept while typing and dropped on save.
    this.scans.editRecipe(item.id, { [field]: (event.target as HTMLTextAreaElement).value.split('\n') });
  }

  protected labels(item: ScanItem, event: Event): void {
    this.scans.patch(item.id, { labels: (event.target as HTMLTextAreaElement).value.split('\n') });
  }

  protected setItemSource(item: ScanItem, event: Event): void {
    this.scans.patch(item.id, { source: (event.target as HTMLInputElement).value });
  }

  protected setCrop(item: ScanItem, index: number, crop: Crop | null): void {
    const crops = item.photos.map((_, i) => (i === index ? crop : (item.crops?.[i] ?? null)));
    this.scans.patch(item.id, { crops }, true);
    this.cropping.set(null);
  }

  protected toggleType(item: ScanItem, type: string): void {
    const types = item.types.includes(type) ? item.types.filter((t) => t !== type) : [...item.types, type];
    this.scans.patch(item.id, { types });
  }

  protected rows(list: string[]): number {
    return Math.min(16, Math.max(4, list.length + 1));
  }

  protected canSave(item: ScanItem): boolean {
    return !!item.recipe && item.types.length > 0 && !!this.auth.user() && !!this.settings().libraryFolderId;
  }

  protected save(item: ScanItem): void {
    // Errors are shown on the card by ScanService.
    this.scans.save(item.id).then(
      () => this.selectNextReady(item.id),
      () => undefined,
    );
  }

  protected remove(item: ScanItem): void {
    if (item.status !== 'saved' && !confirm('Delete this card and its photos from this device?')) return;
    this.scans.remove(item.id);
  }

  /** Takes the saved cards shown here off the list (they are already in Drive). */
  protected clearSaved(): void {
    this.shown()
      .filter((i) => i.status === 'saved')
      .forEach((i) => this.scans.remove(i.id));
  }

  private selectNextReady(afterId: string): void {
    const items = this.shown();
    const start = items.findIndex((i) => i.id === afterId);
    const next = [...items.slice(start + 1), ...items.slice(0, start)].find((i) => i.status === 'ready');
    if (next) this.selectedId.set(next.id);
    else this.selectedId.set(afterId);
  }
}
