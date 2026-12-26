import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { matchesAccept } from '../file-utils';

/**
 * Requires at least one file.
 *
 * Note: Angular's `Validators.required` does not flag empty arrays, which is
 * why this validator exists (same idea as `photoRequired` in
 * ngx-photo-uploader).
 */
export function documentRequired(control: AbstractControl): ValidationErrors | null {
  const files = control.value as File[] | null | undefined;
  return !Array.isArray(files) || files.length === 0 ? { required: true } : null;
}

/** Limits the maximum number of files in the control. */
export function documentMaxFiles(max: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const files = control.value as File[] | null | undefined;
    if (!Array.isArray(files)) {
      return null;
    }
    return files.length > max ? { maxFiles: { max, actual: files.length } } : null;
  };
}

/** Limits the maximum size (in bytes) of each file. */
export function documentMaxSize(maxSize: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const files = control.value as File[] | null | undefined;
    if (!Array.isArray(files)) {
      return null;
    }
    const oversized = files.find((file) => file.size > maxSize);
    return oversized
      ? { maxSize: { maxSize, actualSize: oversized.size, fileName: oversized.name } }
      : null;
  };
}

/**
 * Restricts the allowed file types. Accepts MIME types, MIME wildcards and
 * extensions, either as an array or as an `accept`-style string:
 *
 * ```ts
 * documentAllowedTypes(['application/pdf']);
 * documentAllowedTypes('application/pdf,.pdf');
 * ```
 */
export function documentAllowedTypes(types: readonly string[] | string): ValidatorFn {
  const raw = Array.isArray(types) ? types : String(types).split(',');
  const allowed = raw
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);

  return (control: AbstractControl): ValidationErrors | null => {
    const files = control.value as File[] | null | undefined;
    if (!Array.isArray(files)) {
      return null;
    }
    const invalid = files.find((file) => !matchesAccept(file, allowed));
    return invalid ? { fileType: { allowed, actual: invalid.type, fileName: invalid.name } } : null;
  };
}
