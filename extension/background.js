/**
 * background.js — MV3 service worker.
 * The in-page Nexa panel (content.js) now does its own scanning and DOM
 * interaction directly on web.whatsapp.com. This worker's only job is to
 * relay the scanned chat batch to the Python ML backend (content scripts
 * can be blocked by a page's CSP from calling out directly, so routing
 * through the extension's own background context keeps this reliable) and
 * to serve small config/status requests from the popup.
 */

const DEFAULT_API_BASE = "http://localhost:8000";

async function getApiBase() {
  const { apiBase } = await chrome.storage.local.get("apiBase");
  return apiBase || DEFAULT_API_BASE;
}

/** Chunks large chat batches (1000s of chats) so a single fetch body stays
 * reasonably sized and one slow chunk doesn't block everything. */
async function analyzeBatchChunked(apiBase, payload, chunkSize = 200) {
  const results = [];
  for (let i = 0; i < payload.length; i += chunkSize) {
    const chunk = payload.slice(i, i + chunkSize);
    const resp = await fetch(`${apiBase}/analyze_batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chunk),
    });
    if (!resp.ok) throw new Error(`Backend returned ${resp.status}`);
    const data = await resp.json();
    results.push(...(data.results || []));
  }
  return results;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "ANALYZE_CHATS") {
    (async () => {
      try {
        const apiBase = await getApiBase();
        const payload = (request.chats || [])
          .filter((c) => c.last_message)
          .map((c) => ({
            sender: c.chat_name,
            chat_name: c.chat_name,
            text: c.last_message,
            timestamp: null,
          }));
        if (payload.length === 0) {
          sendResponse({ results: [] });
          return;
        }
        const results = await analyzeBatchChunked(apiBase, payload);
        sendResponse({ results });
      } catch (e) {
        sendResponse({ error: String(e.message || e) });
      }
    })();
    return true; // async response
  }

  if (request.type === "CHECK_BACKEND") {
    getApiBase().then(async (apiBase) => {
      try {
        const resp = await fetch(`${apiBase}/health`);
        sendResponse({ ok: resp.ok });
      } catch (e) {
        sendResponse({ ok: false });
      }
    });
    return true;
  }

  if (request.type === "GET_METRICS") {
    getApiBase().then(async (apiBase) => {
      try {
        const resp = await fetch(`${apiBase}/metrics`);
        sendResponse(await resp.json());
      } catch (e) {
        sendResponse(null);
      }
    });
    return true;
  }

  if (request.type === "SET_API_BASE") {
    chrome.storage.local.set({ apiBase: request.apiBase }).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (request.type === "GET_LAST_SCAN") {
    chrome.storage.local.get("lastScan").then((data) => sendResponse(data.lastScan || null));
    return true;
  }

  if (request.type === "OPEN_PANEL_ON_ACTIVE_TAB") {
    (async () => {
      const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
      if (!tabs[0]) {
        sendResponse({ ok: false, error: "NO_WHATSAPP_TAB" });
        return;
      }
      try {
        await chrome.tabs.sendMessage(tabs[0].id, { type: "TOGGLE_PANEL" });
        await chrome.tabs.update(tabs[0].id, { active: true });
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: "CONTENT_SCRIPT_UNAVAILABLE" });
      }
    })();
    return true;
  }

  // Popup (Important tab) relays — let the popup drive the same in-page
  // scan/open/reply actions the floating panel uses, by forwarding to the
  // active WhatsApp Web tab's content script.
  if (request.type === "RUN_SCAN_ON_ACTIVE_TAB") {
    (async () => {
      const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
      if (!tabs[0]) {
        sendResponse({ error: "NO_WHATSAPP_TAB" });
        return;
      }
      try {
        const res = await chrome.tabs.sendMessage(tabs[0].id, { type: "RUN_SCAN" });
        sendResponse(res);
      } catch (e) {
        sendResponse({ error: "CONTENT_SCRIPT_UNAVAILABLE" });
      }
    })();
    return true;
  }

  if (request.type === "OPEN_CHAT_ON_ACTIVE_TAB") {
    (async () => {
      const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
      if (!tabs[0]) {
        sendResponse({ ok: false, error: "Open WhatsApp Web in a tab first." });
        return;
      }
      try {
        const res = await chrome.tabs.sendMessage(tabs[0].id, { type: "OPEN_CHAT", name: request.name });
        await chrome.tabs.update(tabs[0].id, { active: true });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: "Couldn't reach WhatsApp Web tab." });
      }
    })();
    return true;
  }

  if (request.type === "SEND_REPLY_ON_ACTIVE_TAB") {
    (async () => {
      const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
      if (!tabs[0]) {
        sendResponse({ ok: false, error: "Open WhatsApp Web in a tab first." });
        return;
      }
      try {
        const res = await chrome.tabs.sendMessage(tabs[0].id, {
          type: "SEND_REPLY",
          name: request.name,
          text: request.text,
        });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: "Couldn't reach WhatsApp Web tab." });
      }
    })();
    return true;
  }
});
