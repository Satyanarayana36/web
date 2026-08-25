/**
 * content.js — Nexa in-page panel
 * ---------------------------------
 * Everything happens inside a floating panel injected directly into
 * web.whatsapp.com (like your reference "Priority Inbox" script), not in a
 * separate toolbar popup — so Open chat / Quick reply / Send can act on the
 * live page directly.
 *
 * Three responsibilities:
 *   1. SCAN   — read every chat's name + full last-message text from the
 *               sidebar, scrolling to load hidden (virtualized) rows.
 *   2. ANALYZE— send the scanned batch to background.js, which relays it to
 *               the Python ML backend, and get back priority/intent/
 *               sentiment for each chat.
 *   3. ACT    — let the user open a chat or send a quick reply straight
 *               from the panel, without hunting for it in the sidebar.
 *
 * IMPORTANT on (3): WhatsApp virtualizes the chat list — only ~15-25 rows
 * exist in the DOM at once. After scrolling through hundreds of chats to
 * scan them, a chat's original DOM row may no longer exist by the time you
 * click "Open chat" on it. Instead of holding a stale element reference,
 * openChatByName() types the chat's name into WhatsApp's own search box
 * (the same box a user would click) to relocate it fresh, every time.
 *
 * WhatsApp's internal class names are hashed and change over time. Only the
 * SELECTORS block below should need edits if scanning/opening/sending
 * breaks — inspect the relevant element (right-click -> Inspect) and update
 * the selector list.
 */

