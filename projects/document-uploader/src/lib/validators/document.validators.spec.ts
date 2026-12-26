import { FormControl } from '@angular/forms';
import { describe, expect, it } from 'vitest';
import {
  documentAllowedTypes,
  documentMaxFiles,
  documentMaxSize,
  documentRequired,
} from './document.validators';

const pdf = (name: string, size = 10, type = 'application/pdf'): File =>
  new File([new Uint8Array(size)], name, { type });

describe('document validators', () => {
  describe('documentRequired', () => {
    it('flags empty arrays, null and undefined', () => {
      expect(documentRequired(new FormControl<File[]>([]))).toEqual({ required: true });
      expect(documentRequired(new FormControl<File[] | null>(null))).toEqual({ required: true });
    });

    it('passes with at least one file', () => {
      expect(documentRequired(new FormControl([pdf('a.pdf')]))).toBeNull();
    });
  });

  describe('documentMaxFiles', () => {
    const validator = documentMaxFiles(2);

    it('passes at or below the limit', () => {
      expect(validator(new FormControl([pdf('a.pdf'), pdf('b.pdf')]))).toBeNull();
      expect(validator(new FormControl<File[] | null>(null))).toBeNull();
    });

    it('reports max and actual counts', () => {
      expect(validator(new FormControl([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]))).toEqual({
        maxFiles: { max: 2, actual: 3 },
      });
    });
  });

  describe('documentMaxSize', () => {
    const validator = documentMaxSize(100);

    it('passes when every file fits', () => {
      expect(validator(new FormControl([pdf('a.pdf', 100), pdf('b.pdf', 10)]))).toBeNull();
    });

    it('reports the first oversized file', () => {
      expect(validator(new FormControl([pdf('ok.pdf', 10), pdf('grande.pdf', 101)]))).toEqual({
        maxSize: { maxSize: 100, actualSize: 101, fileName: 'grande.pdf' },
      });
    });
  });

  describe('documentAllowedTypes', () => {
    it('accepts a token array', () => {
      const validator = documentAllowedTypes(['application/pdf', '.pdf']);
      expect(validator(new FormControl([pdf('a.pdf')]))).toBeNull();
      expect(
        validator(
          new FormControl([pdf('a.pdf'), new File(['x'], 'foto.png', { type: 'image/png' })]),
        ),
      ).toEqual({
        fileType: {
          allowed: ['application/pdf', '.pdf'],
          actual: 'image/png',
          fileName: 'foto.png',
        },
      });
    });

    it('accepts an accept-style string and wildcards', () => {
      const validator = documentAllowedTypes('image/*');
      expect(
        validator(new FormControl([new File(['x'], 'foto.png', { type: 'image/png' })])),
      ).toBeNull();
      expect(validator(new FormControl([pdf('a.pdf')]))).toEqual({
        fileType: { allowed: ['image/*'], actual: 'application/pdf', fileName: 'a.pdf' },
      });
    });

    it('matches by extension when the MIME type is missing', () => {
      const validator = documentAllowedTypes('application/pdf');
      expect(validator(new FormControl([new File(['x'], 'acta.PDF', { type: '' })]))).toBeNull();
    });
  });
});
