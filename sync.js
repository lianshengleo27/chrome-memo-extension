/**
 * Universal note & folder storage + Private GitHub Gist sync engine.
 *
 * Exposed on globalThis.NoteStore so both popup.html and background.js
 * (via importScripts("sync.js")) share the exact same implementation.
 *
 * Local storage holds all notes/folders immediately for 0 ms startup.
 * gist_config (containing the GitHub token) and ui_* keys are strictly
 * local-only and are NEVER included in the Gist payload.
 */
(function () {
  const NOTE_PREFIX = "note_";
  const FOLDER_PREFIX = "folder_";
  const META_KEY = "meta";
  const LOCAL_ACTIVE_FOLDER_KEY = "ui_active_folder_id";
  const GIST_CONFIG_KEY = "gist_config";
  const WELCOME_SEED_KEY = "ui_welcome_seed_id";
  const GIST_FILENAME = "quick-sticky-notes.json";
  const GIST_DESCRIPTION = "Quick Sticky Notes Sync Data";
  const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const API_BASE = "https://api.github.com";

  const encoder = new TextEncoder();

  let activeSyncPromise = null;
  let queuedForcePush = false;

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

  function getRecordByteSize(prefix, record) {
    return encoder.encode(JSON.stringify({ [recordKey(prefix, record.id)]: record })).length;
  }

  function generateId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function recordTimestamp(rec) {
    return Number((rec && (rec.updatedAt || rec.deletedAt)) || 0);
  }

  /**
   * Last-write-wins merge by updatedAt || deletedAt. Remote wins exact ties
   * so converging clients settle deterministically.
   */
  function mergeRecord(localRec, remoteRec) {
    if (!localRec) return remoteRec;
    if (!remoteRec) return localRec;
    return recordTimestamp(remoteRec) >= recordTimestamp(localRec) ? remoteRec : localRec;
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

  function normalizeGistId(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    // Accept full gist URLs like https://gist.github.com/user/<id>
    const urlMatch = trimmed.match(/gist\.github\.com\/(?:[^/]+\/)?([a-f0-9]+)/i);
    if (urlMatch) return urlMatch[1];
    return trimmed.replace(/\/+$/, "");
  }

  function apiHeaders(token, withJson = false) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (withJson) {
      headers["Content-Type"] = "application/json";
    }
    return headers;
  }

  function classifyApiError(status) {
    if (status === 401) return "Invalid or expired GitHub token";
    if (status === 403) return "GitHub token lacks gist permission or rate-limited";
    if (status === 404) return "Gist not found (check Gist ID or token scope)";
    return `GitHub API error (${status})`;
  }

  function extractManagedMap(obj) {
    const map = new Map();
    if (!obj || typeof obj !== "object") return map;
    for (const [key, val] of Object.entries(obj)) {
      if (isManagedKey(key) && val && typeof val === "object" && val.id) {
        map.set(key, val);
      }
    }
    return map;
  }

  function buildPayloadFromMap(managedMap, meta) {
    const folders = {};
    const notes = {};
    for (const [key, rec] of managedMap.entries()) {
      if (!rec || !rec.id) continue;
      if (isFolderKey(key)) folders[rec.id] = rec;
      else if (isNoteKey(key)) notes[rec.id] = rec;
    }
    return {
      schemaVersion: 2,
      meta: {
        fontSize: (meta && meta.fontSize) || "md",
        updatedAt: Number((meta && meta.updatedAt) || 0),
      },
      folders,
      notes,
    };
  }

  function payloadToManagedMap(data) {
    const map = new Map();
    if (!data || typeof data !== "object") return map;
    if (data.folders && typeof data.folders === "object") {
      for (const [id, rec] of Object.entries(data.folders)) {
        if (rec && typeof rec === "object") {
          map.set(recordKey(FOLDER_PREFIX, rec.id || id), { ...rec, id: rec.id || id });
        }
      }
    }
    if (data.notes && typeof data.notes === "object") {
      for (const [id, rec] of Object.entries(data.notes)) {
        if (rec && typeof rec === "object") {
          map.set(recordKey(NOTE_PREFIX, rec.id || id), { ...rec, id: rec.id || id });
        }
      }
    }
    return map;
  }

  /* ---------------- Local Storage Helpers ---------------- */

  async function getGistConfig() {
    const res = await chrome.storage.local.get(GIST_CONFIG_KEY);
    return (res && res[GIST_CONFIG_KEY]) || {};
  }

  async function saveGistConfigPatch(patch) {
    const current = await getGistConfig();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ [GIST_CONFIG_KEY]: next });
    return next;
  }

  async function setWelcomeSeedId(folderId) {
    if (folderId) {
      await chrome.storage.local.set({ [WELCOME_SEED_KEY]: folderId });
    }
  }

  async function clearWelcomeSeedId() {
    await chrome.storage.local.remove(WELCOME_SEED_KEY);
  }

  async function markPendingPushIfConfigured() {
    const cfg = await getGistConfig();
    if (cfg && cfg.token && !cfg.pendingPush) {
      await saveGistConfigPatch({ pendingPush: true });
    }
  }

  /**
   * Load local notes, folders, meta, and sync config.
   * On first launch after upgrading from v0.2 (when local has zero managed keys),
   * performs a one-time read-only copy from chrome.storage.sync if available.
   */
  async function loadLocal() {
    let localAll = (await chrome.storage.local.get(null)) || {};
    const hasManagedLocal = Object.keys(localAll).some(isManagedKey);

    if (!hasManagedLocal && typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
      try {
        const legacySync = (await chrome.storage.sync.get(null)) || {};
        const migrate = {};
        const now = Date.now();
        for (const [key, rec] of Object.entries(legacySync)) {
          if (isManagedKey(key) && rec && typeof rec === "object" && !isExpiredTombstone(rec, now)) {
            migrate[key] = rec;
          } else if (key === META_KEY && rec && typeof rec === "object") {
            migrate[META_KEY] = rec;
          }
        }
        if (Object.keys(migrate).length > 0) {
          await chrome.storage.local.set(migrate);
          localAll = { ...localAll, ...migrate };
        }
      } catch {
        // Ignore legacy sync read failures
      }
    }

    const now = Date.now();
    const expiredKeys = [];
    const notes = new Map();
    const folders = [];

    for (const [key, rec] of Object.entries(localAll)) {
      if (!isManagedKey(key) || !rec || typeof rec !== "object") continue;
      if (isExpiredTombstone(rec, now)) {
        expiredKeys.push(key);
        continue;
      }
      if (rec.deletedAt) continue;
      if (isNoteKey(key)) notes.set(rec.id, rec);
      else if (isFolderKey(key)) folders.push(rec);
    }

    if (expiredKeys.length > 0) {
      await chrome.storage.local.remove(expiredKeys);
    }

    folders.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    const rawMeta = localAll[META_KEY] || {};
    const meta = {
      fontSize: rawMeta.fontSize || "md",
      updatedAt: Number(rawMeta.updatedAt || 0),
    };

    return {
      notes,
      folders,
      meta,
      activeFolderId: localAll[LOCAL_ACTIVE_FOLDER_KEY] || null,
      gistConfig: localAll[GIST_CONFIG_KEY] || {},
      welcomeSeedId: localAll[WELCOME_SEED_KEY] || null,
    };
  }

  /**
   * Save one or more records to local storage in a single call.
   * By default marks pendingPush and clears welcomeSeedId so user edits sync.
   * Pass { markPending: false } when seeding untouched welcome defaults.
   */
  async function saveLocal(records, options = {}) {
    if (!records || records.length === 0) return;
    const { markPending = true } = options;
    const payload = {};
    for (const { prefix, record } of records) {
      payload[recordKey(prefix, record.id)] = record;
    }
    await chrome.storage.local.set(payload);

    if (markPending) {
      await clearWelcomeSeedId();
      await markPendingPushIfConfigured();
    }
  }

  async function deleteRecords(items) {
    if (!items || items.length === 0) return;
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
    await clearWelcomeSeedId();
    await markPendingPushIfConfigured();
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
    await markPendingPushIfConfigured();
    return meta;
  }

  /* ---------------- GitHub Gist API Helpers ---------------- */

  async function validateToken(token) {
    const res = await fetch(`${API_BASE}/user`, {
      method: "GET",
      headers: apiHeaders(token),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(classifyApiError(res.status));
    }
    return res.json();
  }

  async function findExistingGist(token) {
    const res = await fetch(`${API_BASE}/gists?per_page=100`, {
      method: "GET",
      headers: apiHeaders(token),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(classifyApiError(res.status));
    }
    const list = await res.json();
    if (!Array.isArray(list)) return null;

    let firstMatch = null;
    for (const gist of list) {
      if (gist && gist.files && Object.prototype.hasOwnProperty.call(gist.files, GIST_FILENAME)) {
        if (gist.public === false) {
          return { id: gist.id, htmlUrl: gist.html_url || "" };
        }
        if (!firstMatch) {
          firstMatch = { id: gist.id, htmlUrl: gist.html_url || "" };
        }
      }
    }
    return firstMatch;
  }

  async function fetchGist(token, gistId, etag = "") {
    const headers = apiHeaders(token);
    if (etag) headers["If-None-Match"] = etag;

    const res = await fetch(`${API_BASE}/gists/${encodeURIComponent(gistId)}`, {
      method: "GET",
      headers,
      cache: "no-store",
    });

    if (res.status === 304) {
      return { notModified: true, etag };
    }
    if (!res.ok) {
      throw new Error(classifyApiError(res.status));
    }

    const newEtag = res.headers.get("etag") || "";
    const json = await res.json();
    const htmlUrl = (json && json.html_url) || "";
    const file = json && json.files && json.files[GIST_FILENAME];

    if (!file) {
      return { notModified: false, data: null, etag: newEtag, htmlUrl };
    }

    let rawText = file.content;
    if (file.truncated && file.raw_url) {
      const rawRes = await fetch(file.raw_url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!rawRes.ok) {
        throw new Error(classifyApiError(rawRes.status));
      }
      rawText = await rawRes.text();
    }

    let parsed = null;
    if (typeof rawText === "string" && rawText.trim() !== "") {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Error("Remote Gist JSON is invalid");
      }
    }

    return { notModified: false, data: parsed, etag: newEtag, htmlUrl };
  }

  async function createGist(token, payload) {
    const res = await fetch(`${API_BASE}/gists`, {
      method: "POST",
      headers: apiHeaders(token, true),
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2),
          },
        },
      }),
    });
    if (!res.ok) {
      throw new Error(classifyApiError(res.status));
    }
    const json = await res.json();
    return {
      id: json.id,
      htmlUrl: json.html_url || "",
      etag: res.headers.get("etag") || "",
    };
  }

  async function patchGist(token, gistId, payload) {
    const res = await fetch(`${API_BASE}/gists/${encodeURIComponent(gistId)}`, {
      method: "PATCH",
      headers: apiHeaders(token, true),
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2),
          },
        },
      }),
    });
    if (!res.ok) {
      throw new Error(classifyApiError(res.status));
    }
    const json = await res.json();
    return {
      htmlUrl: (json && json.html_url) || "",
      etag: res.headers.get("etag") || "",
    };
  }

  /* ---------------- Core Sync Algorithm ---------------- */

  async function runSyncOnce(forcePush) {
    const localAll = (await chrome.storage.local.get(null)) || {};
    const config = { ...(localAll[GIST_CONFIG_KEY] || {}) };
    if (!config.token) {
      return { status: "unconfigured", message: "Local only · Set up sync" };
    }

    const now = Date.now();
    const localManaged = extractManagedMap(localAll);
    const localMeta = {
      fontSize: (localAll[META_KEY] && localAll[META_KEY].fontSize) || "md",
      updatedAt: Number((localAll[META_KEY] && localAll[META_KEY].updatedAt) || 0),
    };
    const welcomeSeedId = localAll[WELCOME_SEED_KEY] || null;

    try {
      // 1. Discover or create gist when no gistId is configured yet
      if (!config.gistId) {
        const existing = await findExistingGist(config.token);
        if (existing) {
          config.gistId = existing.id;
          config.gistUrl = existing.htmlUrl;
          await saveGistConfigPatch({ gistId: existing.id, gistUrl: existing.htmlUrl, etag: "" });
        } else {
          // Prune expired tombstones before initial upload
          const cleanMap = new Map();
          for (const [k, rec] of localManaged.entries()) {
            if (!isExpiredTombstone(rec, now)) cleanMap.set(k, rec);
          }
          const created = await createGist(
            config.token,
            buildPayloadFromMap(cleanMap, localMeta)
          );
          const lastSyncedAt = Date.now();
          await saveGistConfigPatch({
            gistId: created.id,
            gistUrl: created.htmlUrl,
            etag: created.etag,
            lastSyncedAt,
            pendingPush: false,
            lastError: "",
          });
          if (welcomeSeedId) await clearWelcomeSeedId();
          return {
            status: "synced",
            message: "Synced",
            gistId: created.id,
            gistUrl: created.htmlUrl,
            lastSyncedAt,
            changed: false,
          };
        }
      }

      // 2. Fetch existing gist using conditional ETag
      const fetched = await fetchGist(config.token, config.gistId, config.etag || "");

      if (fetched.notModified) {
        if (!forcePush && !config.pendingPush) {
          const lastSyncedAt = Date.now();
          await saveGistConfigPatch({ lastSyncedAt, lastError: "" });
          return {
            status: "synced",
            message: "Synced",
            gistId: config.gistId,
            gistUrl: config.gistUrl || "",
            lastSyncedAt,
            changed: false,
          };
        }

        // Local edits pending while remote is unchanged -> push local state
        const cleanMap = new Map();
        const expiredLocal = [];
        for (const [k, rec] of localManaged.entries()) {
          if (isExpiredTombstone(rec, now)) expiredLocal.push(k);
          else cleanMap.set(k, rec);
        }
        if (expiredLocal.length > 0) {
          await chrome.storage.local.remove(expiredLocal);
        }
        const patchRes = await patchGist(
          config.token,
          config.gistId,
          buildPayloadFromMap(cleanMap, localMeta)
        );
        const lastSyncedAt = Date.now();
        await saveGistConfigPatch({
          etag: patchRes.etag,
          gistUrl: patchRes.htmlUrl || config.gistUrl || "",
          lastSyncedAt,
          pendingPush: false,
          lastError: "",
        });
        return {
          status: "synced",
          message: "Synced",
          gistId: config.gistId,
          gistUrl: patchRes.htmlUrl || config.gistUrl || "",
          lastSyncedAt,
          changed: false,
        };
      }

      // 3. 200 OK -> merge remote and local records
      const remoteData = fetched.data;
      const remoteManaged = payloadToManagedMap(remoteData);
      const remoteHasActiveFolder = Array.from(remoteManaged.entries()).some(
        ([k, rec]) => isFolderKey(k) && !rec.deletedAt && !isExpiredTombstone(rec, now)
      );

      const localUpdates = {};
      const localRemovals = [];
      let clearWelcome = false;

      // Replace untouched local welcome folder when connecting to a Gist that has real folders
      if (welcomeSeedId && remoteHasActiveFolder) {
        const welcomeFolderKey = recordKey(FOLDER_PREFIX, welcomeSeedId);
        const welcomeFolder = localManaged.get(welcomeFolderKey);
        if (welcomeFolder) {
          localManaged.delete(welcomeFolderKey);
          localRemovals.push(welcomeFolderKey);
          if (Array.isArray(welcomeFolder.noteIds)) {
            for (const nid of welcomeFolder.noteIds) {
              const nk = recordKey(NOTE_PREFIX, nid);
              if (localManaged.has(nk)) {
                localManaged.delete(nk);
                localRemovals.push(nk);
              }
            }
          }
        }
        clearWelcome = true;
      }

      const mergedMap = new Map();
      const allKeys = new Set([...localManaged.keys(), ...remoteManaged.keys()]);
      let remoteNeedsPush = !remoteData;

      for (const key of allKeys) {
        const localRec = localManaged.get(key);
        const remoteRec = remoteManaged.get(key);
        const winner = mergeRecord(localRec, remoteRec);
        if (!winner) continue;

        if (isExpiredTombstone(winner, now)) {
          if (localRec) localRemovals.push(key);
          if (remoteRec) remoteNeedsPush = true;
          continue;
        }

        mergedMap.set(key, winner);

        const winnerTime = recordTimestamp(winner);
        const localTime = localRec ? recordTimestamp(localRec) : -1;
        const remoteTime = remoteRec ? recordTimestamp(remoteRec) : -1;

        if (!localRec || winnerTime > localTime || (winner === remoteRec && winnerTime === localTime && JSON.stringify(localRec) !== JSON.stringify(remoteRec))) {
          localUpdates[key] = winner;
        }
        if (!remoteRec || winnerTime > remoteTime) {
          remoteNeedsPush = true;
        }
      }

      // Merge meta
      const remoteMetaRaw = (remoteData && remoteData.meta) || {};
      const remoteMeta = {
        fontSize: remoteMetaRaw.fontSize || "md",
        updatedAt: Number(remoteMetaRaw.updatedAt || 0),
      };
      const mergedMeta = remoteMeta.updatedAt >= localMeta.updatedAt ? remoteMeta : localMeta;
      if (mergedMeta.updatedAt > localMeta.updatedAt || (remoteMeta.updatedAt === localMeta.updatedAt && remoteMeta.fontSize !== localMeta.fontSize && remoteMeta.updatedAt > 0)) {
        localUpdates[META_KEY] = mergedMeta;
      }
      if (mergedMeta.updatedAt > remoteMeta.updatedAt) {
        remoteNeedsPush = true;
      }

      if (Object.keys(localUpdates).length > 0) {
        await chrome.storage.local.set(localUpdates);
      }
      if (localRemovals.length > 0) {
        await chrome.storage.local.remove(localRemovals);
      }
      if (clearWelcome) {
        await clearWelcomeSeedId();
      }

      const changed = Object.keys(localUpdates).length > 0 || localRemovals.length > 0;
      const lastSyncedAt = Date.now();

      if (remoteNeedsPush || forcePush || config.pendingPush) {
        const patchRes = await patchGist(
          config.token,
          config.gistId,
          buildPayloadFromMap(mergedMap, mergedMeta)
        );
        await saveGistConfigPatch({
          etag: patchRes.etag,
          gistUrl: patchRes.htmlUrl || fetched.htmlUrl || config.gistUrl || "",
          lastSyncedAt,
          pendingPush: false,
          lastError: "",
        });
        return {
          status: "synced",
          message: "Synced",
          gistId: config.gistId,
          gistUrl: patchRes.htmlUrl || fetched.htmlUrl || config.gistUrl || "",
          lastSyncedAt,
          changed,
        };
      }

      await saveGistConfigPatch({
        etag: fetched.etag,
        gistUrl: fetched.htmlUrl || config.gistUrl || "",
        lastSyncedAt,
        pendingPush: false,
        lastError: "",
      });
      return {
        status: "synced",
        message: "Synced",
        gistId: config.gistId,
        gistUrl: fetched.htmlUrl || config.gistUrl || "",
        lastSyncedAt,
        changed,
      };
    } catch (err) {
      const msg =
        err instanceof TypeError
          ? "Offline or GitHub unreachable (saved locally)"
          : String((err && err.message) || "Sync failed (saved locally)");
      await saveGistConfigPatch({ lastError: msg });
      return {
        status: "error",
        message: msg,
        changed: false,
      };
    }
  }

  /**
   * Serialized entry point for syncing with GitHub Gist.
   * If a sync is already running, awaits it and runs one follow-up pass if needed.
   */
  async function syncWithGist(options = {}) {
    const forcePush = Boolean(options.forcePush);
    if (activeSyncPromise) {
      if (forcePush) queuedForcePush = true;
      const result = await activeSyncPromise;
      if (queuedForcePush) {
        queuedForcePush = false;
        return syncWithGist({ forcePush: true });
      }
      return result;
    }

    activeSyncPromise = runSyncOnce(forcePush);
    try {
      const result = await activeSyncPromise;
      if (queuedForcePush) {
        queuedForcePush = false;
        activeSyncPromise = null;
        return syncWithGist({ forcePush: true });
      }
      return result;
    } finally {
      activeSyncPromise = null;
    }
  }

  async function connectGist(params = {}) {
    const token = String(params.token || "").trim();
    const gistId = normalizeGistId(params.gistId || "");

    if (!token) {
      return { status: "error", message: "Please enter a GitHub token" };
    }

    const prevConfig = await getGistConfig();

    try {
      await validateToken(token);
    } catch (err) {
      const msg =
        err instanceof TypeError
          ? "Offline or GitHub unreachable"
          : String((err && err.message) || "Invalid GitHub token");
      return { status: "error", message: msg };
    }

    await chrome.storage.local.set({
      [GIST_CONFIG_KEY]: {
        token,
        gistId,
        etag: "",
        gistUrl: "",
        lastSyncedAt: 0,
        pendingPush: false,
        lastError: "",
      },
    });

    const res = await syncWithGist({ forcePush: false });
    if (res.status === "error") {
      // Revert broken connection attempt so UI doesn't stay stuck as "connected"
      if (prevConfig && prevConfig.token) {
        await chrome.storage.local.set({ [GIST_CONFIG_KEY]: prevConfig });
      } else {
        await chrome.storage.local.remove(GIST_CONFIG_KEY);
      }
    }
    return res;
  }

  async function disconnectGist() {
    await chrome.storage.local.remove(GIST_CONFIG_KEY);
    return { status: "unconfigured", message: "Local only · Set up sync" };
  }

  /* ---------------- Popup <-> Service Worker Messaging ---------------- */

  function canSendToBackground() {
    return (
      typeof window !== "undefined" &&
      typeof chrome !== "undefined" &&
      Boolean(chrome.runtime && chrome.runtime.sendMessage)
    );
  }

  function requestSync(options = {}) {
    const forcePush = Boolean(options.forcePush);
    if (!canSendToBackground()) {
      return syncWithGist({ forcePush });
    }
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "SYNC_NOW", forcePush }, (response) => {
          if (chrome.runtime.lastError || !response) {
            syncWithGist({ forcePush }).then(resolve);
          } else {
            resolve(response);
          }
        });
      } catch {
        syncWithGist({ forcePush }).then(resolve);
      }
    });
  }

  function requestConnect(params = {}) {
    if (!canSendToBackground()) {
      return connectGist(params);
    }
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: "CONNECT_GIST", token: params.token, gistId: params.gistId },
          (response) => {
            if (chrome.runtime.lastError || !response) {
              connectGist(params).then(resolve);
            } else {
              resolve(response);
            }
          }
        );
      } catch {
        connectGist(params).then(resolve);
      }
    });
  }

  function subscribeLocalChanges(handler) {
    const listener = (changes, areaName) => {
      if (areaName !== "local") return;
      handler(changes);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  globalThis.NoteStore = {
    NOTE_PREFIX,
    FOLDER_PREFIX,
    META_KEY,
    GIST_CONFIG_KEY,
    WELCOME_SEED_KEY,
    GIST_FILENAME,
    createNote,
    createFolder,
    loadLocal,
    saveLocal,
    deleteRecords,
    saveActiveFolderId,
    saveMeta,
    setWelcomeSeedId,
    clearWelcomeSeedId,
    getGistConfig,
    getRecordByteSize,
    syncWithGist,
    connectGist,
    disconnectGist,
    requestSync,
    requestConnect,
    subscribeLocalChanges,
    isNoteKey,
    isFolderKey,
  };
})();
