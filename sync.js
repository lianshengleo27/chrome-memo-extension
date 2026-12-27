/**
 * Pluggable note & folder storage/sync layer.
 *
 * Current backend: chrome.storage.sync (zero server).
 * Future backends (e.g. GitHub Gist, Cloudflare Worker, Supabase) can replace
 * the remote read/write calls below without changing popup.js.
 */
(function () {
  const NOTE_PREFIX = "note_";
  const FOLDER_PREFIX = "folder_";
  const META_KEY = "meta";
  const LOCAL_ACTIVE_FOLDER_KEY = "ui_active_folder_id";
  const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  const SYNC_ITEM_LIMIT =
    (chrome.storage.sync && chrome.storage.sync.QUOTA_BYTES_PER_ITEM) || 8192;
  const SYNC_TOTAL_LIMIT =
    (chrome.storage.sync && chrome.storage.sync.QUOTA_BYTES) || 102400;

  const encoder = new TextEncoder();

  function recordKey(prefix, id) {
    return `${prefix}${id}`;
  }

  function isNoteKey(key) {
    return key.startsWith(NOTE_PREFIX);
  }

  function isFolderKey(key) {
    return key.startsWith(FOLDER_PREFIX);
  }

  function isManagedKey(key) {
    return isNoteKey(key) || isFolderKey(key);
  }

  function byteSizeOfEntry(key, value) {
    return encoder.encode(JSON.stringify({ [key]: value })).length;
  }

  function getRecordByteSize(prefix, record) {
    return byteSizeOfEntry(recordKey(prefix, record.id), record);
  }

  function generateId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function mergeRecord(localRec, remoteRec) {
    if (!localRec) return remoteRec;
    if (!remoteRec) return localRec;
    const localTime = Number(localRec.updatedAt || localRec.deletedAt || 0);
    const remoteTime = Number(remoteRec.updatedAt || remoteRec.deletedAt || 0);
    return remoteTime >= localTime ? remoteRec : localRec;
  }

  function isExpiredTombstone(record, now) {
    return Boolean(record && record.deletedAt && now - record.deletedAt > TOMBSTONE_TTL_MS);
  }

  function createNote(overrides = {}) {
    const now = Date.now();
    return {
      id: overrides.id || generateId(),
      content: overrides.content ?? "",
      color: overrides.color || "paper",
      createdAt: overrides.createdAt || now,
      updatedAt: overrides.updatedAt || now,
    };
  }

  function createFolder(overrides = {}) {
    const now = Date.now();
    return {
      id: overrides.id || generateId(),
      name: overrides.name || "Folder 1",
      noteIds: Array.isArray(overrides.noteIds) ? overrides.noteIds.slice(0, 3) : [],
      visible: Array.isArray(overrides.visible)
        ? overrides.visible.slice(0, 3).map(Boolean)
        : [true, true, false],
      createdAt: overrides.createdAt || now,
      updatedAt: overrides.updatedAt || now,
    };
  }

  async function getSyncBytesUsed() {
    try {
      return await chrome.storage.sync.getBytesInUse(null);
    } catch {
      return 0;
    }
  }

  function classifySyncError(err) {
    const msg = String((err && err.message) || err || "");
    if (/QUOTA_BYTES_PER_ITEM/i.test(msg)) {
      return {
        status: "too_large",
        message: "Note exceeds 8 KB sync limit (saved locally)",
      };
    }
    if (/QUOTA_BYTES/i.test(msg)) {
      return {
        status: "quota_exceeded",
        message: "Sync storage full (saved locally)",
      };
    }
    if (/MAX_WRITE_OPERATIONS/i.test(msg)) {
      return {
        status: "rate_limited",
        message: "Sync paused briefly (saved locally)",
      };
    }
    return {
      status: "error",
      message: "Sync error (saved locally)",
    };
  }

  /**
   * Load local + remote data, merge notes & folders by updatedAt, prune expired
   * tombstones, and push newer local records to sync in a single batch.
   */
  async function loadAll() {
    const [localAll, syncAll] = await Promise.all([
      chrome.storage.local.get(null),
      chrome.storage.sync.get(null).catch(() => ({})),
    ]);

    const now = Date.now();
    const mergedMap = new Map();
    const allKeys = new Set([
      ...Object.keys(localAll || {}),
      ...Object.keys(syncAll || {}),
    ]);

    const localUpdates = {};
    const syncUpdates = {};
    const localRemovals = [];
    const syncRemovals = [];
    let skippedTooLarge = false;

    for (const key of allKeys) {
      if (!isManagedKey(key)) continue;

      const localRec = localAll[key];
      const remoteRec = syncAll[key];
      const winner = mergeRecord(localRec, remoteRec);
      if (!winner) continue;

      if (isExpiredTombstone(winner, now)) {
        if (localRec) localRemovals.push(key);
        if (remoteRec) syncRemovals.push(key);
        continue;
      }

      mergedMap.set(key, winner);

      const winnerTime = Number(winner.updatedAt || winner.deletedAt || 0);
      const localTime = localRec ? Number(localRec.updatedAt || localRec.deletedAt || 0) : -1;
      const remoteTime = remoteRec ? Number(remoteRec.updatedAt || remoteRec.deletedAt || 0) : -1;

      if (winnerTime > localTime) {
        localUpdates[key] = winner;
      }
      if (winnerTime > remoteTime) {
        if (byteSizeOfEntry(key, winner) <= SYNC_ITEM_LIMIT) {
          syncUpdates[key] = winner;
        } else {
          skippedTooLarge = true;
        }
      }
    }

    if (Object.keys(localUpdates).length > 0) {
      await chrome.storage.local.set(localUpdates);
    }
    if (localRemovals.length > 0) {
      await chrome.storage.local.remove(localRemovals);
    }

    let syncStatus = skippedTooLarge
      ? { status: "too_large", message: "Some notes exceed 8 KB sync limit (saved locally)" }
      : { status: "synced", message: "Synced" };

    if (syncRemovals.length > 0) {
      chrome.storage.sync.remove(syncRemovals).catch(() => {});
    }
    if (Object.keys(syncUpdates).length > 0) {
      try {
        await chrome.storage.sync.set(syncUpdates);
      } catch (err) {
        syncStatus = classifySyncError(err);
      }
    }

    const localMeta = localAll[META_KEY] || {};
    const syncMeta = syncAll[META_KEY] || {};
    const meta = mergeRecord(
      localMeta.updatedAt ? localMeta : { fontSize: "md", updatedAt: 0 },
      syncMeta.updatedAt ? syncMeta : { fontSize: "md", updatedAt: 0 }
    );

    const activeFolderId = localAll[LOCAL_ACTIVE_FOLDER_KEY] || null;
    const notes = new Map();
    const folders = [];

    for (const [key, rec] of mergedMap.entries()) {
      if (rec.deletedAt) continue;
      if (isNoteKey(key)) {
        notes.set(rec.id, rec);
      } else if (isFolderKey(key)) {
        folders.push(rec);
      }
    }

    folders.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    const bytesUsed = await getSyncBytesUsed();

    return {
      notes,
      folders,
      meta: { fontSize: meta.fontSize || "md", updatedAt: meta.updatedAt || 0 },
      activeFolderId,
      sync: {
        ...syncStatus,
        bytesUsed,
        bytesQuota: SYNC_TOTAL_LIMIT,
        itemLimit: SYNC_ITEM_LIMIT,
      },
    };
  }

  /**
   * Save one or more records to local storage in a single call.
   * @param {Array<{prefix: string, record: object}>} records
   */
  async function saveLocal(records) {
    if (!records || records.length === 0) return;
    const payload = {};
    for (const { prefix, record } of records) {
      payload[recordKey(prefix, record.id)] = record;
    }
    await chrome.storage.local.set(payload);
  }

  /**
   * Push one or more records to chrome.storage.sync in a single call,
   * skipping items exceeding the 8 KB per-item limit.
   * @param {Array<{prefix: string, record: object}>} records
   */
  async function pushToSync(records) {
    if (!records || records.length === 0) {
      return {
        status: "synced",
        message: "Synced",
        bytesUsed: await getSyncBytesUsed(),
        bytesQuota: SYNC_TOTAL_LIMIT,
      };
    }

    const payload = {};
    let oversizedCount = 0;
    let oversizedSize = 0;

    for (const { prefix, record } of records) {
      const key = recordKey(prefix, record.id);
      const size = byteSizeOfEntry(key, record);
      if (size > SYNC_ITEM_LIMIT) {
        oversizedCount++;
        oversizedSize = Math.max(oversizedSize, size);
        continue;
      }
      payload[key] = record;
    }

    let status = "synced";
    let message = "Synced";

    if (Object.keys(payload).length > 0) {
      try {
        await chrome.storage.sync.set(payload);
      } catch (err) {
        const classified = classifySyncError(err);
        status = classified.status;
        message = classified.message;
      }
    }

    if (status === "synced" && oversizedCount > 0) {
      status = "too_large";
      message =
        oversizedCount === 1
          ? `Note is ${(oversizedSize / 1024).toFixed(1)} KB (>8 KB sync limit, saved locally)`
          : `${oversizedCount} notes exceed 8 KB sync limit (saved locally)`;
    }

    return {
      status,
      message,
      bytesUsed: await getSyncBytesUsed(),
      bytesQuota: SYNC_TOTAL_LIMIT,
    };
  }

  /**
   * Soft-delete one or more records by writing tombstones locally and remotely.
   * @param {Array<{prefix: string, id: string}>} items
   */
  async function deleteRecords(items) {
    if (!items || items.length === 0) {
      return {
        status: "synced",
        message: "Synced",
        bytesUsed: await getSyncBytesUsed(),
        bytesQuota: SYNC_TOTAL_LIMIT,
      };
    }

    const now = Date.now();
    const payload = {};
    for (const { prefix, id } of items) {
      payload[recordKey(prefix, id)] = {
        id,
        deletedAt: now,
        updatedAt: now,
      };
    }

    await chrome.storage.local.set(payload);
    try {
      await chrome.storage.sync.set(payload);
      return {
        status: "synced",
        message: "Synced",
        bytesUsed: await getSyncBytesUsed(),
        bytesQuota: SYNC_TOTAL_LIMIT,
      };
    } catch (err) {
      return {
        ...classifySyncError(err),
        bytesUsed: await getSyncBytesUsed(),
        bytesQuota: SYNC_TOTAL_LIMIT,
      };
    }
  }

  async function saveActiveFolderId(folderId) {
    await chrome.storage.local.set({ [LOCAL_ACTIVE_FOLDER_KEY]: folderId });
  }

  async function saveMeta(partialMeta) {
    const meta = {
      ...partialMeta,
      updatedAt: Date.now(),
    };
    await chrome.storage.local.set({ [META_KEY]: meta });
    try {
      await chrome.storage.sync.set({ [META_KEY]: meta });
    } catch {
      // Non-fatal: still persisted locally
    }
    return meta;
  }

  function subscribeRemoteChanges(handler) {
    const listener = (changes, areaName) => {
      if (areaName !== "sync") return;
      handler(changes);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  window.NoteStore = {
    NOTE_PREFIX,
    FOLDER_PREFIX,
    META_KEY,
    SYNC_ITEM_LIMIT,
    SYNC_TOTAL_LIMIT,
    createNote,
    createFolder,
    loadAll,
    saveLocal,
    pushToSync,
    deleteRecords,
    saveActiveFolderId,
    saveMeta,
    getRecordByteSize,
    getSyncBytesUsed,
    subscribeRemoteChanges,
    isNoteKey,
    isFolderKey,
  };
})();
