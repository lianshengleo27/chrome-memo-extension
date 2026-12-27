# Quick Sticky Notes (v0.3)

A lightweight, zero-build Chrome & Edge extension (Manifest V3) for **live-rendered Markdown sticky notes**, organized into **folders** with 1–3 notes shown side-by-side, a **custom-resizable popup**, and **private GitHub Gist cross-device sync** (works across PCs and across both Chrome and Edge regardless of unpacked Extension ID).

## Features

- **Live Markdown editor (WYSIWYG)** — Notes render as you type with no Edit/Preview toggle, while saving compact Markdown underneath.
- **Formatting toolbar** (Slack/Notion-style) — One-click buttons for Bold, Italic, Underline, Strikethrough, H1/H2, bullet list, numbered list, checklist, blockquote, inline code, code block, link, clear formatting, and `S` / `M` / `L` text size.
- **Markdown typing shortcuts** — Type `# `, `## `, `- `, `* `, `1. `, `[] `, `> `, or ```` ``` ```` + space for blocks, and `**bold**`, `_italic_`, `*italic*`, `~~strike~~`, or `` `code` `` inline.
- **Folders as top tabs** — Each folder holds **3 note slots**. Click the **⚙ gear** on the active folder tab (or double-click the tab) to open **Folder Settings**, rename the folder, and pick which 1–3 notes appear side-by-side. Use **`+/−`** to create or delete folders.
- **Resizable popup + pop-out window** — Drag the left, right, or bottom edge (or bottom corners) to resize smoothly between `380×300` and `800×600` (browser popup limits). Size is remembered per device. Click the pop-out icon in the top-right to open an OS-resizable window with no size limit.
- **Search across all folders** — `Ctrl/Cmd+F` (or magnifying glass icon) searches titles and note bodies across every folder and jumps directly to the matching note.
- **Per-note pastel colors**, **1-click Copy as Markdown**, and **2-click Clear note**.
- **Private GitHub Gist Sync** — Local-first writes (`chrome.storage.local`) with debounced background syncing via `background.js` (so edits still push even if you close the popup immediately). Works across multiple PCs and between Chrome and Edge.

## GitHub Gist Sync Setup

No server is required — your notes live in a **secret (private) GitHub Gist** (`quick-sticky-notes.json`) owned by your GitHub account.

1. **Create a GitHub Personal Access Token:**
   - Open [GitHub Token Settings](https://github.com/settings/tokens).
   - **Classic token:** check the **`gist`** scope.
   - **Fine-grained token:** grant **`Gists: Read and write`** under Account permissions.
2. **Connect PC 1:**
   - Click the **cloud icon** in the top-right (or the status pill in the footer).
   - Paste your token and leave **Gist ID** blank, then click **Connect & Sync**.
   - The extension creates a secret Gist automatically and uploads your notes.
3. **Connect PC 2 (Chrome or Edge):**
   - Paste the **same GitHub token** (leave **Gist ID** blank — it auto-discovers your existing Gist!) and click **Connect & Sync**.
   - Your folders and notes appear immediately, and any untouched default Welcome folder is replaced cleanly so you won't get duplicate `"Folder 1"` tabs.

> **Privacy note:** Your GitHub token is stored **only** in local browser storage (`chrome.storage.local`) and is never written to the Gist.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+S` / `Command+Shift+S` | Open popup (customizable at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`) |
| `Ctrl/Cmd+B`, `I`, `U` | Bold, Italic, Underline |
| `Ctrl/Cmd+Shift+X` | Strikethrough |
| `Ctrl/Cmd+E` | Inline code |
| `Ctrl/Cmd+K` | Insert link |
| `Ctrl/Cmd+Shift+7` / `8` / `9` | Numbered list / Bullet list / Checklist |
| `Ctrl/Cmd+F` | Search notes across all folders |
| `Alt+1` … `Alt+9` | Switch folder tab |
| `Ctrl/Cmd+Click` link | Open link in a new tab |
| `Esc` | Close open popover |

## Install or Reload (Unpacked)

### Chrome
1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. First install: click **Load unpacked** and select this folder. Upgrading: click the **reload** icon on the Quick Sticky Notes card.

### Microsoft Edge
1. Open `edge://extensions`
2. Enable **Developer mode** (left sidebar)
3. First install: click **Load unpacked** and select this folder. Upgrading: click **Reload** on the Quick Sticky Notes card.

## Notes & Limitations

- Upgrading from v0.2 automatically copies existing notes from `chrome.storage.sync` into `chrome.storage.local` on first launch (when local storage is empty).
- Markdown uses a line-per-block model; nested lists are flattened on save.
- Conflicts are resolved per note/folder with last-write-wins (`updatedAt`) and 30-day soft-delete tombstones so deletions sync reliably across PCs.
