# Product Requirements Document (PRD) — Quick Sticky Notes

- **Version:** `0.3.0`
- **Platform:** Chrome & Microsoft Edge (Manifest V3)
- **Stack:** Vanilla HTML / CSS / JS (zero build step, zero runtime dependencies)
- **Permissions:** `["storage"]` + `host_permissions: ["https://api.github.com/*"]` (background service worker: `background.js`)
- **Status:** Implemented & verified

---

## 1. Product Overview & Goals

**Quick Sticky Notes** is a fast, lightweight, privacy-first browser extension for capturing and organizing plain-text/Markdown sticky notes directly from the toolbar popup (or an optional pop-out window).

### Primary Goals
1. **Instant capture** — Zero-loading popup with live WYSIWYG Markdown rendering.
2. **Low-friction formatting** — One-click Slack/Notion-style toolbar *and* inline/block Markdown typing shortcuts.
3. **Structured multi-note workspace** — Folder tabs, each holding 3 note slots with 1–3 visible side-by-side.
4. **Automatic cross-device sync** — Local-first persistence with private **GitHub Gist** sync (`quick-sticky-notes.json`), working across PCs and across Chrome ↔ Edge regardless of unpacked Extension ID.
5. **Maintainability** — Strictly decoupled modules (`sync.js`, `background.js`, `markdown.js`, `editor.js`, `popup.js`) so future features can be added without breaking existing behavior.

### Explicit Non-Goals (Out of Scope for v0.3)
- Self-hosted servers, OAuth servers, or third-party user accounts.
- Dark mode toggle, JSON export/import backup, or compact/expanded preset toggle (explicitly excluded by user).
- Content scripts or floating sticky notes injected into web pages.
- Nested Markdown lists or multi-line block elements inside a single list item.

---

## 2. Implemented Features (Functional Specification)

