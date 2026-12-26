/**
 * Secondary entry point `ngx-document-uploader/pdf-worker`.
 *
 * Exists only to keep the (large) pdf.js worker source out of the main
 * bundle. The uploader loads it lazily with a dynamic import the first time a
 * PDF is previewed. Do not import this entry from application code.
 */
export { PDF_WORKER_SOURCE, PDF_WORKER_VERSION } from './pdf-worker-source';
