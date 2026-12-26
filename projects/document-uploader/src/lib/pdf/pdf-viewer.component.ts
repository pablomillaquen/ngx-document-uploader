import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { isSameDocument } from '../file-utils';
import { PDF_ENGINE, PdfDocumentHandle, PdfPageHandle, PdfRenderTask } from './pdf-engine';

export type PdfViewerStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Payload of the `documentLoaded` output. */
export interface PdfViewerLoadedEvent {
  file: File;
  pageCount: number;
}

/** Payload of the `loadError` output. */
export interface PdfViewerErrorEvent {
  file: File;
  /** Friendly message shown in the error state. */
  message: string;
  /** Error name reported by pdf.js, when available. */
  name?: string;
  /** Raw error message, useful for logging. */
  details?: string;
}

/**
 * Translates an error thrown by the PDF engine into a friendly message.
 */
export function describePdfError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  switch (name) {
    case 'PasswordException':
      return 'Este PDF está protegido con contraseña y no se puede previsualizar.';
    case 'InvalidPDFException':
      return 'El archivo no es un PDF válido o está dañado.';
    case 'MissingPDFException':
    case 'UnexpectedResponseException':
      return 'No se pudo cargar el PDF.';
    default:
      break;
  }
  if (raw === 'PDF_ENGINE_REQUIRES_BROWSER' || raw === 'PDF_WORKER_UNAVAILABLE') {
    return 'La vista previa solo está disponible en el navegador.';
  }
  return 'Ocurrió un error al mostrar la vista previa del PDF.';
}

/** Horizontal padding of `.pdf-stage` (16px on each side) in pixels. */
const STAGE_PADDING_X = 32;
/** Fallback page width used while the viewer is hidden (`clientWidth === 0`). */
const FALLBACK_PAGE_WIDTH = 612;
/** Maximum device pixel ratio used for the canvas backing store. */
const MAX_PIXEL_RATIO = 2;

/**
 * Standalone PDF viewer with page navigation, zoom and fit-to-width.
 *
 * Renders with pdf.js on a `<canvas>` inside the component's own toolbar.
 * Exported on its own so it can also be used outside the uploader:
 *
 * ```html
 * <doc-pdf-viewer [file]="pdfFile" (documentLoaded)="onLoaded($event)" />
 * ```
 */
@Component({
  selector: 'doc-pdf-viewer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pdf-viewer.component.html',
  styleUrl: './pdf-viewer.component.scss',
})
export class PdfViewerComponent implements AfterViewInit, OnDestroy {
  /** PDF file to display. Changing it loads the new document from scratch. */
  readonly file = input<File | null>(null);
  /**
   * Optional stable identity for the document behind `file`.
   *
   * When provided, the viewer reloads whenever this value changes (and keeps
   * the current page/zoom while it stays the same — e.g. after a rename that
   * creates a new `File` instance with identical bytes). This avoids relying
   * on file metadata alone to tell a rename from switching between two
   * different files that happen to share size and modification time.
   *
   * Without `sourceKey`, the viewer uses a metadata heuristic (same size,
   * type and modification time = same document) to survive renames.
   */
  readonly sourceKey = input<unknown>(undefined);
  /**
   * Optional URL for `pdf.worker.min.mjs` (same-origin asset). When omitted,
   * the worker embedded in the library is used (or a `workerSrc` already set
   * on pdf.js `GlobalWorkerOptions`).
   */
  readonly pdfWorkerSrc = input<string | undefined>(undefined);
  /** Minimum zoom, relative to fit-to-width (`1` = fit width). */
  readonly minZoom = input(0.5);
  /** Maximum zoom, relative to fit-to-width. */
  readonly maxZoom = input(2.5);
  /** Zoom increment used by the zoom in/out buttons. */
  readonly zoomStep = input(0.25);
  /** Set to `false` to hide the built-in toolbar. */
  readonly showToolbar = input(true);

  /** Emitted after the PDF opened and its first page was painted. */
  readonly documentLoaded = output<PdfViewerLoadedEvent>();
  /** Emitted when the current page changes (navigation). */
  readonly pageChange = output<number>();
  /** Emitted when the document cannot be opened or painted. */
  readonly loadError = output<PdfViewerErrorEvent>();