| ID | Feature | Behavior | Owner |
| --- | --- | --- | --- |
| **F1** | **Toolbar popup & shortcut** | Opens `popup.html` via toolbar icon or `_execute_action` (`Ctrl+Shift+S` / `Command+Shift+S`). | `manifest.json`, `popup.html` |
| **F2** | **Live WYSIWYG Markdown editor** | Renders Markdown in real time inside `contenteditable` editors with no Edit/Preview toggle. Stores compact Markdown underneath. | `editor.js`, `markdown.js` |
| **F3** | **Formatting toolbar** | Fixed row under folder tabs: **B**, *I*, <u>U</u>, ~~S~~, H1, H2, bullet list, numbered list, checklist, blockquote, inline code, code block, link popover, clear formatting, and `S`/`M`/`L` font size selector. Preserves selection via `mousedown` `preventDefault`. Active states sync on `selectionchange`. | `popup.html`, `editor.js`, `popup.js` |
| **F4** | **Markdown typing shortcuts** | Block triggers (on Space): `# `, `## `, `### `, `- `, `* `, `1. `, `[] `, `[ ] `, `> `, ```` ``` ````. Inline triggers: `**bold**`, `~~strike~~`, `` `code` ``, `_italic_`, `*italic*`. | `editor.js` |
| **F5** | **Interactive task checklists** | CSS-drawn checkboxes on `ul.md-tasks > li`. Clicking the left 22 px toggles `data-checked` and persists `- [ ]` ↔ `- [x]` immediately. Pressing Enter inside a task list creates a new unchecked item. | `editor.js`, `popup.css`, `markdown.js` |
| **F6** | **Plain-text paste & links** | Paste strips rich HTML and inserts plain text. Links support `http:`, `https:`, and `mailto:` only; `Ctrl/Cmd+Click` opens in a new tab via `chrome.tabs.create`. | `editor.js`, `markdown.js` |
| **F7** | **Folder tabs** | Gradient top tab bar (`FOLDER 1 ⚙ \| FOLDER 2 \| +/−`). Horizontal mouse-wheel scroll supported. Max `30` folders. Active tab displays a gear icon (hover rotates); double-clicking a tab opens Folder Settings focused on the rename input. | `popup.js`, `popup.css` |
| **F8** | **Folder Settings popover** | Anchored beneath the active tab's gear icon with caret indicator. Allows renaming the folder (max 24 chars, fallback `"Untitled"`) and toggling 3 visual slot tiles to show 1–3 notes side-by-side. Refuses to hide the last visible note (shake + toast). | `popup.html`, `popup.js`, `popup.css` |
| **F9** | **Folder create / delete (`+/−`)** | Dropdown menu creates a new folder (`Folder N` with 3 fresh notes) or deletes the active folder + its 3 notes using a 2-click arm confirmation (disabled when only 1 folder remains). | `popup.js` |
| **F10** | **Per-note hover/focus tools** | Floating toolbar per column: 6-color pastel swatch popover (`paper`, `yellow`, `green`, `blue`, `pink`, `slate`), 1-click Copy as Markdown, and 2-click Clear note confirmation. | `popup.js`, `popup.css` |
| **F11** | **Global search popover** | Searches derived titles, note content, and folder names across all folders (`Ctrl/Cmd+F`). Arrow keys + Enter navigate; selecting a hidden note automatically makes its slot visible, switches folders, and focuses it. | `popup.js` |
| **F12** | **Resizable popup & pop-out window** | Custom drag handles on `left`, `right`, `bottom`, `bottom-left`, and `bottom-right` edges using screen coordinates + `rAF`. Clamped to `380×300`–`800×600` (default `680×480`). Saved synchronously in `localStorage` to prevent resize flash. Pop-out button opens `popup.html?view=window` as an OS-resizable window with no size cap. | `popup.js`, `popup.css` |
| **F13** | **Offline-first GitHub Gist sync & UI** | Every edit writes to `chrome.storage.local` immediately, marks `pendingPush`, and debounces a background sync (`2000 ms`) via `background.js` (also flushed on popup disconnect via runtime port). Uses conditional ETag (`If-None-Match` / `304`), LWW merge (`updatedAt || deletedAt`), and 30-day soft-delete tombstones. Cloud icon + clickable footer pill open the **GitHub Gist Sync** popover (`Connect & Sync`, auto-discovery, `Sync Now`, `Disconnect`). Footer shows live dot/status, toast, and focused note size. | `sync.js`, `background.js`, `popup.html`, `popup.js` |
| **F14** | **Live local & multi-window updates** | Listens to `chrome.storage.onChanged` (`area === "local"`). Reflects background sync merges and multi-window edits immediately; defers updates to a currently focused editor via `staleNoteIds` until `blur` so the caret never jumps. | `sync.js`, `popup.js` |
| **F15** | **v0.1/v0.2 upgrade & welcome-seed safety** | First launch after v0.2 performs a one-time read-only copy from `chrome.storage.sync` if local storage is empty. Legacy orphan notes with a `title` property are converted into folders of 3. First-run welcome folder is tracked with `ui_welcome_seed_id` (not pushed until edited) and automatically replaced when connecting to a Gist that already has folders. | `sync.js`, `popup.js` |

### Keyboard Shortcuts Reference

| Shortcut | Scope | Action |
| --- | --- | --- |
| `Ctrl+Shift+S` / `Command+Shift+S` | Global browser | Open popup (`_execute_action`) |
| `Ctrl/Cmd+B`, `I`, `U` | Editor | Bold, Italic, Underline |
| `Ctrl/Cmd+Shift+X` | Editor | Strikethrough |
| `Ctrl/Cmd+E` | Editor | Toggle inline code |
| `Ctrl/Cmd+K` | Editor | Open link popover |
| `Ctrl/Cmd+Shift+7` / `8` / `9` | Editor | Numbered list / Bullet list / Checklist |
| `Tab` | Editor | Insert 2 spaces |
| `Ctrl/Cmd+F` | Popup | Toggle search popover |
| `Alt+1` … `Alt+9` | Popup | Switch folder tab |
| `Ctrl/Cmd+Click` link | Editor | Open link in new browser tab |
| `Esc` | Popup | Close open popover |

---

## 3. Architecture & Module Responsibilities

Scripts are loaded in strict dependency order inside `popup.html`:
`sync.js` → `markdown.js` → `editor.js` → `popup.js`.

```mermaid
flowchart LR
  UI["popup.html / popup.css"] --> Controller["popup.js (App Controller)"]
  Controller --> Store["sync.js (globalThis.NoteStore)"]
  Controller --> Editor["editor.js (window.RichEditor)"]
  Controller --> MD["markdown.js (window.MarkdownLite)"]
  Editor --> MD
  Controller -. "port / sendMessage" .-> BG["background.js (Service Worker)"]
  BG --> Store
  Store --> Local["chrome.storage.local"]
  Store --> Gist["GitHub Gist API (api.github.com)"]
  Controller --> Prefs["localStorage (qsn_popup_size)"]
