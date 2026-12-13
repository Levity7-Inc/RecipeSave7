import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { Batch, batchKey, buildBatches } from '../batches-index';
import { LibraryService } from '../library.service';
import { ScanService } from '../scan.service';
import { SettingsService } from '../settings.service';

/**
 * Batches: each recipe box or cookbook being scanned, with how far along it is. A batch is the
 * "Where are these from?" name on Capture; it is saved as each recipe's Source.
 */
@Component({
  selector: 'app-batches',
  imports: [RouterLink],
  template: `
    <div class="head">
      <h1>Batches</h1>
      @if (ready()) {
        <button type="button" (click)="refresh()" [disabled]="library.loading()">
          {{ library.loading() ? 'Reading Drive…' : 'Refresh' }}
        </button>
      }
    </div>

    <form class="start" (submit)="$event.preventDefault(); start(newName())">
      <label>
        Start a batch
        <input type="text" placeholder="e.g. Mom's recipe box or Joy of Cooking" [value]="newName()" (input)="newName.set($any($event.target).value)" />
      </label>
      <button type="submit" class="primary" [disabled]="!newName().trim()">Start capturing</button>
    </form>
    <p class="muted small">The batch name is saved as each recipe's Source, so you can find the whole box or book later.</p>

    @if (auth.ready() && !ready()) {
      <p class="warn">Only cards on this device are counted. To count saved recipes too, sign in and choose a library folder in <a routerLink="/settings">Settings</a>.</p>
    } @else if (ready() && !library.refreshedAt() && !library.loading()) {
      <p class="muted small">
        Saved counts are from the copy on this device.
        <button type="button" class="link" (click)="refresh()">Check Drive</button>
      </p>
    }
    @if (library.error()) {
      <p class="error" role="alert">{{ library.error() }}</p>
    }

    @if (batches().length) {
      <ul class="batches">
        @for (b of batches(); track b.name) {
          @let current = isCurrent(b);
          <li [class.current]="current">
            <div class="top">
              <h2>{{ b.name || 'No batch' }}</h2>
              @if (current) {
                <span class="tag">Capturing now</span>
              }
            </div>

            <div class="bar" role="progressbar" aria-label="Saved" [attr.aria-valuenow]="b.saved" aria-valuemin="0" [attr.aria-valuemax]="b.total">
              <span class="done" [style.width.%]="pct(b.saved, b)"></span>
              <span class="waiting" [style.width.%]="pct(b.toReview + b.saving, b)"></span>
              <span class="reading" [style.width.%]="pct(b.reading, b)"></span>
              <span class="failed" [style.width.%]="pct(b.failed, b)"></span>
            </div>

            <p class="counts">
              <span><b>{{ b.saved }}</b> saved</span>
              @if (b.toReview) {
                <span class="c-review"><b>{{ b.toReview }}</b> to review</span>
              }
              @if (b.reading) {
                <span><b>{{ b.reading }}</b> reading</span>
              }
              @if (b.saving) {
                <span><b>{{ b.saving }}</b> saving</span>
              }
              @if (b.failed) {
                <span class="c-failed"><b>{{ b.failed }}</b> {{ b.failed === 1 ? 'problem' : 'problems' }}</span>
              }
            </p>

            @if (b.types.length) {
              <p class="types">{{ typeLine(b) }}</p>
            }
            @if (b.lastActivity) {
              <p class="muted small">Last added {{ when(b.lastActivity) }}</p>
            }

            <div class="row">
              @if (b.name) {
                <button type="button" [class.primary]="!b.toReview" (click)="start(b.name)">Add cards</button>
              }
              @if (b.toReview + b.failed) {
                <a class="button primary" routerLink="/review" [queryParams]="{ batch: b.name }">Review {{ b.toReview + b.failed }}</a>
              }
              @if (b.saved) {
                <a class="button" routerLink="/library" [queryParams]="{ batch: b.name }">See recipes</a>
              }
            </div>
          </li>
        }
      </ul>
    } @else if (library.loading()) {
      <p class="muted" role="status">Reading your library from Drive…</p>
    } @else if (scans.loaded()) {
      <p class="muted">No batches yet. Name one above, or just <a routerLink="/capture">start capturing</a>.</p>
    }
  `,
  styles: `
    .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .muted { color: var(--muted); }
    .small { font-size: 0.9rem; }
    .warn { padding: 0.6rem; border: 1px solid var(--accent); border-radius: 6px; }
    .error { color: var(--error, #a1260d); white-space: pre-wrap; }
    button, .button { font: inherit; padding: 0.5rem 0.9rem; border-radius: 6px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; text-decoration: none; display: inline-block; }
    .primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    button:disabled { opacity: 0.5; cursor: default; }
    .link { border: 0; padding: 0; background: none; color: var(--accent); text-decoration: underline; }
    .start { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem; margin-top: 0.5rem; }
    .start label { display: grid; gap: 0.25rem; flex: 1 1 16rem; }
    .start input { font: inherit; padding: 0.5rem; }
    .start + p { margin-top: 0.4rem; }
    .batches { list-style: none; padding: 0; margin: 1rem 0 0; display: grid; gap: 0.75rem; }
    .batches li { border: 1px solid var(--line); border-radius: 8px; padding: 0.75rem 0.9rem; }
    .batches li.current { border-color: var(--brand); }
    .top { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; }
    h2 { font-size: 1.1rem; margin: 0; }
    .tag { font-size: 0.75rem; color: var(--brand); font-weight: 600; white-space: nowrap; }
    .bar { display: flex; height: 0.5rem; margin-top: 0.6rem; border-radius: 999px; overflow: hidden; background: var(--line); }
    .bar .done { background: var(--brand); }
    .bar .waiting { background: var(--accent); }
    .bar .reading { background: var(--muted); }
    .bar .failed { background: var(--error, #a1260d); }
    .counts { display: flex; flex-wrap: wrap; gap: 0.25rem 0.9rem; margin: 0.5rem 0 0; }
    .c-review { color: var(--accent); }
    .c-failed { color: var(--error, #a1260d); }
    .types { margin: 0.3rem 0 0; font-size: 0.9rem; color: var(--brand); }
    .batches p.small { margin: 0.25rem 0 0; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.7rem; }
  `,
})
export class BatchesPage {
  protected readonly auth = inject(AuthService);
  protected readonly library = inject(LibraryService);
  protected readonly scans = inject(ScanService);
  private readonly router = inject(Router);
  private readonly settings = inject(SettingsService).settings;

