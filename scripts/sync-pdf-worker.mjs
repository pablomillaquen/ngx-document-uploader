#!/usr/bin/env node
/**
 * Regenerates `projects/document-uploader/pdf-worker/src/pdf-worker-source.ts`
 * from the installed `pdfjs-dist` package. That secondary entry point
 * (`ngx-document-uploader/pdf-worker`) is loaded lazily by the viewer the first
 * time a PDF is opened, keeping the main bundle small and needing no asset or
 * bundler configuration from consumers.
 *
 * Usage:
 *   node scripts/sync-pdf-worker.mjs           # regenerate
 *   node scripts/sync-pdf-worker.mjs --check   # fail if out of date
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pdfjsRoot = resolve(workspaceRoot, 'node_modules/pdfjs-dist');
const target = resolve(
  workspaceRoot,
  'projects/document-uploader/pdf-worker/src/pdf-worker-source.ts',
);

if (!existsSync(pdfjsRoot)) {
  console.error('pdfjs-dist is not installed. Run `npm install` first.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(resolve(pdfjsRoot, 'package.json'), 'utf8'));
const workerPath = resolve(pdfjsRoot, 'build/pdf.worker.min.mjs');
const source = readFileSync(workerPath, 'utf8');
const checksum = createHash('sha256').update(source).digest('hex').slice(0, 16);

const output = `/**
 * AUTO-GENERATED FILE — DO NOT EDIT.
 * Run \`npm run sync:worker\` after upgrading pdfjs-dist.
 *
 * pdfjs-dist ${pkg.version} · build/pdf.worker.min.mjs · sha256:${checksum}
 */
export const PDF_WORKER_VERSION: string = ${JSON.stringify(pkg.version)};
export const PDF_WORKER_SOURCE: string = ${JSON.stringify(source)};
`;

if (process.argv.includes('--check')) {
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (current !== output) {
    console.error(
      'pdf-worker-source.ts is out of date. Run `npm run sync:worker` and commit the result.',
    );
    process.exit(1);
  }
  console.log(`pdf-worker-source.ts is in sync with pdfjs-dist ${pkg.version} (${checksum}).`);
} else {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, output);
  console.log(
    `Wrote pdf-worker-source.ts from pdfjs-dist ${pkg.version} (${(source.length / 1024).toFixed(0)} kB, sha256:${checksum}).`,
  );
}
