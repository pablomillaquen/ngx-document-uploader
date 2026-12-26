/**
 * Ambient declaration for the lazy worker entry point. It lets the primary
 * entry compile without resolving the secondary entry (which is built
 * separately by ng-packagr) while keeping the dynamic import intact.
 */
declare module 'ngx-document-uploader/pdf-worker' {
  /** Minified source of `pdf.worker.min.mjs` from the matching pdfjs-dist. */
  export const PDF_WORKER_SOURCE: string;
  /** pdfjs-dist version the worker was taken from. */
  export const PDF_WORKER_VERSION: string;
}