(function () {
  "use strict";

  const SELECTORS = {
    chatListContainer: 'div[aria-label="Chat list"], #pane-side div[role="grid"], #pane-side',
    chatRow: 'div[role="listitem"]',
    chatRowFallback: '[data-testid="cell-frame-container"]',
    chatName: 'span[dir="auto"][title]',
    lastMessagePreview: [
      'span[dir="ltr"]',
      'span.copyable-text',
      '[data-testid="last-msg"]',
      'div[title] span',
    ],
    unreadBadge: 'span[aria-label]',
    searchBox: [
      'div[contenteditable="true"][data-tab="3"]',
      '#side div[contenteditable="true"][role="textbox"]',
      'div[aria-label="Search input textbox"]',
      'div[title="Search input textbox"]',
      '#side div[contenteditable="true"]',
      'input[aria-label*="Search"]',
    ],
    chatHeaderTitle: [
      'header span[dir="auto"][title]',
      '#main header span[title]',
      '#main header span[dir="auto"]',
    ],
    messageInput: [
      'div[aria-label="Type a message"][contenteditable="true"]',
      '#main footer div[contenteditable="true"][role="textbox"]',
      'footer div[contenteditable="true"]',
    ],
    sendButton: [
      'button[aria-label="Send"]',
      '#main footer button[aria-label="Send"]',
      'span[data-icon="wds-ic-send-filled"]',
      'span[data-icon="send"]',
    ],
  };

  const PRIORITY_ORDER = ["critical", "very_important", "important", "normal", "low"];
  const PRIORITY_LABELS = {
    critical: "🔴 Critical",
    very_important: "🟠 Very Important",
    important: "🟡 Important",
    normal: "🔵 Normal",
    low: "⚪ Low",
  };

  // ---------- DOM helpers ----------
  function queryFirst(selectors, root = document) {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  }
  function safeText(el) {
    return el ? el.textContent.trim() : "";
  }
  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }
  function simulateClick(el) {
    const opts = { bubbles: true, cancelable: true, view: window };
    ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((type) => {
      try {
        el.dispatchEvent(new MouseEvent(type, opts));
      } catch (e) {
        /* ignore unsupported event types */
      }
    });
  }
  function namesMatch(a, b) {
    if (!a || !b) return false;
    const na = a.trim().toLowerCase();
    const nb = b.trim().toLowerCase();
    return na === nb || na.includes(nb) || nb.includes(na);
  }
  function getOpenChatName() {
    const header = queryFirst(SELECTORS.chatHeaderTitle);
    if (!header) return null;
    return (header.getAttribute("title") || header.textContent || "").trim() || null;
  }

  // ---------- 1. SCAN — list-only, no chat opened ----------
  function extractVisibleChats() {
    let rows = document.querySelectorAll(SELECTORS.chatRow);
    if (!rows.length) rows = document.querySelectorAll(SELECTORS.chatRowFallback);

    const chats = [];
    rows.forEach((row) => {
      const nameEl = row.querySelector(SELECTORS.chatName);
      const name = nameEl ? nameEl.getAttribute("title") || safeText(nameEl) : null;
      if (!name) return;

      const previewEl = queryFirst(SELECTORS.lastMessagePreview, row);
      const lastMessage = safeText(previewEl);

      let unreadCount = 0;
      row.querySelectorAll(SELECTORS.unreadBadge).forEach((b) => {
        const label = b.getAttribute("aria-label") || "";
        const match = label.match(/(\d+)\s*unread/i);
        if (match) unreadCount = parseInt(match[1], 10);
      });

      const isGroup = /:\s/.test(lastMessage);
      chats.push({ chat_name: name, last_message: lastMessage, unread_count: unreadCount, is_group: isGroup });
    });
    return chats;
  }

  function scanAllChats({ maxSteps = 80, stepDelayMs = 200, onProgress } = {}) {
    return new Promise((resolve) => {
      const container = document.querySelector(SELECTORS.chatListContainer);
      const merged = new Map();

      function mergeIn(list) {
        let added = 0;
        list.forEach((c) => {
          if (!merged.has(c.chat_name)) added++;
          merged.set(c.chat_name, c);
        });
        return added;
      }

      mergeIn(extractVisibleChats());
      onProgress && onProgress(merged.size);

      if (!container) {
        resolve(Array.from(merged.values()));
        return;
      }

      let step = 0;
      let staleRounds = 0;

      function tick() {
        step += 1;
        container.scrollBy({ top: container.clientHeight * 0.9, behavior: "auto" });

        setTimeout(() => {
          const added = mergeIn(extractVisibleChats());
          onProgress && onProgress(merged.size);
          staleRounds = added === 0 ? staleRounds + 1 : 0;

          const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
          if (step >= maxSteps || staleRounds >= 3 || atBottom) {
            container.scrollTo({ top: 0, behavior: "auto" });
            resolve(Array.from(merged.values()));
            return;
          }
          tick();
        }, stepDelayMs);
      }
      tick();
    });
  }

  // ---------- 3. ACT — open chat by scrolling straight to the row and
  // clicking it (primary strategy), falling back to WhatsApp's own search
  // box only if the row genuinely can't be found by scrolling. Searching
  // was the original approach but its selectors are the most likely thing
  // to go stale across WhatsApp Web updates, so it's now a fallback rather
  // than the only path.
  function findRowByName(name) {
    let rows = document.querySelectorAll(SELECTORS.chatRow);
    if (!rows.length) rows = document.querySelectorAll(SELECTORS.chatRowFallback);
    for (const row of rows) {
      const nameEl = row.querySelector(SELECTORS.chatName);
      const rowName = nameEl ? nameEl.getAttribute("title") || safeText(nameEl) : null;
      if (namesMatch(rowName, name)) return row;
    }
    return null;
  }

  function scrollToFindChat(name, { maxSteps = 80, stepDelayMs = 150 } = {}) {
    return new Promise((resolve) => {
      let found = findRowByName(name);
      if (found) {
        resolve(found);
        return;
      }
      const container = document.querySelector(SELECTORS.chatListContainer);
      if (!container) {
        resolve(null);
        return;
      }

      container.scrollTo({ top: 0, behavior: "auto" });
      let step = 0;

      function tick() {
        step += 1;
        found = findRowByName(name);
        if (found) {
          resolve(found);
          return;
        }
        container.scrollBy({ top: container.clientHeight * 0.9, behavior: "auto" });
        setTimeout(() => {
          found = findRowByName(name);
          const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
          if (found || step >= maxSteps || atBottom) {
            resolve(found || null);
            return;
          }
          tick();
        }, stepDelayMs);
      }
      tick();
    });
  }

  function confirmChatOpened(name, target, onDone) {
    let attempts = 0;
    const check = () => {
      attempts += 1;
      const openName = getOpenChatName();
      if (namesMatch(openName, name)) {
        onDone(true);
        return;
      }
      if (attempts === 6 && target) simulateClick(target);
      if (attempts < 20) {
        setTimeout(check, 200);
        return;
      }
      // Could not verify by header name — proceed anyway if an input box exists.
      const input = queryFirst(SELECTORS.messageInput);
      onDone(!!input, input ? undefined : "Chat may not have opened correctly.");
    };
    setTimeout(check, 300);
  }

  function clearSearchBoxSafely() {
    const sb = queryFirst(SELECTORS.searchBox);
    if (!sb) return;
    try {
      sb.focus();
      document.execCommand("selectAll", false);
      document.execCommand("delete", false);
      sb.dispatchEvent(new InputEvent("input", { bubbles: true }));
    } catch (e) {
      /* non-fatal */
    }
  }

  function openViaSearchFallback(name, onDone) {
    const searchBox = queryFirst(SELECTORS.searchBox);
    if (!searchBox) {
      onDone(false, `Couldn't find "${name}" in the chat list, and no search box was found either. Try opening it manually once.`);
      return;
    }

    searchBox.focus();
    document.execCommand("selectAll", false);
    document.execCommand("insertText", false, name);
    searchBox.dispatchEvent(new InputEvent("input", { bubbles: true }));

    setTimeout(() => {
      const target = findRowByName(name);
      if (!target) {
        clearSearchBoxSafely();
        onDone(false, `Couldn't find "${name}" in search results either — it may have moved or been renamed.`);
        return;
      }
      simulateClick(target);
      confirmChatOpened(name, target, (ok, err) => {
        clearSearchBoxSafely();
        onDone(ok, err);
      });
    }, 400);
  }

  function openChatByName(name, onDone) {
    // Already the open conversation — nothing to do.
    if (namesMatch(getOpenChatName(), name)) {
      onDone(true);
      return;
    }

    scrollToFindChat(name).then((row) => {
      if (row) {
        simulateClick(row);
        confirmChatOpened(name, row, onDone);
        return;
      }
      // Row wasn't found by scrolling the visible list — fall back to search.
      openViaSearchFallback(name, onDone);
    });
  }

  function typeAndSend(text, onDone) {
    let attempts = 0;
    const tryType = () => {
      attempts += 1;
      const input = queryFirst(SELECTORS.messageInput);
      if (!input) {
        if (attempts < 20) return setTimeout(tryType, 150);
        onDone(false, "Chat opened, but the message box could not be found.");
        return;
      }
      input.focus();
      document.execCommand("insertText", false, text);
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));

      setTimeout(() => {
        const sendEl = queryFirst(SELECTORS.sendButton);
        const btn = sendEl?.closest("button") || sendEl;
        if (btn) {
          simulateClick(btn);
          onDone(true);
          return;
        }
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
        );
        onDone(true);
      }, 300);
    };
    setTimeout(tryType, 400);
  }

  function sendReply(name, text, onDone) {
    openChatByName(name, (opened, err) => {
      if (!opened) {
        onDone(false, err || "Could not open the chat.");
        return;
      }
      typeAndSend(text, onDone);
    });
  }

  // ---------- 2. ANALYZE — relay to background/backend ----------
  function analyzeChats(chats) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "ANALYZE_CHATS", chats }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || response.error) {
          reject(new Error(response?.error || "Unknown backend error"));
          return;
        }
        resolve(response.results || []);
      });
    });
  }

  // ---------- Panel UI ----------
  let lastResults = [];
  const sectionState = { critical: true, very_important: true, important: false, normal: false, low: false };

  function buildPanel() {
    let panel = document.getElementById("nexa-panel");
    if (panel) return panel;

    panel = document.createElement("div");
    panel.id = "nexa-panel";
    const logoUrl = chrome.runtime.getURL("icons/logo.png");
    panel.innerHTML = `
      <div class="nexa-header" id="nexa-drag-handle">
        <div class="nexa-header-top">
          <span class="nexa-title"><img src="${logoUrl}" class="nexa-logo-img" alt="" /> NEXA</span>
          <div class="nexa-header-actions">
            <button id="nexa-theme-btn" title="Toggle dark theme">🌙</button>
            <button id="nexa-refresh-btn" title="Scan &amp; analyze"><span class="nexa-spin">⟳</span></button>
            <button id="nexa-collapse-btn" title="Collapse">–</button>
          </div>
        </div>
        <div class="nexa-tagline">Read less. Understand more. Respond to what matters first.</div>
      </div>
      <div class="nexa-body">
        <div class="nexa-toolbar">
          <input type="text" class="nexa-search" id="nexa-search" placeholder="Filter by name or message…" />
          <div class="nexa-status" id="nexa-status">Click ⟳ to scan your chat list</div>
        </div>
        <div class="nexa-scroll-area" id="nexa-scroll-area">
          <div class="nexa-empty">No data yet — click the ⟳ refresh button above.</div>
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    document.getElementById("nexa-collapse-btn").addEventListener("click", () => {
      panel.classList.toggle("nexa-collapsed");
    });
    document.getElementById("nexa-refresh-btn").addEventListener("click", runScanAndAnalyze);
    document.getElementById("nexa-theme-btn").addEventListener("click", () => {
      const current = panel.getAttribute("data-theme") === "dark" ? "dark" : "light";
      const next = current === "dark" ? "light" : "dark";
      chrome.storage.local.set({ theme: next });
      applyPanelTheme(panel, next);
    });
    document.getElementById("nexa-search").addEventListener("input", (e) => {
      panel.dataset.filter = e.target.value.toLowerCase();
      renderResults();
    });

    makeDraggable(panel, document.getElementById("nexa-drag-handle"));
    chrome.storage.local.get("theme").then((data) => {
      applyPanelTheme(panel, data.theme === "dark" ? "dark" : "light");
    });
    return panel;
  }

  function applyPanelTheme(panel, theme) {
    panel.setAttribute("data-theme", theme);
    const btn = document.getElementById("nexa-theme-btn");
    if (btn) btn.textContent = theme === "dark" ? "☀️" : "🌙";
  }

  function makeDraggable(panel, handle) {
    let offsetX, offsetY, dragging = false;
    handle.addEventListener("mousedown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      dragging = true;
      offsetX = e.clientX - panel.offsetLeft;
      offsetY = e.clientY - panel.offsetTop;
    });
    document.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      panel.style.left = `${e.clientX - offsetX}px`;
      panel.style.top = `${e.clientY - offsetY}px`;
      panel.style.right = "auto";
    });
    document.addEventListener("mouseup", () => {
      dragging = false;
    });
  }

  function setStatus(text) {
    const el = document.getElementById("nexa-status");
    if (el) el.textContent = text;
  }

  function renderResults() {
    const scrollArea = document.getElementById("nexa-scroll-area");
    if (!scrollArea) return;
    const panel = document.getElementById("nexa-panel");
    const filter = panel?.dataset.filter || "";

    const filtered = filter
      ? lastResults.filter(
          (r) =>
            (r.chat_name || "").toLowerCase().includes(filter) ||
            (r.text || "").toLowerCase().includes(filter)
        )
      : lastResults;

    if (!lastResults.length) {
      scrollArea.innerHTML = '<div class="nexa-empty">No data yet — click the ⟳ refresh button above.</div>';
      return;
    }
    if (!filtered.length) {
      scrollArea.innerHTML = '<div class="nexa-empty">No chats match your filter.</div>';
      return;
    }

    const sections = { critical: [], very_important: [], important: [], normal: [], low: [] };
    filtered.forEach((r) => sections[r.priority_band]?.push(r));

    scrollArea.innerHTML = "";
    PRIORITY_ORDER.forEach((band) => {
      const items = sections[band];
      if (!items.length) return;
      const expanded = sectionState[band];

      const group = document.createElement("div");
      group.className = "nexa-group";
      group.innerHTML = `
        <div class="nexa-group-title" data-band="${band}">
          <span class="nexa-dot nexa-dot-${band}"></span>
          ${PRIORITY_LABELS[band]} (${items.length})
          <span class="nexa-chevron">${expanded ? "▾" : "▸"}</span>
        </div>
        <div class="nexa-group-items" style="display:${expanded ? "flex" : "none"}"></div>
      `;
      group.querySelector(".nexa-group-title").addEventListener("click", () => {
        sectionState[band] = !sectionState[band];
        renderResults();
      });

      const itemsWrap = group.querySelector(".nexa-group-items");
      items.forEach((r) => itemsWrap.appendChild(buildItemEl(r)));
      scrollArea.appendChild(group);
    });
  }

  function buildItemEl(r) {
    const item = document.createElement("div");
    item.className = `nexa-item band-${r.priority_band}`;
    item.innerHTML = `
      <div class="nexa-item-top">
        <div class="nexa-item-name">${r.is_group ? "👥 " : ""}${escapeHtml(r.chat_name)}</div>
        <div class="nexa-badges">
          ${r.unread_count ? `<span class="nexa-unread">${r.unread_count}</span>` : ""}
          <span class="nexa-priority-badge band-${r.priority_band}">${r.priority_score}</span>
        </div>
      </div>
      <div class="nexa-item-preview">${escapeHtml(r.text) || "<i>No text preview</i>"}</div>
      <div class="nexa-item-meta">
        <span class="nexa-chip">${r.category_emoji} ${r.intent.replace(/_/g, " ")}</span>
        <span class="nexa-chip">${r.sentiment_emoji} ${r.sentiment.replace(/_/g, " ")}</span>
        ${r.follow_up_required ? '<span class="nexa-chip">🔔 follow-up</span>' : ""}
      </div>
      <div class="nexa-item-actions">
        <button class="nexa-btn nexa-btn-open">Open chat</button>
        <button class="nexa-btn nexa-btn-reply">Quick reply</button>
      </div>
      <div class="nexa-reply-box">
        <textarea class="nexa-reply-textarea" rows="2" placeholder="Type a reply…"></textarea>
        <button class="nexa-reply-send">Send</button>
      </div>
      <div class="nexa-reply-error"></div>
    `;

    const openBtn = item.querySelector(".nexa-btn-open");
    const replyBtn = item.querySelector(".nexa-btn-reply");
    const replyBox = item.querySelector(".nexa-reply-box");
    const errorBox = item.querySelector(".nexa-reply-error");
    const sendBtn = item.querySelector(".nexa-reply-send");
    const textarea = item.querySelector(".nexa-reply-textarea");

    openBtn.addEventListener("click", () => {
      openBtn.disabled = true;
      openBtn.textContent = "Opening…";
      openChatByName(r.chat_name, (ok, err) => {
        openBtn.disabled = false;
        openBtn.textContent = "Open chat";
        if (!ok) {
          errorBox.textContent = err || "Could not open chat.";
          errorBox.classList.add("show");
        }
      });
    });

    replyBtn.addEventListener("click", () => {
      replyBox.classList.toggle("open");
      errorBox.classList.remove("show");
      if (replyBox.classList.contains("open")) textarea.focus();
    });

    sendBtn.addEventListener("click", () => {
      const text = textarea.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending…";
      errorBox.classList.remove("show");
      sendReply(r.chat_name, text, (ok, err) => {
        sendBtn.disabled = false;
        sendBtn.textContent = "Send";
        if (ok) {
          textarea.value = "";
          replyBox.classList.remove("open");
        } else {
          errorBox.textContent = err || "Send failed.";
          errorBox.classList.add("show");
        }
      });
    });

    return item;
  }

  // ---------- Orchestration ----------
  async function runScanAndAnalyze() {
    buildPanel(); // ensure the panel exists so status/UI updates have somewhere to go
    const btn = document.getElementById("nexa-refresh-btn");
    if (btn) {
      btn.disabled = true;
      btn.classList.add("spinning");
    }
    setStatus("Scrolling through your chat list…");

    try {
      const chats = await scanAllChats({
        onProgress: (n) => setStatus(`Found ${n} chat(s) so far…`),
      });

      if (!chats.length) {
        setStatus("No chats detected. Make sure WhatsApp Web has fully loaded.");
        return { results: [], totalChatsSeen: 0 };
      }

      setStatus(`Scanned ${chats.length} chat(s) — running AI analysis…`);
      const analyzed = await analyzeChats(chats);

      // attach unread/group metadata back
      const meta = new Map(chats.map((c) => [c.chat_name, c]));
      analyzed.forEach((r) => {
        const m = meta.get(r.chat_name);
        if (m) {
          r.unread_count = m.unread_count;
          r.is_group = m.is_group;
        }
      });

      lastResults = analyzed.sort(
        (a, b) => PRIORITY_ORDER.indexOf(a.priority_band) - PRIORITY_ORDER.indexOf(b.priority_band)
      );
      chrome.storage.local.set({ lastScan: { results: lastResults, scannedAt: Date.now(), totalChatsSeen: chats.length } });

      setStatus(`${chats.length} chats scanned, ${lastResults.length} analyzed.`);
      renderResults();
      return { results: lastResults, totalChatsSeen: chats.length };
    } catch (e) {
      setStatus(`Error: ${e.message || e}. Check the Nexa popup's Config tab.`);
      return { results: [], error: String(e.message || e) };
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("spinning");
      }
    }
  }

  // ---------- Init ----------
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === "TOGGLE_PANEL") {
      const panel = buildPanel();
      panel.classList.toggle("nexa-collapsed");
      sendResponse({ ok: true });
      return true;
    }
    // Lets the popup (Important tab) trigger the exact same scan+analyze
    // pipeline the in-page panel's own refresh button uses, so both UIs
    // always show the same data.
    if (request.type === "RUN_SCAN") {
      runScanAndAnalyze().then((res) => sendResponse(res));
      return true;
    }
    // Lets the popup's message cards use the same Open chat / Quick reply
    // actions as the in-page panel, via WhatsApp's search box (see
    // openChatByName's doc comment for why this is more reliable than a
    // stored DOM reference).
    if (request.type === "OPEN_CHAT") {
      openChatByName(request.name, (ok, err) => sendResponse({ ok, error: err }));
      return true;
    }
    if (request.type === "SEND_REPLY") {
      sendReply(request.name, request.text, (ok, err) => sendResponse({ ok, error: err }));
      return true;
    }
    if (request.type === "PING") {
      sendResponse({ ok: true, url: window.location.href });
      return true;
    }
  });

  // ---------- Auto-refresh (Config tab preference) ----------
  const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000; // every 5 minutes while the tab stays open
  let autoRefreshTimer = null;

  function startAutoRefresh() {
    if (autoRefreshTimer) return; // already running
    autoRefreshTimer = setInterval(() => {
      runScanAndAnalyze();
    }, AUTO_REFRESH_INTERVAL_MS);
  }
  function stopAutoRefresh() {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }
  }

  // React live if the person flips the toggle in the popup's Config tab
  // while this tab is already open — no reload needed.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if ("autoRefreshEnabled" in changes) {
      if (changes.autoRefreshEnabled.newValue) {
        startAutoRefresh();
      } else {
        stopAutoRefresh();
      }
    }
    if ("theme" in changes) {
      const panel = document.getElementById("nexa-panel");
      if (panel) applyPanelTheme(panel, changes.theme.newValue === "dark" ? "dark" : "light");
    }
  });

  function init() {
    buildPanel();
    chrome.storage.local.get(["lastScan", "autoRefreshEnabled"]).then((data) => {
      if (data.lastScan?.results) {
        lastResults = data.lastScan.results;
        renderResults();
        setStatus(`Showing last scan (${lastResults.length} chats). Click ⟳ to refresh.`);
      }
      if (data.autoRefreshEnabled) {
        startAutoRefresh();
        runScanAndAnalyze(); // also do an immediate scan on page load, not just the first interval tick
      }
    });
  }

  setTimeout(init, 1500);
})();
