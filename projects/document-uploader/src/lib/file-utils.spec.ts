import { describe, expect, it } from 'vitest';
import {
  acceptSummary,
  formatFileSize,
  isSameDocument,
  matchesAccept,
  parseAccept,
  parseNewFileName,
  previewKind,
  splitFileName,
  validateNewFileName,
} from './file-utils';

const file = (name: string, type = '', size = 10, lastModified = 1_700_000_000_000): File =>
  new File([new Uint8Array(size)], name, { type, lastModified });

describe('parseAccept', () => {
  it('splits, trims and lowercases tokens', () => {
    expect(parseAccept(' Application/PDF , .PDF , image/* ')).toEqual([
      'application/pdf',
      '.pdf',
      'image/*',
    ]);
  });

  it('returns an empty list for empty input', () => {
    expect(parseAccept('')).toEqual([]);
    expect(parseAccept(undefined as unknown as string)).toEqual([]);
  });
});

describe('matchesAccept', () => {
  it('accepts PDFs by MIME type or extension', () => {
    expect(matchesAccept(file('a.pdf', 'application/pdf'), 'application/pdf,.pdf')).toBe(true);
    expect(matchesAccept(file('A.PDF', 'application/octet-stream'), 'application/pdf,.pdf')).toBe(
      true,
    );
    // Omitted MIME type: the extension decides.
    expect(matchesAccept(file('b.pdf', ''), 'application/pdf')).toBe(true);
    expect(matchesAccept(file('b.pdf', ''), '.pdf')).toBe(true);
  });

  it('rejects non-matching files', () => {
    expect(matchesAccept(file('foto.png', 'image/png'), 'application/pdf,.pdf')).toBe(false);
    expect(matchesAccept(file('notas.txt', 'text/plain'), 'application/pdf')).toBe(false);
  });

  it('supports wildcards and the universal token', () => {
    expect(matchesAccept(file('foto.png', 'image/png'), 'image/*')).toBe(true);
    expect(matchesAccept(file('foto.png', ''), 'image/*')).toBe(false);
    expect(matchesAccept(file('cualquiera.bin', 'application/octet-stream'), '*')).toBe(true);
    expect(matchesAccept(file('cualquiera.bin', 'application/octet-stream'), '')).toBe(true);
  });

  it('accepts token arrays', () => {
    expect(matchesAccept(file('hoja.xlsx'), ['.docx', '.xlsx'])).toBe(true);
    expect(matchesAccept(file('hoja.csv'), ['.docx', '.xlsx'])).toBe(false);
  });
});

describe('acceptSummary', () => {
  it('produces readable labels', () => {
    expect(acceptSummary('application/pdf,.pdf')).toBe('PDF');
    expect(acceptSummary('.pdf,image/*')).toBe('PDF, imágenes');
    expect(acceptSummary('')).toBe('cualquier archivo');
    expect(acceptSummary('*/*')).toBe('cualquier archivo');
    expect(acceptSummary('.docx,.xlsx,.pdf')).toBe('DOCX, XLSX, PDF');
    expect(acceptSummary('.rar')).toBe('RAR');
  });
});

describe('formatFileSize', () => {
  it('formats bytes with Spanish decimal separator', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(-10)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(1536)).toBe('1,5 KB');
    expect(formatFileSize(10 * 1024 * 1024)).toBe('10 MB');
    expect(formatFileSize(2.25 * 1024 * 1024 * 1024)).toBe('2,3 GB');
  });
});

describe('splitFileName', () => {
  it('splits PDF names preserving extension casing', () => {
    expect(splitFileName({ name: 'Informe.PDF', type: 'application/pdf' })).toEqual({
      base: 'Informe',
      extension: '.PDF',
    });
  });

  it('splits generic extensions', () => {
    expect(splitFileName({ name: 'acta.docx', type: '' })).toEqual({
      base: 'acta',
      extension: '.docx',
    });
  });

  it('handles names without extension and dotfiles', () => {
    expect(splitFileName({ name: 'sin-extension', type: '' })).toEqual({
      base: 'sin-extension',
      extension: '',
    });
    expect(splitFileName({ name: '.oculto', type: '' })).toEqual({
      base: '.oculto',
      extension: '',
    });
  });

  it('treats a short trailing segment as extension', () => {
    expect(splitFileName({ name: 'version.2', type: '' })).toEqual({
      base: 'version',
      extension: '.2',
    });
  });
});

