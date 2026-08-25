const CATEGORY_LABELS = {
  sales: "💰 Sales",
  complaint: "😡 Complaints",
  finance: "💳 Payments",
  followup: "🔔 Follow-ups",
  support: "🛠️ Support",
  other: "💬 Other",
};

let currentResults = [];

// ---------- Theme (light/dark, WhatsApp palettes) ----------
function applyTheme(theme) {
  document.body.setAttribute("data-theme", theme);
  document.getElementById("theme-toggle-btn").textContent = theme === "dark" ? "☀️" : "🌙";
  const toggle = document.getElementById("dark-theme-toggle");
  if (toggle) toggle.checked = theme === "dark";
}
async function initTheme() {
  const { theme } = await chrome.storage.local.get("theme");
  applyTheme(theme === "dark" ? "dark" : "light");
}
function setTheme(theme) {
  chrome.storage.local.set({ theme });
  applyTheme(theme);
}
document.getElementById("theme-toggle-btn").addEventListener("click", () => {
  const current = document.body.getAttribute("data-theme") === "dark" ? "dark" : "light";
  setTheme(current === "dark" ? "light" : "dark");
});
document.getElementById("dark-theme-toggle").addEventListener("change", (e) => {
  setTheme(e.target.checked ? "dark" : "light");
});

// ---------- Tabs ----------
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`panel-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "analysis") renderAnalysisTab();
  });
});

// ---------- Status banner helper ----------
function showStatus(message, type = "info") {
  const el = document.getElementById("status-banner");
  el.textContent = message;
  el.className = `status-banner ${type}`;
  el.classList.remove("hidden");
}
function hideStatus() {
  document.getElementById("status-banner").classList.add("hidden");
}

// ---------- Rendering: Important tab ----------
function computeStats(results) {
  const total = results.length;
  const high = results.filter((r) => r.priority_band === "critical" || r.priority_band === "very_important").length;
  const medium = results.filter((r) => r.priority_band === "important").length;
  const chats = new Set(results.map((r) => r.chat_name)).size;
  return { total, high, medium, chats };
}

function applyFilters(results) {
  const priorityFilter = document.getElementById("filter-priority").value;
  const categoryFilter = document.getElementById("filter-category").value;
  const query = document.getElementById("search-box").value.trim().toLowerCase();

  return results.filter((r) => {
    if (priorityFilter !== "all" && r.priority_band !== priorityFilter) return false;
    if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
    if (query) {
      const haystack = `${r.chat_name || ""} ${r.text || ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function renderMessageList() {
  const filtered = applyFilters(currentResults);
  const listEl = document.getElementById("message-list");
  const emptyEl = document.getElementById("empty-state");
  listEl.innerHTML = "";

  const stats = computeStats(currentResults);
  document.getElementById("stat-total").textContent = stats.total;
  document.getElementById("stat-high").textContent = stats.high;
  document.getElementById("stat-medium").textContent = stats.medium;
  document.getElementById("stat-chats").textContent = stats.chats;

  if (filtered.length === 0) {
    listEl.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    return;
  }
  listEl.classList.remove("hidden");
  emptyEl.classList.add("hidden");

  filtered.forEach((r) => {
    const card = document.createElement("div");
    card.className = `message-card band-${r.priority_band}`;
    card.innerHTML = `
      <div class="message-card-top">
        <span class="message-card-chat">${r.is_group ? "👥 " : ""}${escapeHtml(r.chat_name || r.sender || "Unknown")}</span>
        <span class="message-card-badge badge-${r.priority_band}">${r.priority_emoji} ${r.priority_score}</span>
      </div>
      <div class="message-card-text">${escapeHtml(r.text || "")}</div>
      <div class="message-card-meta">
        <span class="meta-chip">${r.category_emoji} ${r.intent.replace(/_/g, " ")}</span>
        <span class="meta-chip">${r.sentiment_emoji} ${r.sentiment.replace(/_/g, " ")}</span>
        ${r.follow_up_required ? '<span class="meta-chip">🔔 follow-up</span>' : ""}
        ${r.unread_count ? `<span class="meta-chip">${r.unread_count} unread</span>` : ""}
      </div>
      <div class="message-card-detail">
        <div class="detail-heading">Why this priority</div>
        <ul class="detail-list">${(r.explanation || []).map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>
        <div class="detail-heading">Recommended action</div>
        <div>${escapeHtml(r.recommended_action || "")}</div>
        <div class="detail-actions">
          <button class="detail-btn detail-btn-open">Open chat</button>
          <button class="detail-btn detail-btn-reply">Quick reply</button>
        </div>
        <div class="detail-reply-box">
          <textarea class="detail-reply-textarea" rows="2" placeholder="Type a reply…"></textarea>
          <button class="detail-reply-send">Send</button>
        </div>
        <div class="detail-reply-error"></div>
      </div>
    `;

    // Expand/collapse on click, but not when clicking inside the action area.
    card.addEventListener("click", (e) => {
      if (e.target.closest(".detail-actions, .detail-reply-box")) return;
      card.classList.toggle("expanded");
    });

    const openBtn = card.querySelector(".detail-btn-open");
    const replyBtn = card.querySelector(".detail-btn-reply");
    const replyBox = card.querySelector(".detail-reply-box");
    const errorBox = card.querySelector(".detail-reply-error");
    const sendBtn = card.querySelector(".detail-reply-send");
    const textarea = card.querySelector(".detail-reply-textarea");

    openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openBtn.disabled = true;
      openBtn.textContent = "Opening…";
      chrome.runtime.sendMessage({ type: "OPEN_CHAT_ON_ACTIVE_TAB", name: r.chat_name }, (res) => {
        openBtn.disabled = false;
        openBtn.textContent = "Open chat";
        if (!res || !res.ok) {
          errorBox.textContent = res?.error || "Could not open chat.";
          errorBox.classList.add("show");
        } else {
          errorBox.classList.remove("show");
        }
      });
    });

    replyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      replyBox.classList.toggle("open");
      errorBox.classList.remove("show");
      if (replyBox.classList.contains("open")) textarea.focus();
    });

    sendBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const text = textarea.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending…";
      errorBox.classList.remove("show");
      chrome.runtime.sendMessage({ type: "SEND_REPLY_ON_ACTIVE_TAB", name: r.chat_name, text }, (res) => {
        sendBtn.disabled = false;
        sendBtn.textContent = "Send";
        if (res && res.ok) {
          textarea.value = "";
          replyBox.classList.remove("open");
        } else {
          errorBox.textContent = res?.error || "Send failed.";
          errorBox.classList.add("show");
        }
      });
    });

    listEl.appendChild(card);
  });
}

