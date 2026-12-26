import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeDocument,
  FakeEngine,
  FakePage,
  FakeResizeObserver,
  fileOf,
  pdfError,
} from '../../../testing/fake-pdf-engine';
import { PDF_ENGINE } from './pdf-engine';
import { PdfViewerComponent, describePdfError } from './pdf-viewer.component';

describe('describePdfError', () => {
  it('maps pdf.js errors to friendly Spanish messages', async () => {
    expect(describePdfError(pdfError('PasswordException'))).toBe(
      'Este PDF está protegido con contraseña y no se puede previsualizar.',
    );
    expect(describePdfError(pdfError('InvalidPDFException'))).toBe(
      'El archivo no es un PDF válido o está dañado.',
    );
    expect(describePdfError(pdfError('MissingPDFException'))).toBe('No se pudo cargar el PDF.');
    expect(describePdfError(pdfError('UnexpectedResponseException'))).toBe(
      'No se pudo cargar el PDF.',
    );
    expect(describePdfError(new Error('PDF_WORKER_UNAVAILABLE'))).toBe(
      'La vista previa solo está disponible en el navegador.',
    );
    expect(describePdfError(new Error('anything else'))).toBe(
      'Ocurrió un error al mostrar la vista previa del PDF.',
    );
    expect(describePdfError('text error')).toBe(
      'Ocurrió un error al mostrar la vista previa del PDF.',
    );
  });
});

