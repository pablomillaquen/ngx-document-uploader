import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  forwardRef,
  inject,
  input,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR, NgControl } from '@angular/forms';
import {
  DocumentMeta,
  DocumentPreviewErrorEvent,
  DocumentPreviewReadyEvent,
  DocumentRejectionReason,
  DocumentRemovedEvent,
  DocumentRenamedEvent,
  RejectedDocument,
} from './document-uploader.types';
import {
  acceptSummary,
  formatFileSize,
  isSameDocument,
  matchesAccept,
  parseNewFileName,
  previewKind,
  splitFileName,
  validateNewFileName,
} from './file-utils';
import {
  PdfViewerComponent,
  PdfViewerErrorEvent,
  PdfViewerLoadedEvent,
} from './pdf/pdf-viewer.component';

/** Internal list entry: public metadata plus a stable identity for the viewer. */
interface UploaderEntry extends DocumentMeta {
  /** Stable per-entry identity; survives renames, changes when files are added. */
  readonly key: number;
}

@Component({
  selector: 'document-uploader',
  standalone: true,
  imports: [PdfViewerComponent],
  templateUrl: './document-uploader.component.html',
  styleUrl: './document-uploader.component.scss',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => DocumentUploaderComponent),
      multi: true,
    },
  ],
})
export class DocumentUploaderComponent implements ControlValueAccessor, OnInit {
  // ---------- Inputs ----------

  /** Allow selecting more than one file. When `false`, a new file replaces the current one. */
  readonly multiple = input(true);
  /** Value passed to the native file input. Defaults to PDF files. */
  readonly accept = input('application/pdf,.pdf');
  /**
   * Maximum number of files. When reached, adding new files evicts the oldest
   * ones (the newest always fit). Shows a "N/M" counter.
   */
  readonly maxFiles = input<number | undefined>(undefined);
  /** Maximum size per file in bytes. Larger files are rejected when adding. */
  readonly maxFileSize = input<number | undefined>(undefined);
  /** Height of the viewer area when files are present (CSS length). */
  readonly height = input('520px');
  /** Text shown in the empty drop zone. */
  readonly placeholder = input('Arrastra y suelta tus archivos PDF aquí');
  /** Show the "Editar" (rename) action for the active file. */
  readonly enableRename = input(true);
  /**
   * Optional URL for pdf.js `pdf.worker.min.mjs`. By default the worker
   * embedded in this library is used through a Blob URL.
   */
  readonly pdfWorkerSrc = input<string | undefined>(undefined);

  // ---------- Outputs ----------

  /** Emitted after a batch of files is accepted. */
  readonly fileAdded = output<DocumentMeta[]>();
  /** Emitted whenever a file leaves the list (button, `clearFiles()` or `maxFiles`). */
  readonly fileRemoved = output<DocumentRemovedEvent>();
  /** Emitted after a file is renamed. */
  readonly fileRenamed = output<DocumentRenamedEvent>();
  /** Emitted with the files ignored while adding (wrong type, too big, duplicate…). */
  readonly filesRejected = output<RejectedDocument[]>();
  /** Emitted whenever the active (previewed) file changes. */
  readonly activeFileChange = output<DocumentMeta | null>();
  /** Emitted when the active PDF finished loading in the viewer. */
  readonly viewerReady = output<DocumentPreviewReadyEvent>();
  /** Emitted when the viewer could not render the active PDF. */
  readonly viewerError = output<DocumentPreviewErrorEvent>();

  // ---------- Injected services ----------

  private ngControl: NgControl | null = null;
  private readonly injector = inject(Injector);

  // ---------- View children ----------

  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private readonly emptyUploadBtn = viewChild<ElementRef<HTMLButtonElement>>('emptyUploadBtn');
  private readonly renameDialog = viewChild<ElementRef<HTMLDialogElement>>('renameDialog');
  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>('renameInput');
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabBtn');

  // ---------- State ----------

