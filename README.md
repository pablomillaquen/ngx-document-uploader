# ngx-document-uploader — Angular

[![npm version](https://img.shields.io/npm/v/ngx-document-uploader.svg)](https://www.npmjs.com/package/ngx-document-uploader)
[![npm downloads](https://img.shields.io/npm/dm/ngx-document-uploader.svg)](https://www.npmjs.com/package/ngx-document-uploader)
[![CI](https://github.com/pablomillaquen/ngx-document-uploader/actions/workflows/ci.yml/badge.svg)](https://github.com/pablomillaquen/ngx-document-uploader/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)

**Standalone** Angular 21 component for uploading PDF documents with a built-in pdf.js viewer, multiple-file tabs, rename/delete actions and full **Reactive Forms** support.

- Available on [npm](https://www.npmjs.com/package/ngx-document-uploader)
- Source code lives in [`projects/document-uploader`](projects/document-uploader)

When no files are loaded it shows a drop zone and an upload button. As soon as a file is added, the component switches to a viewer workspace: the active PDF is rendered with pdf.js (page navigation, zoom, fit-to-width) and an action bar lets the user upload more files, rename the active file or delete it.

> The built-in UI strings and messages are in Spanish (`es-ES`), matching the companion [`ngx-photo-uploader`](https://www.npmjs.com/package/ngx-photo-uploader) library.

## Features

- **Standalone** component (no `NgModule` required) — works in zoneless and zone-based Angular apps
- **Two states, one component**: empty drop zone → viewer workspace with actions
- **Built-in PDF viewer** powered by pdf.js: page navigation, zoom (50%–250%), fit-to-width, loading/error states and a retry button
- **Multiple files** with accessible **tabs**, mouse and keyboard navigation (`←`, `→`, `Home`, `End`)
- **Rename** through a native `<dialog>` (duplicate/casing/empty validation, preserved extension, `Esc` and focus return handled by the browser)
- **Delete** the active file with smart focus management (next file, previous file, or the upload button when the list becomes empty)
- **Add more files** at any time, by click or by dropping them anywhere over the component
- **Drag & drop** with a visual overlay (`Suelta para subir` / `Suelta para añadir`)
- **Per-file filters**: `accept` (MIME types, wildcards, extensions), `maxFileSize`, duplicates, `multiple` and `maxFiles` with oldest-first eviction and an `N/M` counter
- **Inline rejection alert** (`role="alert"`) explaining why files were not added
- **Reactive Forms** integration (`ControlValueAccessor`) with disabled state, visual invalid state and bundled validators
- **Lazy by default**: the library main chunk is ~25 kB gzipped; pdf.js (~112 kB transfer) and its worker (~311 kB transfer) are only downloaded when the first PDF is previewed — no assets to copy and no bundler configuration
- **Standalone PDF viewer** (`<doc-pdf-viewer>`) exported separately for custom layouts
- **Ready for future formats**: files without a PDF preview (e.g. DOCX/XLSX written through forms) show an "unsupported preview" placeholder while keeping rename/delete/tabs working
- **Accessibility**: WCAG 2.2 AA oriented markup, ARIA live announcements, keyboard operability, 44 px touch targets, visible focus rings and reduced-motion support; audited with axe-core (zero violations in empty, loaded, disabled and dialog states)
- **Themeable** through CSS custom properties

## Requirements

- Angular **21+** (`@angular/core`, `@angular/common`, `@angular/forms` ≥ 21.0.0)
- Modern evergreen browsers (ES2022, `Promise.withResolvers`, native `<dialog>`, container queries)
- Node 22.13+ and npm 11+ only for development (consumers just install the package)

`pdfjs-dist` is installed automatically as a dependency of the library.

## Installation

```bash
npm install ngx-document-uploader
```

## Quick start

### With Reactive Forms

```ts
import { Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import {
  DocumentUploaderComponent,
  documentAllowedTypes,
  documentMaxFiles,
  documentMaxSize,
  documentRequired,
} from 'ngx-document-uploader';

@Component({
  selector: 'app-contracts',
  standalone: true,
  imports: [ReactiveFormsModule, DocumentUploaderComponent],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <document-uploader
        formControlName="documents"
        height="560px"
        [maxFiles]="4"
        [maxFileSize]="10 * 1024 * 1024"
      ></document-uploader>

      @if (form.controls.documents.touched && form.controls.documents.invalid) {
        <p role="alert">Sube al menos un PDF.</p>
      }

      <button type="submit" [disabled]="form.invalid">Enviar</button>
    </form>
  `,
})
export class ContractsComponent {
  private readonly fb = inject(FormBuilder);

  readonly form = this.fb.group({
    documents: this.fb.control<File[]>([], {
      validators: [
        documentRequired,
        documentMaxFiles(4),
        documentMaxSize(10 * 1024 * 1024),
        documentAllowedTypes(['application/pdf', '.pdf']),
      ],
    }),
  });

  submit(): void {
    const formData = new FormData();
    for (const file of this.form.controls.documents.value ?? []) {
      formData.append('documents', file, file.name);
    }
    // POST formData…
  }
}
```

> ⚠️ Angular's `Validators.required` does not flag empty arrays. Use the bundled `documentRequired` validator instead.

### Standalone (without forms)

```ts
import { Component, viewChild } from '@angular/core';
import { DocumentUploaderComponent } from 'ngx-document-uploader';

@Component({
  selector: 'app-standalone',
  imports: [DocumentUploaderComponent],
  template: `
    <document-uploader
      #uploader
      [maxFiles]="3"
      (fileAdded)="onAdded($event)"
      (viewerReady)="onReady($event)"
    ></document-uploader>
    <button type="button" (click)="uploader.addFiles(pickFiles())">Añadir</button>
  `,
})
export class StandaloneComponent {
  private readonly uploader = viewChild.required(DocumentUploaderComponent);
  // The current value is available through `uploader().files()`.
}
```

## Component inputs

| Input          | Type                  | Default                                     | Description                                                                                                                                                               |
| -------------- | --------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `multiple`     | `boolean`             | `true`                                      | Allow more than one file. When `false`, adding a file replaces the current one (the first valid file of a batch wins).                                                    |
| `accept`       | `string`              | `'application/pdf,.pdf'`                    | Value for the native file input. Supports MIME types, wildcards (`image/*`), extensions (`.pdf`) and `*`. Also used to filter selected/dropped files.                     |
| `maxFiles`     | `number \| undefined` | `undefined`                                 | Maximum number of files. When full, adding files evicts the oldest ones (the newest always fit). Shows a `N/M` counter that turns red at the limit.                       |
| `maxFileSize`  | `number \| undefined` | `undefined`                                 | Maximum size per file in bytes. Larger files are rejected immediately with an inline message. (The `documentMaxSize` validator covers programmatic values.)               |
| `height`       | `string`              | `'520px'`                                   | CSS height of the viewer workspace (tabs + viewer + action bar) when at least one file is present. The empty drop zone is responsive and ignores it.                      |
| `placeholder`  | `string`              | `'Arrastra y suelta tus archivos PDF aquí'` | Text shown in the empty drop zone.                                                                                                                                        |
| `enableRename` | `boolean`             | `true`                                      | Shows the "Editar" (rename) action.                                                                                                                                       |
| `pdfWorkerSrc` | `string \| undefined` | `undefined`                                 | Optional URL for `pdf.worker.min.mjs` (for example an asset served from your own domain under a strict CSP). When omitted, the worker bundled inside the package is used. |

### Example

```html
<document-uploader
  formControlName="documents"
  accept="application/pdf,.pdf"
  placeholder="Suelta aquí los contratos firmados"
  height="600px"
  [maxFiles]="4"
  [maxFileSize]="10485760"
  [enableRename]="true"
></document-uploader>
```

## Outputs

| Output             | Payload                                                            | When it fires                                                                                  |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `fileAdded`        | `DocumentMeta[]`                                                   | After a batch of files is accepted (the files that remain in the list).                        |
| `fileRemoved`      | `DocumentRemovedEvent` (`DocumentMeta & { reason }`)               | A file leaves the list. `reason`: `user`, `evicted`, `replaced` or `clear`.                    |
| `fileRenamed`      | `DocumentRenamedEvent`                                             | After a rename. Includes `index`, `previousName`, the new `file` and its metadata.             |
| `filesRejected`    | `RejectedDocument[]`                                               | Files ignored while adding. `reason`: `type`, `size`, `duplicate`, `multiple` or `maxFiles`.   |
| `activeFileChange` | `DocumentMeta \| null`                                             | The active (previewed) file changes: selection, removal of the active file, rename, new batch. |
| `viewerReady`      | `{ file: File; pageCount: number }`                                | The active PDF finished loading and its first page was painted.                                |
| `viewerError`      | `{ file: File; message: string; name?: string; details?: string }` | The PDF could not be opened or painted. `message` is the friendly text shown to the user.      |

```ts
interface DocumentMeta {
  /** Current File stored by the uploader (includes renames). */
  file: File;
  /** File as the user originally selected/dropped/wrote it. */
  original: File;
  /** Number of pages once the PDF preview has loaded; null until then. */
  pageCount: number | null;
  /** Friendly error when the preview failed for this file. */
  error?: string;
}
```

Notes:

- Events carry **snapshots** (`metadata` is deeply frozen), never live internal references.
- `activeFileChange` also fires when a rename changes the active file, but not when only `pageCount`/`error` metadata updates (use `viewerReady`/`viewerError` for that).
- `viewerError` details: `PasswordException` → "Este PDF está protegido con contraseña…", `InvalidPDFException` → "El archivo no es un PDF válido o está dañado.", anything else → generic message with the raw error in `details`.

## Public state and methods

Signals/computed exposed on `DocumentUploaderComponent`:

| Member                | Type                               | Description                                                       |
| --------------------- | ---------------------------------- | ----------------------------------------------------------------- |
| `files()`             | `readonly File[]`                  | Current control value.                                            |
| `metadata()`          | `readonly DocumentMeta[]`          | Frozen snapshots aligned with `files()`.                          |
| `activeIndex()`       | `number`                           | Zero-based index of the previewed file.                           |
| `activeFile()`        | `File \| null`                     | Previewed file.                                                   |
| `activeMeta()`        | `DocumentMeta \| null`             | Snapshot of the previewed file.                                   |
| `activePreviewKind()` | `'pdf' \| 'unsupported' \| 'none'` | Preview available for the active file.                            |
| `count()`             | `number`                           | Number of files.                                                  |
| `capacity()`          | `number \| undefined`              | Effective maximum number of files (`1` when `multiple` is false). |
| `counterMax()`        | `number \| undefined`              | Value shown in the `N/M` counter.                                 |
| `atLimit()`           | `boolean`                          | List reached its maximum.                                         |
| `disabled()`          | `boolean`                          | Control disabled through forms.                                   |
| `isDragging()`        | `boolean`                          | Files are being dragged over the component.                       |
| `issues()`            | `readonly string[]`                | Rejection messages of the last add attempt.                       |
| `announcement()`      | `string`                           | Text of the ARIA live region.                                     |
| `showInvalid`         | `boolean` (getter)                 | `NgControl` is invalid and touched (drives the red border).       |

Methods:

| Method                                         | Description                                                                                                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openFilePicker()`                             | Opens the native picker (no-op when disabled).                                                                                                     |
| `addFiles(files: FileList \| readonly File[])` | Adds files programmatically with the same filters, limits, events and announcements as the picker / drag & drop.                                   |
| `selectFile(index)`                            | Activates the file at `index`.                                                                                                                     |
| `removeFile(index)` / `removeActive()`         | Removes a file (user action).                                                                                                                      |
| `clearFiles()`                                 | Removes every file; emits `fileRemoved` with `reason: 'clear'` for each.                                                                           |
| `renameFile(index, newName): boolean`          | Renames a file. `newName` may include or omit the extension (it is preserved and never duplicated). Returns `false` if invalid/duplicate/disabled. |
| `openRenameDialog()` / `closeRenameDialog()`   | Opens/closes the native rename dialog for the active file.                                                                                         |

### Adding, duplicates and limits

- A file is rejected when it does not match `accept`, exceeds `maxFileSize`, is a duplicate (same name case-insensitively **and** same size), exceeds `multiple: false`, or overflows `maxFiles`.
- If a single batch is larger than `maxFiles`, only its first `maxFiles` files are kept; the rest are reported through `filesRejected` with `reason: 'maxFiles'`.
- When the list is full, adding one or more accepted files evicts the oldest files from the front (`fileRemoved` with `reason: 'evicted'`).
- The first file of each accepted batch becomes active. Removing the active file activates the next one (or the previous one if the last was removed).
- `accept` and `maxFileSize` filter user input. `writeValue()` (forms) stores whatever array it receives — use the validators to flag invalid programmatic values.

### Renaming rules

The dialog edits the base name and shows the preserved extension as a fixed suffix (`Solo se cambia el nombre; el contenido no se modifica. La extensión .pdf se conserva.`). Validation messages:

- `El nombre no puede estar vacío.`
- `El nombre no puede contener / ni \.`
- `El nombre contiene caracteres no permitidos.` (control characters)
- `El nombre no es válido.` (`.` / `..`)
- `El nombre es demasiado largo (máximo 255 caracteres).`
- `Ya existe otro archivo con ese nombre.`

The extension casing of the current file name is preserved (`.PDF` stays `.PDF`). Renaming creates a new `File` with the same bytes/type/modification time and updates the form value. The viewer does **not** reload: current page and zoom stay intact.

## Reactive Forms

- The control value is always `File[]`.
- The component implements `ControlValueAccessor`: `writeValue`, `registerOnChange`, `registerOnTouched` and `setDisabledState` work as expected.
- Disabled state disables every button, the hidden file input, drag & drop, and closes an open rename dialog.
- Invalid state: when the bound `NgControl` is invalid and touched, the drop zone / workspace shows a red border. Render your own error messages from the control errors, as in the quick start above.

### Bundled validators

```ts
import {
  documentRequired,
  documentMaxFiles,
  documentMaxSize,
  documentAllowedTypes,
} from 'ngx-document-uploader';
```

| Validator                     | Error key  | Error payload                                               |
| ----------------------------- | ---------- | ----------------------------------------------------------- |
| `documentRequired`            | `required` | `true`                                                      |
| `documentMaxFiles(max)`       | `maxFiles` | `{ max: number; actual: number }`                           |
| `documentMaxSize(maxSize)`    | `maxSize`  | `{ maxSize: number; actualSize: number; fileName: string }` |
| `documentAllowedTypes(types)` | `fileType` | `{ allowed: string[]; actual: string; fileName: string }`   |

`documentAllowedTypes` accepts an array or an `accept`-style string and understands MIME types, wildcards (`image/*`), extensions (`.pdf`) and missing MIME types.

```html
@if (documents.touched && documents.invalid) {
<div role="alert">
  @if (documents.hasError('required')) {
  <p>Sube al menos un PDF.</p>
  } @if (documents.getError('maxFiles'); as error) {
  <p>Máximo {{ error.max }} archivos (tienes {{ error.actual }}).</p>
  } @if (documents.getError('maxSize'); as error) {
  <p>«{{ error.fileName }}» supera el tamaño máximo permitido.</p>
  } @if (documents.getError('fileType'); as error) {
  <p>«{{ error.fileName }}» no es un tipo de archivo admitido.</p>
  }
</div>
}
```

## Standalone PDF viewer

`PdfViewerComponent` (`<doc-pdf-viewer>`) is exported on its own:

```html
<doc-pdf-viewer
  [file]="pdfFile"
  [sourceKey]="pdfId"
  [pdfWorkerSrc]="'/assets/pdf.worker.min.mjs'"
  [minZoom]="0.5"
  [maxZoom]="2.5"
  [zoomStep]="0.25"
  [showToolbar]="true"
  (documentLoaded)="onLoaded($event)"
  (pageChange)="onPage($event)"
  (loadError)="onError($event)"
></doc-pdf-viewer>
```

| Input / Output                     | Type / Payload                                                     | Description                                                                                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `file`                             | `File \| null`                                                     | PDF to display.                                                                                                                                                                |
| `sourceKey`                        | `unknown` (optional)                                               | Stable document identity. If provided, the viewer reloads only when it changes, which preserves page/zoom on rename and still reloads two different files that share metadata. |
| `pdfWorkerSrc`                     | `string \| undefined`                                              | Worker URL override.                                                                                                                                                           |
| `minZoom` / `maxZoom` / `zoomStep` | `number` (`0.5`, `2.5`, `0.25`)                                    | Zoom limits relative to fit-to-width (`1` = fit width).                                                                                                                        |
| `showToolbar`                      | `boolean` (`true`)                                                 | Hide the built-in toolbar.                                                                                                                                                     |
| `documentLoaded`                   | `{ file: File; pageCount: number }`                                | First page painted.                                                                                                                                                            |
| `pageChange`                       | `number`                                                           | Current page changed.                                                                                                                                                          |
| `loadError`                        | `{ file: File; message: string; name?: string; details?: string }` | Document could not be opened/painted.                                                                                                                                          |

Public signals: `status()` (`idle | loading | ready | error`), `pageNumber()`, `pageCount()`, `zoom()`, `zoomPercent()`, `isRendering()`, `errorMessage()`. Public methods: `prevPage()`, `nextPage()`, `goToPage(page)`, `zoomIn()`, `zoomOut()`, `zoomTo(value)`, `resetZoom()`, `retry()`.

The viewer exposes an injectable engine abstraction: provide a custom `PDF_ENGINE` token value (an object with `open(data, options)`) to swap pdf.js or to use a fake in unit tests.

## Worker, CSP and lazy loading

- `pdfjs-dist` is imported with a dynamic `import()` the first time a PDF is opened.
- The pdf.js worker source lives in a second dynamic chunk (`ngx-document-uploader/pdf-worker`) and is converted to a Blob URL on first use. The main library chunk does not contain the worker (~25 kB gzipped vs. ~383 kB gzipped for the raw worker chunk, ≈311 kB transfer after production minification).
- **No assets to copy** and no bundler setup: Angular's esbuild builder (and any bundler supporting dynamic imports of package subpaths) splits both chunks automatically.
- **Strict CSP**: a policy that blocks `blob:` workers (`worker-src`) will block the embedded worker. Serve the worker yourself and pass its URL:

  ```bash
  cp node_modules/pdfjs-dist/build/pdf.worker.min.mjs public/assets/pdf.worker.min.mjs
  ```

  ```html
  <document-uploader [pdfWorkerSrc]="'/assets/pdf.worker.min.mjs'"></document-uploader>
  ```

  Alternatively set `GlobalWorkerOptions.workerSrc` from `pdfjs-dist` before the first preview; the engine respects an existing value.

- pdf.js rasterization runs on the main thread (`disableWorkerRendering: true`); parsing/decoding runs in the dedicated worker.
- The worker source is generated at build time from the installed `pdfjs-dist` (`npm run sync:worker`); keep both in sync when upgrading pdfjs-dist (`npm run check:worker`).

Measured in a production Angular 21.2 build with pdfjs-dist 6.5.438 (gzip transfer):

| Chunk                                                       | Transfer size (gzip) |
| ----------------------------------------------------------- | -------------------- |
| Application initial (Angular runtime + library main chunk)  | ~66 kB               |
| Lazy pdf.js chunk                                           | ~112 kB              |
| Lazy worker chunk (only downloaded when a PDF is previewed) | ~311 kB              |

## Theming

All styles are component-scoped (emulated encapsulation) and driven by CSS custom properties declared on the component host. Override them on `document-uploader` or any ancestor:

```css
document-uploader {
  --docu-primary: #4338ca;
  --docu-primary-strong: #3730a3;
  --docu-primary-soft: #eef2ff;
  --docu-primary-contrast: #ffffff;
  --docu-surface: #ffffff;
  --docu-surface-muted: #f8fafc;
  --docu-surface-canvas: #e9edf3;
  --docu-border: #cbd5e1;
  --docu-border-strong: #64748b;
  --docu-text: #0f172a;
  --docu-text-muted: #475569;
  --docu-danger: #b91c1c;
  --docu-danger-strong: #991b1b;
  --docu-danger-soft: #fef2f2;
  --docu-warning: #92400e;
  --docu-warning-soft: #fffbeb;
  --docu-warning-border: #b45309;
  --docu-focus: #4338ca;
  --docu-radius: 12px;
}
```

The component uses its own width (container queries at 520 px and 340 px) to stack the action buttons and shrink paddings.

## Accessibility

- Empty drop zone: labelled region with an explicit native `<button>`; no nested interactive elements.
- File tabs: `role="tablist"` / `role="tab"` / `aria-selected` / roving `tabindex`, automatic activation with `←` `→` `Home` `End`, wrapping; the viewer is the associated `tabpanel`.
- Viewer toolbar: `role="toolbar"` with labelled groups, disabled states at limits, `aria-live` page and zoom readouts, focusable scroll region with `role="region"`.
- Status changes are announced through an ARIA live region (`role="status"`), and rejections are shown as an inline `role="alert"` list.
- Rename uses the native `<dialog>` with `showModal()`: built-in focus containment, `Esc`/back gesture dismissal, focus return to the "Editar" button. The error inside is announced with `role="alert"` and linked via `aria-describedby`/`aria-invalid`.
- Deleting the last file moves focus to the upload button.
- Touch targets are ≥ 44 px; focus rings use a 3 px outline with offset; `prefers-reduced-motion` removes transitions.
- Audited with axe-core (WCAG 2.2 A/AA): zero violations in empty, loaded multi-file, disabled and dialog states.

## Limitations

- The viewer renders pages to a `<canvas>`: there is no text layer (text cannot be selected or searched) and PDF forms/annotations are not interactive.
- Password-protected PDFs show a friendly error instead of a password prompt.
- Only PDF previews are implemented; other accepted files show the "Vista previa no disponible" placeholder.
- Files cannot be reordered yet.
- UI copy is in Spanish (`es-ES`).

## Development

Requirements: Node 22.13+ and npm 11+ (CI runs Node 24). The library uses Angular 21, `ng-packagr`, Vitest and jsdom.

```bash
npm install             # install workspace dependencies
npm run build           # build the library into dist/document-uploader
npm test                # unit tests (Vitest + jsdom): 110 tests
npm run sync:worker     # refresh the bundled pdf.js worker from pdfjs-dist
npm run check:worker    # fail if the bundled worker is out of date
npm run verify:package  # release gate for the built npm package
npm run release:check   # worker check + formatting + unit tests + build + package verification
npm run release:publish # release:check + npm publish ./dist/document-uploader --access public
```

See [PUBLISHING.md](PUBLISHING.md) for the GitHub + npm Trusted Publishing release plan.

Workspace layout:

```
.github/workflows/          # CI (unit tests, build, package check) and npm publish (OIDC)
projects/
  document-uploader/        # publishable Angular library (ng-packagr)
    pdf-worker/             # secondary entry point (lazy pdf.js worker source)
    src/lib/                # component, viewer, engine wrapper, validators, utilities
    testing/                # deterministic fake PDF engine used by unit tests
    LICENSE, README.md      # package license and npm README
scripts/
  sync-pdf-worker.mjs       # keeps the bundled worker in sync with pdfjs-dist
  verify-package.mjs        # release gate for the built package
PUBLISHING.md               # release plan (GitHub + npm)
```

Implementation notes for maintainers:

- `NgControl` is resolved in `ngOnInit` through the element `Injector` instead of constructor injection: in Angular 21, injecting `NgControl` into a component that also provides `NG_VALUE_ACCESSOR` triggers `NG0200` (circular dependency between the component and `FormControlName`).
- The uploader gives every entry a numeric `key` and forwards it to the viewer as `sourceKey`; this is what lets renames keep page/zoom without ever skipping a reload between two different files that share size/type/mtime.
- `PdfViewerComponent` re-fits once after the first paint if the viewport had no measurable width when rendering started (mobile layout), before revealing the document.
- While the control is disabled the tab strip becomes focusable (`tabindex="0"`) so horizontal overflow stays keyboard-scrollable and passes axe's `scrollable-region-focusable` rule.
- The Angular 21 test setup runs zoneless with auto-detection: unit tests use `await fixture.whenStable()` plus short real-timer waits instead of manual `detectChanges()` / synchronous `requestAnimationFrame` stubs.

## Roadmap

**Done (v0.1.0)**

- ✅ Single component with two states: empty drop zone (button + drag & drop) → viewer workspace
- ✅ pdf.js 6.5 viewer with page navigation, zoom 50–250 %, fit-to-width, loading/error states and retry
- ✅ Multiple files with accessible tabs (mouse + keyboard: `←` `→` `Home` `End`)
- ✅ Rename in a native `<dialog>` with validation, preserved extension and page/zoom preservation
- ✅ Delete with focus management (next/previous file or upload button) and add-more / drop overlay
- ✅ Per-file filters: `accept`, `maxFileSize`, duplicates, `multiple`, `maxFiles` with oldest eviction and `N/M` counter
- ✅ Inline rejection alert + ARIA live announcements
- ✅ Reactive Forms: `ControlValueAccessor`, disabled state, invalid styling and four bundled validators
- ✅ Lazy pdf.js + worker chunks (no assets to copy; optional `pdfWorkerSrc` for strict CSP)
- ✅ Standalone `<doc-pdf-viewer>` with `PDF_ENGINE` abstraction for custom engines and tests
- ✅ Accessibility (WCAG 2.2 AA): axe-core zero violations, keyboard support, 44 px targets, reduced motion
- ✅ Theming with CSS custom properties and container-query responsiveness
- ✅ 110 unit tests (Vitest + jsdom)
- ✅ npm Trusted Publishing workflow (OIDC + provenance) and package verification gate

**1. More document formats — highest priority** (reuse the same shell for other file types)

- DOCX preview (read-only page rendering)
- XLSX preview (sheets as tabs, basic table rendering)
- PPTX preview (slides as pages)
- Password prompt for protected PDFs (instead of only the friendly error)
- Legacy `.doc` / `.xls`: clear fallback message + download action

**2. Viewer features** (leverage the pdf.js engine)

- Page thumbnails sidebar
- Continuous scroll mode in addition to single-page navigation
- PDF text layer: selectable/searchable text and screen-reader friendly page content
- Rotate pages, fullscreen and download actions
- Pinch-to-zoom and swipe page navigation on touch devices
- Remember last page/zoom per file while switching tabs

**3. File workflow & API**

- Reorder files (drag & drop on desktop, long-press on touch, keyboard)
- Replace-file action and per-tab rename/delete shortcuts
- Optional upload adapter (progress, cancel, server-side URLs instead of local `File`)
- `FormData` / base64 helpers and an `accept`-driven preview registry for custom viewers
- SSR / hydration verification

**4. Mobile support** (an operator using an app from a phone with fingers only)

- Real-device checks on phones and tablets
- Touch gestures: swipe pages, pinch zoom, scroll that does not fight the browser
- ≥ 44 px targets verified on every toolbar control on narrow screens

**5. Accessibility (WCAG 2.2)**

- ✅ Keyboard tabs, native dialog focus handling, live regions, 44 px targets, contrast and reduced motion
- ✅ axe-core audits in empty, multi-file, disabled and dialog states
- Accessible PDF page content once the text layer lands
- Manual screen-reader passes (VoiceOver / NVDA)

**6. Distribution & quality**

- Publish `ngx-document-uploader` 1.0 to npm with provenance
- CI pipeline: formatting, 110 unit tests, build and package verification (already wired in GitHub Actions)
- Visual regression snapshots (Playwright)
- i18n / configurable labels (currently Spanish `es-ES`)
- Dark theme preset (design tokens already exposed as CSS variables)
- Documentation site / live examples

> **Release cadence**: one feature per week after each release.

## License

MIT