```

### Repository Structure
```text
chrome-memo-extension/
├── manifest.json          # MV3 config, version, storage & GitHub API permissions, service worker
├── background.js          # MV3 service worker hosting background Gist sync & popup-close flush
├── popup.html             # Semantic shell: tab bar, popovers (incl. Sync), toolbar, grid, footer
├── popup.css              # Design tokens, sync popover, pastel note themes, task checkbox CSS
├── sync.js                # Universal storage & private GitHub Gist sync engine
├── markdown.js            # XSS-safe Markdown <-> HTML converter + deriveTitle
├── editor.js              # contenteditable behavior, formatting commands, live shortcuts
├── popup.js               # State, folders, popovers, migration, resize, sync orchestration
├── icons/                 # 16px, 48px, 128px PNG extension icons
├── tests/
│   ├── roundtrip.html     # Automated Markdown round-trip, DOM, and XSS tests
│   └── sync-gist.html     # Automated GitHub Gist sync, merge, tombstone, and error tests
├── README.md              # User install, GitHub token setup, reload guide & shortcuts
└── PRD.md                 # This document
```

### Public Module Contracts
- **`globalThis.NoteStore` (`sync.js`)**
  - Constants: `NOTE_PREFIX`, `FOLDER_PREFIX`, `META_KEY`, `GIST_CONFIG_KEY`, `WELCOME_SEED_KEY`, `GIST_FILENAME`
  - Methods: `createNote`, `createFolder`, `loadLocal`, `saveLocal`, `deleteRecords`, `saveActiveFolderId`, `saveMeta`, `setWelcomeSeedId`, `clearWelcomeSeedId`, `getGistConfig`, `getRecordByteSize`, `syncWithGist`, `connectGist`, `disconnectGist`, `requestSync`, `requestConnect`, `subscribeLocalChanges`, `isNoteKey`, `isFolderKey`
- **`window.MarkdownLite` (`markdown.js`)**
  - Methods: `render(md)`, `htmlToMarkdown(rootEl)`, `deriveTitle(note)`, `escapeHtml(str)`
- **`window.RichEditor` (`editor.js`)**
  - Methods: `attach(el, onChange, onOpenLink)`, `setMarkdown(el, md)`, `getMarkdown(el)`, `runCommand(name, arg, targetEl)`, `getActiveStates(el)`, `getLastFocused()`, `focusEditorAtEnd(el)`, `saveRange()`, `restoreRange()`, `isEditor(node)`

---

## 4. Data Model & Storage Schema

### `note_<id>` (stored in both `local` and `sync`)
```json
{
  "id": "uuid",
  "content": "# Heading\nBody text with **bold** and _italic_",
  "color": "paper",
  "createdAt": 1735100000000,
  "updatedAt": 1735100000000
}
```
> **Important:** v0.2 notes must **never** include a `title` property. The presence of `title` on an orphan note is the migration signal for legacy v0.1 notes.

### `folder_<id>` (stored in both `local` and `sync`)
```json
{
  "id": "uuid",
  "name": "Folder 1",
  "noteIds": ["note-id-1", "note-id-2", "note-id-3"],
  "visible": [true, true, false],
  "createdAt": 1735100000000,
  "updatedAt": 1735100000000
}
```

### Tombstone (`note_<id>` or `folder_<id>` when deleted)
```json
{
  "id": "uuid",
  "deletedAt": 1735100000000,
  "updatedAt": 1735100000000
}
```
Automatically pruned from both `local` and `sync` after `30 days` (`TOMBSTONE_TTL_MS`).

### Settings & Device-Local State
- **`meta`** (`local` + Gist JSON): `{ fontSize: "sm" | "md" | "lg", updatedAt: number }`
- **`gist_config`** (`local` only — **never uploaded to Gist**): `{ token, gistId, etag, gistUrl, lastSyncedAt, pendingPush, lastError }`
- **`ui_welcome_seed_id`** (`local` only): ID of untouched default `Folder 1` (deleted on first user edit or when connecting to an existing Gist with folders)
- **`ui_active_folder_id`** (`local` only): active folder ID string (each laptop keeps its own last-viewed folder)
- **`localStorage["qsn_popup_size"]`** (device only): `{ w: number, h: number }` (read synchronously before async init to prevent flash)

### Remote Gist Payload (`quick-sticky-notes.json`)
```json
{
  "schemaVersion": 2,
  "meta": { "fontSize": "md", "updatedAt": 1735100000000 },
  "folders": { "<id>": { "...": "..." } },
  "notes": { "<id>": { "...": "..." } }
}
```

### Sync Timing & Conflict Rules
- Debounce window: **2,000 ms** (`SYNC_DEBOUNCE_MS`) triggered through `background.js` (also flushed on popup disconnect port event)
- Conditional requests: stores response `ETag` and sends `If-None-Match` on `GET /gists/:id` to skip downloads/merges on `304 Not Modified`
- Conflict resolution: last-write-wins per record (`updatedAt || deletedAt`); remote wins exact ties for deterministic convergence

---

## 5. Security & XSS Boundary

- **`MarkdownLite.render()` is the single XSS boundary** for all stored content assigned to `innerHTML`.
- Inline rendering order is strictly: backslash escapes → inline code spans → `escapeHtml` → `<u>` restoration → safe link tokenization (`http:`, `https:`, `mailto:` only) → bold/strike/italic → token restore.
- All pasted content is stripped to `text/plain` in `editor.js`.
- All UI text derived from user data (folder names, search snippets, derived titles) is inserted with `textContent`, never `innerHTML`.

---

## 6. Engineering Invariants ("Do Not Break")

Future changes **must** preserve these invariants:

1. **No stray newlines in `render()` output:** Always join rendered block HTML with `""` (not `"\n"`), because `.editor` uses `white-space: pre-wrap`.
2. **One source line = one block:** Any new block syntax added to `MarkdownLite.render()` must have a matching branch in `htmlToMarkdown()` and a round-trip fixture in `tests/roundtrip.html`.
3. **Never touch `setMarkdown()` on a focused editor:** Doing so destroys caret position. Queue remote updates in `staleNoteIds` and apply on `blur`.
4. **Preserve editor selection on toolbar clicks:** Every toolbar/swatch/column-tool button must call `e.preventDefault()` on `mousedown`.
5. **Keep `sync.js` storage-agnostic to the UI:** `popup.js` must not call `chrome.storage.*` directly. All reads, writes, deletes, and change subscriptions go through `window.NoteStore`.
6. **Batch and debounce remote writes:** Always write to `local` immediately and debounce `sync` writes (`scheduleSync`). Do not write to `chrome.storage.sync` per keystroke.
7. **Always keep ≥ 1 visible note per folder and ≥ 1 folder total.**
8. **Respect `view=window` mode:** New layout rules must work cleanly both inside fixed-size popup mode (`body.is-popup`) and full-viewport window mode (`body.is-window`).
9. **Screen-coordinate resizing:** Keep resize handle deltas based on `e.screenX` / `e.screenY` (not `clientX` / `clientY`) to prevent jitter as Chrome/Edge re-anchors the popup.
10. **Zero build step & minimal permissions:** Do not introduce bundlers or new manifest permissions without explicit approval.

---

## 7. Extension Points (How to Add Future Features Safely)

| Desired Feature | Files to Touch | Integration Approach |
| --- | --- | --- |
| **Swap sync backend (GitHub Gist / Cloudflare Worker / Supabase)** | `sync.js` only (+ optional settings popover in `popup.html`/`popup.js`) | Keep `window.NoteStore` API signatures identical. Replace internal `chrome.storage.sync.*` calls in `loadAll`, `pushToSync`, `deleteRecords`, and `subscribeRemoteChanges`. Add `host_permissions` in `manifest.json` only if needed. |
| **New Markdown block or inline syntax** (e.g. highlighter `==text==`, `h3` button) | `markdown.js`, `editor.js`, `popup.html`, `popup.css`, `tests/roundtrip.html` | Add render rule + serializer rule in `markdown.js`, optional shortcut/command in `editor.js`, button with `data-cmd` in `popup.html`, style in `popup.css`, and round-trip fixture in `tests/roundtrip.html`. |
| **Side Panel mode** (`chrome.sidePanel`) | `manifest.json`, `popup.js`, `popup.css` | Reuse `popup.html?view=window` (already fills `100vw × 100vh` with resize handles hidden). Add `"sidePanel"` permission and `"side_panel": { "default_path": "popup.html?view=window" }`. |
| **Themes / Dark mode** | `popup.css`, `popup.html`, `sync.js` (`meta`), `popup.js` | Add CSS variables scoped under `body[data-theme="dark"]` and store `theme` inside `meta` via `NoteStore.saveMeta`. Do not hardcode colors in JS. |
| **JSON Export / Import backup** | `popup.html`, `popup.js` | Export `Array.from(state.notes.values())` + `state.folders` as JSON; on import, merge via `updatedAt` timestamps and pass through `NoteStore.saveLocal` + `scheduleSync`. |
| **More than 3 note slots per folder** | `popup.html`, `popup.js`, `popup.css` | Replace hardcoded `3` loops in `ensureFolderStructure`, `renderGrid`, and `slot-tiles` with a shared constant `SLOTS_PER_FOLDER`. Keep `visible.length === noteIds.length` migration-safe for existing 3-slot folders. |
| **Drag-and-drop folder reordering** | `sync.js`, `popup.js`, `popup.css` | Add optional `order: number` to `folder_<id>` (fallback to `createdAt` when absent so existing synced folders stay compatible). |

---

## 8. Verification & Testing Runbook

Node.js is not assumed to be installed in this environment. Run these three checks after any code change:

1. **JS Syntax Check (JavaScriptCore):**
   ```sh
   for f in sync.js background.js markdown.js editor.js popup.js; do
     echo -n "$f: "
     osascript -l JavaScript -e "ObjC.import('Foundation'); var s=\$.NSString.stringWithContentsOfFileEncodingError('/Users/liansheng/antigravity-project/chrome-memo-extension/$f',4,null).js; new Function(s); 'ok'"
   done
   ```
   Expected: `ok` for all five files.

2. **Markdown Round-Trip & Gist Sync Suites (Headless Edge):**
   ```sh
   "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
     --headless=new --disable-gpu --allow-file-access-from-files \
     --dump-dom file:///Users/liansheng/antigravity-project/chrome-memo-extension/tests/roundtrip.html

   "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
     --headless=new --disable-gpu --allow-file-access-from-files \
     --dump-dom file:///Users/liansheng/antigravity-project/chrome-memo-extension/tests/sync-gist.html
   ```
   Expected: `<title>ALL PASS</title>` with zero `FAIL` entries for both suites.

3. **Manifest & Asset Integrity (Python):**
   Verify `manifest.json` is valid MV3 JSON, `permissions` matches expectations, icons exist and are non-empty, and all `src`/`href` entries in `popup.html` resolve to files in the expected load order.

4. **Manual Smoke Check (Unpacked Reload):**
   Reload in `chrome://extensions` or `edge://extensions` and verify: typing shortcuts, toolbar toggles, checkbox persistence, folder rename & 1–3 tile toggles, drag resizing, pop-out window, and sync status indicator.

---

## 9. Known Limitations & Future Backlog

### Current Limitations
- Toolbar popups in Chrome/Edge cannot exceed `800×600`; use the pop-out window for larger workspaces.
- `chrome.storage.sync` does not bridge Chrome ↔ Edge and is capped at 8 KB per record / 100 KB total.
- Nested Markdown lists are flattened on save.
- `document.execCommand` is deprecated in web standards (still supported in Chromium); if Chromium ever alters behavior, `editor.js` is the single module to replace.

### Suggested Backlog (Prioritized)
1. **Cross-browser sync adapter** (GitHub Gist API or Cloudflare Worker + KV/D1) in `sync.js`.
2. **Browser Side Panel view** reusing `?view=window`.
3. **Note export/import (JSON or Markdown bundle)** for manual backups.
4. **Right-click context menu** ("Save selection to sticky note").
5. **Drag-and-drop tab reordering** (requires adding `order` field to `folder_<id>`).