  private readonly entries = signal<UploaderEntry[]>([]);
  private readonly activeIndexState = signal(0);
  private nextEntryKey = 0;

  /** Whether the control is disabled (Reactive Forms). */
  readonly disabled = signal(false);
  /** `true` while files are dragged over the component. */
  readonly isDragging = signal(false);
  /** Screen-reader live-region text. */
  readonly announcement = signal('');
  /** Visible rejection messages for the last add attempt. */
  readonly issues = signal<readonly string[]>([]);
  /** Heading of the rejection alert. */
  readonly issueTitle = signal('');
  /** Validation error shown inside the rename dialog. */
  readonly renameError = signal<string | null>(null);

  // ---------- Public computed state ----------

  /** Current value of the control, as `File[]`. */
  readonly files = computed<readonly File[]>(() => this.entries().map((entry) => entry.file));
  /** Immutable snapshot of the metadata for every file, aligned with `files`. */
  readonly metadata = computed<readonly DocumentMeta[]>(() =>
    Object.freeze(this.entries().map((entry) => Object.freeze(this.toMeta(entry)))),
  );
  /** Zero-based index of the file shown in the viewer. */
  readonly activeIndex = this.activeIndexState.asReadonly();
  /** File currently shown in the viewer, if any. */
  readonly activeFile = computed<File | null>(() => this.activeEntry()?.file ?? null);
  /** Metadata of the active file, if any. */
  readonly activeMeta = computed<DocumentMeta | null>(() => {
    const entry = this.activeEntry();
    return entry ? this.toMeta(entry) : null;
  });
  /** Stable identity of the active document, passed to the PDF viewer. */
  protected readonly activeSourceKey = computed<number | null>(
    () => this.activeEntry()?.key ?? null,
  );
  /** Preview available for the active file (`pdf` or `unsupported`). */
  readonly activePreviewKind = computed(() => {
    const file = this.activeFile();
    return file ? previewKind(file) : 'none';
  });
  /** Extension preserved while renaming the active file (e.g. `.pdf`). */
  readonly activeExtension = computed(() => {
    const file = this.activeFile();
    return file ? splitFileName(file).extension : '';
  });
  /** Number of files currently loaded. */
  readonly count = computed(() => this.entries().length);
  /** Effective maximum number of files (1 when `multiple` is false). */
  readonly capacity = computed<number | undefined>(() => {
    if (!this.multiple()) {
      return 1;
    }
    const max = this.maxFiles();
    if (max === undefined || max === null) {
      return undefined;
    }
    const normalized = Math.floor(max);
    return Number.isFinite(normalized) && normalized >= 1 ? normalized : undefined;
  });
  /** Maximum shown in the "N/M" counter (only when `multiple` and `maxFiles` are set). */
  readonly counterMax = computed<number | undefined>(() =>
    this.multiple() ? this.capacity() : undefined,
  );
  /** `true` when the list reached the maximum number of files. */
  readonly atLimit = computed(() => {
    const max = this.capacity();
    return max !== undefined && this.entries().length >= max;
  });
  /** Human-readable list of accepted formats (for hints and messages). */
  readonly acceptedFormats = computed(() => acceptSummary(this.accept()));
  /** Maximum file size formatted for display, or `null`. */
  readonly maxFileSizeLabel = computed<string | null>(() => {
    const max = this.maxFileSize();
    return typeof max === 'number' && Number.isFinite(max) && max >= 0 ? formatFileSize(max) : null;
  });
  /** Label of the primary button in the empty state. */
  readonly emptyActionLabel = computed(() =>
    this.multiple() ? 'Subir archivos' : 'Subir archivo',
  );
  /** Label of the add-more button when files are present. */
  readonly addMoreLabel = computed(() => (this.multiple() ? 'Subir más' : 'Subir otro'));
  /** At most four rejection messages are rendered; the rest are summarised. */
  readonly visibleIssues = computed(() => this.issues().slice(0, 4));
  /** Number of rejection messages hidden after the first four. */
  readonly hiddenIssuesCount = computed(() => Math.max(0, this.issues().length - 4));

