# Quick Sticky Notes (v0.2)

A lightweight, zero-build Chrome & Edge extension (Manifest V3) for **live-rendered Markdown sticky notes**, organized into **folders** with 1–3 notes shown side-by-side, a **custom-resizable popup**, and built-in sync via `chrome.storage.sync`.

## Features

- **Live Markdown editor (WYSIWYG)** — Notes render as you type with no Edit/Preview toggle, while still saving compact Markdown underneath (so sync stays small and readable).
- **Formatting toolbar** (Slack/Notion-style) — One-click buttons for Bold, Italic, Underline, Strikethrough, H1/H2, bullet list, numbered list, checklist, blockquote, inline code, code block, link, clear formatting, and `S` / `M` / `L` text size.
- **Markdown typing shortcuts** — Type `# `, `## `, `- `, `* `, `1. `, `[] `, `> `, or ```` ``` ```` + space for blocks, and `**bold**`, `_italic_`, `*italic*`, `~~strike~~`, or `` `code` `` inline.
- **Folders as top tabs** — Each folder holds **3 note slots**. Click the **⚙ gear** on the active folder tab (or double-click the tab) to open **Folder Settings**, rename the folder, and pick which 1–3 notes appear side-by-side. Use **`+/−`** to create or delete folders.
- **Resizable popup + pop-out window** — Drag the left, right, or bottom edge (or bottom corners) to resize smoothly between `380×300` and `800×600` (browser popup limits). Size is remembered per device. Click the pop-out icon in the top-right to open an OS-resizable window with no size limit.
- **Search across all folders** — `Ctrl/Cmd+F` (or magnifying glass icon) searches titles and note bodies across every folder and jumps directly to the matching note.
- **Per-note pastel colors**, **1-click Copy as Markdown**, and **2-click Clear note**.
- **Automatic sync** — Local-first writes (`chrome.storage.local`) plus debounced batched pushes to `chrome.storage.sync` with soft-delete tombstones and quota indicators.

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

## Sync Notes & Limitations

- Uses **`chrome.storage.sync`** (no server required).
- Syncs automatically across laptops signed into the **same Chrome Google profile** or **same Edge Microsoft profile** (Chrome and Edge do not sync directly with each other).
- Browser quotas: **8 KB per note/folder record** and **100 KB total**. Oversized notes are saved locally and flagged in the footer status bar.
- Upgrading from v0.1 automatically migrates your existing notes into folders (prepending `# Title` if a note had a title).
- Markdown uses a line-per-block model; nested lists are flattened on save.
- Sync logic is isolated in `sync.js` so it can be swapped to a GitHub Gist or Cloud API backend later without changing the UI.
