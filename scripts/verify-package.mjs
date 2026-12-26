#!/usr/bin/env node
/**
 * Release gate for the npm package (`ngx-document-uploader`).
 *
 * Run it after `npm run build:lib` (the `release:check`, `release:publish`
 * and the publish GitHub workflow do that for you):
 *
 *   node scripts/verify-package.mjs
 *   node scripts/verify-package.mjs --tag v0.1.0   # also check the git tag
 *
 * It validates the built manifest and tarball contents, guards against
 * publishing the wrong files, and prints a size summary.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(workspaceRoot, 'projects/document-uploader');
const distDir = resolve(workspaceRoot, 'dist/document-uploader');

const EXPECTED_NAME = 'ngx-document-uploader';
const EXPECTED_REPO = 'github.com/pablomillaquen/ngx-document-uploader';

const errors = [];
const passed = [];
const check = (condition, message) => {
  if (condition) {
    passed.push(message);
  } else {
    errors.push(message);
  }
};

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

if (!existsSync(join(distDir, 'package.json'))) {
  console.error(
    `✖ ${relative(workspaceRoot, distDir)} is missing. Run \`npm run build:lib\` first.`,
  );
  process.exit(1);
}

const pkg = readJson(join(distDir, 'package.json'));
const sourcePkg = readJson(join(sourceDir, 'package.json'));
const rootPkg = readJson(join(workspaceRoot, 'package.json'));

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const absolute = join(dir, entry.name);
    return entry.isDirectory() ? walk(absolute) : [absolute];
  });
const rel = (file) => relative(distDir, file).split(sep).join('/');
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
const gzipKb = (file) => `${(gzipSync(readFileSync(file)).length / 1024).toFixed(1)} kB gzip`;

// ---------- Root / source invariants ----------

check(rootPkg.private === true, 'Root package.json stays private (never publish the workspace)');
check(
  sourcePkg.name === EXPECTED_NAME && pkg.name === EXPECTED_NAME,
  `Package name is "${EXPECTED_NAME}" in source and dist`,
);
check(pkg.version === sourcePkg.version, `dist version (${pkg.version}) matches source version`);
check(
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(pkg.version),
  `Version "${pkg.version}" is valid semver`,
);

const tagIndex = process.argv.indexOf('--tag');
if (tagIndex >= 0) {
  const tag = process.argv[tagIndex + 1] ?? '';
  check(
    tag === `v${pkg.version}`,
    `Git tag "${tag}" matches package version (expected v${pkg.version})`,
  );
}

// ---------- Manifest metadata (npm page, provenance, trusted publishing) ----------

check(pkg.license === 'MIT', 'License is MIT');
check(
  typeof pkg.description === 'string' && pkg.description.length >= 40,
  'Description is present',
);
check(Array.isArray(pkg.keywords) && pkg.keywords.length >= 8, 'At least 8 keywords');
check(typeof pkg.author === 'string' && pkg.author.includes('Pablo'), 'Author is set');
check(
  typeof pkg.homepage === 'string' && pkg.homepage.includes(EXPECTED_REPO),
  'Homepage points to the GitHub repository',
);
check(
  pkg.repository?.url?.includes(EXPECTED_REPO) && pkg.repository?.type === 'git',
  'repository.url matches GitHub (required for provenance and trusted publishing)',
);
check(typeof pkg.bugs?.url === 'string' && pkg.bugs.url.includes('/issues'), 'bugs.url is set');
check(pkg.publishConfig?.access === 'public', 'publishConfig.access is "public"');
check(pkg.sideEffects === false, 'sideEffects is false (tree-shaking friendly)');

const peers = pkg.peerDependencies ?? {};
for (const peer of ['@angular/common', '@angular/core', '@angular/forms']) {
  check(
    typeof peers[peer] === 'string' && peers[peer].length > 0,
    `peerDependency ${peer} declared`,
  );
}
check(Boolean(pkg.dependencies?.['pdfjs-dist']), 'pdfjs-dist is a runtime dependency');
check(Boolean(pkg.dependencies?.tslib), 'tslib is a runtime dependency');
check(
  pkg.exports?.['.']?.default === './fesm2022/ngx-document-uploader.mjs',
  'exports["."] points to the main FESM bundle',
);
check(
  pkg.exports?.['./pdf-worker']?.default === './fesm2022/ngx-document-uploader-pdf-worker.mjs',
  'exports["./pdf-worker"] exposes the lazy worker chunk',
);

// ---------- Tarball contents ----------

const requiredFiles = [
  'package.json',
  'README.md',
  'LICENSE',
  'fesm2022/ngx-document-uploader.mjs',
  'fesm2022/ngx-document-uploader-pdf-worker.mjs',
  'types/ngx-document-uploader.d.ts',
  'types/ngx-document-uploader-pdf-worker.d.ts',
];
for (const file of requiredFiles) {
  check(existsSync(join(distDir, file)), `includes required file ${file}`);
}

const allFiles = walk(distDir);
const relativeFiles = allFiles.map(rel);

const forbidden = relativeFiles.filter(
  (file) =>
    file.endsWith('.tgz') ||
    file.includes('node_modules/') ||
    file.startsWith('src/') ||
    file.startsWith('projects/') ||
    /\.(spec|test)\.[cm]?[jt]s$/.test(file),
);
check(
  forbidden.length === 0,
  forbidden.length === 0
    ? 'No source, test, tarball or node_modules files in the package'
    : `Unexpected files in package: ${forbidden.join(', ')}`,
);

const mainBundle = join(distDir, 'fesm2022/ngx-document-uploader.mjs');
const workerBundle = join(distDir, 'fesm2022/ngx-document-uploader-pdf-worker.mjs');
const workerTypes = join(distDir, 'types/ngx-document-uploader-pdf-worker.d.ts');
const readmePath = join(distDir, 'README.md');

if (existsSync(mainBundle) && existsSync(workerBundle)) {
  const mainSize = statSync(mainBundle).size;
  const workerSize = statSync(workerBundle).size;
  const mainSource = readFileSync(mainBundle, 'utf8');

  check(
    mainSize > 50 * 1024 && mainSize < 400 * 1024,
    `Main FESM is ${kb(mainSize)} (expected 50–400 kB; the worker must stay in its own chunk)`,
  );
  check(
    workerSize > 500 * 1024 && workerSize < 3 * 1024 * 1024,
    `Lazy pdf-worker chunk is ${kb(workerSize)} (expected 500 kB–3 MB)`,
  );
  check(
    mainSource.includes('ngx-document-uploader/pdf-worker'),
    'Main bundle dynamically imports the lazy pdf-worker entry point',
  );
  check(
    mainSource.includes('import("pdfjs-dist")') || mainSource.includes("import('pdfjs-dist')"),
    'pdf.js is loaded with a dynamic import (lazy chunk)',
  );
}

if (existsSync(workerTypes)) {
  check(
    statSync(workerTypes).size < 10 * 1024,
    `pdf-worker types stay small (${kb(statSync(workerTypes).size)}; do not emit the worker source as a literal type)`,
  );
}

if (existsSync(readmePath)) {
  const readme = readFileSync(readmePath, 'utf8');
  check(readme.length > 5000, 'README.md is the real library documentation');
  check(readme.includes('## Installation'), 'README includes Installation section');
  check(readme.includes('## Roadmap'), 'README includes Roadmap section');
  check(readme.includes('ngx-document-uploader'), 'README is written for ngx-document-uploader');
}

if (existsSync(join(distDir, 'LICENSE'))) {
  check(readFileSync(join(distDir, 'LICENSE'), 'utf8').startsWith('MIT License'), 'LICENSE is MIT');
}

// ---------- Report ----------

const totalBytes = allFiles.reduce((sum, file) => sum + statSync(file).size, 0);

console.log(`\nRelease check for ${pkg.name}@${pkg.version}`);
console.log('─'.repeat(58));
for (const message of passed) {
  console.log(`  ✔ ${message}`);
}
for (const message of errors) {
  console.log(`  ✖ ${message}`);
}

if (existsSync(mainBundle) && existsSync(workerBundle)) {
  console.log('\nBundle sizes (minified, before gzip):');
  console.log(`  main FESM          ${kb(statSync(mainBundle).size)}  (${gzipKb(mainBundle)})`);
  console.log(`  lazy pdf-worker    ${kb(statSync(workerBundle).size)}  (${gzipKb(workerBundle)})`);
}
console.log(`\nPackage contents: ${relativeFiles.length} files, ${kb(totalBytes)} unpacked`);

if (errors.length > 0) {
  console.error(`\n✖ Release check FAILED with ${errors.length} error(s).`);
  process.exit(1);
}
console.log('\n✔ Release package OK — ready to pack, tag and publish.\n');