  protected readonly newName = signal('');
  protected readonly ready = computed(() => !!this.auth.user() && !!this.settings().libraryFolderId);
  protected readonly batches = computed(() =>
    buildBatches(this.ready() && this.library.libraryId() === this.settings().libraryFolderId ? this.library.entries() : [], this.scans.items()),
  );

  constructor() {
    // Same as the Library: show the copy on this device, then read Drive when that needs no popup.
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

  /** Makes this the batch new cards go into, and opens Capture. */
  protected start(name: string): void {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    // Keep the spelling already in use, so "mom's box" joins "Mom's box".
    const existing = this.batches().find((b) => b.name && batchKey(b.name) === batchKey(clean));
    this.scans.setSource(existing?.name ?? clean);
    this.newName.set('');
    void this.router.navigateByUrl('/capture');
  }

  protected isCurrent(b: Batch): boolean {
    return !!b.name && batchKey(b.name) === batchKey(this.scans.source());
  }

  protected pct(n: number, b: Batch): number {
    return b.total ? (n / b.total) * 100 : 0;
  }

  protected typeLine(b: Batch): string {
    const shown = b.types.slice(0, 4).map((t) => `${t.name} ${t.count}`);
    const more = b.types.length - shown.length;
    return shown.join(' · ') + (more > 0 ? ` · ${more} more` : '');
  }

  protected when(ms: number): string {
    const d = new Date(ms);
    const days = Math.floor((Date.now() - ms) / 86_400_000);
    if (days < 1 && d.getDate() === new Date().getDate()) return 'today';
    if (days < 2) return 'yesterday';
    if (days < 7) return `${days} days ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
}