  private readonly engine = inject(PDF_ENGINE);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly viewportRef = viewChild<ElementRef<HTMLDivElement>>('viewport');

  /** Current lifecycle state of the viewer. */
  readonly status = signal<PdfViewerStatus>('idle');
  /** Current page (1-based). */
  readonly pageNumber = signal(1);
  /** Total number of pages, available once the document opened. */
  readonly pageCount = signal(0);
  /** Zoom relative to fit-to-width (`1` = fit width). */
  readonly zoom = signal(1);
  /** `true` while a page is being painted (subsequent renders). */
  readonly isRendering = signal(false);
  /** Friendly error message when `status() === 'error'`. */
  readonly errorMessage = signal('');

  /** Name of the current file (used for labels). */
  readonly fileName = computed(() => this.file()?.name ?? 'Documento');
  /** Zoom as a rounded percentage. */
  readonly zoomPercent = computed(() => Math.round(this.zoom() * 100));
  readonly canGoPrev = computed(() => this.status() === 'ready' && this.pageNumber() > 1);
  readonly canGoNext = computed(
    () => this.status() === 'ready' && this.pageNumber() < this.pageCount(),
  );
  readonly canZoomOut = computed(() => this.zoom() > this.effectiveMinZoom() + 0.001);
  readonly canZoomIn = computed(() => this.zoom() < this.effectiveMaxZoom() - 0.001);
  readonly atFitWidth = computed(() => Math.abs(this.zoom() - 1) < 0.001);
  readonly isLoading = computed(() => {
    const status = this.status();
    return status === 'idle' || status === 'loading';
  });

  private document: PdfDocumentHandle | null = null;
  private documentToken = 0;
  private renderToken = 0;
  private activeRender: PdfRenderTask | null = null;
  private lastLoadedFile: File | null = null;
  private loadedKey: unknown = undefined;
  private loadedKeyProvided = false;
  private viewportObserver?: ResizeObserver;
  private resizeCancel: (() => void) | null = null;
  private renderedAtWidth = -1;
  private destroyed = false;