describe('previewKind', () => {
  it('detects PDFs by MIME type or extension', () => {
    expect(previewKind({ name: 'x', type: 'application/pdf' })).toBe('pdf');
    expect(previewKind({ name: 'x.PDF', type: '' })).toBe('pdf');
    expect(previewKind({ name: 'x.docx', type: 'application/msword' })).toBe('unsupported');
  });
});

describe('isSameDocument', () => {
  it('is true for the same reference or equal metadata', () => {
    const original = file('a.pdf', 'application/pdf', 20, 1234);
    expect(isSameDocument(original, original)).toBe(true);
    const renamed = file('b.pdf', 'application/pdf', 20, 1234);
    expect(isSameDocument(original, renamed)).toBe(true);
  });

  it('is false when size, type or modification time differ', () => {
    const original = file('a.pdf', 'application/pdf', 20, 1234);
    expect(isSameDocument(original, file('a.pdf', 'application/pdf', 21, 1234))).toBe(false);
    expect(isSameDocument(original, file('a.pdf', 'text/plain', 20, 1234))).toBe(false);
    expect(isSameDocument(original, file('a.pdf', 'application/pdf', 20, 1235))).toBe(false);
  });
});

describe('parseNewFileName', () => {
  it('appends the preserved extension when missing', () => {
    expect(parseNewFileName('informe', '.pdf')).toEqual({
      base: 'informe',
      extension: '.pdf',
      fullName: 'informe.pdf',
    });
  });

  it('does not duplicate the extension (case-insensitive)', () => {
    expect(parseNewFileName('informe.PDF', '.pdf')).toEqual({
      base: 'informe',
      extension: '.pdf',
      fullName: 'informe.pdf',
    });
    expect(parseNewFileName('  acta.pdf  ', '.pdf').fullName).toBe('acta.pdf');
  });

  it('keeps files without extension as typed', () => {
    expect(parseNewFileName('  notas  ', '')).toEqual({
      base: 'notas',
      extension: '',
      fullName: 'notas',
    });
  });

  it('rejects an extension-only name after normalization', () => {
    const parsed = parseNewFileName('.pdf', '.pdf');
    expect(parsed.base).toBe('');
    expect(validateNewFileName(parsed, [])).toBe('El nombre no puede estar vacío.');
  });
});

describe('validateNewFileName', () => {
  it('accepts valid names', () => {
    expect(validateNewFileName(parseNewFileName('contrato-2026', '.pdf'), ['otro.pdf'])).toBeNull();
  });

  it('rejects empty names', () => {
    expect(validateNewFileName(parseNewFileName('   ', '.pdf'), [])).toBe(
      'El nombre no puede estar vacío.',
    );
  });

  it('rejects path separators and control characters', () => {
    expect(validateNewFileName(parseNewFileName('a/b', '.pdf'), [])).toBe(
      'El nombre no puede contener / ni \\.',
    );
    expect(validateNewFileName(parseNewFileName('a\\b', '.pdf'), [])).toBe(
      'El nombre no puede contener / ni \\.',
    );
    expect(validateNewFileName(parseNewFileName('a\u0000b', '.pdf'), [])).toBe(
      'El nombre contiene caracteres no permitidos.',
    );
  });

  it('rejects dot names', () => {
    expect(validateNewFileName(parseNewFileName('.', ''), [])).toBe('El nombre no es válido.');
    expect(validateNewFileName(parseNewFileName('..', ''), [])).toBe('El nombre no es válido.');
  });

  it('rejects names longer than 255 characters', () => {
    expect(validateNewFileName(parseNewFileName('a'.repeat(251), '.pdf'), [])).toBeNull();
    expect(validateNewFileName(parseNewFileName('a'.repeat(252), '.pdf'), [])).toBe(
      'El nombre es demasiado largo (máximo 255 caracteres).',
    );
  });

  it('rejects duplicates case-insensitively', () => {
    expect(validateNewFileName(parseNewFileName('Contrato', '.pdf'), ['contrato.PDF'])).toBe(
      'Ya existe otro archivo con ese nombre.',
    );
  });
});
