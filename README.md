# Nexa — AI WhatsApp Business Message Intelligence

A working implementation of the SRD you provided: a Chrome extension MVP for
WhatsApp Web (Phase 1) backed by a Python AI engine that is genuinely
**trained** on labeled data (not just hardcoded if/else rules), covering
FR-01 through FR-16.

```
nexa-project/
├── backend/                     # Python AI backend (FastAPI)
│   ├── ai_engine/
│   │   ├── keywords.py          # keyword dictionary from the SRD (FR-07) + intent taxonomy (FR-04)
│   │   ├── features.py          # rule-based features fed into the ML priority model
│   │   ├── generate_dataset.py  # builds the labeled training set
│   │   ├── train_model.py       # trains + saves the 3 ML models, writes metrics.json
│   │   └── classifier.py        # runtime inference: hybrid rules + ML pipeline (FR-02..FR-15)
│   ├── data/training_data.csv   # generated training data (1,755 labeled messages)
│   ├── models/                  # trained model files (.joblib) + metrics.json
│   ├── main.py                  # FastAPI app (/analyze, /analyze_batch, /summarize, /metrics)
│   └── requirements.txt
└── extension/                   # Chrome extension MVP (Manifest V3)
    ├── manifest.json
    ├── content.js                 # in-page Nexa panel: scan, analyze, open chat, quick reply/send
    ├── content.css                # styling for the injected panel
    ├── background.js              # relays scanned chats to the backend; small config/status endpoints
    ├── popup.html / .css / .js    # lightweight launcher: opens the panel, shows summary stats, Config
    └── icons/
```

## 1. How the AI actually works (not a black box)

This follows the SRD's recommended **hybrid architecture** (Section 25):

- **Layer 1 — Rules**: `keywords.py` contains the exact keyword dictionary from
  your document (Section 12), plus an extended list of semantic-variant
  phrases (e.g. "paid but... not confirmed" ≈ "money deducted") because the
  SRD's FR-07 explicitly asks for synonym/semantic matching, not just literal
  keywords.
- **Layer 2 — ML/NLP** (what's actually trained here):
  - **Intent classifier** — TF-IDF + Linear SVM, 39 intent classes from
    Section 9 (FR-04).
  - **Sentiment classifier** — TF-IDF + Logistic Regression, 4 classes
    (FR-05).
  - **Priority classifier** — a hybrid model combining TF-IDF text features
    *and* the keyword-rule features from Layer 1, trained with a Random
    Forest, predicting one of the 5 priority bands from Section 8 (FR-03).
- **Layer 3 — LLM**: left as a pluggable hook
  (`classifier.summarize_conversation`) — wire in an LLM API call there if
  you want higher-quality abstractive summaries / suggested replies
  (FR-09, FR-16). No LLM key is required for the system to work today; the
  current summary/explanation logic is rule-based and fully offline.

### About the training data

Real customer WhatsApp conversations are private and can't be scraped for a
demo project, so `generate_dataset.py` builds a large (1,755-message)
synthetic corpus from templates grounded in your document's own example
messages, combined with the keyword dictionary and randomized
urgency/sentiment modifiers, then labels priority using the exact scoring
rule described in Section 8. This makes the "ground truth" transparent and
reviewable — open `generate_dataset.py` to see exactly how each label is
derived.

**Current accuracy (test split, see `backend/models/metrics.json`):**

| Model              | Accuracy | Weighted F1 |
|--------------------|---------:|------------:|
| Intent             |   100.0% |       100.0% |
| Sentiment          |    75.5% |        73.9% |
| Priority (5 bands) |    74.9% |        74.6% |

Intent accuracy is near-perfect because templates are distinct per intent —
expected for synthetic data, and it correctly reproduces your worked example:
*"Sir, I paid ₹5,000 but my order is still not confirmed."* → 🔴 Critical, 95/100,
intent `money_deducted`, sentiment `negative` — matching the SRD's Section 7
example almost exactly.

**To genuinely improve accuracy beyond this baseline**, replace/augment
`training_data.csv` with real (anonymized, consented) message data from your
own business — the training pipeline doesn't change, only the data does.

## 2. Running the backend

```bash
cd backend
pip install -r requirements.txt --break-system-packages   # or use a venv
python ai_engine/generate_dataset.py   # already generated — rerun only if you edit templates
python ai_engine/train_model.py        # already trained — rerun after any data change
uvicorn main:app --reload --port 8000
```

Check it's running: open `http://localhost:8000/health` → `{"status":"ok"}`.

## 3. Loading the Chrome extension

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** → select the `extension/` folder
4. Open **web.whatsapp.com** in another tab and log in

You now have two ways to use Nexa, both backed by the same scan/analysis and
sharing the same last-scan cache:

**A. The toolbar popup** (click the Nexa icon) — the original dashboard:
stat cards, priority/category filters, search box, a "Refresh Messages"
button, and a scrollable card list. Click a card to expand it and see the
AI's explanation, recommended action, and (new) **Open chat** / **Quick
reply → Send** buttons — these act on your WhatsApp Web tab even though the
popup itself is a separate window, by relaying through `background.js`.

**B. The in-page floating panel** — click **"🚀 Open the floating Nexa panel
on WhatsApp Web"** at the bottom of the popup's Important tab (or it
appears automatically after WhatsApp Web loads). This is the same dashboard
but living directly on the page, so Open chat / Quick reply / Send feel
more immediate since you're not context-switching between windows. It's
also draggable and can stay open while you work.