describe('PdfViewerComponent', () => {
  let fixture: ComponentFixture<PdfViewerComponent>;
  let component: PdfViewerComponent;
  let engine: FakeEngine;
  let clientWidthValue: number;

  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(PdfViewerComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  };

  const flush = async (): Promise<void> => {
    // Zoneless change detection schedules its tick with requestAnimationFrame
    // (raced with setTimeout). Waiting one frame lets effects and templates settle.
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    await fixture.whenStable();
  };

  const openFile = async (
    file: File | null = fileOf(),
    expectedPages = 3,
  ): Promise<{ doc: FakeDocument; page: FakePage }> => {
    fixture.componentRef.setInput('file', file);
    await fixture.whenStable();
    await vi.waitFor(() => expect(engine.docs.length).toBeGreaterThan(0));
    const doc = engine.docs[engine.docs.length - 1];
    expect(doc.numPages).toBe(expectedPages);
    await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
    const page = doc.pages[0];
    page.lastTask.resolve();
    await flush();
    return { doc, page };
  };

  const selectPage = async (
    doc: FakeDocument,
    index: number,
    expectedPage: number,
  ): Promise<void> => {
    component.goToPage(expectedPage);
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[index].renders.length).toBe(1));
    doc.pages[index].lastTask.resolve();
    await flush();
  };

  beforeEach(async () => {
    engine = new FakeEngine();
    clientWidthValue = 632; // 600px of usable width after the 32px stage padding
    FakeResizeObserver.instances = [];

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('pdf-viewport') ? clientWidthValue : 0;
    });
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    await TestBed.configureTestingModule({
      imports: [PdfViewerComponent],
      providers: [{ provide: PDF_ENGINE, useValue: engine }],
    }).compileComponents();
  });

  afterEach(() => {
    fixture?.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts idle without a file and shows the loading state', async () => {
    await mount();
    expect(component.status()).toBe('idle');
    expect(component.pageCount()).toBe(0);
    expect(engine.openCalls.length).toBe(0);

    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Cargando vista previa…');
    expect(element.querySelector('.pdf-toolbar')).toBeNull();
    const canvas = element.querySelector('canvas')!;
    expect(canvas.classList.contains('pdf-canvas--hidden')).toBe(true);
    expect(element.querySelector('.pdf-viewport')?.getAttribute('aria-busy')).toBe('true');
    expect(element.querySelector('.pdf-viewport')?.getAttribute('aria-label')).toBe(
      'Visor de PDF: Documento',
    );
  });

  it('opens a document, paints the first page and emits documentLoaded', async () => {
    await mount();
    const loaded = vi.fn();
    component.documentLoaded.subscribe(loaded);
    const file = fileOf('contrato.pdf', [9, 8, 7]);

    fixture.componentRef.setInput('file', file);
    await fixture.whenStable();

    expect(component.status()).toBe('loading');
    await vi.waitFor(() => expect(engine.openCalls.length).toBe(1));
    expect(Array.from(engine.openCalls[0].data)).toEqual([9, 8, 7]);
    expect(engine.openCalls[0].options?.workerSrc).toBeUndefined();

    const doc = engine.docs[0];
    await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
    expect(component.status()).toBe('loading');
    expect(component.isRendering()).toBe(true);

    const render = doc.pages[0].renders[0];
    // Fit-to-width: available width 600 / natural page width 600 = scale 1.
    expect(render.params.scale).toBeCloseTo(1, 5);
    expect(render.params.canvas).toBe(fixture.nativeElement.querySelector('canvas'));
    expect(render.params.devicePixelRatio).toBeGreaterThanOrEqual(1);
    expect(loaded).not.toHaveBeenCalled();

    render.task.resolve();
    await flush();

    expect(component.status()).toBe('ready');
    expect(component.isRendering()).toBe(false);
    expect(component.pageNumber()).toBe(1);
    expect(component.pageCount()).toBe(3);
    expect(component.zoom()).toBe(1);
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(loaded).toHaveBeenCalledWith({ file, pageCount: 3 });

    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.pdf-toolbar')).not.toBeNull();
    expect(element.querySelector('.pdf-page-indicator')?.textContent).toContain('Página 1 de 3');
    expect(element.querySelector('.pdf-zoom-value')?.textContent).toContain('100%');
    const canvas = element.querySelector('canvas')!;
    expect(canvas.classList.contains('pdf-canvas--hidden')).toBe(false);
    expect(canvas.getAttribute('aria-label')).toBe('Página 1 de 3 de contrato.pdf');
    expect(element.querySelector('.pdf-overlay')).toBeNull();
    const prev = element.querySelector<HTMLButtonElement>('button[aria-label="Página anterior"]')!;
    const next = element.querySelector<HTMLButtonElement>('button[aria-label="Página siguiente"]')!;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
  });

  it('forwards pdfWorkerSrc to the engine', async () => {
    await mount();
    fixture.componentRef.setInput('pdfWorkerSrc', '  /assets/pdf.worker.min.mjs  ');
    await openFile();
    expect(engine.openCalls[0].options?.workerSrc).toBe('/assets/pdf.worker.min.mjs');
  });

  it('uses the device pixel ratio (capped at 2) for the canvas backing store', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    await mount();
    await openFile();
    expect(engine.docs[0].pages[0].renders[0].params.devicePixelRatio).toBe(2);
  });

  it('navigates pages, clamps targets and emits pageChange', async () => {
    await mount();
    const pageChange = vi.fn();
    component.pageChange.subscribe(pageChange);
    const { doc } = await openFile();

    component.goToPage(2);
    await fixture.whenStable();
    expect(component.pageNumber()).toBe(2);
    expect(pageChange).toHaveBeenCalledWith(2);
    expect(doc.requestedPages).toContain(2);
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    expect(doc.pages[1].renders[0].params.canvas).toBeTruthy();
    doc.pages[1].lastTask.resolve();
    await flush();
    expect(fixture.nativeElement.textContent).toContain('Página 2 de 3');

    // Selecting the same page is a no-op.
    component.goToPage(2);
    expect(pageChange).toHaveBeenCalledTimes(1);
    expect(doc.pages[1].renders.length).toBe(1);

    component.goToPage(99);
    expect(component.pageNumber()).toBe(3);
    expect(pageChange).toHaveBeenLastCalledWith(3);
    await vi.waitFor(() => expect(doc.pages[2].renders.length).toBe(1));
    doc.pages[2].lastTask.resolve();
    await flush();
    expect(component.canGoNext()).toBe(false);

    component.nextPage(); // already on the last page
    expect(component.pageNumber()).toBe(3);
    expect(pageChange).toHaveBeenCalledTimes(2);

    component.prevPage();
    expect(component.pageNumber()).toBe(2);
    expect(pageChange).toHaveBeenLastCalledWith(2);
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(2));
    doc.pages[1].lastTask.resolve();
    await flush();
  });

  it('zooms within the configured bounds and resets to fit width', async () => {
    await mount();
    fixture.componentRef.setInput('minZoom', 0.75);
    fixture.componentRef.setInput('maxZoom', 1.5);
    const { doc } = await openFile();
    const page = doc.pages[0];
    const baseScale = page.renders[0].params.scale;

    expect(component.canZoomOut()).toBe(true);
    expect(component.canZoomIn()).toBe(true);
    expect(component.atFitWidth()).toBe(true);

    component.zoomIn();
    await fixture.whenStable();
    expect(component.zoom()).toBe(1.25);
    expect(component.zoomPercent()).toBe(125);
    await vi.waitFor(() => expect(page.renders.length).toBe(2));
    expect(page.renders[1].params.scale).toBeCloseTo(baseScale * 1.25, 5);
    page.lastTask.resolve();
    await flush();
    expect(fixture.nativeElement.querySelector('.pdf-zoom-value')?.textContent).toContain('125%');

    // Upper bound.
    component.zoomIn();
    await fixture.whenStable();
    expect(component.zoom()).toBe(1.5);
    expect(component.canZoomIn()).toBe(false);
    await vi.waitFor(() => expect(page.renders.length).toBe(3));
    page.lastTask.resolve();
    await flush();
    const rendersAtMax = page.renders.length;
    component.zoomIn();
    expect(component.zoom()).toBe(1.5);
    expect(page.renders.length).toBe(rendersAtMax);

    // Lower bound reached by stepping down twice (1.5 → 1.25 → 1 → 0.75).
    component.zoomTo(0.1);
    await fixture.whenStable();
    expect(component.zoom()).toBe(0.75);
    expect(component.canZoomOut()).toBe(false);
    await vi.waitFor(() => expect(page.renders.length).toBe(rendersAtMax + 1));
    page.lastTask.resolve();
    await flush();
    component.zoomOut();
    expect(component.zoom()).toBe(0.75);

    // Reset to fit-to-width.
    component.resetZoom();
    await fixture.whenStable();
    expect(component.zoom()).toBe(1);
    expect(component.atFitWidth()).toBe(true);
    await vi.waitFor(() => expect(page.renders.length).toBe(rendersAtMax + 2));
    page.lastTask.resolve();
    await flush();

    // Invalid values are ignored.
    component.zoomTo(Number.NaN);
    expect(component.zoom()).toBe(1);
  });

  it('cancels a pending render when the page changes again and ignores stale results', async () => {
    await mount();
    const { doc } = await openFile();
    const page = doc.pages[0];

    component.goToPage(2);
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    const staleTask = doc.pages[1].lastTask;

    component.goToPage(3);
    await fixture.whenStable();
    expect(staleTask.cancelled).toBe(true);
    expect(component.status()).toBe('ready');
    expect(component.pageNumber()).toBe(3);

    await vi.waitFor(() => expect(doc.pages[2].renders.length).toBe(1));
    expect(doc.pages[2].renders[0].task.cancelled).toBe(false);
    doc.pages[2].lastTask.resolve();
    await flush();

    expect(component.status()).toBe('ready');
    expect(component.isRendering()).toBe(false);
    expect(component.pageNumber()).toBe(3);
    expect(doc.pages[0].renders.length).toBe(1);
  });

  it('shows a friendly error when the PDF is invalid and recovers on retry', async () => {
    await mount();
    const loadError = vi.fn();
    const loaded = vi.fn();
    component.loadError.subscribe(loadError);
    component.documentLoaded.subscribe(loaded);
    engine.failNext = pdfError('InvalidPDFException', 'corrupt pdf');
    const file = fileOf('roto.pdf');

    fixture.componentRef.setInput('file', file);
    await fixture.whenStable();
    await vi.waitFor(() => expect(component.status()).toBe('error'));
    await fixture.whenStable();

    expect(component.errorMessage()).toBe('El archivo no es un PDF válido o está dañado.');
    expect(loadError).toHaveBeenCalledTimes(1);
    expect(loadError.mock.calls[0][0]).toEqual({
      file,
      message: 'El archivo no es un PDF válido o está dañado.',
      name: 'InvalidPDFException',
      details: 'corrupt pdf',
    });
    expect(loaded).not.toHaveBeenCalled();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.pdf-toolbar')).toBeNull();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'No se pudo mostrar el PDF',
    );
    expect(element.querySelector('.pdf-error-message')?.textContent).toContain(
      'El archivo no es un PDF válido o está dañado.',
    );

    // Retry with a valid document.
    const retryButton = element.querySelector<HTMLButtonElement>('.pdf-retry')!;
    expect(retryButton.textContent).toContain('Reintentar');
    retryButton.click();
    await fixture.whenStable();
    await vi.waitFor(() => expect(engine.docs.length).toBe(1));
    const doc = engine.docs[0];
    await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
    doc.pages[0].lastTask.resolve();
    await flush();

    expect(component.status()).toBe('ready');
    expect(component.errorMessage()).toBe('');
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(loaded).toHaveBeenCalledWith({ file, pageCount: 3 });
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });

  it('maps password-protected and unknown errors', async () => {
    await mount();
    engine.failNext = pdfError('PasswordException');
    fixture.componentRef.setInput('file', fileOf('secreto.pdf'));
    await fixture.whenStable();
    await vi.waitFor(() => expect(component.status()).toBe('error'));
    expect(component.errorMessage()).toBe(
      'Este PDF está protegido con contraseña y no se puede previsualizar.',
    );
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.pdf-error-message')?.textContent).toContain(
      'protegido con contraseña',
    );

    engine.failNext = new Error('boom');
    component.retry();
    await fixture.whenStable();
    await vi.waitFor(() => expect(component.status()).toBe('error'));
    expect(component.errorMessage()).toBe('Ocurrió un error al mostrar la vista previa del PDF.');
  });

  it('switches to the error state when painting a page fails', async () => {
    await mount();
    const loadError = vi.fn();
    component.loadError.subscribe(loadError);
    const { doc } = await openFile();
    const page = doc.pages[0];

    component.goToPage(2);
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    doc.pages[1].lastTask.reject(new Error('paint failed'));
    await flush();

    expect(component.status()).toBe('error');
    expect(component.errorMessage()).toBe('Ocurrió un error al mostrar la vista previa del PDF.');
    expect(component.isRendering()).toBe(false);
    expect(loadError).toHaveBeenCalledTimes(1);
    expect(page.renders.length).toBe(1);
  });

  it('destroys the previous document and resets page/zoom when the file changes', async () => {
    await mount();
    const first = await openFile(fileOf('primero.pdf'));
    component.goToPage(2);
    await fixture.whenStable();
    await vi.waitFor(() => expect(first.doc.pages[1].renders.length).toBe(1));
    first.doc.pages[1].lastTask.resolve();
    await flush();
    component.zoomIn();
    await fixture.whenStable();
    await vi.waitFor(() => expect(first.doc.pages[1].renders.length).toBe(2));
    first.doc.pages[1].lastTask.resolve();
    await flush();
    expect(component.zoom()).toBe(1.25);

    const secondFile = fileOf('segundo.pdf', [5, 6, 7, 8, 9]);
    engine.nextPages = 2;
    engine.autoResolve = false;
    fixture.componentRef.setInput('file', secondFile);
    await flush();
    expect(component.status()).toBe('loading');
    expect(component.pageNumber()).toBe(1);
    expect(component.pageCount()).toBe(0);
    expect(component.zoom()).toBe(1);
    expect(first.doc.destroyed).toBe(true);

    await vi.waitFor(() => expect(engine.openCalls.length).toBe(2));
    const secondPdf = engine.resolvePending();
    expect(secondPdf.numPages).toBe(2);
    await vi.waitFor(() => expect(secondPdf.pages[0].renders.length).toBe(1));
    expect(secondPdf.pages[0].renders[0].params.scale).toBeCloseTo(1, 5);
    secondPdf.pages[0].lastTask.resolve();
    await flush();
    expect(component.status()).toBe('ready');
    expect(component.pageCount()).toBe(2);
  });

  it('keeps page and zoom when the same document is only renamed', async () => {
    await mount();
    const original = fileOf('original.pdf');
    const { doc } = await openFile(original);
    component.goToPage(2);
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    doc.pages[1].lastTask.resolve();
    await flush();
    component.zoomIn();
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(2));
    doc.pages[1].lastTask.resolve();
    await flush();

    const renamed = new File([original], 'renombrado.pdf', {
      type: original.type,
      lastModified: original.lastModified,
    });
    fixture.componentRef.setInput('file', renamed);
    await fixture.whenStable();
    await flush();

    expect(engine.openCalls.length).toBe(1);
    expect(doc.destroyed).toBe(false);
    expect(component.status()).toBe('ready');
    expect(component.pageNumber()).toBe(2);
    expect(component.zoom()).toBe(1.25);
    expect(fixture.nativeElement.querySelector('.pdf-viewport')?.getAttribute('aria-label')).toBe(
      'Visor de PDF: renombrado.pdf',
    );
  });

  it('reloads when sourceKey changes even if the file metadata is identical', async () => {
    await mount();
    const loaded = vi.fn();
    component.documentLoaded.subscribe(loaded);
    const first = fileOf('primero.pdf');
    fixture.componentRef.setInput('sourceKey', 'doc-1');
    const { doc: firstDoc } = await openFile(first);
    expect(engine.openCalls.length).toBe(1);

    // Different document, same size/type/lastModified as the first one.
    const second = fileOf('segundo.pdf');
    fixture.componentRef.setInput('file', second);
    fixture.componentRef.setInput('sourceKey', 'doc-2');
    await flush();

    expect(engine.openCalls.length).toBe(2);
    expect(firstDoc.destroyed).toBe(true);
    const secondDoc = engine.docs[1];
    await vi.waitFor(() => expect(secondDoc.pages[0].renders.length).toBe(1));
    secondDoc.pages[0].lastTask.resolve();
    await flush();

    expect(component.status()).toBe('ready');
    expect(component.pageNumber()).toBe(1);
    expect(component.zoom()).toBe(1);
    expect(loaded).toHaveBeenCalledTimes(2);
    expect(loaded).toHaveBeenLastCalledWith({ file: second, pageCount: 3 });
    expect(fixture.nativeElement.querySelector('.pdf-viewport')?.getAttribute('aria-label')).toBe(
      'Visor de PDF: segundo.pdf',
    );
  });

  it('keeps page and zoom on rename while sourceKey stays the same', async () => {
    await mount();
    const original = fileOf('original.pdf');
    fixture.componentRef.setInput('sourceKey', 'doc-1');
    const { doc } = await openFile(original);
    component.goToPage(2);
    fixture.detectChanges();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    doc.pages[1].lastTask.resolve();
    await flush();
    component.zoomIn();
    fixture.detectChanges();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(2));
    doc.pages[1].lastTask.resolve();
    await flush();

    const renamed = new File([original], 'renombrado.pdf', {
      type: original.type,
      lastModified: original.lastModified,
    });
    fixture.componentRef.setInput('file', renamed);
    await flush();

    expect(engine.openCalls.length).toBe(1);
    expect(doc.destroyed).toBe(false);
    expect(component.status()).toBe('ready');
    expect(component.pageNumber()).toBe(2);
    expect(component.zoom()).toBe(1.25);
    expect(fixture.nativeElement.querySelector('.pdf-viewport')?.getAttribute('aria-label')).toBe(
      'Visor de PDF: renombrado.pdf',
    );
  });

  it('does not skip a reload for unkeyed usage when the previous load used a sourceKey', async () => {
    await mount();
    fixture.componentRef.setInput('sourceKey', 'doc-1');
    const first = fileOf('primero.pdf');
    const { doc: firstDoc } = await openFile(first);

    // Removing the key is a change of identity contract: reload to be safe.
    fixture.componentRef.setInput('sourceKey', undefined);
    fixture.componentRef.setInput('file', fileOf('segundo.pdf'));
    await flush();
    expect(engine.openCalls.length).toBe(2);
    expect(firstDoc.destroyed).toBe(true);
    const secondDoc = engine.docs[1];
    await vi.waitFor(() => expect(secondDoc.pages[0].renders.length).toBe(1));
    secondDoc.pages[0].lastTask.resolve();
    await flush();
    expect(component.status()).toBe('ready');
    expect(component.pageCount()).toBe(3);
  });

  it('cleans up the document and pending render on destroy', async () => {
    await mount();
    engine.autoResolve = false;
    fixture.componentRef.setInput('file', fileOf());
    await fixture.whenStable();
    await vi.waitFor(() => expect(engine.openCalls.length).toBe(1));

    // Loading task resolves after the component is destroyed.
    const pendingDoc = engine.makeDocument();
    fixture.destroy();
    engine.resolvePending(pendingDoc);
    await Promise.resolve();
    expect(pendingDoc.destroyed).toBe(true);
    expect(pendingDoc.pages[0].renders.length).toBe(0);
  });

  it('cancels an active render and destroys the document on destroy', async () => {
    await mount();
    const { doc } = await openFile();
    component.goToPage(2);
    await fixture.whenStable();
    await vi.waitFor(() => expect(doc.pages[1].renders.length).toBe(1));
    const task = doc.pages[1].lastTask;

    fixture.destroy();
    expect(task.cancelled).toBe(true);
    expect(doc.destroyed).toBe(true);
  });

  it('ignores late documents when a newer file was selected in the meantime', async () => {
    await mount();
    engine.autoResolve = false;
    const first = fileOf('primero.pdf');
    fixture.componentRef.setInput('file', first);
    await fixture.whenStable();
    await vi.waitFor(() => expect(engine.openCalls.length).toBe(1));

    fixture.componentRef.setInput('file', fileOf('segundo.pdf', [5, 6, 7, 8, 9]));
    await fixture.whenStable();
    await vi.waitFor(() => expect(engine.openCalls.length).toBe(2));

    const lateDoc = engine.makeDocument(4);
    engine.resolvePending(lateDoc); // first (stale) open resolves late
    await Promise.resolve();
    expect(lateDoc.destroyed).toBe(true);
    expect(component.status()).toBe('loading');

    const secondDoc = engine.resolvePending();
    await vi.waitFor(() => expect(secondDoc.pages[0].renders.length).toBe(1));
    secondDoc.pages[0].lastTask.resolve();
    await flush();
    expect(component.status()).toBe('ready');
    expect(component.pageCount()).toBe(3);
  });

  it('re-fits the page when the viewport width changes', async () => {
    await mount();
    const { doc } = await openFile();
    const page = doc.pages[0];
    expect(FakeResizeObserver.instances.length).toBe(1);
    const observer = FakeResizeObserver.instances[0];
    expect(observer.observed).toContain(fixture.nativeElement.querySelector('.pdf-viewport'));

    // Same width: nothing happens.
    observer.trigger();
    await flush();
    expect(page.renders.length).toBe(1);

    // Wider viewport: fit-to-width recalculates the scale.
    clientWidthValue = 832; // 800px usable
    observer.trigger();
    await vi.waitFor(() => expect(page.renders.length).toBe(2));
    expect(page.renders[1].params.scale).toBeCloseTo(800 / 600, 5);
    page.lastTask.resolve();
    await flush();
    expect(component.status()).toBe('ready');

    // rAF callback for unchanged width does not re-render.
    observer.trigger();
    await flush();
    expect(page.renders.length).toBe(2);

    observer.disconnect();
  });

  it('hides the toolbar when showToolbar is false', async () => {
    await mount();
    fixture.componentRef.setInput('showToolbar', false);
    await openFile();
    expect(fixture.nativeElement.querySelector('.pdf-toolbar')).toBeNull();
    expect(fixture.nativeElement.querySelector('canvas')).not.toBeNull();
  });

  it('ignores navigation and zoom before the document is ready', async () => {
    await mount();
    component.nextPage();
    component.prevPage();
    component.zoomIn();
    component.zoomOut();
    component.resetZoom();
    component.goToPage(2);
    expect(component.pageNumber()).toBe(1);
    expect(component.zoom()).toBe(1);
    expect(engine.openCalls.length).toBe(0);
  });
});
