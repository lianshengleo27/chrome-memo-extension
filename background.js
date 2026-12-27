/**
 * MV3 Service Worker for Quick Sticky Notes.
 * Runs GitHub Gist sync requests in the background so pushes complete even if
 * the user closes the toolbar popup immediately after typing.
 */
importScripts("sync.js");

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "SYNC_NOW") {
    NoteStore.syncWithGist({ forcePush: Boolean(msg.forcePush) }).then(sendResponse);
    return true;
  }

  if (msg.type === "CONNECT_GIST") {
    NoteStore.connectGist({ token: msg.token, gistId: msg.gistId }).then(sendResponse);
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "popup") return;
  port.onDisconnect.addListener(async () => {
    try {
      const cfg = await NoteStore.getGistConfig();
      if (cfg && cfg.token && cfg.pendingPush) {
        await NoteStore.syncWithGist({ forcePush: true });
      }
    } catch {
      // Non-fatal: pendingPush stays true for next popup open
    }
  });
});
