import {
  PdfDocumentHandle,
  PdfEngine,
  PdfOpenOptions,
  PdfPageHandle,
  PdfPageViewport,
  PdfRenderParams,
  PdfRenderTask,
} from '../src/lib/pdf/pdf-engine';

/**
 * Deterministic in-memory PDF engine used by the unit tests. It records every
 * call and lets each render promise be resolved/rejected by the test.
 */
export class FakeRenderTask implements PdfRenderTask {
  promise: Promise<void>;
  cancelled = false;
  settled = false;
  private resolveFn!: () => void;
  private rejectFn!: (error: unknown) => void;

  constructor() {
    this.promise = new Promise<void>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
  }

  resolve(): void {
    if (!this.settled) {
      this.settled = true;
      this.resolveFn();
    }
  }

  reject(error: unknown): void {
    if (!this.settled) {
      this.settled = true;
      this.rejectFn(error);
    }
  }

  cancel(): void {
    this.cancelled = true;
    const error = new Error('cancelled');
    error.name = 'RenderingCancelledException';
    this.reject(error);
  }
}

export class FakePage implements PdfPageHandle {
  renders: Array<{ params: PdfRenderParams; task: FakeRenderTask }> = [];

  constructor(
    readonly width = 600,
    readonly height = 800,
  ) {}

  getViewport(scale: number): PdfPageViewport {
    return { width: this.width * scale, height: this.height * scale };
  }

  render(params: PdfRenderParams): PdfRenderTask {
    const task = new FakeRenderTask();
    this.renders.push({ params, task });
    return task;
  }

  get lastTask(): FakeRenderTask {
    const last = this.renders[this.renders.length - 1];
    if (!last) {
      throw new Error('No render has been requested yet');
    }
    return last.task;
  }
}

export class FakeDocument implements PdfDocumentHandle {
  destroyed = false;
  requestedPages: number[] = [];
  readonly pages: FakePage[];

  constructor(
    readonly numPages = 3,
    width = 600,
    height = 800,
  ) {
    this.pages = Array.from({ length: numPages }, () => new FakePage(width, height));
  }

  async getPage(pageNumber: number): Promise<PdfPageHandle> {
    this.requestedPages.push(pageNumber);
    const page = this.pages[pageNumber - 1];
    if (!page) {
      throw new Error(`Page ${pageNumber} does not exist`);
    }
    return page;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

export class FakeEngine implements PdfEngine {
  openCalls: Array<{ data: Uint8Array; options?: PdfOpenOptions }> = [];
  docs: FakeDocument[] = [];
  autoResolve = true;
  nextPages = 3;
  pageWidth = 600;
  pageHeight = 800;
  failNext: unknown = null;
  private pending: Array<{
    resolve: (doc: PdfDocumentHandle) => void;
    reject: (error: unknown) => void;
  }> = [];

  open(data: Uint8Array, options?: PdfOpenOptions): Promise<PdfDocumentHandle> {
    this.openCalls.push({ data, options });
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      return Promise.reject(error);
    }
    if (!this.autoResolve) {
      return new Promise<PdfDocumentHandle>((resolve, reject) => {
        this.pending.push({ resolve, reject });
      });
    }
    return Promise.resolve(this.makeDocument());
  }

  makeDocument(pages = this.nextPages): FakeDocument {
    const doc = new FakeDocument(pages, this.pageWidth, this.pageHeight);
    this.docs.push(doc);
    return doc;
  }

  resolvePending(doc = this.makeDocument()): FakeDocument {
    const pending = this.pending.shift();
    if (!pending) {
      throw new Error('No pending open()');
    }
    pending.resolve(doc);
    return doc;
  }

  rejectPending(error: unknown): void {
    const pending = this.pending.shift();
    if (!pending) {
      throw new Error('No pending open()');
    }
    pending.reject(error);
  }
}

export class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.observed.push(target);
  }
  unobserve(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

export const fileOf = (
  name = 'documento.pdf',
  bytes = [1, 2, 3, 4],
  lastModified = 1_700_000_000_000,
) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf', lastModified });

export const pdfError = (name: string, message = name): Error => {
  const error = new Error(message);
  error.name = name;
  return error;
};
