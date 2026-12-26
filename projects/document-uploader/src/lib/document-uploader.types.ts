/**
 * Per-file metadata exposed by the `metadata` signal and the granular outputs.
 */
export interface DocumentMeta {
  /** Current file stored by the uploader (includes renames). */
  file: File;
  /** File exactly as the user selected, dropped or wrote it (before renames). */
  original: File;
  /** Number of pages once the PDF preview has loaded; `null` until then. */
  pageCount: number | null;
  /** Set when the preview could not be rendered for this file. */
  error?: string;
}

/** Why a file left the list. */
export type DocumentRemovalReason = 'user' | 'evicted' | 'replaced' | 'clear';

/** Payload of the `fileRemoved` output. */
export interface DocumentRemovedEvent extends DocumentMeta {
  reason: DocumentRemovalReason;
}

/** Payload of the `fileRenamed` output. */
export interface DocumentRenamedEvent {
  /** Position of the renamed file in the list. */
  index: number;
  /** File name before the rename. */
  previousName: string;
  /** The new `File` instance (same bytes and MIME type, new name). */
  file: File;
  /** Snapshot of the updated metadata. */
  meta: DocumentMeta;
}

/** Why an incoming file was not added to the list. */
export type DocumentRejectionReason = 'type' | 'size' | 'duplicate' | 'multiple' | 'maxFiles';

/** A file that was ignored while adding files. */
export interface RejectedDocument {
  file: File;
  reason: DocumentRejectionReason;
  /** Human-readable (Spanish) explanation, also shown in the inline alert. */
  message: string;
}

/** Payload of the `viewerReady` output: the PDF preview finished loading. */
export interface DocumentPreviewReadyEvent {
  file: File;
  pageCount: number;
}

/** Payload of the `viewerError` output: the PDF preview could not be rendered. */
export interface DocumentPreviewErrorEvent {
  file: File;
  /** Friendly message shown to the user. */
  message: string;
  /** Original error name reported by pdf.js, when available. */
  name?: string;
  /** Raw error message, useful for logging. */
  details?: string;
}
