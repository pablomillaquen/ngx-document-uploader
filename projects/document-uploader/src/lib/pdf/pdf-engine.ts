import { InjectionToken } from '@angular/core';

/**
 * Thin abstraction over pdf.js consumed by `PdfViewerComponent`.
 * Tests can provide a fake implementation through the `PDF_ENGINE` token.
 */
export interface PdfPageViewport {
  /** Viewport width in CSS pixels. */
  width: number;
  /** Viewport height in CSS pixels. */
  height: number;
}

export interface PdfRenderParams {
  canvas: HTMLCanvasElement;
  /** Scale applied to the page's natural size (1 = 72 dpi). */
  scale: number;
  /** Device pixel ratio used for the canvas backing store (defaults to 1). */
  devicePixelRatio?: number;
}

export interface PdfRenderTask {
  /** Resolves when the page has been painted; rejects when cancelled/failed. */
  readonly promise: Promise<void>;
  cancel(): void;
}

export interface PdfPageHandle {
  /** Page size in CSS pixels for the given scale. */
  getViewport(scale: number): PdfPageViewport;
  /** Paints the page into `canvas`, resizing the canvas for the given DPR. */
  render(params: PdfRenderParams): PdfRenderTask;
}

export interface PdfDocumentHandle {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPageHandle>;
  destroy(): void | Promise<void>;
}

export interface PdfOpenOptions {
  /**
   * URL of `pdf.worker.min.mjs`. When omitted, the worker embedded in this
   * package is loaded lazily (or a previously configured
   * `GlobalWorkerOptions.workerSrc` is respected).
   */
  workerSrc?: string;
}

export interface PdfEngine {
  open(data: Uint8Array, options?: PdfOpenOptions): Promise<PdfDocumentHandle>;
}

/**
 * Injection token for the PDF engine. Defaults to `PdfJsEngine`.
 *
 * ```ts
 * providers: [{ provide: PDF_ENGINE, useValue: myFakeEngine }]
 * ```
 */
export const PDF_ENGINE = new InjectionToken<PdfEngine>('PDF_ENGINE', {
  providedIn: 'root',
  factory: () => new PdfJsEngine(),
});

let inlineWorkerUrl: string | null = null;

/**
 * Creates (once) a Blob URL with the embedded pdf.js worker.
 *
 * The worker source lives in the `ngx-document-uploader/pdf-worker` secondary
 * entry point, which is loaded with a dynamic import only when the first PDF
 * is opened. The main bundle therefore stays small and consumers need no
 * asset copying or bundler configuration.
 */
async function getInlineWorkerUrl(): Promise<string> {
  if (inlineWorkerUrl) {
    return inlineWorkerUrl;
  }
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    throw new Error('PDF_WORKER_UNAVAILABLE');
  }
  const { PDF_WORKER_SOURCE } = await import('ngx-document-uploader/pdf-worker');
  inlineWorkerUrl = URL.createObjectURL(new Blob([PDF_WORKER_SOURCE], { type: 'text/javascript' }));
  return inlineWorkerUrl;
}

type PdfJsModule = typeof import('pdfjs-dist');

async function loadPdfJs(): Promise<PdfJsModule> {
  // Lazy chunk: pdf.js is only downloaded when a PDF is actually previewed.
  return import('pdfjs-dist');
}

/**
 * Default engine backed by pdf.js (`pdfjs-dist`).
 *
 * - pdf.js itself is loaded lazily on the first preview (separate chunk).
 * - The worker source ships in the `ngx-document-uploader/pdf-worker`
 *   secondary entry point, which is also lazy-loaded and turned into a Blob
 *   URL. No asset copying or bundler configuration is required, and nothing
 *   is downloaded until a PDF is actually opened.
 * - Consumers with a strict CSP (blocking `blob:` workers) or a self-hosted
 *   worker can pass `pdfWorkerSrc` (or set `GlobalWorkerOptions.workerSrc`
 *   themselves before the first preview).
 * - `disableWorkerRendering` keeps page rasterization on the main thread,
 *   which avoids pdf.js's optional renderer worker and its extra asset.
 */
export class PdfJsEngine implements PdfEngine {
  async open(data: Uint8Array, options?: PdfOpenOptions): Promise<PdfDocumentHandle> {
    if (typeof window === 'undefined' || typeof globalThis.document === 'undefined') {
      throw new Error('PDF_ENGINE_REQUIRES_BROWSER');
    }

    const pdfjs = await loadPdfJs();
    const workerSrc = options?.workerSrc?.trim();
    if (workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    } else if (!pdfjs.GlobalWorkerOptions.workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = await getInlineWorkerUrl();
    }

    const loadingTask = pdfjs.getDocument({
      data,
      disableWorkerRendering: true,
    });
    const pdfDocument = await loadingTask.promise;
    return new PdfJsDocumentHandle(loadingTask, pdfDocument);
  }
}

class PdfJsDocumentHandle implements PdfDocumentHandle {
  constructor(
    private readonly loadingTask: import('pdfjs-dist').PDFDocumentLoadingTask,
    private readonly document: import('pdfjs-dist').PDFDocumentProxy,
  ) {}

  get numPages(): number {
    return this.document.numPages;
  }

  async getPage(pageNumber: number): Promise<PdfPageHandle> {
    const page = await this.document.getPage(pageNumber);
    return new PdfJsPageHandle(page);
  }

  destroy(): Promise<void> {
    // pdf.js v6 destroys documents through their loading task (which also
    // tears down the worker).
    return this.loadingTask.destroy();
  }
}

class PdfJsPageHandle implements PdfPageHandle {
  constructor(private readonly page: import('pdfjs-dist').PDFPageProxy) {}

  getViewport(scale: number): PdfPageViewport {
    const viewport = this.page.getViewport({ scale });
    return { width: viewport.width, height: viewport.height };
  }

  render({ canvas, scale, devicePixelRatio = 1 }: PdfRenderParams): PdfRenderTask {
    const viewport = this.page.getViewport({ scale });
    const outputScale = devicePixelRatio > 0 ? devicePixelRatio : 1;
    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const task = this.page.render({
      canvas,
      viewport,
      transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
    });

    return {
      promise: task.promise.then(() => undefined),
      cancel: () => task.cancel(),
    };
  }
}