  // ---------- Accessibility ids ----------

  private static nextId = 0;
  private readonly uid = ++DocumentUploaderComponent.nextId;

  protected readonly hintId = `doc-uploader-hint-${this.uid}`;
  protected readonly liveId = `doc-uploader-live-${this.uid}`;
  protected readonly panelId = `doc-uploader-panel-${this.uid}`;
  protected readonly dialogTitleId = `doc-uploader-rename-title-${this.uid}`;
  protected readonly dialogInputId = `doc-uploader-rename-input-${this.uid}`;
  protected readonly dialogHintId = `doc-uploader-rename-hint-${this.uid}`;
  protected readonly dialogErrorId = `doc-uploader-rename-error-${this.uid}`;

  // ---------- Private state ----------

  private readonly destroyedRef = inject(DestroyRef);
  private onChangeFn: (value: File[]) => void = () => {};
  private onTouchedFn: () => void = () => {};
  private destroyed = false;
  private dragDepth = 0;

  constructor() {
    this.destroyedRef.onDestroy(() => {
      this.destroyed = true;
    });
  }

  ngOnInit(): void {
    // Resolve NgControl lazily instead of injecting it in the constructor:
    // the component is the NG_VALUE_ACCESSOR, while FormControlName (which
    // provides NgControl) injects NG_VALUE_ACCESSOR. Constructor injection
    // forms a cycle that Angular 21 rejects with NG0200.
    this.ngControl = this.injector.get(NgControl, null, { self: true, optional: true });
    if (this.ngControl) {
      this.ngControl.valueAccessor = this;
    }
  }

  // ---------- ControlValueAccessor ----------

  registerOnChange(fn: (value: File[]) => void): void {
    this.onChangeFn = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouchedFn = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
    if (isDisabled) {
      this.isDragging.set(false);
      this.dragDepth = 0;
      this.closeRenameDialog();
    }
  }

  writeValue(value: File[] | null | undefined): void {
    const files = Array.isArray(value) ? [...value] : [];
    const previousEntries = this.entries();
    const previousActive = this.activeFile();
    const entries: UploaderEntry[] = files.map((file) => {
      const existing = previousEntries.find(
        (entry) => entry.file === file || entry.original === file,
      );
      return existing
        ? { ...existing, file }
        : { key: ++this.nextEntryKey, file, original: file, pageCount: null };
    });
    this.entries.set(entries);
    this.activeIndexState.set(Math.min(this.activeIndexState(), Math.max(entries.length - 1, 0)));
    this.issues.set([]);
    this.issueTitle.set('');
    this.isDragging.set(false);
    this.dragDepth = 0;
    if (this.activeFile() !== previousActive) {
      const active = this.activeEntry();
      this.activeFileChange.emit(active ? this.toMeta(active) : null);
    }
  }

  // ---------- Template helpers ----------

  /** Whether the invalid style should be shown (Reactive Forms). */
  get showInvalid(): boolean {
    return !!(this.ngControl && this.ngControl.invalid && this.ngControl.touched);
  }

  protected readonly formatSize = formatFileSize;

  protected tabId(index: number): string {
    return `doc-uploader-tab-${this.uid}-${index}`;
  }

  protected tabIndex(index: number): number {
    return index === this.activeIndexState() ? 0 : -1;
  }

  // ---------- Empty-state / add files ----------

  /** Opens the native file picker. */
  openFilePicker(): void {
    if (this.disabled()) {
      return;
    }
    const input = this.fileInput()?.nativeElement;
    if (!input) {
      return;
    }
    // Reset so selecting the same file again still fires `change`.
    input.value = '';
    input.click();
  }