  constructor() {
    effect(() => {
      const file = this.file();
      const sourceKey = this.sourceKey();
      if (!this.isBrowser) {
        return;
      }
      untracked(() => {
        const workerSrc = this.pdfWorkerSrc();
        const keepable = this.status() === 'ready' || this.status() === 'loading';
        if (file && keepable) {
          if (
            sourceKey !== undefined &&
            this.loadedKeyProvided &&
            Object.is(sourceKey, this.loadedKey)
          ) {
            // Same document identity (for example after a rename): keep page
            // and zoom, only refresh the reference used for labels/events.
            this.lastLoadedFile = file;
            return;
          }
          if (
            sourceKey === undefined &&
            !this.loadedKeyProvided &&
            this.lastLoadedFile &&
            isSameDocument(this.lastLoadedFile, file)
          ) {
            // Unkeyed usage: fall back to the metadata heuristic for renames.
            this.lastLoadedFile = file;
            return;
          }
        }
        this.loadedKey = sourceKey;
        this.loadedKeyProvided = sourceKey !== undefined;
        void this.openDocument(file, workerSrc);
      });
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser || typeof ResizeObserver === 'undefined') {
      return;
    }
    const viewport = this.viewportRef()?.nativeElement;
    if (!viewport) {
      return;
    }
    this.viewportObserver = new ResizeObserver(() => this.onViewportResize());
    this.viewportObserver.observe(viewport);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.documentToken++;
    this.renderToken++;
    this.viewportObserver?.disconnect();
    this.viewportObserver = undefined;
    this.resizeCancel?.();
    this.resizeCancel = null;
    this.cancelActiveRender();
    void this.destroyCurrentDocument();
  }

  // ---------- Public navigation API ----------

  /** Goes to a 1-based page, clamped to the document bounds. */
  goToPage(page: number): void {
    if (this.status() !== 'ready') {
      return;
    }
    const total = Math.max(this.pageCount(), 1);
    const target = Math.min(Math.max(Math.trunc(page) || 1, 1), total);
    if (target === this.pageNumber()) {
      return;
    }
    this.pageNumber.set(target);
    this.scrollToOrigin();
    this.pageChange.emit(target);
    void this.renderCurrentPage();
  }

  prevPage(): void {
    this.goToPage(this.pageNumber() - 1);
  }

  nextPage(): void {
    this.goToPage(this.pageNumber() + 1);
  }

  /** Sets the zoom (relative to fit-to-width), clamped to [minZoom, maxZoom]. */
  zoomTo(value: number): void {
    if (this.status() !== 'ready' || !Number.isFinite(value)) {
      return;
    }
    const min = this.effectiveMinZoom();
    const max = this.effectiveMaxZoom();
    const clamped = Math.round(Math.min(Math.max(value, min), max) * 100) / 100;
    if (Math.abs(clamped - this.zoom()) < 0.001) {
      return;
    }
    this.zoom.set(clamped);
    void this.renderCurrentPage();
  }

  zoomIn(): void {
    this.zoomTo(this.zoom() + this.zoomStep());
  }

  zoomOut(): void {
    this.zoomTo(this.zoom() - this.zoomStep());
  }

  /** Returns to fit-to-width (zoom = 1). */
  resetZoom(): void {
    this.zoomTo(1);
  }

  /** Retries opening and painting the current file after an error. */
  retry(): void {
    const file = this.file();
    if (!file || !this.isBrowser) {
      return;
    }
    this.lastLoadedFile = null;
    void this.openDocument(file, this.pdfWorkerSrc());
  }

  // ---------- Document lifecycle ----------

  private effectiveMinZoom(): number {
    return Math.max(0.1, this.minZoom());
  }

  private effectiveMaxZoom(): number {
    return Math.max(this.effectiveMinZoom(), this.maxZoom());
  }

  private async openDocument(file: File | null, workerSrc?: string): Promise<void> {
    const token = ++this.documentToken;
    this.renderToken++;
    this.cancelActiveRender();
    void this.destroyCurrentDocument();

    this.lastLoadedFile = file;
    this.pageNumber.set(1);
    this.pageCount.set(0);
    this.zoom.set(1);
    this.isRendering.set(false);
    this.errorMessage.set('');
    this.renderedAtWidth = -1;

    if (!file) {
      this.status.set('idle');
      return;
    }

    this.status.set('loading');

    try {
      const data = new Uint8Array(await file.arrayBuffer());
      if (token !== this.documentToken || this.destroyed) {
        return;
      }
      const document = await this.engine.open(data, {
        workerSrc: workerSrc?.trim() || undefined,
      });
      if (token !== this.documentToken || this.destroyed) {
        void document.destroy();
        return;
      }
      this.document = document;
      this.pageCount.set(document.numPages);
      this.pageNumber.set(1);

      let painted = await this.renderCurrentPage();
      if (token !== this.documentToken || this.destroyed) {
        return;
      }
      // The first paint can happen before the browser has laid out the viewer
      // (clientWidth is still 0 → fallback width). Re-paint at the real
      // fit-to-width scale before revealing the document, so there is no
      // flash of wrongly sized content on mobile or narrow containers.
      if (painted && this.needsRefit()) {
        painted = await this.renderCurrentPage();
        if (token !== this.documentToken || this.destroyed) {
          return;
        }
      }
      if (painted) {
        this.status.set('ready');
        this.documentLoaded.emit({
          // Use the latest reference: a rename may have happened while loading.
          file: this.lastLoadedFile ?? file,
          pageCount: document.numPages,
        });
      }
    } catch (error) {
      if (token !== this.documentToken || this.destroyed) {
        return;
      }
      this.failDocument(file, error);
    }
  }

  /**
   * Paints the current page into the canvas.
   * Resolves `true` on success, `false` when cancelled, superseded or failed
   * (failures call `failDocument`).
   */
  private async renderCurrentPage(): Promise<boolean> {
    const document = this.document;
    if (!document) {
      return false;
    }
    const token = ++this.renderToken;
    this.cancelActiveRender();
    const pageNumber = this.pageNumber();
    this.isRendering.set(true);

    try {
      const canvas = await this.getCanvas();
      if (token !== this.renderToken || this.destroyed) {
        return false;
      }
      if (!canvas) {
        throw new Error('PDF_CANVAS_UNAVAILABLE');
      }

      const page: PdfPageHandle = await document.getPage(pageNumber);
      if (token !== this.renderToken || this.destroyed) {
        return false;
      }

      const available = this.availableWidth();
      this.renderedAtWidth = available;
      const pageWidth = available > 0 ? available : FALLBACK_PAGE_WIDTH;
      const baseViewport = page.getViewport(1);
      const fitWidthScale = pageWidth / Math.max(baseViewport.width, 1);
      const scale = fitWidthScale * this.zoom();
      const devicePixelRatio =
        typeof window !== 'undefined'
          ? Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_PIXEL_RATIO)
          : 1;

      const task = page.render({ canvas, scale, devicePixelRatio });
      this.activeRender = task;
      await task.promise;
      if (this.activeRender === task) {
        this.activeRender = null;
      }
      if (token !== this.renderToken || this.destroyed) {
        return false;
      }
      this.isRendering.set(false);
      return true;
    } catch (error) {
      if (token !== this.renderToken || this.destroyed) {
        return false;
      }
      // Once a document is ready, later paint failures also switch to the
      // error state. The render token check above already ignores cancelled
      // renders (RenderingCancelledException).
      this.failDocument(this.lastLoadedFile ?? this.file(), error);
      return false;
    }
  }

