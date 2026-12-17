import { Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { LibraryService } from '../library.service';
import { MAX_PHOTOS_PER_CARD, ReaderService } from '../reader.service';
import { ScanService } from '../scan.service';
import { SettingsService } from '../settings.service';
import { SourceSummary, buildSources, sourceKey } from '../source-index';

/**
 * Capture: photos of one card at a time (front, then back if it has writing), then "Read this card".
 * Reading runs in the background, so the next card can be taken straight away.
 * "Where are these from?" names the source (a recipe box, a cookbook); it is saved as each recipe's
 * Source. Earlier sources are offered with how far along each one is.
 */
@Component({
  selector: 'app-capture',
  imports: [RouterLink],
  template: `
    <h1>Capture</h1>

    <section class="source">
      <label>
        Where are these from?
        <input
          type="text"
          list="known-sources"
          autocomplete="off"
          placeholder="e.g. Mom's recipe box or Joy of Cooking"
          [value]="scans.source()"
          (input)="scans.setSource($any($event.target).value)"
          (change)="tidySource()"
        />
      </label>
      <datalist id="known-sources">
        @for (s of named(); track s.name) {
          <option [value]="s.name"></option>
        }
      </datalist>

      @if (current(); as c) {
        <div class="bar" role="progressbar" aria-label="Saved" [attr.aria-valuenow]="c.saved" aria-valuemin="0" [attr.aria-valuemax]="c.total">
          <span class="done" [style.width.%]="pct(c.saved, c)"></span>
          <span class="waiting" [style.width.%]="pct(c.toReview + c.saving, c)"></span>
          <span class="reading" [style.width.%]="pct(c.reading, c)"></span>
          <span class="failed" [style.width.%]="pct(c.failed, c)"></span>
        </div>
        <p class="counts">
          <span><b>{{ c.saved }}</b> saved</span>
          @if (c.toReview) {
            <span class="c-review"><b>{{ c.toReview }}</b> to review</span>
          }
          @if (c.reading) {
            <span><b>{{ c.reading }}</b> reading</span>
          }
          @if (c.failed) {
            <span class="c-failed"><b>{{ c.failed }}</b> {{ c.failed === 1 ? 'problem' : 'problems' }}</span>
          }
          @if (c.toReview + c.failed) {
            <a routerLink="/review" [queryParams]="{ source: c.name }">Review</a>
          }
          @if (c.saved) {
            <a routerLink="/library" [queryParams]="{ source: c.name }">See recipes</a>
          }
        </p>
      } @else if (scans.source().trim()) {
        <p class="muted small">New source. Each recipe saved from here gets it as its Source.</p>
      }

      @if (others().length) {
        <p class="muted small pick-head">Or carry on with</p>
        <ul class="picks">
          @for (s of others(); track s.name) {
            <li>
              <button type="button" (click)="pick(s)">
                <span class="name">{{ s.name }}</span>
                <span class="n">{{ s.saved }} saved{{ s.toReview ? ' · ' + s.toReview + ' to review' : '' }}</span>
              </button>
            </li>
          }
        </ul>
      }
    </section>

    <section
      class="camera"
      [class.dragging]="dragging()"
      (dragover)="$event.preventDefault(); dragging.set(true)"
      (dragleave)="dragging.set(false)"
      (drop)="onDrop($event)"
    >
      @if (cameraOn()) {
        <video #video autoplay playsinline muted></video>
        <div class="row">
          <button type="button" class="primary" [disabled]="full()" (click)="snap()">Take photo</button>
          <button type="button" (click)="stopCamera()">Close camera</button>
        </div>
      } @else {
        <p class="muted">Take photos with this device's camera, or add photos you already have. On a computer you can drag them here.</p>
        <div class="row">
          <button type="button" class="primary" (click)="startCamera()">Open camera</button>
          <label class="button">
            Add photos
            <input type="file" accept="image/*" multiple hidden (change)="addFiles($any($event.target))" />
          </label>
        </div>
      }
      @if (cameraError(); as e) {
        <p class="error">{{ e }}</p>
      }
    </section>

    <section>
      <h2>This card</h2>
      @if (photos().length) {
        <ul class="tray">
          @for (p of photos(); track $index; let i = $index) {
            <li>
              <img [src]="scans.photoUrl(p)" alt="Photo {{ i + 1 }}" />
              <button type="button" class="remove" (click)="removePhoto(i)" aria-label="Remove photo {{ i + 1 }}">×</button>
            </li>
          }
        </ul>
        <p class="muted">
          @if (photos().length < max) {
            If the back has writing, take it too.
          }
          Up to {{ max }} photos per recipe.
        </p>
        <div class="row">
          <button type="button" class="primary" (click)="readCard()">Read this card</button>
          @if (photos().length > 1) {
            <button type="button" (click)="readEach()">Each photo is its own card</button>
          }
          <button type="button" (click)="photos.set([])">Clear</button>
        </div>
      } @else {
        <p class="muted">No photos yet.</p>
      }
    </section>

    @if (scans.waiting(); as n) {
      <p class="status" role="status">
        {{ reading() }} reading, {{ n }} waiting in total.
        <a routerLink="/review">Review them</a>
      </p>
    }
    @if (reader.freeLeftUsd() !== null) {
      <p class="muted small">Free scans left this week: about \${{ reader.freeLeftUsd()!.toFixed(2) }}.</p>
    }
  `,
  styles: `
    label { display: grid; gap: 0.25rem; }
    input[type='text'] { font: inherit; padding: 0.5rem; max-width: 28rem; }
    .source { margin-block: 1rem; max-width: 28rem; }
    .source input { width: 100%; box-sizing: border-box; }
    .bar { display: flex; height: 0.45rem; margin-top: 0.5rem; border-radius: 999px; overflow: hidden; background: var(--line); }
    .bar .done { background: var(--brand); }
    .bar .waiting { background: var(--accent); }
    .bar .reading { background: var(--muted); }
    .bar .failed { background: var(--error, #a1260d); }
    .counts { display: flex; flex-wrap: wrap; gap: 0.25rem 0.9rem; margin: 0.4rem 0 0; font-size: 0.9rem; }
    .counts a { color: var(--accent); }
    .c-review { color: var(--accent); }
    .c-failed { color: var(--error, #a1260d); }
    .pick-head { margin: 0.75rem 0 0.3rem; }
    .picks { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .picks button { display: grid; text-align: left; padding: 0.35rem 0.7rem; border-radius: 0.6rem; }
    .picks .name { font-weight: 600; }
    .picks .n { font-size: 0.8rem; color: var(--muted); }
    .camera { border: 2px dashed var(--line); border-radius: 8px; padding: 0.75rem; }
    .camera.dragging { border-color: var(--accent); }
    video { width: 100%; max-height: 60dvh; background: #000; border-radius: 6px; display: block; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
    button, .button { font: inherit; padding: 0.6rem 1rem; border-radius: 6px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; }
    .primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .tray { list-style: none; padding: 0; display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .tray li { position: relative; }
    .tray img { width: 7rem; height: 7rem; object-fit: cover; border-radius: 6px; border: 1px solid var(--line); display: block; }
    .remove { position: absolute; top: 0.2rem; right: 0.2rem; padding: 0 0.45rem; background: rgba(0, 0, 0, 0.6); color: #fff; border: 0; }
    .muted { color: var(--muted); }
    .small { font-size: 0.9rem; }
    .error { color: var(--error, #a1260d); }
    .status { padding: 0.75rem; border: 1px solid var(--line); border-radius: 6px; }
  `,
})
export class CapturePage implements OnDestroy {
  protected readonly scans = inject(ScanService);
  protected readonly reader = inject(ReaderService);
  private readonly auth = inject(AuthService);
  private readonly library = inject(LibraryService);
  private readonly settings = inject(SettingsService).settings;
  private readonly libraryReady = computed(() => !!this.auth.user() && !!this.settings().libraryFolderId);
  /** Every source, from the saved recipes (when the Library is set up) and the cards on this device. */
  private readonly sources = computed(() =>
    buildSources(
      this.libraryReady() && this.library.libraryId() === this.settings().libraryFolderId ? this.library.entries() : [],
      this.scans.items(),
    ),
  );
  protected readonly named = computed(() => this.sources().filter((s) => s.name));
  /** The source new cards go into, if it has cards or recipes already. */
  protected readonly current = computed(() => {
    const key = sourceKey(this.scans.source());
    return key ? (this.named().find((s) => sourceKey(s.name) === key) ?? null) : null;
  });
  /** Other sources to switch to: those with cards waiting first, then the most recent. */
  protected readonly others = computed(() => this.named().filter((s) => s !== this.current()).slice(0, 6));
  protected readonly max = MAX_PHOTOS_PER_CARD;
  protected readonly photos = signal<Blob[]>([]);
  protected readonly full = computed(() => this.photos().length >= this.max);
  protected readonly cameraOn = signal(false);
  protected readonly cameraError = signal<string | null>(null);
  protected readonly dragging = signal(false);
  protected readonly reading = computed(() => this.scans.items().filter((i) => i.status === 'reading').length);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private stream?: MediaStream;

  constructor() {
    // Same as the Library: use the copy on this device, then read Drive when that needs no popup.
    effect(async () => {
      if (!this.libraryReady()) return;
      const id = this.settings().libraryFolderId;
      await this.library.showCached(id);
      if (this.auth.hasDriveToken() && !this.library.refreshedAt()) await this.library.refresh(id);
    });
  }

  /** Switches to an earlier source. */
  protected pick(s: SourceSummary): void {
    this.scans.setSource(s.name);
  }

  /** Tidies the typed name, keeping the spelling already in use so "mom's box" joins "Mom's box". */
  protected tidySource(): void {
    const clean = this.scans.source().trim().replace(/\s+/g, ' ');
    const existing = this.named().find((s) => sourceKey(s.name) === sourceKey(clean));
    this.scans.setSource(existing?.name ?? clean);
  }

  protected pct(n: number, s: SourceSummary): number {
    return s.total ? (n / s.total) * 100 : 0;
  }

  async startCamera(): Promise<void> {
    this.cameraError.set(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraError.set('This browser cannot open the camera here. Use "Add photos" instead.');
      return;
    }
    try {
      // Back camera on phones, as sharp as the camera allows.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
      });
      this.cameraOn.set(true);
      // Wait a tick for the <video> to exist.
      setTimeout(() => {
        const v = this.video()?.nativeElement;
        if (v && this.stream) v.srcObject = this.stream;
      });
    } catch (err) {
      const name = (err as DOMException)?.name;
      this.cameraError.set(
        name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site in the browser settings, or use "Add photos".'
          : name === 'NotFoundError'
            ? 'No camera found. Use "Add photos" instead.'
            : `The camera did not open (${name ?? err}).`,
      );
    }
  }

  stopCamera(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.cameraOn.set(false);
  }

  async snap(): Promise<void> {
    const v = this.video()?.nativeElement;
    if (!v || !v.videoWidth || this.full()) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
    if (blob) this.photos.update((p) => [...p, blob]);
  }

  addFiles(input: HTMLInputElement): void {
    this.addImages(Array.from(input.files ?? []));
    input.value = '';
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    this.addImages(Array.from(event.dataTransfer?.files ?? []));
  }

  removePhoto(index: number): void {
    this.photos.update((p) => p.filter((_, i) => i !== index));
  }

  readCard(): void {
    const photos = this.photos();
    if (!photos.length) return;
    this.scans.addCard(photos.slice(0, this.max));
    this.photos.set(photos.slice(this.max));
  }

  readEach(): void {
    this.photos().forEach((p) => this.scans.addCard([p]));
    this.photos.set([]);
  }

  ngOnDestroy(): void {
    this.stopCamera();
  }

  private addImages(files: File[]): void {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length < files.length) this.cameraError.set('Only photos can be added. Other files were skipped.');
    // More than the per-card limit is fine here: it usually means a pile of cards, read with "Each photo is its own card".
    this.photos.update((p) => [...p, ...images]);
  }
}