["filter-priority", "filter-category"].forEach((id) =>
  document.getElementById(id).addEventListener("change", renderMessageList)
);
document.getElementById("search-box").addEventListener("input", renderMessageList);

// ---------- Refresh (drives the same scan the in-page panel uses) ----------
document.getElementById("refresh-btn").addEventListener("click", async () => {
  const btn = document.getElementById("refresh-btn");
  btn.disabled = true;
  btn.classList.add("refreshing");
  showStatus("Scanning your chat list on WhatsApp Web…", "info");

  chrome.runtime.sendMessage({ type: "RUN_SCAN_ON_ACTIVE_TAB" }, (response) => {
    btn.disabled = false;
    btn.classList.remove("refreshing");

    if (!response || response.error) {
      const errorMessages = {
        NO_WHATSAPP_TAB: "Open WhatsApp Web (web.whatsapp.com) in a tab, then refresh.",
        CONTENT_SCRIPT_UNAVAILABLE: "Couldn't reach WhatsApp Web. Try reloading that tab.",
      };
      showStatus(errorMessages[response?.error] || response?.error || "Something went wrong.", "error");
      return;
    }
    currentResults = response.results || [];
    showStatus(`Scanned ${response.totalChatsSeen ?? currentResults.length} chat(s), analyzed ${currentResults.length}.`, "success");
    renderMessageList();
  });
});