  protected onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';
    if (files.length > 0) {
      this.addFiles(files);
    }
  }

  /**
   * Adds files programmatically, applying the same filters as the picker:
   * `accept`, `maxFileSize`, duplicates, `multiple` and `maxFiles`.
   */
  addFiles(input: FileList | readonly File[] | null | undefined): void {
    if (this.disabled()) {
      return;
    }
    const incoming = input ? Array.from(input) : [];
    if (incoming.length === 0) {
      return;
    }

    const accept = this.accept();
    const formats = acceptSummary(accept);
    const maxSize = this.maxFileSize();
    const hasSizeLimit = typeof maxSize === 'number' && Number.isFinite(maxSize) && maxSize >= 0;
    const multiple = this.multiple();
    const currentEntries = this.entries();
    const currentFiles = currentEntries.map((entry) => entry.file);
    const maxAllowed = multiple ? this.capacity() : 1;

    const rejections: RejectedDocument[] = [];
    const reject = (file: File, reason: DocumentRejectionReason, message: string): void => {
      rejections.push({ file, reason, message });
    };

    let candidates: File[] = [];
    let singleTaken = false;
    for (const file of incoming) {
      if (!matchesAccept(file, accept)) {
        reject(file, 'type', `«${file.name}» no tiene un formato admitido (${formats}).`);
        continue;
      }
      if (hasSizeLimit && file.size > (maxSize as number)) {
        reject(
          file,
          'size',
          `«${file.name}» supera el tamaño máximo permitido (${formatFileSize(maxSize as number)}).`,
        );
        continue;
      }
      const duplicate =
        currentFiles.some((existing) => this.isDuplicate(existing, file)) ||
        candidates.some((existing) => this.isDuplicate(existing, file));
      if (duplicate) {
        reject(file, 'duplicate', `«${file.name}» ya está en la lista.`);
        continue;
      }
      if (!multiple && singleTaken) {
        reject(
          file,
          'multiple',
          'Solo se permite un archivo. Los archivos adicionales se ignoraron.',
        );
        continue;
      }
      candidates.push(file);
      if (!multiple) {
        singleTaken = true;
      }
    }

    if (maxAllowed !== undefined && candidates.length > maxAllowed) {
      candidates.slice(maxAllowed).forEach((file) => {
        reject(
          file,
          'maxFiles',
          `Se alcanzó el límite de ${maxAllowed} ${maxAllowed === 1 ? 'archivo' : 'archivos'}; «${file.name}» no se añadió.`,
        );
      });
      candidates = candidates.slice(0, maxAllowed);
    }

    const removed: DocumentRemovedEvent[] = [];
    let nextEntries: UploaderEntry[] = currentEntries.slice();
    let addedEntries: UploaderEntry[] = [];

    if (candidates.length > 0) {
      if (!multiple) {
        removed.push(
          ...nextEntries.map((entry) => ({ ...this.toMeta(entry), reason: 'replaced' as const })),
        );
        nextEntries = [];
      } else if (maxAllowed !== undefined) {
        const excess = nextEntries.length + candidates.length - maxAllowed;
        if (excess > 0) {
          const evicted = nextEntries.splice(0, excess);
          removed.push(
            ...evicted.map((entry) => ({ ...this.toMeta(entry), reason: 'evicted' as const })),
          );
        }
      }

      addedEntries = candidates.map((file) => ({
        key: ++this.nextEntryKey,
        file,
        original: file,
        pageCount: null,
      }));
      const firstNewIndex = nextEntries.length;
      nextEntries = [...nextEntries, ...addedEntries];

      this.entries.set(nextEntries);
      this.activeIndexState.set(firstNewIndex);
      this.issues.set(rejections.map((rejection) => rejection.message));
      this.issueTitle.set('Algunos archivos no se añadieron');
      this.commitChange();

      removed.forEach((event) => this.fileRemoved.emit(event));
      if (rejections.length > 0) {
        this.filesRejected.emit(rejections);
      }
      this.fileAdded.emit(addedEntries.map((entry) => this.toMeta(entry)));
      const active = this.activeEntry();
      this.activeFileChange.emit(active ? this.toMeta(active) : null);

      const evictedCount = removed.filter((event) => event.reason === 'evicted').length;
      let message = !multiple
        ? 'Archivo reemplazado.'
        : addedEntries.length === 1
          ? 'Archivo añadido.'
          : `Se añadieron ${addedEntries.length} archivos.`;
      if (evictedCount > 0) {
        message +=
          evictedCount === 1
            ? ` 1 archivo antiguo eliminado por el límite de ${maxAllowed}.`
            : ` ${evictedCount} archivos antiguos eliminados por el límite de ${maxAllowed}.`;
      }
      if (rejections.length > 0) {
        message +=
          rejections.length === 1
            ? ' 1 archivo ignorado.'
            : ` ${rejections.length} archivos ignorados.`;
      }
      message += ` Total: ${nextEntries.length} ${nextEntries.length === 1 ? 'archivo' : 'archivos'}.`;
      this.announce(message);
    } else {
      this.issues.set(rejections.map((rejection) => rejection.message));
      this.issueTitle.set(
        rejections.length === 1
          ? 'No se pudo añadir el archivo'
          : 'No se pudieron añadir los archivos',
      );
      if (rejections.length > 0) {
        this.filesRejected.emit(rejections);
        this.announce(
          rejections.length === 1
            ? 'No se añadió el archivo. Revisa el aviso.'
            : `No se añadieron ${rejections.length} archivos. Revisa el aviso.`,
        );
      }
      this.onTouchedFn();
    }
  }

  // ---------- Drag & drop ----------

  protected onDragEnter(event: DragEvent): void {
    if (!this.isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    if (this.disabled()) {
      return;
    }
    this.dragDepth++;
    this.isDragging.set(true);
  }

  protected onDragOver(event: DragEvent): void {
    if (!this.isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = this.disabled() ? 'none' : 'copy';
    }
  }

  protected onDragLeave(event: DragEvent): void {
    if (!this.isDragging()) {
      return;
    }
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.isDragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    if (!this.isFileDrag(event) && !event.dataTransfer?.files?.length) {
      return;
    }
    event.preventDefault();
    this.dragDepth = 0;
    this.isDragging.set(false);
    if (this.disabled()) {
      return;
    }
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length > 0) {
      this.addFiles(files);
    }
  }

  private isFileDrag(event: DragEvent): boolean {
    const dataTransfer = event.dataTransfer;
    if (!dataTransfer) {
      return false;
    }
    return Array.from(dataTransfer.types ?? []).includes('Files');
  }

  // ---------- Active file / tabs ----------

  /** Selects the file at `index` as the one shown in the viewer. */
  selectFile(index: number): void {
    const entries = this.entries();
    if (index < 0 || index >= entries.length || index === this.activeIndexState()) {
      return;
    }
    this.activeIndexState.set(index);
    this.activeFileChange.emit(this.toMeta(entries[index]));
  }

  protected onTabKeydown(event: KeyboardEvent, index: number): void {
    const total = this.entries().length;
    if (total < 2) {
      return;
    }
    let target: number;
    switch (event.key) {
      case 'ArrowRight':
        target = (index + 1) % total;
        break;
      case 'ArrowLeft':
        target = (index - 1 + total) % total;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = total - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (this.disabled()) {
      return;
    }
    this.selectFile(target);
    this.tabButtons()[target]?.nativeElement.focus();
  }

  // ---------- Deletion ----------

  /** Removes the active file. */
  removeActive(): void {
    this.removeFile(this.activeIndexState());
  }

  /** Removes the file at `index` (user action). */
  removeFile(index: number): void {
    if (this.disabled()) {
      return;
    }
    const entries = this.entries();
    if (index < 0 || index >= entries.length) {
      return;
    }
    const removed = entries[index];
    const remaining = entries.filter((_, i) => i !== index);
    const previousActive = this.activeIndexState();
    let nextActive = previousActive;
    if (index < previousActive) {
      nextActive = previousActive - 1;
    } else if (index === previousActive) {
      nextActive = Math.min(index, remaining.length - 1);
    }
    nextActive = remaining.length ? Math.min(Math.max(nextActive, 0), remaining.length - 1) : 0;

    this.entries.set(remaining);
    this.activeIndexState.set(nextActive);
    this.issues.set([]);
    this.issueTitle.set('');
    this.commitChange();
    this.fileRemoved.emit({ ...this.toMeta(removed), reason: 'user' });

    if (index === previousActive) {
      const active = this.activeEntry();
      this.activeFileChange.emit(active ? this.toMeta(active) : null);
    }

    this.announce(
      remaining.length === 0
        ? `«${removed.file.name}» eliminado. No quedan archivos.`
        : `«${removed.file.name}» eliminado. Quedan ${remaining.length} ${remaining.length === 1 ? 'archivo' : 'archivos'}.`,
    );

    if (remaining.length === 0) {
      // The clicked "Eliminar" button disappeared: move focus to the upload button.
      afterNextRender(
        () => {
          if (!this.destroyed && !this.disabled()) {
            this.emptyUploadBtn()?.nativeElement.focus();
          }
        },
        { injector: this.injector },
      );
    }
  }

  /** Removes every file (`clearFiles`). */
  clearFiles(): void {
    if (this.disabled()) {
      return;
    }
    const entries = this.entries();
    if (entries.length === 0) {
      return;
    }
    this.entries.set([]);
    this.activeIndexState.set(0);
    this.issues.set([]);
    this.issueTitle.set('');
    this.commitChange();
    entries.forEach((entry) => {
      this.fileRemoved.emit({ ...this.toMeta(entry), reason: 'clear' });
    });
    this.activeFileChange.emit(null);
    this.announce(
      entries.length === 1
        ? 'Archivo eliminado. No quedan archivos.'
        : `${entries.length} archivos eliminados. No quedan archivos.`,
    );
  }

  // ---------- Rename ----------

  /** Opens the rename dialog for the active file. */
  openRenameDialog(): void {
    if (this.disabled() || !this.enableRename()) {
      return;
    }
    const active = this.activeEntry();
    const dialog = this.renameDialog()?.nativeElement;
    const input = this.renameInput()?.nativeElement;
    if (!active || !dialog) {
      return;
    }
    this.renameError.set(null);
    if (input) {
      input.value = splitFileName(active.file).base;
    }
    try {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
    } catch {
      dialog.setAttribute('open', '');
    }
    input?.focus();
    input?.select();
  }

  /** Closes the rename dialog (Cancel button). */
  closeRenameDialog(): void {
    const dialog = this.renameDialog()?.nativeElement;
    if (!dialog) {
      return;
    }
    if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    // Also clear here: the native `close` event handles Esc/back gestures,
    // while programmatic close should reset the error even if the event is
    // not dispatched synchronously.
    this.onRenameDialogClose();
  }

  protected onRenameDialogClose(): void {
    this.renameError.set(null);
  }

  protected onRenameInput(): void {
    if (this.renameError() !== null) {
      this.renameError.set(null);
    }
  }

  protected onRenameSubmit(event: Event): void {
    event.preventDefault();
    const input = this.renameInput()?.nativeElement;
    if (!input) {
      return;
    }
    if (this.commitRename(this.activeIndexState(), input.value, true)) {
      this.closeRenameDialog();
    }
  }

  /**
   * Renames the file at `index`. `newName` may include or omit the extension:
   * the original extension is always preserved (and never duplicated).
   * Returns `false` when the index is invalid, the control is disabled or the
   * name fails validation (empty, forbidden characters, duplicate…).
   */
  renameFile(index: number, newName: string): boolean {
    if (this.disabled()) {
      return false;
    }
    return this.commitRename(index, newName, false);
  }

  private commitRename(index: number, rawName: string, fromDialog: boolean): boolean {
    const entries = this.entries();
    const entry = entries[index];
    if (!entry) {
      return false;
    }
    const { extension } = splitFileName(entry.file);
    const parsed = parseNewFileName(rawName, extension);
    const otherNames = entries
      .filter((_, position) => position !== index)
      .map((item) => item.file.name);
    const error = validateNewFileName(parsed, otherNames);
    if (error) {
      if (fromDialog) {
        this.renameError.set(error);
      }
      return false;
    }
    if (parsed.fullName === entry.file.name) {
      return true;
    }

    const renamed = new File([entry.file], parsed.fullName, {
      type: entry.file.type,
      lastModified: entry.file.lastModified,
    });
    const updated: UploaderEntry = { ...entry, file: renamed };
    const nextEntries = entries.map((item, position) => (position === index ? updated : item));
    this.entries.set(nextEntries);
    this.issues.set([]);
    this.issueTitle.set('');
    this.commitChange();

    const meta = this.toMeta(updated);
    this.fileRenamed.emit({
      index,
      previousName: entry.file.name,
      file: renamed,
      meta,
    });
    if (index === this.activeIndexState()) {
      this.activeFileChange.emit(meta);
    }
    this.announce(`Archivo renombrado a «${renamed.name}».`);
    return true;
  }

  // ---------- Viewer callbacks ----------

  protected onViewerLoaded(event: PdfViewerLoadedEvent): void {
    const index = this.indexOfFile(event.file);
    if (index < 0) {
      return;
    }
    const entry = this.entries()[index];
    if (entry.pageCount === event.pageCount && entry.error === undefined) {
      return;
    }
    const updated: UploaderEntry = { ...entry, pageCount: event.pageCount, error: undefined };
    this.replaceEntry(index, updated);
    this.viewerReady.emit({ file: updated.file, pageCount: event.pageCount });
  }

  protected onViewerError(event: PdfViewerErrorEvent): void {
    const index = this.indexOfFile(event.file);
    if (index < 0) {
      return;
    }
    const entry = this.entries()[index];
    const updated: UploaderEntry = { ...entry, error: event.message };
    this.replaceEntry(index, updated);
    this.viewerError.emit({
      file: updated.file,
      message: event.message,
      name: event.name,
      details: event.details,
    });
  }

  // ---------- Internals ----------

  private activeEntry(): UploaderEntry | null {
    return this.entries()[this.activeIndexState()] ?? null;
  }

  private indexOfFile(file: File): number {
    const entries = this.entries();
    const exact = entries.findIndex((entry) => entry.file === file);
    if (exact >= 0) {
      return exact;
    }
    // Renaming creates a new File with the same bytes; the viewer may still
    // report the previous reference for an in-flight load.
    return entries.findIndex(
      (entry) => entry.file.name === file.name && isSameDocument(entry.file, file),
    );
  }

  private replaceEntry(index: number, entry: UploaderEntry): void {
    this.entries.set(this.entries().map((item, position) => (position === index ? entry : item)));
  }

  /**
   * Two files are considered the same upload when they share name
   * (case-insensitive) and size. `lastModified` is intentionally ignored:
   * some platforms/browsers hand out a fresh timestamp on every selection,
   * which would let the same document be added twice.
   */
  private isDuplicate(existing: File, incoming: File): boolean {
    return (
      existing.name.toLowerCase() === incoming.name.toLowerCase() && existing.size === incoming.size
    );
  }

  /** Public snapshot of an entry: copies the object and never leaks the internal key. */
  private toMeta(entry: DocumentMeta): DocumentMeta {
    const meta: DocumentMeta = {
      file: entry.file,
      original: entry.original,
      pageCount: entry.pageCount,
    };
    if (entry.error !== undefined) {
      meta.error = entry.error;
    }
    return meta;
  }

  private commitChange(): void {
    this.onChangeFn(this.entries().map((entry) => entry.file));
    this.onTouchedFn();
  }

  private announce(text: string): void {
    if (this.announcement() !== text) {
      this.announcement.set(text);
      return;
    }
    // Re-announce repeated messages by clearing the live region briefly.
    this.announcement.set('');
    setTimeout(() => {
      if (!this.destroyed) {
        this.announcement.set(text);
      }
    }, 0);
  }
}
