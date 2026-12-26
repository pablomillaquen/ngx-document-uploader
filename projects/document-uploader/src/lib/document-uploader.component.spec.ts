import { Component, inject, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder, FormControl, ReactiveFormsModule } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEngine, pdfError } from '../../testing/fake-pdf-engine';
import { PDF_ENGINE } from './pdf/pdf-engine';
import { DocumentUploaderComponent } from './document-uploader.component';
import {
  DocumentMeta,
  DocumentPreviewErrorEvent,
  DocumentPreviewReadyEvent,
  DocumentRemovedEvent,
  DocumentRenamedEvent,
  RejectedDocument,
} from './document-uploader.types';
import {
  documentAllowedTypes,
  documentMaxFiles,
  documentMaxSize,
  documentRequired,
} from './validators/document.validators';

let fileCounter = 0;

/** Creates a PDF-like File with unique size/lastModified so files never collide. */
const pdf = (
  name: string,
  options: { size?: number; type?: string; lastModified?: number; content?: string } = {},
): File => {
  const seq = ++fileCounter;
  if (options.content !== undefined) {
    return new File([options.content], name, {
      type: options.type ?? 'application/pdf',
      lastModified: options.lastModified ?? 1_700_000_000_000 + seq,
    });
  }
  const size = options.size ?? 16 + seq;
  const bytes = new Uint8Array(size);
  bytes.fill(seq % 251);
  return new File([bytes], name, {
    type: options.type ?? 'application/pdf',
    lastModified: options.lastModified ?? 1_700_000_000_000 + seq,
  });
};

const settle = async (fixture: ComponentFixture<unknown>, ms = 25): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
  await fixture.whenStable();
};

const dragEvent = (
  type: 'dragenter' | 'dragover' | 'dragleave' | 'drop',
  dataTransfer: { types?: string[]; files?: File[]; dropEffect?: string } | null = {
    types: ['Files'],
    files: [],
  },
): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (dataTransfer) {
    Object.defineProperty(event, 'dataTransfer', {
      value: { types: ['Files'], files: [], dropEffect: 'none', ...dataTransfer },
    });
  }
  return event;
};

@Component({
  selector: 'test-form-host',
  imports: [ReactiveFormsModule, DocumentUploaderComponent],
  template: `
    <form [formGroup]="form">
      <document-uploader
        formControlName="documents"
        [maxFiles]="maxFiles()"
        [maxFileSize]="maxFileSize()"
        [enableRename]="enableRename()"
        [multiple]="multiple()"
      ></document-uploader>
    </form>
  `,
})
class FormHostComponent {
  private readonly fb = inject(FormBuilder);
  readonly uploader = viewChild.required(DocumentUploaderComponent);

  readonly maxFiles = signal(2);
  readonly maxFileSize = signal(1_000_000);
  readonly enableRename = signal(true);
  readonly multiple = signal(true);

  readonly form = this.fb.group({
    documents: new FormControl<File[]>([], {
      nonNullable: true,
      validators: [
        documentRequired,
        documentMaxFiles(2),
        documentMaxSize(1_000_000),
        documentAllowedTypes(['application/pdf', '.pdf']),
      ],
    }),
  });

  get control(): FormControl<File[]> {
    return this.form.controls.documents;
  }
}