  private async getCanvas(): Promise<HTMLCanvasElement | null> {
    const existing = this.canvasRef()?.nativeElement;
    if (existing) {
      return existing;
    }
    // The canvas is always part of the template, so this only waits for the
    // first change detection pass after the host was created.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return this.canvasRef()?.nativeElement ?? null;
  }

  /** True when the viewport width changed since the last paint. */
  private needsRefit(): boolean {
    if (this.renderedAtWidth < 0) {
      return false;
    }
    const width = this.availableWidth();
    return width > 0 && Math.abs(width - this.renderedAtWidth) >= 1;
  }

  /** Usable width for the page in CSS pixels (container minus stage padding). */
  private availableWidth(): number {
    const viewport = this.viewportRef()?.nativeElement;
    if (!viewport) {
      return 0;
    }
    const width = viewport.clientWidth - STAGE_PADDING_X;
    return width > 0 ? width : 0;
  }

  private cancelActiveRender(): void {
    const task = this.activeRender;
    this.activeRender = null;
    if (task) {
      try {
        task.cancel();
      } catch {
        // The task may already be finished.
      }
    }
  }

  private async destroyCurrentDocument(): Promise<void> {
    const document = this.document;
    this.document = null;
    if (!document) {
      return;
    }
    try {
      await document.destroy();
    } catch {
      // Nothing else to do: the document is being discarded.
    }
  }

  private failDocument(file: File | null, error: unknown): void {
    const message = describePdfError(error);
    const name = error instanceof Error ? error.name : undefined;
    const details =
      error instanceof Error ? error.message : typeof error === 'string' ? error : undefined;
    this.isRendering.set(false);
    this.errorMessage.set(message);
    this.status.set('error');
    if (file) {
      this.loadError.emit({ file, message, name, details });
    }
  }

  private scrollToOrigin(): void {
    const viewport = this.viewportRef()?.nativeElement;
    if (viewport) {
      viewport.scrollTop = 0;
      viewport.scrollLeft = 0;
    }
  }

  // ---------- Resize handling ----------

  private onViewportResize(): void {
    if (this.destroyed || this.status() !== 'ready' || this.resizeCancel) {
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      const id = requestAnimationFrame(() => {
        this.resizeCancel = null;
        this.onResizeFrame();
      });
      this.resizeCancel = () => cancelAnimationFrame(id);
    } else {
      const id = setTimeout(() => {
        this.resizeCancel = null;
        this.onResizeFrame();
      }, 16);
      this.resizeCancel = () => clearTimeout(id);
    }
  }

  private onResizeFrame(): void {
    if (this.destroyed || this.status() !== 'ready') {
      return;
    }
    const width = this.availableWidth();
    if (width <= 0 || Math.abs(width - this.renderedAtWidth) < 1) {
      return;
    }
    // Fit-to-width is relative to the container: re-fit the current page.
    void this.renderCurrentPage();
  }
}
