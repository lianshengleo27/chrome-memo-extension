(() => {
  const POPUP_SIZE_KEY = "qsn_popup_size";
  const MIN_W = 380;
  const MAX_W = 800;
  const MIN_H = 300;
  const MAX_H = 600;
  const DEFAULT_W = 680;
  const DEFAULT_H = 480;
  const SYNC_DEBOUNCE_MS = 1500;
  const MAX_FOLDERS = 30;
  const COLORS = ["paper", "yellow", "green", "blue", "pink", "slate"];
  const EDITOR_PLACEHOLDER = "Start typing…  (**bold**, _italic_, # heading, - list, [] task)";

  const WELCOME_MD = [
    "# Welcome 👋",
    "Notes render **as you type** — try `**bold**`, `_italic_`, `# Heading`, `- list` or `[] task`.",
    "- [ ] Select text and use the toolbar above",
    "- [ ] Click ⚙ next to the folder name to show 1–3 notes side by side",
    "- [ ] Drag the popup's left, right or bottom edge to resize it",
  ].join("\n");

  // ---------- Synchronous startup sizing (prevents popup flash) ----------
  const isWindowView = new URLSearchParams(location.search).get("view") === "window";
  if (isWindowView) {
    document.body.classList.remove("is-popup");
    document.body.classList.add("is-window");
  } else {
    let savedSize = null;
    try {
      savedSize = JSON.parse(localStorage.getItem(POPUP_SIZE_KEY) || "null");
    } catch {
      savedSize = null;
    }
    const w = clamp(Number(savedSize && savedSize.w) || DEFAULT_W, MIN_W, MAX_W);
    const h = clamp(Number(savedSize && savedSize.h) || DEFAULT_H, MIN_H, MAX_H);
    document.documentElement.style.setProperty("--w", `${w}px`);
    document.documentElement.style.setProperty("--h", `${h}px`);
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, Math.round(val)));
  }

  // ---------- State ----------
  const state = {
    folders: [],
    notes: new Map(), // noteId -> note
    activeFolderId: null,
    fontSize: "md",
    pendingSync: new Set(), // `${prefix}${id}`
    syncTimer: null,
    editors: new Map(), // noteId -> contenteditable element
    staleNoteIds: new Set(),
    activeNoteIdForSize: null,
    deleteFolderArmed: false,
    deleteFolderTimer: null,
    clearArmedNoteId: null,
    clearArmTimer: null,
    swatchNoteId: null,
    toastTimer: null,
    searchMatches: [],
    searchIndex: 0,
    bytesUsed: 0,
    bytesQuota: NoteStore.SYNC_TOTAL_LIMIT,
  };

  // ---------- DOM refs ----------
  const folderTabsEl = document.getElementById("folder-tabs");
  const folderMenuBtn = document.getElementById("folder-menu-btn");
  const folderMenuEl = document.getElementById("folder-menu");
  const newFolderBtn = document.getElementById("new-folder-btn");
  const deleteFolderBtn = document.getElementById("delete-folder-btn");
  const folderSettingsEl = document.getElementById("folder-settings");
  const fsCaretEl = document.getElementById("fs-caret");
  const folderNameInput = document.getElementById("folder-name-input");
  const slotTiles = Array.from(document.querySelectorAll(".slot-tile"));
  const visibleCountEl = document.getElementById("visible-count");
  const visibleUnitEl = document.getElementById("visible-unit");

  const searchBtn = document.getElementById("search-btn");
  const searchPanel = document.getElementById("search-panel");
  const searchInput = document.getElementById("search-input");
  const searchCloseBtn = document.getElementById("search-close-btn");
  const searchResults = document.getElementById("search-results");
  const popoutBtn = document.getElementById("popout-btn");

  const formatToolbar = document.getElementById("format-toolbar");
  const toolbarButtons = Array.from(formatToolbar.querySelectorAll(".tb-btn[data-cmd]"));
  const linkBtn = document.getElementById("link-btn");
  const linkPopover = document.getElementById("link-popover");
  const linkInput = document.getElementById("link-input");
  const linkApplyBtn = document.getElementById("link-apply-btn");
  const fontButtons = Array.from(document.querySelectorAll(".seg-btn[data-font]"));

  const notesGrid = document.getElementById("notes-grid");
  const swatchPopover = document.getElementById("swatch-popover");

  const syncStatusEl = document.getElementById("sync-status");
  const syncLabelEl = document.getElementById("sync-label");
  const toastLabelEl = document.getElementById("toast-label");
  const sizeLabelEl = document.getElementById("size-label");

  // ---------- Helpers ----------
  function getActiveFolder() {
    return state.folders.find((f) => f.id === state.activeFolderId) || null;
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function showToast(text, duration = 1800) {
    clearTimeout(state.toastTimer);
    toastLabelEl.textContent = text;
    if (duration > 0) {
      state.toastTimer = setTimeout(() => {
        toastLabelEl.textContent = "";
      }, duration);
    }
  }

  function setSyncStatus(status, message) {
    syncStatusEl.dataset.state = status;
    syncLabelEl.textContent = message;
  }

  function updateSizeLabel() {
    let noteId = state.activeNoteIdForSize;
    const focused = RichEditor.getLastFocused();
    if (focused && focused.dataset.noteId) {
      noteId = focused.dataset.noteId;
    }
    const note = noteId ? state.notes.get(noteId) : null;
    if (!note) {
      sizeLabelEl.textContent = "0 B / 8 KB";
      sizeLabelEl.classList.remove("is-warning");
      return;
    }
    const bytes = NoteStore.getRecordByteSize(NoteStore.NOTE_PREFIX, note);
    sizeLabelEl.textContent = `${formatBytes(bytes)} / 8 KB`;
    sizeLabelEl.classList.toggle("is-warning", bytes > NoteStore.SYNC_ITEM_LIMIT * 0.85);
    sizeLabelEl.title =
      `This note: ${formatBytes(bytes)} (limit: 8 KB per note)\n` +
      `Total sync used: ${formatBytes(state.bytesUsed)} / ${formatBytes(state.bytesQuota)}`;
  }

  function nextFolderName() {
    const used = new Set(state.folders.map((f) => f.name.trim().toLowerCase()));
    let n = 1;
    while (used.has(`folder ${n}`)) n++;
    return `Folder ${n}`;
  }

  // ---------- Popover Management ----------
  function closeAllPopovers(except = null) {
    if (except !== folderSettingsEl) folderSettingsEl.hidden = true;
    if (except !== folderMenuEl) {
      folderMenuEl.hidden = true;
      folderMenuBtn.setAttribute("aria-expanded", "false");
      clearTimeout(state.deleteFolderTimer);
      state.deleteFolderArmed = false;
    }
    if (except !== searchPanel) searchPanel.hidden = true;
    if (except !== linkPopover) linkPopover.hidden = true;
    if (except !== swatchPopover) {
      swatchPopover.hidden = true;
      state.swatchNoteId = null;
    }
  }

  function openFolderSettings(focusInput = false) {
    const folder = getActiveFolder();
    if (!folder) return;
    closeAllPopovers(folderSettingsEl);

    folderNameInput.value = folder.name;
    updateSlotTilesUI(folder);
    folderSettingsEl.hidden = false;

    // Position caret triangle directly under active tab's gear icon
    const gear = folderTabsEl.querySelector(".tab-btn.is-active .tab-gear");
    if (gear) {
      const appRect = document.querySelector(".app").getBoundingClientRect();
      const gearRect = gear.getBoundingClientRect();
      const popWidth = folderSettingsEl.offsetWidth || 244;
      const desiredLeft = gearRect.left - appRect.left + gearRect.width / 2 - 66;
      const left = clamp(desiredLeft, 8, Math.max(8, appRect.width - popWidth - 8));
      folderSettingsEl.style.left = `${left}px`;
      const caretLeft = clamp(gearRect.left - appRect.left + gearRect.width / 2 - left - 7, 14, popWidth - 28);
      fsCaretEl.style.left = `${caretLeft}px`;
    }

    if (focusInput) {
      folderNameInput.focus();
      folderNameInput.select();
    }
  }

  function updateSlotTilesUI(folder) {
    const count = folder.visible.filter(Boolean).length;
    slotTiles.forEach((tile, i) => {
      const on = Boolean(folder.visible[i]);
      tile.classList.toggle("is-selected", on);
      tile.setAttribute("aria-pressed", on ? "true" : "false");
    });
    visibleCountEl.textContent = String(count);
    visibleUnitEl.textContent = count === 1 ? "note" : "notes";
  }

  function openFolderMenu() {
    const folder = getActiveFolder();
    closeAllPopovers(folderMenuEl);
    folderMenuEl.hidden = false;
    folderMenuBtn.setAttribute("aria-expanded", "true");
    newFolderBtn.disabled = state.folders.length >= MAX_FOLDERS;
    deleteFolderBtn.disabled = state.folders.length <= 1;
    deleteFolderBtn.textContent = folder ? `− Delete “${folder.name}”` : "− Delete folder";

    const appRect = document.querySelector(".app").getBoundingClientRect();
    const btnRect = folderMenuBtn.getBoundingClientRect();
    const menuWidth = folderMenuEl.offsetWidth || 175;
    const left = clamp(btnRect.left - appRect.left, 8, Math.max(8, appRect.width - menuWidth - 8));
    folderMenuEl.style.left = `${left}px`;
  }

  function openSearch() {
    closeAllPopovers(searchPanel);
    searchPanel.hidden = false;
    searchInput.value = "";
    state.searchIndex = 0;
    renderSearchResults();
    searchInput.focus();
  }

  function openLinkPopover(editorEl) {
    const target = editorEl || RichEditor.getLastFocused() || firstVisibleEditor();
    if (!target) return;
    target.focus();
    RichEditor.saveRange();
    closeAllPopovers(linkPopover);
    linkPopover.hidden = false;

    const appRect = document.querySelector(".app").getBoundingClientRect();
    const btnRect = linkBtn.getBoundingClientRect();
    const popWidth = linkPopover.offsetWidth || 260;
    const left = clamp(btnRect.left - appRect.left - 80, 8, Math.max(8, appRect.width - popWidth - 8));
    linkPopover.style.left = `${left}px`;

    linkInput.value = "";
    linkInput.focus();
  }

  function openSwatchPopover(anchorBtn, noteId) {
    const note = state.notes.get(noteId);
    if (!note) return;
    if (!swatchPopover.hidden && state.swatchNoteId === noteId) {
      swatchPopover.hidden = true;
      state.swatchNoteId = null;
      return;
    }
    closeAllPopovers(swatchPopover);
    state.swatchNoteId = noteId;

    for (const sw of swatchPopover.querySelectorAll(".swatch")) {
      sw.classList.toggle("is-active", sw.dataset.color === (note.color || "paper"));
    }

    swatchPopover.hidden = false;
    const appRect = document.querySelector(".app").getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
    const popWidth = swatchPopover.offsetWidth || 168;
    const left = clamp(btnRect.right - appRect.left - popWidth, 8, Math.max(8, appRect.width - popWidth - 8));
    const top = Math.min(btnRect.bottom - appRect.top + 4, appRect.height - 64);
    swatchPopover.style.left = `${left}px`;
    swatchPopover.style.top = `${top}px`;
  }

  // ---------- Sync Queue ----------
  function scheduleSync(prefix, id) {
    state.pendingSync.add(`${prefix}${id}`);
    setSyncStatus("syncing", "Syncing…");
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(flushSync, SYNC_DEBOUNCE_MS);
  }

  async function flushSync() {
    clearTimeout(state.syncTimer);
    state.syncTimer = null;
    if (state.pendingSync.size === 0) return;

    const keys = Array.from(state.pendingSync);
    state.pendingSync.clear();

    const records = [];
    for (const key of keys) {
      if (NoteStore.isNoteKey(key)) {
        const id = key.slice(NoteStore.NOTE_PREFIX.length);
        const note = state.notes.get(id);
        if (note) records.push({ prefix: NoteStore.NOTE_PREFIX, record: { ...note } });
      } else if (NoteStore.isFolderKey(key)) {
        const id = key.slice(NoteStore.FOLDER_PREFIX.length);
        const folder = state.folders.find((f) => f.id === id);
        if (folder) records.push({ prefix: NoteStore.FOLDER_PREFIX, record: { ...folder } });
      }
    }

    if (records.length === 0) return;

    const res = await NoteStore.pushToSync(records);
    if (typeof res.bytesUsed === "number") {
      state.bytesUsed = res.bytesUsed;
    }
    if (state.pendingSync.size === 0) {
      setSyncStatus(res.status, res.message);
    }
    updateSizeLabel();
  }

  // ---------- Migration & Repair ----------
  async function ensureFolderStructure() {
    const localToSave = [];
    const syncToQueue = [];

    // 1. Repair existing folders (ensure 3 valid note slots and >=1 visible)
    for (const folder of state.folders) {
      let modified = false;
      if (!Array.isArray(folder.noteIds)) {
        folder.noteIds = [];
        modified = true;
      }
      while (folder.noteIds.length < 3) {
        const n = NoteStore.createNote({ color: "paper" });
        state.notes.set(n.id, n);
        localToSave.push({ prefix: NoteStore.NOTE_PREFIX, record: n });
        syncToQueue.push([NoteStore.NOTE_PREFIX, n.id]);
        folder.noteIds.push(n.id);
        modified = true;
      }
      if (folder.noteIds.length > 3) {
        folder.noteIds = folder.noteIds.slice(0, 3);
        modified = true;
      }
      for (let i = 0; i < 3; i++) {
        if (!state.notes.has(folder.noteIds[i])) {
          const n = NoteStore.createNote({ color: "paper" });
          state.notes.set(n.id, n);
          localToSave.push({ prefix: NoteStore.NOTE_PREFIX, record: n });
          syncToQueue.push([NoteStore.NOTE_PREFIX, n.id]);
          folder.noteIds[i] = n.id;
          modified = true;
        }
      }
      if (!Array.isArray(folder.visible) || folder.visible.length !== 3) {
        folder.visible = [true, true, false];
        modified = true;
      }
      if (!folder.visible.some(Boolean)) {
        folder.visible[0] = true;
        modified = true;
      }
      if (modified) {
        folder.updatedAt = Date.now();
        localToSave.push({ prefix: NoteStore.FOLDER_PREFIX, record: folder });
        syncToQueue.push([NoteStore.FOLDER_PREFIX, folder.id]);
      }
    }

    // 2. Migrate legacy v0.1 orphan notes (only those carrying a `title` property)
    const referencedIds = new Set();
    for (const folder of state.folders) {
      for (const id of folder.noteIds) referencedIds.add(id);
    }

    const legacyOrphans = [];
    for (const note of state.notes.values()) {
      if (!referencedIds.has(note.id) && Object.prototype.hasOwnProperty.call(note, "title")) {
        legacyOrphans.push(note);
      }
    }
    legacyOrphans.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    for (let i = 0; i < legacyOrphans.length; i += 3) {
      const chunk = legacyOrphans.slice(i, i + 3);
      const noteIds = [];
      const visible = [false, false, false];
      chunk.forEach((legacy, slot) => {
        const legacyTitle = String(legacy.title || "").trim();
        if (legacyTitle) {
          legacy.content = legacy.content
            ? `# ${legacyTitle}\n${legacy.content}`
            : `# ${legacyTitle}`;
        }
        delete legacy.title;
        if (!COLORS.includes(legacy.color)) legacy.color = "paper";
        legacy.updatedAt = Date.now();
        localToSave.push({ prefix: NoteStore.NOTE_PREFIX, record: legacy });
        syncToQueue.push([NoteStore.NOTE_PREFIX, legacy.id]);
        noteIds.push(legacy.id);
        visible[slot] = true;
      });
      while (noteIds.length < 3) {
        const empty = NoteStore.createNote({ color: "paper" });
        state.notes.set(empty.id, empty);
        localToSave.push({ prefix: NoteStore.NOTE_PREFIX, record: empty });
        syncToQueue.push([NoteStore.NOTE_PREFIX, empty.id]);
        noteIds.push(empty.id);
      }
      const migratedFolder = NoteStore.createFolder({
        name: nextFolderName(),
        noteIds,
        visible,
      });
      state.folders.push(migratedFolder);
      localToSave.push({ prefix: NoteStore.FOLDER_PREFIX, record: migratedFolder });
      syncToQueue.push([NoteStore.FOLDER_PREFIX, migratedFolder.id]);
    }

    // 3. First run with no folders at all -> seed Folder 1 with welcome note
    if (state.folders.length === 0) {
      const welcome = NoteStore.createNote({ color: "paper", content: WELCOME_MD });
      const second = NoteStore.createNote({ color: "yellow", content: "" });
      const third = NoteStore.createNote({ color: "blue", content: "" });
      [welcome, second, third].forEach((n) => {
        state.notes.set(n.id, n);
        localToSave.push({ prefix: NoteStore.NOTE_PREFIX, record: n });
        syncToQueue.push([NoteStore.NOTE_PREFIX, n.id]);
      });
      const folder = NoteStore.createFolder({
        name: "Folder 1",
        noteIds: [welcome.id, second.id, third.id],
        visible: [true, true, false],
      });
      state.folders.push(folder);
      localToSave.push({ prefix: NoteStore.FOLDER_PREFIX, record: folder });
      syncToQueue.push([NoteStore.FOLDER_PREFIX, folder.id]);
    }

    if (localToSave.length > 0) {
      await NoteStore.saveLocal(localToSave);
      for (const [prefix, id] of syncToQueue) {
        scheduleSync(prefix, id);
      }
    }
  }

  // ---------- Rendering ----------
  function renderTabs() {
    folderTabsEl.textContent = "";
    for (const folder of state.folders) {
      const isActive = folder.id === state.activeFolderId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.className = "tab-btn";
      if (isActive) btn.classList.add("is-active");
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      btn.title = folder.name;

      const nameSpan = document.createElement("span");
      nameSpan.className = "tab-name";
      nameSpan.textContent = folder.name;
      btn.appendChild(nameSpan);

      if (isActive) {
        const gear = document.createElement("span");
        gear.className = "tab-gear";
        gear.role = "button";
        gear.tabIndex = 0;
        gear.title = "Folder Settings";
        gear.setAttribute("aria-label", "Folder Settings");
        gear.innerHTML =
          '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
          '<path d="M6.6 1.8h2.8l.3 1.7a4.8 4.8 0 0 1 1.2.7l1.6-.6 1.4 2.4-1.3 1.1a4.8 4.8 0 0 1 0 1.4l1.3 1.1-1.4 2.4-1.6-.6a4.8 4.8 0 0 1-1.2.7l-.3 1.7H6.6l-.3-1.7a4.8 4.8 0 0 1-1.2-.7l-1.6.6-1.4-2.4 1.3-1.1a4.8 4.8 0 0 1 0-1.4L2.1 6l1.4-2.4 1.6.6a4.8 4.8 0 0 1 1.2-.7l.3-1.7z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>' +
          '<circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.35"/>' +
          "</svg>";
        gear.addEventListener("click", (e) => {
          e.stopPropagation();
          if (folderSettingsEl.hidden) {
            openFolderSettings(false);
          } else {
            folderSettingsEl.hidden = true;
          }
        });
        gear.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            openFolderSettings(true);
          }
        });
        btn.appendChild(gear);
      }

      btn.addEventListener("click", () => {
        if (folder.id !== state.activeFolderId) {
          switchToFolder(folder.id);
        }
      });

      btn.addEventListener("dblclick", () => {
        if (folder.id !== state.activeFolderId) {
          switchToFolder(folder.id);
        }
        openFolderSettings(true);
      });

      folderTabsEl.appendChild(btn);
    }

    const activeTab = folderTabsEl.querySelector(".tab-btn.is-active");
    if (activeTab) {
      activeTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  function buildColumn(note) {
    const col = document.createElement("div");
    col.className = "note-col";
    col.dataset.color = COLORS.includes(note.color) ? note.color : "paper";
    col.dataset.noteId = note.id;

    // Hover/focus tools
    const tools = document.createElement("div");
    tools.className = "col-tools";

    const colorBtn = document.createElement("button");
    colorBtn.type = "button";
    colorBtn.className = "col-tool-btn";
    colorBtn.title = "Note color";
    colorBtn.setAttribute("aria-label", "Note color");
    const colorDot = document.createElement("span");
    colorDot.className = "col-color-dot";
    colorBtn.appendChild(colorDot);
    colorBtn.addEventListener("mousedown", (e) => e.preventDefault());
    colorBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openSwatchPopover(colorBtn, note.id);
    });

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "col-tool-btn";
    copyBtn.title = "Copy note as Markdown";
    copyBtn.setAttribute("aria-label", "Copy note");
    copyBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
      '<rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
      '<path d="M10.5 5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H5" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
      "</svg>";
    copyBtn.addEventListener("mousedown", (e) => e.preventDefault());
    copyBtn.addEventListener("click", async () => {
      const current = state.notes.get(note.id);
      try {
        await navigator.clipboard.writeText((current && current.content) || "");
        showToast("Copied!");
      } catch {
        showToast("Copy failed");
      }
    });

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "col-tool-btn danger";
    clearBtn.title = "Clear note";
    clearBtn.setAttribute("aria-label", "Clear note");
    clearBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
      '<path d="M2.5 4h11M6 4V2.8A.8.8 0 0 1 6.8 2h2.4a.8.8 0 0 1 .8.8V4M4.5 4l.6 9.1a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9L11.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>";
    clearBtn.addEventListener("mousedown", (e) => e.preventDefault());
    clearBtn.addEventListener("click", async () => {
      const current = state.notes.get(note.id);
      if (!current) return;
      if (current.content.trim() !== "" && state.clearArmedNoteId !== note.id) {
        state.clearArmedNoteId = note.id;
        showToast("Click trash again to clear", 2400);
        clearTimeout(state.clearArmTimer);
        state.clearArmTimer = setTimeout(() => {
          state.clearArmedNoteId = null;
        }, 2400);
        return;
      }
      clearTimeout(state.clearArmTimer);
      state.clearArmedNoteId = null;
      current.content = "";
      current.updatedAt = Date.now();
      const ed = state.editors.get(note.id);
      if (ed) RichEditor.setMarkdown(ed, "");
      await NoteStore.saveLocal([{ prefix: NoteStore.NOTE_PREFIX, record: current }]);
      scheduleSync(NoteStore.NOTE_PREFIX, current.id);
      updateSizeLabel();
      showToast("Note cleared");
    });

    tools.appendChild(colorBtn);
    tools.appendChild(copyBtn);
    tools.appendChild(clearBtn);

    // Editor
    const editor = document.createElement("div");
    editor.className = "editor";
    editor.dataset.noteId = note.id;
    editor.dataset.placeholder = EDITOR_PLACEHOLDER;

    RichEditor.attach(
      editor,
      async (md) => {
        const current = state.notes.get(note.id);
        if (!current) return;
        if (md !== current.content) {
          current.content = md;
          current.updatedAt = Date.now();
          await NoteStore.saveLocal([{ prefix: NoteStore.NOTE_PREFIX, record: current }]);
          scheduleSync(NoteStore.NOTE_PREFIX, current.id);
          updateSizeLabel();
        }
      },
      (ed) => openLinkPopover(ed)
    );

    editor.addEventListener("focus", () => {
      state.activeNoteIdForSize = note.id;
      updateSizeLabel();
      updateToolbarState();
    });

    editor.addEventListener("blur", () => {
      if (state.staleNoteIds.has(note.id)) {
        state.staleNoteIds.delete(note.id);
        const latest = state.notes.get(note.id);
        if (latest) RichEditor.setMarkdown(editor, latest.content);
      }
    });

    RichEditor.setMarkdown(editor, note.content || "");
    state.editors.set(note.id, editor);

    col.appendChild(tools);
    col.appendChild(editor);
    return col;
  }

  function renderGrid() {
    const folder = getActiveFolder();
    notesGrid.textContent = "";
    state.editors.clear();
    if (!folder) return;

    const visibleNotes = [];
    for (let i = 0; i < 3; i++) {
      if (folder.visible[i]) {
        const n = state.notes.get(folder.noteIds[i]);
        if (n) visibleNotes.push(n);
      }
    }

    if (visibleNotes.length === 0) {
      const fallback = state.notes.get(folder.noteIds[0]);
      if (fallback) visibleNotes.push(fallback);
    }

    notesGrid.style.setProperty("--cols", String(visibleNotes.length));
    for (const note of visibleNotes) {
      notesGrid.appendChild(buildColumn(note));
    }

    if (!visibleNotes.some((n) => n.id === state.activeNoteIdForSize)) {
      state.activeNoteIdForSize = visibleNotes[0] ? visibleNotes[0].id : null;
    }
    updateSizeLabel();
  }

  function renderFontSize() {
    document.body.dataset.font = state.fontSize;
    for (const btn of fontButtons) {
      btn.classList.toggle("is-active", btn.dataset.font === state.fontSize);
    }
  }

  function updateToolbarState() {
    const active = RichEditor.getActiveStates();
    for (const btn of toolbarButtons) {
      btn.classList.toggle("is-active", active.has(btn.dataset.cmd));
    }
  }

  function firstVisibleEditor() {
    const first = state.editors.values().next();
    return first.done ? null : first.value;
  }

  function renderAll() {
    renderTabs();
    renderFontSize();
    renderGrid();
    updateToolbarState();
  }

  // ---------- Folder Actions ----------
  async function switchToFolder(folderId) {
    closeAllPopovers();
    state.activeFolderId = folderId;
    await NoteStore.saveActiveFolderId(folderId);
    renderTabs();
    renderGrid();
    const first = firstVisibleEditor();
    if (first) first.focus();
  }

  async function createNewFolder() {
    if (state.folders.length >= MAX_FOLDERS) return;
    closeAllPopovers();
    const n1 = NoteStore.createNote({ color: "paper" });
    const n2 = NoteStore.createNote({ color: "yellow" });
    const n3 = NoteStore.createNote({ color: "blue" });
    const folder = NoteStore.createFolder({
      name: nextFolderName(),
      noteIds: [n1.id, n2.id, n3.id],
      visible: [true, true, false],
    });
    [n1, n2, n3].forEach((n) => state.notes.set(n.id, n));
    state.folders.push(folder);
    state.activeFolderId = folder.id;

    await Promise.all([
      NoteStore.saveLocal([
        { prefix: NoteStore.NOTE_PREFIX, record: n1 },
        { prefix: NoteStore.NOTE_PREFIX, record: n2 },
        { prefix: NoteStore.NOTE_PREFIX, record: n3 },
        { prefix: NoteStore.FOLDER_PREFIX, record: folder },
      ]),
      NoteStore.saveActiveFolderId(folder.id),
    ]);

    scheduleSync(NoteStore.NOTE_PREFIX, n1.id);
    scheduleSync(NoteStore.NOTE_PREFIX, n2.id);
    scheduleSync(NoteStore.NOTE_PREFIX, n3.id);
    scheduleSync(NoteStore.FOLDER_PREFIX, folder.id);

    renderAll();
    const first = firstVisibleEditor();
    if (first) first.focus();
  }

  async function deleteActiveFolder() {
    if (state.folders.length <= 1) return;
    const folder = getActiveFolder();
    if (!folder) return;

    if (!state.deleteFolderArmed) {
      state.deleteFolderArmed = true;
      deleteFolderBtn.textContent = "Click again to delete";
      showToast("Click again to delete folder", 2500);
      clearTimeout(state.deleteFolderTimer);
      state.deleteFolderTimer = setTimeout(() => {
        state.deleteFolderArmed = false;
        const cur = getActiveFolder();
        deleteFolderBtn.textContent = cur ? `− Delete “${cur.name}”` : "− Delete folder";
      }, 2500);
      return;
    }

    clearTimeout(state.deleteFolderTimer);
    state.deleteFolderArmed = false;
    closeAllPopovers();

    const idx = state.folders.findIndex((f) => f.id === folder.id);
    state.folders.splice(idx, 1);

    const toDelete = [{ prefix: NoteStore.FOLDER_PREFIX, id: folder.id }];
    state.pendingSync.delete(`${NoteStore.FOLDER_PREFIX}${folder.id}`);
    for (const id of folder.noteIds) {
      state.notes.delete(id);
      state.pendingSync.delete(`${NoteStore.NOTE_PREFIX}${id}`);
      toDelete.push({ prefix: NoteStore.NOTE_PREFIX, id });
    }

    const next = state.folders[Math.min(idx, state.folders.length - 1)];
    state.activeFolderId = next.id;
    await NoteStore.saveActiveFolderId(next.id);

    setSyncStatus("syncing", "Syncing…");
    const res = await NoteStore.deleteRecords(toDelete);
    if (typeof res.bytesUsed === "number") state.bytesUsed = res.bytesUsed;
    setSyncStatus(res.status, res.message);

    renderAll();
    showToast("Folder deleted");
  }

  // ---------- Search ----------
  function renderSearchResults() {
    const q = searchInput.value.trim().toLowerCase();
    const matches = [];
    for (const folder of state.folders) {
      folder.noteIds.forEach((noteId, slot) => {
        const note = state.notes.get(noteId);
        if (!note) return;
        const title = MarkdownLite.deriveTitle(note);
        const content = note.content || "";
        if (!q || title.toLowerCase().includes(q) || content.toLowerCase().includes(q) || folder.name.toLowerCase().includes(q)) {
          matches.push({ folder, note, slot, title });
        }
      });
    }

    state.searchMatches = matches;
    if (state.searchIndex >= matches.length) {
      state.searchIndex = Math.max(0, matches.length - 1);
    }

    searchResults.textContent = "";
    if (matches.length === 0) {
      const li = document.createElement("li");
      li.className = "search-empty";
      li.textContent = "No matching notes.";
      searchResults.appendChild(li);
      return;
    }

    matches.forEach((item, idx) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-result-item";
      if (idx === state.searchIndex) btn.classList.add("is-active");

      const titleEl = document.createElement("div");
      titleEl.className = "search-result-title";
      const fSpan = document.createElement("span");
      fSpan.className = "search-result-folder";
      fSpan.textContent = `${item.folder.name} ·`;
      titleEl.appendChild(fSpan);
      titleEl.appendChild(document.createTextNode(` ${item.title}`));

      const snipEl = document.createElement("div");
      snipEl.className = "search-result-snippet";
      snipEl.textContent = (item.note.content || "").replace(/\s+/g, " ").trim().slice(0, 72) || "(empty note)";

      btn.appendChild(titleEl);
      btn.appendChild(snipEl);
      btn.addEventListener("click", () => jumpToSearchItem(item));
      li.appendChild(btn);
      searchResults.appendChild(li);
    });
  }

  async function jumpToSearchItem(item) {
    closeAllPopovers();
    state.activeFolderId = item.folder.id;
    await NoteStore.saveActiveFolderId(item.folder.id);

    if (!item.folder.visible[item.slot]) {
      item.folder.visible[item.slot] = true;
      item.folder.updatedAt = Date.now();
      await NoteStore.saveLocal([{ prefix: NoteStore.FOLDER_PREFIX, record: item.folder }]);
      scheduleSync(NoteStore.FOLDER_PREFIX, item.folder.id);
    }

    renderTabs();
    renderGrid();
    const editor = state.editors.get(item.note.id);
    if (editor) RichEditor.focusEditorAtEnd(editor);
  }

  // ---------- Event Wiring ----------
  folderTabsEl.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        folderTabsEl.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false }
  );

  folderMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (folderMenuEl.hidden) openFolderMenu();
    else closeAllPopovers();
  });

  newFolderBtn.addEventListener("click", createNewFolder);
  deleteFolderBtn.addEventListener("click", deleteActiveFolder);

  folderNameInput.addEventListener("input", async () => {
    const folder = getActiveFolder();
    if (!folder) return;
    folder.name = folderNameInput.value.trim() || "Untitled";
    folder.updatedAt = Date.now();
    renderTabs();
    await NoteStore.saveLocal([{ prefix: NoteStore.FOLDER_PREFIX, record: folder }]);
    scheduleSync(NoteStore.FOLDER_PREFIX, folder.id);
  });

  folderNameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      folderSettingsEl.hidden = true;
    }
  });

  slotTiles.forEach((tile) => {
    tile.addEventListener("click", async () => {
      const folder = getActiveFolder();
      if (!folder) return;
      const slot = Number(tile.dataset.slot);
      const nextVal = !folder.visible[slot];

      if (!nextVal && folder.visible.filter(Boolean).length <= 1) {
        folderSettingsEl.classList.remove("shake");
        void folderSettingsEl.offsetWidth;
        folderSettingsEl.classList.add("shake");
        showToast("At least one note must stay visible", 2200);
        return;
      }

      folder.visible[slot] = nextVal;
      folder.updatedAt = Date.now();
      updateSlotTilesUI(folder);
      renderGrid();
      await NoteStore.saveLocal([{ prefix: NoteStore.FOLDER_PREFIX, record: folder }]);
      scheduleSync(NoteStore.FOLDER_PREFIX, folder.id);
    });
  });

  searchBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (searchPanel.hidden) openSearch();
    else closeAllPopovers();
  });
  searchCloseBtn.addEventListener("click", () => closeAllPopovers());
  searchInput.addEventListener("input", () => {
    state.searchIndex = 0;
    renderSearchResults();
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (state.searchMatches.length > 0) {
        state.searchIndex = (state.searchIndex + 1) % state.searchMatches.length;
        renderSearchResults();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (state.searchMatches.length > 0) {
        state.searchIndex =
          (state.searchIndex - 1 + state.searchMatches.length) % state.searchMatches.length;
        renderSearchResults();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = state.searchMatches[state.searchIndex];
      if (target) jumpToSearchItem(target);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeAllPopovers();
    }
  });

  popoutBtn.addEventListener("click", async () => {
    await flushSync();
    const url = chrome.runtime.getURL("popup.html?view=window");
    if (chrome.windows && chrome.windows.create) {
      await chrome.windows.create({ url, type: "popup", width: 900, height: 620 });
      window.close();
    } else {
      window.open(url, "_blank", "width=900,height=620");
    }
  });

  // Formatting toolbar buttons (preventDefault on mousedown preserves editor selection)
  for (const btn of toolbarButtons) {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const cmd = btn.dataset.cmd;
      if (cmd === "link") {
        openLinkPopover();
        return;
      }
      let target = RichEditor.getLastFocused();
      if (!target) {
        target = firstVisibleEditor();
        if (target) RichEditor.focusEditorAtEnd(target);
      }
      if (target) {
        RichEditor.runCommand(cmd, null, target);
        updateToolbarState();
      }
    });
  }

  function applyLinkFromPopover() {
    const url = linkInput.value.trim();
    const target = RichEditor.getLastFocused() || firstVisibleEditor();
    linkPopover.hidden = true;
    if (url && target) {
      RichEditor.runCommand("link", url, target);
    } else if (target) {
      target.focus();
      RichEditor.restoreRange();
    }
  }
  linkApplyBtn.addEventListener("click", applyLinkFromPopover);
  linkInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyLinkFromPopover();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      linkPopover.hidden = true;
      const target = RichEditor.getLastFocused();
      if (target) {
        target.focus();
        RichEditor.restoreRange();
      }
    }
  });

  for (const btn of fontButtons) {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", async () => {
      state.fontSize = btn.dataset.font;
      renderFontSize();
      await NoteStore.saveMeta({ fontSize: state.fontSize });
    });
  }

  swatchPopover.addEventListener("click", async (e) => {
    const sw = e.target.closest(".swatch[data-color]");
    if (!sw || !state.swatchNoteId) return;
    const note = state.notes.get(state.swatchNoteId);
    if (!note) return;
    note.color = sw.dataset.color;
    note.updatedAt = Date.now();
    const col = notesGrid.querySelector(`.note-col[data-note-id="${note.id}"]`);
    if (col) col.dataset.color = note.color;
    swatchPopover.hidden = true;
    state.swatchNoteId = null;
    await NoteStore.saveLocal([{ prefix: NoteStore.NOTE_PREFIX, record: note }]);
    scheduleSync(NoteStore.NOTE_PREFIX, note.id);
  });

  // Close popovers on outside click
  document.addEventListener("mousedown", (e) => {
    const insidePopover =
      folderSettingsEl.contains(e.target) ||
      folderMenuEl.contains(e.target) ||
      searchPanel.contains(e.target) ||
      linkPopover.contains(e.target) ||
      swatchPopover.contains(e.target) ||
      e.target.closest(".tab-gear") ||
      e.target.closest("#folder-menu-btn") ||
      e.target.closest("#search-btn") ||
      e.target.closest("#link-btn") ||
      e.target.closest(".col-tool-btn");
    if (!insidePopover) {
      closeAllPopovers();
    }
  });

  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const node = sel.anchorNode;
    const el = node && node.nodeType === 3 ? node.parentElement : node;
    if (el && el.closest && el.closest(".editor")) {
      updateToolbarState();
    }
  });

  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      if (searchPanel.hidden) openSearch();
      else closeAllPopovers();
      return;
    }
    if (e.altKey && !mod && /^[1-9]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      if (state.folders[idx]) {
        e.preventDefault();
        switchToFolder(state.folders[idx].id);
      }
      return;
    }
    if (e.key === "Escape") {
      const anyOpen =
        !folderSettingsEl.hidden ||
        !folderMenuEl.hidden ||
        !searchPanel.hidden ||
        !linkPopover.hidden ||
        !swatchPopover.hidden;
      if (anyOpen) {
        e.preventDefault();
        closeAllPopovers();
      }
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSync();
  });
  window.addEventListener("pagehide", flushSync);

  // ---------- Custom Popup Resize Handles ----------
  if (!isWindowView) {
    let resizeState = null;
    let resizeRaf = null;

    document.querySelectorAll(".resize-handle").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const curW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--w"), 10) || window.innerWidth;
        const curH = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--h"), 10) || window.innerHeight;
        resizeState = {
          edge: handle.dataset.edge,
          startX: e.screenX,
          startY: e.screenY,
          startW: curW,
          startH: curH,
          w: curW,
          h: curH,
        };
        document.body.classList.add("is-resizing");
        document.body.style.cursor = getComputedStyle(handle).cursor;
      });

      handle.addEventListener("pointermove", (e) => {
        if (!resizeState) return;
        const dx = e.screenX - resizeState.startX;
        const dy = e.screenY - resizeState.startY;
        const edge = resizeState.edge;
        let nextW = resizeState.startW;
        let nextH = resizeState.startH;

        if (edge.includes("left")) nextW = resizeState.startW - dx;
        if (edge.includes("right")) nextW = resizeState.startW + dx;
        if (edge.includes("bottom")) nextH = resizeState.startH + dy;

        resizeState.w = clamp(nextW, MIN_W, MAX_W);
        resizeState.h = clamp(nextH, MIN_H, MAX_H);

        if (!resizeRaf) {
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = null;
            if (!resizeState) return;
            document.documentElement.style.setProperty("--w", `${resizeState.w}px`);
            document.documentElement.style.setProperty("--h", `${resizeState.h}px`);
          });
        }
      });

      const endResize = () => {
        if (!resizeState) return;
        try {
          localStorage.setItem(
            POPUP_SIZE_KEY,
            JSON.stringify({ w: resizeState.w, h: resizeState.h })
          );
        } catch {
          // Ignore quota/storage errors
        }
        resizeState = null;
        document.body.classList.remove("is-resizing");
        document.body.style.cursor = "";
      };

      handle.addEventListener("pointerup", endResize);
      handle.addEventListener("pointercancel", endResize);
    });
  }

  // ---------- Remote Sync Listener ----------
  function subscribeToSyncUpdates() {
    NoteStore.subscribeRemoteChanges(async (changes) => {
      let tabsDirty = false;
      let gridDirty = false;
      const localUpdates = [];

      for (const [key, change] of Object.entries(changes)) {
        if (key === NoteStore.META_KEY && change.newValue && change.newValue.fontSize) {
          state.fontSize = change.newValue.fontSize;
          renderFontSize();
          continue;
        }
        if (state.pendingSync.has(key)) continue;

        const incoming = change.newValue;

        if (NoteStore.isNoteKey(key)) {
          const noteId = key.slice(NoteStore.NOTE_PREFIX.length);
          if (!incoming || incoming.deletedAt) {
            state.notes.delete(noteId);
            continue;
          }
          const existing = state.notes.get(noteId);
          if (!existing || (incoming.updatedAt || 0) > (existing.updatedAt || 0)) {
            state.notes.set(noteId, incoming);
            localUpdates.push({ prefix: NoteStore.NOTE_PREFIX, record: incoming });

            const editor = state.editors.get(noteId);
            if (editor) {
              if (document.activeElement === editor) {
                state.staleNoteIds.add(noteId);
              } else {
                RichEditor.setMarkdown(editor, incoming.content || "");
                const col = editor.closest(".note-col");
                if (col) col.dataset.color = COLORS.includes(incoming.color) ? incoming.color : "paper";
              }
            }
          }
        } else if (NoteStore.isFolderKey(key)) {
          const folderId = key.slice(NoteStore.FOLDER_PREFIX.length);
          const idx = state.folders.findIndex((f) => f.id === folderId);
          if (!incoming || incoming.deletedAt) {
            if (idx !== -1) {
              state.folders.splice(idx, 1);
              tabsDirty = true;
              if (folderId === state.activeFolderId) gridDirty = true;
            }
            continue;
          }
          if (idx === -1) {
            state.folders.push(incoming);
            localUpdates.push({ prefix: NoteStore.FOLDER_PREFIX, record: incoming });
            tabsDirty = true;
          } else if ((incoming.updatedAt || 0) > (state.folders[idx].updatedAt || 0)) {
            const prevVis = JSON.stringify(state.folders[idx].visible);
            const prevIds = JSON.stringify(state.folders[idx].noteIds);
            state.folders[idx] = incoming;
            localUpdates.push({ prefix: NoteStore.FOLDER_PREFIX, record: incoming });
            tabsDirty = true;
            if (
              folderId === state.activeFolderId &&
              (prevVis !== JSON.stringify(incoming.visible) ||
                prevIds !== JSON.stringify(incoming.noteIds))
            ) {
              gridDirty = true;
            }
          }
        }
      }

      if (localUpdates.length > 0) {
        await NoteStore.saveLocal(localUpdates);
      }
      if (tabsDirty) {
        state.folders.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        if (!state.folders.some((f) => f.id === state.activeFolderId)) {
          state.activeFolderId = state.folders[0] ? state.folders[0].id : null;
          gridDirty = true;
        }
        renderTabs();
      }
      if (gridDirty) {
        renderGrid();
      }
      state.bytesUsed = await NoteStore.getSyncBytesUsed();
      updateSizeLabel();
    });
  }

  // ---------- Init ----------
  async function init() {
    const loaded = await NoteStore.loadAll();
    state.notes = loaded.notes;
    state.folders = loaded.folders;
    state.fontSize = loaded.meta.fontSize || "md";
    state.bytesUsed = loaded.sync.bytesUsed || 0;
    state.bytesQuota = loaded.sync.bytesQuota || NoteStore.SYNC_TOTAL_LIMIT;

    await ensureFolderStructure();

    if (loaded.activeFolderId && state.folders.some((f) => f.id === loaded.activeFolderId)) {
      state.activeFolderId = loaded.activeFolderId;
    } else {
      state.activeFolderId = state.folders[0].id;
    }

    setSyncStatus(loaded.sync.status, loaded.sync.message);
    renderAll();
    const first = firstVisibleEditor();
    if (first) first.focus();
    subscribeToSyncUpdates();
  }

  init();
})();