Use whichever you prefer — refreshing in one updates both (they share
`chrome.storage.local`'s `lastScan`).

### How Open chat / Quick reply work reliably at scale

WhatsApp Web virtualizes its chat list — only ~15-25 rows exist in the DOM
at once, the rest are swapped in as you scroll. That's fine for *scanning*
(both UIs scroll through and read each one as it appears), but it means a
chat's original DOM element may no longer exist by the time you click
"Open chat" on it later, if it's since scrolled out of view.

`openChatByName()` (in `content.js`) handles this in three steps, in order:

1. **Already open?** If the chat you clicked is already the active
   conversation, it does nothing further and proceeds straight to typing.
2. **Scroll and click** — the primary strategy. It scrolls the chat list
   from the top, checking rendered rows for a name match at each step
   (same technique the scan itself uses), and clicks the row directly once
   found. This doesn't depend on WhatsApp's search box at all.
3. **Search box fallback** — only if step 2 exhausts the whole list without
   finding a match does it fall back to typing into WhatsApp's own search
   box. This path is now a fallback rather than the primary mechanism,
   since search-box selectors are the most likely thing to break across
   WhatsApp Web UI updates.

Quick reply reveals an inline textarea; clicking **Send** opens the chat
(as above), types your text into WhatsApp's message box, and clicks
WhatsApp's own Send button (falling back to simulating Enter if the button
can't be found). No message is ever sent without you typing it and
clicking Send yourself.

If Open chat / Quick reply ever stop working, the most likely cause is
WhatsApp having changed its DOM markup — inspect a chat row and the
message input box (right-click → Inspect) and update `SELECTORS.chatRow`,
`SELECTORS.chatName`, or `SELECTORS.messageInput`/`SELECTORS.sendButton`
in `content.js` accordingly.

## 4. Important caveats

- **WhatsApp Web's DOM changes without notice.** `content.js`'s selectors
  are best-effort and documented with fallbacks — if WhatsApp ships a
  redesign, inspect a chat row (right-click → Inspect) and update
  `SELECTORS` in `content.js`.
- **Only the last-message preview is analyzed**, not the full conversation
  history — this is what makes scanning thousands of chats fast, but it
  also means priority reflects the most recent message only (matches your
  reference script's design). If you want deeper per-message analysis for
  a specific chat, that's a reasonable next feature to add back in as an
  opt-in "deep scan this chat" action.
- **Very short previews** ("PAYMENT PENDING", "urgent call me") give the ML
  model little context, so `classifier.py` includes a rules-override layer:
  if a message contains a Critical or Very-Important keyword from Section 12
  of your SRD, that keyword match sets a floor under the ML-predicted
  priority band rather than being outvoted by it. This is what makes a bare
  "PAYMENT PENDING" preview reliably surface as 🟡 Important instead of
  falling through as Low.
- **Scanning is throttled** (a small delay between each scroll step) so it
  doesn't hammer WhatsApp Web's rendering — expect a few seconds for a
  chat list in the hundreds, longer for thousands. `maxSteps` in
  `background.js`'s `SCAN_ALL_CHATS` call caps how far it will scroll.
- **Sending is never automatic.** Quick reply only sends when you click
  Send yourself, on text you typed yourself — this matches FR-16's
  "suggest, don't auto-send" requirement even though this build goes a
  step further and lets you send manually-typed replies from the panel.
- **This reads/acts only through the normal WhatsApp Web UI** the logged-in
  user already sees — searching by name and clicking a result is the same
  interaction a person performs manually. Per the SRD's Section 33, this
  deliberately avoids protocol reverse-engineering, session manipulation,
  or bulk/automated sending — keep it that way if you continue building
  this, since those are against WhatsApp's Terms of Service. Do not wire
  Quick reply up to auto-send AI-generated text without a human reading it
  first.
- **Privacy**: message text is sent to your own backend (localhost by
  default) for analysis and is not persisted anywhere beyond
  `chrome.storage.local`'s cache of the last scan. Follow Section 32 of your
  SRD (minimal storage, deletion of raw messages) before handling real
  customer data or deploying this for a team.
- **Suggested replies are not auto-sent** — FR-16 requires human approval,
  and this build doesn't implement send automation at all yet.

## 5. What's implemented vs. what's a stub

| Feature (SRD ref)                     | Status |
|----------------------------------------|--------|
| FR-01 Message Detection                | ✅ (WhatsApp Web DOM) |
| FR-02 AI Classification                 | ✅ |
| FR-03 Priority Classification           | ✅ (trained ML model) |
| FR-04 Intent Detection                  | ✅ (trained ML model, 39 classes) |
| FR-05 Sentiment Detection               | ✅ (trained ML model) |
| FR-06 Urgency Detection                 | ✅ (rules + heuristics) |
| FR-07 Keyword Dictionary                | ✅ (from your doc + semantic variants) |
| FR-08 Conversation Analysis             | ✅ (repeated-message escalation) |
| FR-09 Conversation Summary              | ✅ (rule-based; LLM hook available) |
| FR-10 Response Required Detection       | ✅ |
| FR-11 Follow-up Detection               | ✅ |
| FR-12 Priority Dashboard                | ✅ (popup UI) |
| FR-13 Chat Highlighting                 | ✅ (colored left-border cards) |
| FR-14 AI Explanation                    | ✅ (per-message "why" reasons) |
| FR-15 Recommended Action                | ✅ |
| FR-16 AI Suggested Reply                | 🔲 Send works manually; AI-drafted text not yet wired in (needs LLM key) |
| FR-17 Search & Filtering                | ✅ (in-panel filter box) |
| FR-18 Priority Override                 | 🔲 Not yet implemented |

Everything in the table marked 🔲 is a reasonable next milestone once you
validate the MVP.

## 6. Config tab: auto-refresh

Toggling **"Auto-refresh while browsing WhatsApp Web"** in the Config tab
persists the preference to `chrome.storage.local` and takes effect
immediately in any open WhatsApp Web tab (no reload needed) — the in-page
panel listens for that storage change directly. When enabled, it runs an
immediate scan on page load and then re-scans every 5 minutes while the
tab stays open (interval is `AUTO_REFRESH_INTERVAL_MS` in `content.js`, if
you want to change the cadence).

## 7. Light/Dark theme toggle

Both the popup and the in-page panel now support a theme toggle using
WhatsApp's actual colors — not a generic light/dark scheme, but the real
palette WhatsApp itself uses:

- **Light** (default): `#F0F2F5` background, white cards, dark text
  (`#111B21`), WhatsApp's teal header gradient, `#25D366` accent green.
- **Dark**: `#111B21` background, `#202C33` surfaces, light text
  (`#E9EDEF`), a darker teal header, `#00A884` accent green (WhatsApp's
  current dark-mode green, slightly different from the light-mode one).

Toggle it from either place — they're kept in sync via
`chrome.storage.local`'s `theme` key:
- A 🌙/☀️ icon button in the popup's header, and another in the in-page
  panel's header, for a quick one-click switch.
- A labeled "Dark theme" switch in the popup's **Config → Preferences**
  tab.

Message-content cards (the actual chat previews) intentionally stay a
light, readable surface in both themes — similar to how a lot of apps keep
dense text content on a light background even in dark mode for legibility.
Only the app chrome (header, tabs, buttons, backgrounds) switches fully.