// ---------- Panel launcher (secondary, keeps the in-page panel available) ----------
document.getElementById("open-panel-btn").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_PANEL_ON_ACTIVE_TAB" }, (res) => {
    if (!res || !res.ok) {
      const messages = {
        NO_WHATSAPP_TAB: "Open web.whatsapp.com in a tab first, then try again.",
        CONTENT_SCRIPT_UNAVAILABLE: "Couldn't reach that tab. Try reloading WhatsApp Web.",
      };
      showStatus(messages[res?.error] || "Could not open the panel.", "error");
      return;
    }
    showStatus("Panel opened on WhatsApp Web — switch to that tab.", "success");
  });
});

// ---------- Analysis tab ----------
function renderAnalysisTab() {
  const breakdownEl = document.getElementById("category-breakdown");
  const counts = {};
  currentResults.forEach((r) => {
    counts[r.category] = (counts[r.category] || 0) + 1;
  });
  const max = Math.max(1, ...Object.values(counts));
  breakdownEl.innerHTML = "";
  Object.keys(CATEGORY_LABELS).forEach((cat) => {
    const count = counts[cat] || 0;
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <span>${CATEGORY_LABELS[cat]}</span>
      <div class="breakdown-bar-track"><div class="breakdown-bar-fill" style="width:${(count / max) * 100}%"></div></div>
      <span>${count}</span>
    `;
    breakdownEl.appendChild(row);
  });

  chrome.runtime.sendMessage({ type: "GET_METRICS" }, (metrics) => {
    const metricsEl = document.getElementById("model-metrics");
    if (!metrics) {
      metricsEl.innerHTML = `<div class="metric-row"><span>Backend unreachable — start it to see live accuracy.</span></div>`;
      return;
    }
    metricsEl.innerHTML = `
      <div class="metric-row"><span>Intent model accuracy</span><span>${(metrics.intent.accuracy * 100).toFixed(1)}%</span></div>
      <div class="metric-row"><span>Sentiment model accuracy</span><span>${(metrics.sentiment.accuracy * 100).toFixed(1)}%</span></div>
      <div class="metric-row"><span>Priority model accuracy</span><span>${(metrics.priority.accuracy * 100).toFixed(1)}%</span></div>
      <div class="metric-row"><span>Trained on</span><span>${metrics.dataset_size} samples</span></div>
    `;
  });
}

// ---------- Config tab ----------
async function initConfigTab() {
  const { apiBase, autoRefreshEnabled } = await chrome.storage.local.get(["apiBase", "autoRefreshEnabled"]);
  document.getElementById("api-base-input").value = apiBase || "http://localhost:8000";
  document.getElementById("auto-refresh-toggle").checked = !!autoRefreshEnabled;
}
document.getElementById("auto-refresh-toggle").addEventListener("change", (e) => {
  chrome.storage.local.set({ autoRefreshEnabled: e.target.checked });
});
document.getElementById("save-api-base").addEventListener("click", () => {
  const value = document.getElementById("api-base-input").value.trim() || "http://localhost:8000";
  chrome.runtime.sendMessage({ type: "SET_API_BASE", apiBase: value }, () => {
    checkBackendStatus();
  });
});
function checkBackendStatus() {
  const el = document.getElementById("backend-status");
  chrome.runtime.sendMessage({ type: "CHECK_BACKEND" }, (res) => {
    el.classList.remove("hidden");
    if (res && res.ok) {
      el.textContent = "✅ Connected to backend.";
      el.className = "status-banner success";
    } else {
      el.textContent = "❌ Can't reach backend. Is it running on this URL?";
      el.className = "status-banner error";
    }
  });
}

// ---------- Init ----------
(async function init() {
  initTheme();
  initConfigTab();
  checkBackendStatus();
  chrome.runtime.sendMessage({ type: "GET_LAST_SCAN" }, (lastScan) => {
    if (lastScan && lastScan.results) {
      currentResults = lastScan.results;
      renderMessageList();
    }
  });
})();
