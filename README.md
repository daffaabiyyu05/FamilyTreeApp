# Family Tree Builder

A privacy-first, 100% client-side, offline-capable **Family Tree Builder** Progressive Web App (PWA) designed for static deployment on **GitHub Pages**.

## Core Features

- **Zero-Server Privacy & Offline-First PWA:** All graph layout, image compression, persistence (`IndexedDB` via `Dexie.js`), and exports execute locally in the browser with a precached Workbox Service Worker (`vite-plugin-pwa`). Zero external CDNs, zero external fonts, zero telemetry.
- **Bipartite DAG Genealogy Engine:** Supports multiple marriages, divorces, separations, widowed/unknown unions, single-parent units, dual parentage (biological + adoptive), pedigree collapse (cousin marriages), cross-generational marriages, and disconnected subgraphs.
- **Intuitive Canvas & Inline Editing:** Built with `@xyflow/react` and `elkjs` layered orthogonal layout. Click any member card to add Parent, Spouse/Partner, Biological Child, or Adopted Child; edit names and years inline (IME-safe); click or drag-and-drop portraits onto avatars (auto-resized to max 512×512 WebP/JPEG).
- **Undo / Redo & Auto-Save:** 50-step Undo/Redo (`Zustand` + `zundo`, `Ctrl/Cmd+Z` and `Ctrl+Y` / `Cmd+Shift+Z`) with 500 ms debounced IndexedDB persistence and `navigator.storage.persist()` support.
- **Search & Lineage Filtering:** Instant search (`/` or `Ctrl+K`) by name or year with smooth pan/zoom focus, branch collapse/expand (`+N` badges), and lineage isolation (*Ancestors Only*, *Descendants Only*, *Immediate + N Generations*).
- **Exports & Validated Restore:**
  - **Vector PDF** (`jsPDF` + `svg2pdf.js`): Single-Page Fit and Tiled Multi-Page (A4 / US Letter) with cut marks, coordinates (`Row R, Col C`), embedded portraits, and visual legend footer.
  - **Backup Archive (`.zip`):** `family_tree.json`, human-readable `README.md` reconstruction guide, and `photos/`.
  - **GEDCOM 7.0 & 5.5.1:** Plain `.ged` and photo-bundled `.gdz` (GEDZip).
  - **Validated Import:** Restores `.zip` or `.json` after strict Zod schema validation, referential integrity checks, DAG cycle detection, and user confirmation.

## Security Hardening Applied

Controls evaluated against the *Browser Security Architecture & Hardening Reference* for a static, zero-server PWA:

- **XSS & Safe DOM Rendering:** Zero `innerHTML`, `outerHTML`, `dangerouslySetInnerHTML`, or `eval`. Vector PDF SVGs are built exclusively via `document.createElementNS` and `textContent`.
- **Content Security Policy & Referrer Policy:** Production builds inject a strict zero-network `<meta http-equiv="Content-Security-Policy">` (`default-src 'self'`, `script-src 'self'`, `connect-src 'self' blob:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`) and `<meta name="referrer" content="no-referrer">`.
- **Untrusted Backup & Image Hardening:** JSON parsing strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`); Zod enforces strict field lengths, finite numeric ranges, and path-traversal protection (`^photos/[a-zA-Z0-9._-]+$`); ZIP imports guard entry counts and paths; uploaded and imported images exclude SVG and are re-decoded/re-encoded through `<canvas>`.
- **Atomic Local Storage Transactions:** Tree restores run inside atomic Dexie read-write transactions (`db.transaction('rw', ...)`).
- **Production Build & Supply-Chain Hygiene:** Source maps disabled (`sourcemap: false`), `debugger`/`console.log`/`console.debug` stripped in production builds, locked `package-lock.json`, and `npm audit --audit-level=high` enforced in CI.

## Development & Deployment

```bash
npm ci
npm run dev      # Local dev server
npm test         # Run Vitest suite
npm run build    # Type-check and build production bundle to dist/
npm run preview  # Preview production build locally (with production CSP)
```

Push to `main` to deploy automatically to GitHub Pages via `.github/workflows/deploy.yml`.
