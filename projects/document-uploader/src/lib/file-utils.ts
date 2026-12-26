/**
 * Pure file helpers shared by the uploader, the PDF viewer and the validators.
 * No Angular or DOM dependencies so they are trivial to unit test.
 */

export type PreviewKind = 'pdf' | 'unsupported';

const MIME_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  'application/pdf': ['.pdf'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.ms-powerpoint': ['.ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
};

const LABELS: Readonly<Record<string, string>> = {
  'application/pdf': 'PDF',
  '.pdf': 'PDF',
  'application/msword': 'DOC',
  '.doc': 'DOC',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  '.docx': 'DOCX',
  'application/vnd.ms-excel': 'XLS',
  '.xls': 'XLS',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  '.xlsx': 'XLSX',
  'image/*': 'imágenes',
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
};

/** Splits and normalizes the `accept` attribute (`"application/pdf,.pdf"`). */
export function parseAccept(accept: string): string[] {
  return (accept ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
}

function hasExtension(fileName: string, extension: string): boolean {
  const lowerName = fileName.toLowerCase();
  return lowerName.endsWith(extension.toLowerCase());
}

/**
 * Checks whether a file matches an `accept` string.
 *
 * Supports MIME types (`application/pdf`), MIME wildcards (`image/*`),
 * extensions (`.pdf`) and `*`. Extension matching is deliberately forgiving:
 * browsers often report an empty or generic MIME type for local files, so a
 * known MIME token also matches its usual extension(s).
 */
export function matchesAccept(
  file: Pick<File, 'name' | 'type'>,
  accept: string | readonly string[],
): boolean {
  const tokens = (Array.isArray(accept) ? accept : parseAccept(accept as string))
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);

  if (tokens.length === 0 || tokens.includes('*') || tokens.includes('*/*')) {
    return true;
  }

  const mime = (file.type || '').toLowerCase();
  const fileName = file.name || '';

  return tokens.some((token) => {
    if (token.startsWith('.')) {
      return hasExtension(fileName, token);
    }
    if (token.endsWith('/*')) {
      return mime.startsWith(token.slice(0, -1));
    }
    if (mime === token) {
      return true;
    }
    const extensions = MIME_EXTENSIONS[token];
    return !!extensions && extensions.some((extension) => hasExtension(fileName, extension));
  });
}

/** Short label for the accepted formats, used in hints and error messages. */
export function acceptSummary(accept: string): string {
  const tokens = parseAccept(accept);
  if (tokens.length === 0 || tokens.includes('*') || tokens.includes('*/*')) {
    return 'cualquier archivo';
  }
  const labels: string[] = [];
  for (const token of tokens) {
    const label = LABELS[token] ?? token.replace(/^\./, '').toUpperCase();
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels.join(', ');
}

/** Formats a byte count using Spanish decimal notation: `1,5 MB`. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  const rounded = exponent === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded).replace('.', ',')} ${units[exponent]}`;
}

/** Splits a file name into its base name and extension (`.pdf`, `.docx`, …). */
export function splitFileName(file: Pick<File, 'name' | 'type'>): {
  base: string;
  extension: string;
} {
  const name = file.name || '';
  if (/\.pdf$/i.test(name)) {
    return { base: name.slice(0, -4), extension: name.slice(-4) };
  }
  const lastDot = name.lastIndexOf('.');
  if (lastDot > 0) {
    const extension = name.slice(lastDot);
    if (/^\.[A-Za-z0-9]{1,10}$/.test(extension)) {
      return { base: name.slice(0, lastDot), extension };
    }
  }
  return { base: name, extension: '' };
}

/** Which preview the uploader can render for this file. */
export function previewKind(file: Pick<File, 'name' | 'type'>): PreviewKind {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
    return 'pdf';
  }
  return 'unsupported';
}

/**
 * Two `File` instances represent the same document when they are identical or
 * share size, MIME type and modification time. The uploader uses this after a
 * rename (which creates a new `File` with the same bytes) so the viewer keeps
 * the current page and zoom instead of reloading.
 */
export function isSameDocument(a: File, b: File): boolean {
  return a === b || (a.size === b.size && a.lastModified === b.lastModified && a.type === b.type);
}

/** Parts of a rename request after normalization. */
export interface ParsedNewFileName {
  /** Base name without the preserved extension. */
  base: string;
  /** Preserved extension (may be empty for files without extension). */
  extension: string;
  /** Final full file name (`base + extension`). */
  fullName: string;
}

/**
 * Normalizes a rename input. Callers may pass either `"informe"` or
 * `"informe.pdf"`: a trailing copy of the preserved extension is stripped and
 * appended exactly once, so the extension can never be lost or duplicated.
 */
export function parseNewFileName(rawName: string, extension: string): ParsedNewFileName {
  const trimmed = (rawName ?? '').trim();
  let base = trimmed;
  if (extension && trimmed.toLowerCase().endsWith(extension.toLowerCase())) {
    base = trimmed.slice(0, -extension.length).trimEnd();
  }
  return { base, extension, fullName: `${base}${extension}` };
}

/** Maximum length accepted for a document name. */
export const MAX_FILE_NAME_LENGTH = 255;

/**
 * Validates a normalized rename request. Returns a Spanish error message, or
 * `null` when the name is valid. Comparison with existing names is
 * case-insensitive.
 */
export function validateNewFileName(
  parsed: ParsedNewFileName,
  existingNames: readonly string[],
): string | null {
  const { base, fullName } = parsed;
  if (!base) {
    return 'El nombre no puede estar vacío.';
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(base)) {
    return 'El nombre contiene caracteres no permitidos.';
  }
  if (/[\\/]/.test(base)) {
    return 'El nombre no puede contener / ni \\.';
  }
  if (base === '.' || base === '..' || fullName === '.' || fullName === '..') {
    return 'El nombre no es válido.';
  }
  if (fullName.length > MAX_FILE_NAME_LENGTH) {
    return `El nombre es demasiado largo (máximo ${MAX_FILE_NAME_LENGTH} caracteres).`;
  }
  const lowerFullName = fullName.toLowerCase();
  if (existingNames.some((name) => name.toLowerCase() === lowerFullName)) {
    return 'Ya existe otro archivo con ese nombre.';
  }
  return null;
}