describe('DocumentUploaderComponent', () => {
  let fixture: ComponentFixture<DocumentUploaderComponent>;
  let component: DocumentUploaderComponent;
  let engine: FakeEngine;
  let onChange: ReturnType<typeof vi.fn<(value: File[]) => void>>;
  let onTouched: ReturnType<typeof vi.fn<() => void>>;

  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(DocumentUploaderComponent);
    component = fixture.componentInstance;
    onChange = vi.fn<(value: File[]) => void>();
    onTouched = vi.fn<() => void>();
    component.registerOnChange(onChange);
    component.registerOnTouched(onTouched);
    await fixture.whenStable();
  };

  const el = (): HTMLElement => fixture.nativeElement;
  const q = <T extends Element = HTMLElement>(selector: string): T => {
    const found = el().querySelector<T>(selector);
    if (!found) {
      throw new Error(`Element not found: ${selector}`);
    }
    return found;
  };
  const qa = <T extends Element = HTMLElement>(selector: string): T[] =>
    Array.from(el().querySelectorAll<T>(selector));

  beforeEach(async () => {
    engine = new FakeEngine();
    engine.nextPages = 3;
    await TestBed.configureTestingModule({
      imports: [DocumentUploaderComponent],
      providers: [{ provide: PDF_ENGINE, useValue: engine }],
    }).compileComponents();
  });

  afterEach(() => {
    fixture?.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // ---------- Empty state ----------

  describe('empty state', () => {
    it('renders the drop zone with the upload button and hints', async () => {
      await mount();
      fixture.componentRef.setInput('maxFileSize', 10 * 1024 * 1024);
      fixture.componentRef.setInput('placeholder', 'Suelta aquí tus contratos');
      await settle(fixture);

      expect(component.count()).toBe(0);
      expect(q('.doc-dropzone__title').textContent).toContain('Suelta aquí tus contratos');
      expect(q('.doc-dropzone__hint').textContent).toContain('Formatos admitidos: PDF');
      expect(q('.doc-dropzone__hint').textContent).toContain('Máximo 10 MB por archivo');
      const button = q<HTMLButtonElement>('.doc-dropzone .doc-btn--primary');
      expect(button.textContent).toContain('Subir archivos');
      expect(button.disabled).toBe(false);
      expect(el().querySelector('.doc-shell')).toBeNull();
      expect(el().querySelector('doc-pdf-viewer')).toBeNull();

      const input = q<HTMLInputElement>('input[type="file"]');
      expect(input.accept).toBe('application/pdf,.pdf');
      expect(input.multiple).toBe(true);
      expect(input.hidden).toBe(true);
    });

    it('adapts the button label to multiple=false', async () => {
      await mount();
      fixture.componentRef.setInput('multiple', false);
      await settle(fixture);
      expect(q('.doc-dropzone .doc-btn').textContent).toContain('Subir archivo');
    });

    it('opens the native file picker from the upload button', async () => {
      await mount();
      const input = q<HTMLInputElement>('input[type="file"]');
      const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => undefined);
      q<HTMLButtonElement>('.doc-dropzone .doc-btn').click();
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('adds files selected through the hidden input and resets its value', async () => {
      await mount();
      const input = q<HTMLInputElement>('input[type="file"]');
      const file = pdf('seleccionado.pdf');
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settle(fixture);

      expect(component.files()).toEqual([file]);
      expect(input.value).toBe('');
      expect(onChange).toHaveBeenCalledWith([file]);
      expect(onTouched).toHaveBeenCalledTimes(1);

      // Selecting nothing (or cancelling) does not touch the control.
      onTouched.mockClear();
      Object.defineProperty(input, 'files', { value: [], configurable: true });
      input.dispatchEvent(new Event('change'));
      expect(component.files()).toEqual([file]);
      expect(onTouched).not.toHaveBeenCalled();
    });
  });

  // ---------- Adding files ----------

  describe('adding files', () => {
    it('adds valid PDFs, selects the first new file and emits granular events', async () => {
      await mount();
      const added: DocumentMeta[][] = [];
      const activeChanges: Array<DocumentMeta | null> = [];
      component.fileAdded.subscribe((value) => added.push(value));
      component.activeFileChange.subscribe((value) => activeChanges.push(value));

      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b]);
      expect(component.files()).toEqual([a, b]);
      expect(component.count()).toBe(2);
      expect(component.activeIndex()).toBe(0);
      expect(component.activeFile()).toBe(a);
      expect(component.metadata().map((meta) => meta.file)).toEqual([a, b]);
      expect(component.metadata()[0].original).toBe(a);
      expect(component.metadata()[0].pageCount).toBeNull();
      expect(added).toHaveLength(1);
      expect(added[0].map((meta) => meta.file)).toEqual([a, b]);
      expect(activeChanges).toEqual([{ file: a, original: a, pageCount: null }]);
      expect(onChange).toHaveBeenCalledWith([a, b]);
      expect(onTouched).toHaveBeenCalledTimes(1);
      expect(component.announcement()).toContain('Se añadieron 2 archivos');
      expect(component.announcement()).toContain('Total: 2 archivos');

      component.addFiles([c]);
      expect(component.files()).toEqual([a, b, c]);
      expect(component.activeIndex()).toBe(2);
      expect(component.activeFile()).toBe(c);
      expect(activeChanges[1]).toEqual({ file: c, original: c, pageCount: null });
      expect(component.announcement()).toBe('Archivo añadido. Total: 3 archivos.');
      expect(onChange).toHaveBeenLastCalledWith([a, b, c]);
      await settle(fixture);
      expect(qa('[role="tab"]').length).toBe(3);
    });

    it('ignores empty input and addFiles calls without files', async () => {
      await mount();
      component.addFiles([]);
      component.addFiles(null);
      component.addFiles(undefined);
      expect(component.count()).toBe(0);
      expect(onChange).not.toHaveBeenCalled();
      expect(onTouched).not.toHaveBeenCalled();
    });

    it('rejects files with an unaccepted type and shows an accessible alert', async () => {
      await mount();
      const rejected: RejectedDocument[][] = [];
      component.filesRejected.subscribe((value) => rejected.push(value));
      const added = vi.fn();
      component.fileAdded.subscribe(added);

      const txt = pdf('notas.txt', { content: 'hola', type: 'text/plain' });
      const png = new File(['x'], 'foto.png', { type: 'image/png' });
      component.addFiles([txt, png]);
      await settle(fixture);

      expect(component.count()).toBe(0);
      expect(added).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(onTouched).toHaveBeenCalledTimes(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].map((item) => item.reason)).toEqual(['type', 'type']);
      expect(rejected[0][0].message).toBe('«notas.txt» no tiene un formato admitido (PDF).');
      expect(component.announcement()).toContain('No se añadieron 2 archivos');
      const alert = q('[role="alert"]');
      expect(alert.textContent).toContain('No se pudieron añadir los archivos');
      expect(alert.textContent).toContain('«notas.txt»');
      expect(qa('.doc-alert__list li').length).toBe(2);
    });

    it('rejects files larger than maxFileSize (boundary is inclusive)', async () => {
      await mount();
      fixture.componentRef.setInput('maxFileSize', 100);
      await settle(fixture);
      const rejected: RejectedDocument[] = [];
      component.filesRejected.subscribe((value) => rejected.push(...value));

      const big = pdf('grande.pdf', { size: 101 });
      const fits = pdf('justo.pdf', { size: 100 });
      component.addFiles([big, fits]);
      await settle(fixture);

      expect(component.files()).toEqual([fits]);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({ file: big, reason: 'size' });
      expect(rejected[0].message).toContain('«grande.pdf» supera el tamaño máximo permitido');
      const alert = q('[role="alert"]');
      expect(alert.textContent).toContain('Algunos archivos no se añadieron');
      expect(alert.textContent).toContain('grande.pdf');
    });

    it('rejects duplicates (existing and within the same batch) but allows same name with different content', async () => {
      await mount();
      const existing = pdf('acta.pdf', { size: 50, lastModified: 1000 });
      component.addFiles([existing]);
      const rejected: RejectedDocument[] = [];
      component.filesRejected.subscribe((value) => rejected.push(...value));

      const duplicateCase = pdf('ACTA.PDF', { size: 50, lastModified: 1000 });
      const different = pdf('acta.pdf', { size: 60, lastModified: 1000 });
      const fresh = pdf('nuevo.pdf');
      component.addFiles([
        duplicateCase,
        fresh,
        pdf('NUEVO.pdf', { size: fresh.size, lastModified: fresh.lastModified }),
      ]);

      expect(component.files()).toEqual([existing, fresh]);
      expect(rejected.map((item) => item.reason)).toEqual(['duplicate', 'duplicate']);
      expect(rejected[0].message).toBe('«ACTA.PDF» ya está en la lista.');

      // Same name, different size/modification time is a different document.
      const nextRejection = vi.fn();
      component.filesRejected.subscribe(nextRejection);
      component.addFiles([different]);
      expect(component.files()).toEqual([existing, fresh, different]);
      expect(nextRejection).not.toHaveBeenCalled();
    });

    it('evicts the oldest files when maxFiles is exceeded', async () => {
      await mount();
      fixture.componentRef.setInput('maxFiles', 2);
      await settle(fixture);
      const removed: DocumentRemovedEvent[] = [];
      component.fileRemoved.subscribe((event) => removed.push(event));

      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      const d = pdf('d.pdf');
      component.addFiles([a, b]);
      await settle(fixture);
      expect(q('.doc-counter').textContent?.trim()).toBe('2/2');
      expect(q('.doc-counter').classList.contains('doc-counter--full')).toBe(true);
      expect(q('.doc-counter').getAttribute('aria-label')).toBe('2 de 2 archivos');

      component.addFiles([c]);
      expect(component.files()).toEqual([b, c]);
      expect(component.activeIndex()).toBe(1);
      expect(removed.map((event) => [event.file, event.reason])).toEqual([[a, 'evicted']]);
      expect(component.announcement()).toContain('1 archivo antiguo eliminado por el límite de 2');
      expect(component.announcement()).toContain('Total: 2 archivos');

      component.addFiles([d]);
      expect(component.files()).toEqual([c, d]);
      expect(removed.map((event) => event.file)).toEqual([a, b]);
    });

    it('keeps the first files of a batch larger than maxFiles and rejects the rest', async () => {
      await mount();
      fixture.componentRef.setInput('maxFiles', 2);
      await settle(fixture);
      const rejected: RejectedDocument[][] = [];
      component.filesRejected.subscribe((value) => rejected.push(value));
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b, c]);
      await settle(fixture);

      expect(component.files()).toEqual([a, b]);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toHaveLength(1);
      expect(rejected[0][0]).toMatchObject({ file: c, reason: 'maxFiles' });
      expect(rejected[0][0].message).toBe(
        'Se alcanzó el límite de 2 archivos; «c.pdf» no se añadió.',
      );
      expect(q('.doc-alert').textContent).toContain('Se alcanzó el límite de 2 archivos');
    });

    it('replaces the current file when multiple=false', async () => {
      await mount();
      fixture.componentRef.setInput('multiple', false);
      await settle(fixture);
      const removed: DocumentRemovedEvent[] = [];
      const active: Array<DocumentMeta | null> = [];
      component.fileRemoved.subscribe((event) => removed.push(event));
      component.activeFileChange.subscribe((meta) => active.push(meta));

      const first = pdf('primero.pdf');
      const second = pdf('segundo.pdf');
      const third = pdf('tercero.pdf');
      component.addFiles([first]);
      component.addFiles([second, third]);
      await settle(fixture);

      expect(component.files()).toEqual([second]);
      expect(component.activeIndex()).toBe(0);
      expect(removed).toHaveLength(1);
      expect(removed[0]).toMatchObject({ file: first, reason: 'replaced' });
      expect(active.map((meta) => meta?.file)).toEqual([first, second]);
      expect(component.announcement()).toBe(
        'Archivo reemplazado. 1 archivo ignorado. Total: 1 archivo.',
      );
      expect(qa('[role="tab"]').length).toBe(0);
      expect(q('.doc-filebar__name').textContent).toBe('segundo.pdf');
      expect(q('.doc-actions .doc-btn--primary').textContent).toContain('Subir otro');
    });

    it('reports the extra files when multiple=false receives several at once', async () => {
      await mount();
      fixture.componentRef.setInput('multiple', false);
      await settle(fixture);
      const rejected: RejectedDocument[] = [];
      component.filesRejected.subscribe((value) => rejected.push(...value));
      const first = pdf('primero.pdf');
      component.addFiles([first, pdf('otro.pdf')]);
      expect(component.files()).toEqual([first]);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBe('multiple');
      expect(rejected[0].message).toBe(
        'Solo se permite un archivo. Los archivos adicionales se ignoraron.',
      );
    });

    it('treats invalid maxFiles values as unlimited', async () => {
      await mount();
      fixture.componentRef.setInput('maxFiles', 0);
      await settle(fixture);
      expect(component.capacity()).toBeUndefined();
      const files = [pdf('a.pdf'), pdf('b.pdf')];
      component.addFiles(files);
      expect(component.files()).toEqual(files);
      expect(el().querySelector('.doc-counter')).toBeNull();
    });

    it('caps long rejection lists at four visible messages', async () => {
      await mount();
      const files = Array.from(
        { length: 6 },
        (_, index) => new File(['x'], `foto-${index}.png`, { type: 'image/png' }),
      );
      component.addFiles(files);
      await settle(fixture);
      expect(component.visibleIssues().length).toBe(4);
      expect(component.hiddenIssuesCount()).toBe(2);
      expect(q('.doc-alert__more').textContent).toContain('y 2 más');
    });

    it('ignores additions, deletions and renames while disabled', async () => {
      await mount();
      component.setDisabledState(true);
      const file = pdf('a.pdf');
      component.addFiles([file]);
      component.removeFile(0);
      expect(component.renameFile(0, 'x')).toBe(false);
      component.clearFiles();
      expect(component.count()).toBe(0);
      expect(onChange).not.toHaveBeenCalled();

      component.setDisabledState(false);
      component.addFiles([file]);
      component.setDisabledState(true);
      component.removeActive();
      expect(component.files()).toEqual([file]);
      await settle(fixture);
      expect(q<HTMLButtonElement>('.doc-actions .doc-btn--danger').disabled).toBe(true);
      expect(q<HTMLButtonElement>('.doc-actions .doc-btn--primary').disabled).toBe(true);
      expect(q<HTMLButtonElement>('input[type="file"]').disabled).toBe(true);
      const clickSpy = vi.spyOn(q<HTMLInputElement>('input[type="file"]'), 'click');
      component.openFilePicker();
      expect(clickSpy).not.toHaveBeenCalled();
    });
  });

  // ---------- Drag & drop ----------

  describe('drag & drop', () => {
    it('tracks drag state, shows the overlay and adds dropped files', async () => {
      await mount();
      const root = q('.doc-uploader');
      const drop = pdf('soltado.pdf');

      const enter = dragEvent('dragenter');
      root.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(true);
      expect(component.isDragging()).toBe(true);
      await settle(fixture);
      expect(q('.doc-drop-overlay').textContent).toContain('Suelta para subir');

      const over = dragEvent('dragover');
      root.dispatchEvent(over);
      expect(over.defaultPrevented).toBe(true);
      expect(
        (over as unknown as { dataTransfer: { dropEffect: string } }).dataTransfer.dropEffect,
      ).toBe('copy');

      const dropEvent = dragEvent('drop', { types: ['Files'], files: [drop] });
      root.dispatchEvent(dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(component.isDragging()).toBe(false);
      expect(component.files()).toEqual([drop]);
      await settle(fixture);
      expect(el().querySelector('.doc-drop-overlay')).toBeNull();
    });

    it('handles nested dragenter/dragleave pairs with a depth counter', async () => {
      await mount();
      const inner = q('.doc-dropzone');
      q('.doc-uploader').dispatchEvent(dragEvent('dragenter'));
      inner.dispatchEvent(dragEvent('dragenter'));
      expect(component.isDragging()).toBe(true);

      inner.dispatchEvent(dragEvent('dragleave'));
      expect(component.isDragging()).toBe(true);
      q('.doc-uploader').dispatchEvent(dragEvent('dragleave'));
      expect(component.isDragging()).toBe(false);
      // Extra dragleave events are harmless.
      q('.doc-uploader').dispatchEvent(dragEvent('dragleave'));
      expect(component.isDragging()).toBe(false);
    });

    it('ignores drags that are not files', async () => {
      await mount();
      const root = q('.doc-uploader');
      const enter = dragEvent('dragenter', { types: ['text/plain'] });
      root.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(false);
      expect(component.isDragging()).toBe(false);
      const drop = dragEvent('drop', { types: ['text/plain'], files: [] });
      root.dispatchEvent(drop);
      expect(component.count()).toBe(0);
    });

    it('prevents navigation but ignores drops while disabled', async () => {
      await mount();
      component.setDisabledState(true);
      const root = q('.doc-uploader');
      const dropEvent = dragEvent('drop', { types: ['Files'], files: [pdf('x.pdf')] });
      root.dispatchEvent(dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(component.count()).toBe(0);

      const over = dragEvent('dragover');
      root.dispatchEvent(over);
      expect(
        (over as unknown as { dataTransfer: { dropEffect: string } }).dataTransfer.dropEffect,
      ).toBe('none');
      root.dispatchEvent(dragEvent('dragenter'));
      expect(component.isDragging()).toBe(false);
    });
  });

  // ---------- Deleting ----------

  describe('deleting files', () => {
    it('removes the active file and selects the next one (or the previous at the end)', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b, c]);
      const removed: DocumentRemovedEvent[] = [];
      const active: Array<DocumentMeta | null> = [];
      component.fileRemoved.subscribe((event) => removed.push(event));
      component.activeFileChange.subscribe((meta) => active.push(meta));
      component.selectFile(1); // active = b
      active.length = 0;

      component.removeActive(); // removes b
      expect(component.files()).toEqual([a, c]);
      expect(component.activeIndex()).toBe(1);
      expect(component.activeFile()).toBe(c);
      expect(removed[0]).toMatchObject({ file: b, reason: 'user', original: b });
      expect(active.map((meta) => meta?.file)).toEqual([c]);
      expect(component.announcement()).toBe('«b.pdf» eliminado. Quedan 2 archivos.');
      expect(onChange).toHaveBeenLastCalledWith([a, c]);

      component.removeActive(); // removes c (last) → previous becomes active
      expect(component.files()).toEqual([a]);
      expect(component.activeIndex()).toBe(0);
      expect(component.activeFile()).toBe(a);
      expect(active.map((meta) => meta?.file)).toEqual([c, a]);
      expect(component.announcement()).toBe('«c.pdf» eliminado. Quedan 1 archivo.');
    });

    it('keeps the active file when another file before it is removed', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b, c]);
      component.selectFile(2); // active = c
      const active = vi.fn();
      component.activeFileChange.subscribe(active);

      component.removeFile(0);
      expect(component.files()).toEqual([b, c]);
      expect(component.activeIndex()).toBe(1);
      expect(component.activeFile()).toBe(c);
      expect(active).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenLastCalledWith([b, c]);

      component.removeFile(5); // out of range: no-op
      component.removeFile(-1);
      expect(component.files()).toEqual([b, c]);
    });

    it('moves focus to the upload button after removing the last file', async () => {
      await mount();
      const a = pdf('a.pdf');
      component.addFiles([a]);
      await settle(fixture, 40);
      component.removeActive();
      expect(component.count()).toBe(0);
      expect(component.activeFile()).toBeNull();
      expect(component.announcement()).toBe('«a.pdf» eliminado. No quedan archivos.');
      await settle(fixture, 60);
      const emptyButton = q<HTMLButtonElement>('.doc-dropzone .doc-btn');
      expect(document.activeElement).toBe(emptyButton);
    });

    it('clears every file with clearFiles', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      component.addFiles([a, b]);
      const removed: DocumentRemovedEvent[] = [];
      const active: Array<DocumentMeta | null> = [];
      component.fileRemoved.subscribe((event) => removed.push(event));
      component.activeFileChange.subscribe((meta) => active.push(meta));

      component.clearFiles();
      expect(component.files()).toEqual([]);
      expect(component.activeIndex()).toBe(0);
      expect(removed.map((event) => [event.file, event.reason])).toEqual([
        [a, 'clear'],
        [b, 'clear'],
      ]);
      expect(active).toEqual([null]);
      expect(onChange).toHaveBeenLastCalledWith([]);
      expect(component.announcement()).toBe('2 archivos eliminados. No quedan archivos.');

      onChange.mockClear();
      component.clearFiles(); // no-op
      expect(onChange).not.toHaveBeenCalled();
      expect(removed).toHaveLength(2);
    });
  });

  // ---------- Renaming ----------

  describe('renaming', () => {
    it('renames with base name or full name, preserving extension and bytes', async () => {
      await mount();
      const original = pdf('contrato.pdf', { content: 'contenido del pdf' });
      component.addFiles([original]);
      const renamed: DocumentRenamedEvent[] = [];
      const active: Array<DocumentMeta | null> = [];
      component.fileRenamed.subscribe((event) => renamed.push(event));
      component.activeFileChange.subscribe((meta) => active.push(meta));

      expect(component.renameFile(0, '  contrato-2026  ')).toBe(true);
      expect(component.files()[0].name).toBe('contrato-2026.pdf');
      expect(component.files()[0].size).toBe(original.size);
      expect(component.files()[0].type).toBe('application/pdf');
      expect(component.files()[0].lastModified).toBe(original.lastModified);
      expect(component.metadata()[0].original).toBe(original);
      expect(renamed[0].previousName).toBe('contrato.pdf');
      expect(renamed[0].file.name).toBe('contrato-2026.pdf');
      expect(renamed[0].index).toBe(0);
      expect(active[0]?.file.name).toBe('contrato-2026.pdf');
      expect(onChange).toHaveBeenLastCalledWith([component.files()[0]]);
      expect(component.announcement()).toBe('Archivo renombrado a «contrato-2026.pdf».');

      // Passing the extension does not duplicate it.
      expect(component.renameFile(0, 'anexo.pdf')).toBe(true);
      expect(component.files()[0].name).toBe('anexo.pdf');
      // The extension casing of the current name is preserved as-is.
      expect(component.renameFile(0, 'ANEXO.PDF')).toBe(true);
      expect(component.files()[0].name).toBe('ANEXO.pdf');
    });

    it('preserves uppercase extensions and returns true without events when unchanged', async () => {
      await mount();
      const original = pdf('ACTA.PDF');
      component.addFiles([original]);
      const renamed = vi.fn();
      component.fileRenamed.subscribe(renamed);

      expect(component.renameFile(0, 'ACTA')).toBe(true);
      expect(component.files()[0].name).toBe('ACTA.PDF');
      expect(renamed).not.toHaveBeenCalled();

      expect(component.renameFile(0, 'nueva acta')).toBe(true);
      expect(component.files()[0].name).toBe('nueva acta.PDF');
      expect(renamed).toHaveBeenCalledTimes(1);
    });

    it('validates names: empty, forbidden characters, duplicates and bad index', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      component.addFiles([a, b]);

      expect(component.renameFile(0, '   ')).toBe(false);
      expect(component.renameFile(0, '')).toBe(false);
      expect(component.renameFile(0, 'carpeta/nombre')).toBe(false);
      expect(component.renameFile(0, 'carpeta\\nombre')).toBe(false);
      expect(component.renameFile(0, 'x'.repeat(300))).toBe(false);
      expect(component.renameFile(0, 'B')).toBe(false); // duplicate (case-insensitive)
      expect(component.renameFile(0, 'b.pdf')).toBe(false);
      expect(component.renameFile(9, 'valido')).toBe(false);
      expect(component.files()).toEqual([a, b]);
      expect(onChange).toHaveBeenCalledTimes(1); // only from addFiles
    });

    it('renames a non-active file without changing the active one', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      component.addFiles([a, b]);
      component.selectFile(1);
      const active = vi.fn();
      component.activeFileChange.subscribe(active);
      expect(component.renameFile(0, 'renombrado-a')).toBe(true);
      expect(component.files().map((file) => file.name)).toEqual(['renombrado-a.pdf', 'b.pdf']);
      expect(component.activeFile()?.name).toBe('b.pdf');
      expect(active).not.toHaveBeenCalled();
    });

    it('opens the native dialog prefilled with the base name and suffix', async () => {
      await mount();
      const file = pdf('informe anual.PDF');
      component.addFiles([file]);
      await settle(fixture, 40);

      component.openRenameDialog();
      await settle(fixture);
      const dialog = q<HTMLDialogElement>('dialog.doc-dialog');
      const input = q<HTMLInputElement>('.doc-dialog__input');
      expect(dialog.hasAttribute('open') || dialog.open).toBe(true);
      expect(input.value).toBe('informe anual');
      expect(q('.doc-dialog__suffix').textContent).toBe('.PDF');
      expect(q('.doc-dialog__hint').textContent).toContain('La extensión .PDF se conserva');
    });

    it('validates inside the dialog and saves through the form submit', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      component.addFiles([a, b]);
      component.selectFile(0);
      await settle(fixture, 40);
      const renamed: DocumentRenamedEvent[] = [];
      component.fileRenamed.subscribe((event) => renamed.push(event));

      component.openRenameDialog();
      await settle(fixture);
      const dialog = q<HTMLDialogElement>('dialog.doc-dialog');
      const form = q<HTMLFormElement>('.doc-dialog__form');
      const input = q<HTMLInputElement>('.doc-dialog__input');

      // Duplicate name → error stays visible, dialog stays open.
      input.value = 'b';
      input.dispatchEvent(new Event('input'));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await settle(fixture);
      expect(component.renameError()).toBe('Ya existe otro archivo con ese nombre.');
      expect(dialog.hasAttribute('open') || dialog.open).toBe(true);
      expect(q('.doc-dialog__error').textContent).toBe('Ya existe otro archivo con ese nombre.');
      expect(q('.doc-dialog__error').getAttribute('role')).toBe('alert');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe(q('.doc-dialog__error').id);
      expect(renamed).toHaveLength(0);

      // Typing clears the error.
      input.dispatchEvent(new Event('input'));
      await settle(fixture);
      expect(component.renameError()).toBeNull();
      expect(el().querySelector('.doc-dialog__error')).toBeNull();

      // Empty name → error.
      input.value = '   ';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await settle(fixture);
      expect(component.renameError()).toBe('El nombre no puede estar vacío.');

      // Valid name → saved, dialog closes, events emitted.
      input.value = 'documento final.pdf';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await settle(fixture);
      expect(component.files()[0].name).toBe('documento final.pdf');
      expect(renamed).toHaveLength(1);
      expect(renamed[0].previousName).toBe('a.pdf');
      expect(dialog.hasAttribute('open') || dialog.open).toBe(false);
      expect(component.renameError()).toBeNull();
      expect(component.files()[0].name).toBe('documento final.pdf');
    });

    it('closes the dialog on Cancel and resets the error state', async () => {
      await mount();
      component.addFiles([pdf('a.pdf')]);
      await settle(fixture, 40);
      component.openRenameDialog();
      await settle(fixture);
      const dialog = q<HTMLDialogElement>('dialog.doc-dialog');
      const input = q<HTMLInputElement>('.doc-dialog__input');
      input.value = '';
      q<HTMLFormElement>('.doc-dialog__form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await settle(fixture);
      expect(component.renameError()).not.toBeNull();

      const buttons = qa<HTMLButtonElement>('.doc-dialog__actions .doc-btn');
      buttons[0].click(); // Cancelar
      await settle(fixture);
      expect(dialog.hasAttribute('open') || dialog.open).toBe(false);
      expect(component.renameError()).toBeNull();
      expect(component.files()[0].name).toBe('a.pdf');
    });

    it('hides the rename action when enableRename is false', async () => {
      await mount();
      fixture.componentRef.setInput('enableRename', false);
      await settle(fixture);
      component.addFiles([pdf('a.pdf')]);
      await settle(fixture, 40);
      const buttons = qa<HTMLButtonElement>('.doc-actions__buttons .doc-btn');
      expect(buttons.some((button) => button.textContent?.includes('Editar'))).toBe(false);
      component.openRenameDialog();
      await settle(fixture);
      const dialog = q<HTMLDialogElement>('dialog.doc-dialog');
      expect(dialog.hasAttribute('open') || dialog.open).toBe(false);
    });

    it('closes an open rename dialog when the control becomes disabled', async () => {
      await mount();
      component.addFiles([pdf('a.pdf')]);
      await settle(fixture, 40);
      component.openRenameDialog();
      await settle(fixture);
      const dialog = q<HTMLDialogElement>('dialog.doc-dialog');
      expect(dialog.hasAttribute('open') || dialog.open).toBe(true);
      component.setDisabledState(true);
      await settle(fixture);
      expect(dialog.hasAttribute('open') || dialog.open).toBe(false);
    });
  });

  // ---------- Tabs and active file ----------

  describe('file tabs and viewer', () => {
    it('shows a file bar for one file and accessible tabs for several', async () => {
      await mount();
      const a = pdf('a.pdf', { size: 2048 });
      const b = pdf('b.pdf', { size: 1024 });
      component.addFiles([a]);
      await settle(fixture);

      expect(q('.doc-filebar__name').textContent).toBe('a.pdf');
      expect(q('.doc-filebar__size').textContent).toBe('2 KB');
      expect(el().querySelector('[role="tablist"]')).toBeNull();

      component.addFiles([b]);
      await settle(fixture);
      const tablist = q('[role="tablist"]');
      expect(tablist.getAttribute('aria-label')).toBe('Archivos cargados');
      const tabs = qa<HTMLButtonElement>('[role="tab"]');
      expect(tabs.map((tab) => tab.querySelector('.doc-tab__name')?.textContent)).toEqual([
        'a.pdf',
        'b.pdf',
      ]);
      expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
      expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0]);
      expect(tabs[1].getAttribute('aria-controls')).toBe(q('.doc-preview').id);
      expect(q('.doc-preview').getAttribute('aria-labelledby')).toBe(tabs[1].id);
      expect(q('.doc-preview').getAttribute('role')).toBe('tabpanel');
      expect(tabs[1].getAttribute('title')).toBe('b.pdf');
    });

    it('selects files on click and emits activeFileChange', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      const active: Array<DocumentMeta | null> = [];
      component.addFiles([a, b, c]);
      component.activeFileChange.subscribe((meta) => active.push(meta));
      await settle(fixture);

      qa<HTMLButtonElement>('[role="tab"]')[2].click();
      expect(component.activeIndex()).toBe(2);
      expect(component.activeFile()).toBe(c);
      await settle(fixture);
      let tabs = qa<HTMLButtonElement>('[role="tab"]');
      expect(tabs[2].getAttribute('aria-selected')).toBe('true');
      expect(tabs[2].tabIndex).toBe(0);
      expect(tabs[0].getAttribute('aria-selected')).toBe('false');

      tabs[0].click();
      expect(component.activeIndex()).toBe(0);
      expect(component.activeFile()).toBe(a);
      expect(active.map((meta) => meta?.file)).toEqual([c, a]);
      await settle(fixture);
      tabs = qa<HTMLButtonElement>('[role="tab"]');
      expect(tabs[0].getAttribute('aria-selected')).toBe('true');

      // Selecting the active tab or an invalid index is a no-op.
      component.selectFile(0);
      component.selectFile(99);
      component.selectFile(-1);
      expect(active).toHaveLength(2);
    });

    it('makes the scrollable tab strip focusable only while disabled', async () => {
      await mount();
      component.addFiles([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
      await settle(fixture);
      const tablist = q('[role="tablist"]');
      expect(tablist.hasAttribute('tabindex')).toBe(false);

      component.setDisabledState(true);
      await settle(fixture);
      expect(tablist.getAttribute('tabindex')).toBe('0');
      expect(qa<HTMLButtonElement>('[role="tab"]').every((tab) => tab.disabled)).toBe(true);

      component.setDisabledState(false);
      await settle(fixture);
      expect(tablist.hasAttribute('tabindex')).toBe(false);
      expect(qa<HTMLButtonElement>('[role="tab"]').every((tab) => !tab.disabled)).toBe(true);
    });

    it('supports arrow, Home and End keys on the tablist', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b, c]);
      await settle(fixture);
      const tabs = qa<HTMLButtonElement>('[role="tab"]');

      const press = (target: HTMLButtonElement, key: string): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
      };

      const right = press(tabs[2], 'ArrowRight'); // wraps to first
      expect(right.defaultPrevented).toBe(true);
      expect(component.activeIndex()).toBe(0);
      expect(document.activeElement).toBe(tabs[0]);

      press(tabs[2], 'ArrowLeft');
      expect(component.activeIndex()).toBe(1);
      expect(document.activeElement).toBe(tabs[1]);

      press(tabs[2], 'Home');
      expect(component.activeIndex()).toBe(0);
      press(tabs[0], 'End');
      expect(component.activeIndex()).toBe(2);

      const ignored = press(tabs[2], 'Enter');
      expect(ignored.defaultPrevented).toBe(false);
    });

    it('shows the pdf viewer for PDFs and an unsupported state for other files', async () => {
      await mount();
      const docx = new File(['docx'], 'contrato.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      component.writeValue([docx]);
      await settle(fixture);

      expect(el().querySelector('doc-pdf-viewer')).toBeNull();
      expect(q('.doc-unsupported__title').textContent).toBe('Vista previa no disponible');
      expect(q('.doc-unsupported__text').textContent).toContain('DOCX, XLSX');
      expect(q('.doc-filebar__name').textContent).toBe('contrato.docx');

      // Renaming an unsupported file goes through the same dialog and keeps its extension.
      expect(component.renameFile(0, 'otro nombre')).toBe(true);
      expect(component.files()[0].name).toBe('otro nombre.docx');
    });

    it('renders the viewer, records pageCount and emits viewerReady', async () => {
      await mount();
      const ready: DocumentPreviewReadyEvent[] = [];
      component.viewerReady.subscribe((event) => ready.push(event));
      const a = pdf('a.pdf');
      component.addFiles([a]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const doc = engine.docs[0];
      await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
      expect(q('doc-pdf-viewer')).toBeTruthy();
      doc.pages[0].lastTask.resolve();
      await vi.waitFor(() => expect(component.metadata()[0].pageCount).toBe(3));
      await settle(fixture);

      expect(ready).toEqual([{ file: a, pageCount: 3 }]);
      expect(component.metadata()[0].error).toBeUndefined();
      // Page count is metadata only: the form value keeps the same references.
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(q('doc-pdf-viewer .pdf-page-indicator').textContent).toContain('Página 1 de 3');
    });

    it('records viewer errors in metadata and emits viewerError', async () => {
      await mount();
      const errors: DocumentPreviewErrorEvent[] = [];
      component.viewerError.subscribe((event) => errors.push(event));
      const bad = pdf('roto.pdf');
      component.addFiles([bad]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const doc = engine.docs[0];
      await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
      doc.pages[0].lastTask.reject(pdfError('InvalidPDFException', 'bad file'));
      await vi.waitFor(() => expect(errors.length).toBe(1));
      await settle(fixture);

      expect(errors[0]).toMatchObject({
        file: bad,
        message: 'El archivo no es un PDF válido o está dañado.',
        name: 'InvalidPDFException',
        details: 'bad file',
      });
      expect(component.metadata()[0].error).toBe('El archivo no es un PDF válido o está dañado.');
      expect(q('doc-pdf-viewer [role="alert"]').textContent).toContain('No se pudo mostrar el PDF');
      expect(component.metadata()[0].pageCount).toBeNull();
    });

    it('reloads the viewer when switching between documents with identical metadata', async () => {
      await mount();
      const lastModified = 1_700_000_000_123;
      const first = new File([new Uint8Array([1, 2, 3, 4])], 'primero.pdf', {
        type: 'application/pdf',
        lastModified,
      });
      const second = new File([new Uint8Array([1, 2, 3, 4])], 'segundo.pdf', {
        type: 'application/pdf',
        lastModified,
      });
      engine.nextPages = 2;
      component.addFiles([first, second]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const firstDoc = engine.docs[0];
      await vi.waitFor(() => expect(firstDoc.pages[0].renders.length).toBe(1));
      firstDoc.pages[0].lastTask.resolve();
      await vi.waitFor(() => expect(component.metadata()[0].pageCount).toBe(2));

      // Same size, type and modification time — but a different document.
      engine.nextPages = 4;
      component.selectFile(1);
      await vi.waitFor(() => expect(engine.docs.length).toBe(2));
      expect(firstDoc.destroyed).toBe(true);
      const secondDoc = engine.docs[1];
      await vi.waitFor(() => expect(secondDoc.pages[0].renders.length).toBe(1));
      expect(secondDoc.numPages).toBe(4);
      secondDoc.pages[0].lastTask.resolve();
      await vi.waitFor(() => expect(component.metadata()[1].pageCount).toBe(4));
      await settle(fixture);

      expect(component.metadata()[0].pageCount).toBe(2);
      expect(component.metadata()[1].pageCount).toBe(4);
      expect(q('doc-pdf-viewer .pdf-page-indicator').textContent).toContain('Página 1 de 4');
    });

    it('keeps the viewer state when the active file is renamed', async () => {
      await mount();
      const file = pdf('original.pdf');
      component.addFiles([file]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const doc = engine.docs[0];
      await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
      doc.pages[0].lastTask.resolve();
      await vi.waitFor(() => expect(component.metadata()[0].pageCount).toBe(3));
      const openCalls = engine.openCalls.length;

      expect(component.renameFile(0, 'renombrado')).toBe(true);
      await settle(fixture, 50);

      expect(engine.openCalls.length).toBe(openCalls);
      expect(doc.destroyed).toBe(false);
      expect(component.metadata()[0].file.name).toBe('renombrado.pdf');
      expect(component.metadata()[0].pageCount).toBe(3);
      expect(q('doc-pdf-viewer .pdf-viewport').getAttribute('aria-label')).toBe(
        'Visor de PDF: renombrado.pdf',
      );
    });

    it('ignores viewer events for files that are no longer in the list', async () => {
      await mount();
      const ready = vi.fn();
      const errors = vi.fn();
      component.viewerReady.subscribe(ready);
      component.viewerError.subscribe(errors);
      const a = pdf('a.pdf');
      component.addFiles([a]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const doc = engine.docs[0];
      await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
      component.clearFiles();
      await settle(fixture);
      doc.pages[0].lastTask.resolve();
      await settle(fixture, 40);
      expect(ready).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });
  });

  // ---------- ControlValueAccessor ----------

  describe('ControlValueAccessor', () => {
    it('writeValue replaces the list without emitting onChange/onTouched', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const active: Array<DocumentMeta | null> = [];
      component.activeFileChange.subscribe((meta) => active.push(meta));

      component.writeValue([a, b]);
      expect(component.files()).toEqual([a, b]);
      expect(component.metadata().map((meta) => meta.original)).toEqual([a, b]);
      expect(component.activeIndex()).toBe(0);
      expect(active.map((meta) => meta?.file)).toEqual([a]);
      expect(onChange).not.toHaveBeenCalled();
      expect(onTouched).not.toHaveBeenCalled();

      // Same active file → no new activeFileChange; null/undefined clears the value.
      component.writeValue([a]);
      expect(active).toHaveLength(1);
      component.writeValue(null);
      expect(component.files()).toEqual([]);
      expect(component.activeFile()).toBeNull();
      expect(active[active.length - 1]).toBeNull();
      component.writeValue(undefined);
      expect(component.files()).toEqual([]);
    });

    it('writeValue bypasses add filters and marks unsupported files for preview', async () => {
      await mount();
      const huge = pdf('grande.pdf', { size: 5000 });
      const txt = pdf('notas.txt', { content: 'x', type: 'text/plain' });
      component.writeValue([huge]);
      expect(component.files()).toEqual([huge]);
      expect(component.metadata()[0].original).toBe(huge);
      await settle(fixture);
      expect(q('.doc-filebar__name').textContent).toBe('grande.pdf');

      component.writeValue([txt]);
      await settle(fixture);
      expect(q('.doc-filebar__name').textContent).toBe('notas.txt');
      expect(el().querySelector('doc-pdf-viewer')).toBeNull();
      expect(q('.doc-unsupported__title').textContent).toBe('Vista previa no disponible');
    });

    it('keeps metadata for File references written again and clamps the active index', async () => {
      await mount();
      const a = pdf('a.pdf');
      const b = pdf('b.pdf');
      const c = pdf('c.pdf');
      component.addFiles([a, b, c]);
      await vi.waitFor(() => expect(engine.docs.length).toBe(1));
      const doc = engine.docs[0];
      await vi.waitFor(() => expect(doc.pages[0].renders.length).toBe(1));
      doc.pages[0].lastTask.resolve();
      await vi.waitFor(() => expect(component.metadata()[0].pageCount).toBe(3));

      component.selectFile(2);
      component.writeValue([a, b]);
      expect(component.activeIndex()).toBe(1);
      expect(component.metadata()[0].pageCount).toBe(3);
      expect(component.metadata()[1].original).toBe(b);
    });

    it('exposes immutable metadata snapshots', async () => {
      await mount();
      const a = pdf('a.pdf');
      component.addFiles([a]);
      const meta = component.metadata();
      expect(Object.isFrozen(meta)).toBe(true);
      expect(Object.isFrozen(meta[0])).toBe(true);
      expect(Object.keys(meta[0]).sort()).toEqual(['file', 'original', 'pageCount']);
      expect(() => {
        (meta as DocumentMeta[]).push(meta[0]);
      }).toThrow(TypeError);
      expect(() => {
        (meta[0] as { pageCount: number | null }).pageCount = 99;
      }).toThrow(TypeError);
      expect(component.metadata()[0].pageCount).toBeNull();
    });
  });
});

describe('DocumentUploaderComponent with Reactive Forms', () => {
  let fixture: ComponentFixture<FormHostComponent>;
  let host: FormHostComponent;
  let engine: FakeEngine;

  const settleHost = async (ms = 30): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
    await fixture.whenStable();
  };
  const hostEl = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const input = (): HTMLInputElement =>
    hostEl().querySelector<HTMLInputElement>('input[type="file"]')!;

  beforeEach(async () => {
    engine = new FakeEngine();
    await TestBed.configureTestingModule({
      imports: [FormHostComponent],
      providers: [{ provide: PDF_ENGINE, useValue: engine }],
    }).compileComponents();
    fixture = TestBed.createComponent(FormHostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    fixture?.destroy();
    vi.restoreAllMocks();
  });

  it('binds formControlName to the component (NG_VALUE_ACCESSOR) without DI cycles', () => {
    expect(host.uploader()).toBeInstanceOf(DocumentUploaderComponent);
    expect(host.control.value).toEqual([]);
    expect(host.control.invalid).toBe(true);
    expect(host.control.touched).toBe(false);
    expect(host.uploader().showInvalid).toBe(false);
  });

  it('updates the form value and validity when files are added and removed', async () => {
    const a = pdf('a.pdf');
    const b = pdf('b.pdf');
    host.uploader().addFiles([a]);
    expect(host.control.value).toEqual([a]);
    expect(host.control.valid).toBe(true);
    expect(host.control.touched).toBe(true);
    expect(host.control.dirty).toBe(true);

    host.uploader().addFiles([b]);
    expect(host.control.value).toEqual([a, b]);
    host.uploader().removeFile(0);
    expect(host.control.value).toEqual([b]);
    host.uploader().removeActive();
    expect(host.control.value).toEqual([]);
    expect(host.control.invalid).toBe(true);
    expect(host.control.hasError('required')).toBe(true);
  });

  it('shows the invalid style only when the control is touched and invalid', async () => {
    host.uploader().addFiles([new File(['x'], 'foto.png', { type: 'image/png' })]);
    expect(host.control.touched).toBe(true);
    await settleHost();
    expect(host.uploader().showInvalid).toBe(true);
    expect(hostEl().querySelector('.doc-uploader--invalid')).not.toBeNull();
    expect(hostEl().querySelector('.doc-dropzone')!.classList).toContain('doc-dropzone');
    expect(host.control.hasError('required')).toBe(true);

    host.control.markAsUntouched();
    await settleHost();
    expect(host.uploader().showInvalid).toBe(false);
    expect(hostEl().querySelector('.doc-uploader--invalid')).toBeNull();
  });

  it('reflects validator errors for values written programmatically', async () => {
    const files = [
      pdf('a.pdf', { size: 100 }),
      pdf('b.pdf', { size: 100 }),
      pdf('c.pdf', { size: 100 }),
    ];
    host.control.setValue(files);
    host.control.markAsTouched();
    await settleHost();
    expect(host.control.getError('maxFiles')).toEqual({ max: 2, actual: 3 });
    expect(host.uploader().files()).toEqual(files);
    expect(host.uploader().showInvalid).toBe(true);
    expect(hostEl().querySelector('.doc-uploader--invalid')).not.toBeNull();

    host.control.setValue([pdf('grande.pdf', { size: 2_000_000 })]);
    expect(host.control.getError('maxSize')).toMatchObject({ fileName: 'grande.pdf' });
    host.control.setValue([new File(['x'], 'foto.png', { type: 'image/png' })]);
    expect(host.control.getError('fileType')).toMatchObject({ fileName: 'foto.png' });
    host.control.setValue([pdf('ok.pdf', { size: 200 })]);
    expect(host.control.valid).toBe(true);
  });

  it('disables and enables the component through the form control', async () => {
    const a = pdf('a.pdf');
    host.control.setValue([a]);
    host.control.disable();
    await settleHost();
    const uploader = host.uploader();
    expect(uploader.disabled()).toBe(true);
    expect(hostEl().querySelector('.doc-uploader--disabled')).not.toBeNull();
    const buttons = Array.from(
      hostEl().querySelectorAll<HTMLButtonElement>('.doc-actions .doc-btn'),
    );
    expect(buttons.every((button) => button.disabled)).toBe(true);
    expect(input().disabled).toBe(true);
    expect(host.control.disabled).toBe(true);

    uploader.addFiles([pdf('b.pdf')]);
    uploader.removeActive();
    expect(uploader.files()).toEqual([a]);

    host.control.enable();
    await settleHost();
    expect(uploader.disabled()).toBe(false);
    expect(input().disabled).toBe(false);
    expect(
      Array.from(hostEl().querySelectorAll<HTMLButtonElement>('.doc-actions .doc-btn')).every(
        (button) => !button.disabled,
      ),
    ).toBe(true);
    uploader.addFiles([pdf('c.pdf')]);
    expect(uploader.count()).toBe(2);
  });

  it('emits the renamed File and writes the form value back', async () => {
    const a = pdf('a.pdf');
    host.control.setValue([a]);
    expect(host.uploader().renameFile(0, 'contrato')).toBe(true);
    expect(host.control.value.map((file) => file.name)).toEqual(['contrato.pdf']);
    expect(host.control.dirty).toBe(true);
  });

  it('honours inputs set from the host template', async () => {
    host.maxFiles.set(3);
    host.enableRename.set(false);
    host.control.setValue([pdf('a.pdf', { size: 500 }), pdf('b.pdf', { size: 600 })]);
    await settleHost();
    expect(
      Array.from(hostEl().querySelectorAll<HTMLButtonElement>('.doc-actions .doc-btn')).some(
        (button) => button.textContent?.includes('Editar'),
      ),
    ).toBe(false);
    expect(hostEl().querySelector('.doc-counter')!.textContent!.trim()).toBe('2/3');
    expect(host.control.getError('maxFiles')).toBeNull();
  });
});
