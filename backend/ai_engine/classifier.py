"""
Runtime AI engine — combines:
  Layer 1 (Rules)  : keyword dictionary matching        (FR-07, FR-06, FR-11)
  Layer 2 (ML/NLP)  : trained intent/sentiment/priority models
  Layer 3 (LLM)     : optional hook for conversation summarization /
                       suggested replies (FR-09, FR-16) — left as a pluggable
                       stub since it requires an external LLM API key. Wire
                       it up in `summarize_with_llm()` if/when you add one.

This module implements FR-02 through FR-16 of the SRD end-to-end for a
single message and (optionally) its recent conversation history.
"""

import os
import re
import joblib

from .keywords import (
    CRITICAL_KEYWORDS, CRITICAL_SEMANTIC_PHRASES, VERY_IMPORTANT_KEYWORDS,
    FOLLOWUP_KEYWORDS, SALES_KEYWORDS, INTENT_TAXONOMY, PRIORITY_BANDS,
    CATEGORY_EMOJI, SENTIMENT_EMOJI, RECOMMENDED_ACTIONS,
)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS_DIR = os.path.join(BASE_DIR, "models")

_intent_model = None
_sentiment_model = None
_priority_model = None


def _load_models():
    global _intent_model, _sentiment_model, _priority_model
    if _intent_model is None:
        _intent_model = joblib.load(os.path.join(MODELS_DIR, "intent_model.joblib"))
        _sentiment_model = joblib.load(os.path.join(MODELS_DIR, "sentiment_model.joblib"))
        _priority_model = joblib.load(os.path.join(MODELS_DIR, "priority_model.joblib"))


def _matched_keywords(text, keyword_list):
    t = text.lower()
    return [k for k in keyword_list if k in t]


def _band_meta(band_key):
    for key, lo, hi, emoji, label in PRIORITY_BANDS:
        if key == band_key:
            return {"key": key, "emoji": emoji, "label": label, "range": [lo, hi]}
    return {"key": "low", "emoji": "⚪", "label": "Low", "range": [0, 24]}


def detect_urgency(text):
    """FR-06 — semantic-ish urgency detection (rules + simple heuristics)."""
    t = text.lower()
    if _matched_keywords(t, CRITICAL_KEYWORDS) or _matched_keywords(t, CRITICAL_SEMANTIC_PHRASES):
        return "high"
    time_bound = re.search(r"\b(today|tonight|now|by \d|before \d|this morning|asap)\b", t)
    if time_bound:
        return "high"
    if any(p in t for p in ["whenever", "no rush", "no hurry", "take your time"]):
        return "low"
    return "medium"


def detect_response_required(text):
    """FR-10"""
    t = text.strip().lower()
    if t.endswith("?"):
        return True
    if any(p in t for p in ["please", "can you", "could you", "need", "request", "want to"]):
        return True
    if any(p in t for p in ["thank you", "thanks", "noted", "okay", "ok, got it", "alright"]):
        return False
    return True


def detect_follow_up(text):
    """FR-11"""
    return bool(_matched_keywords(text, FOLLOWUP_KEYWORDS)) or bool(
        re.search(r"\b(any update|still waiting|haven'?t replied|please confirm)\b", text.lower())
    )


def build_explanation(text, intent, category, sentiment, urgency, follow_up, band_key):
    """FR-14 — AI Explanation: why did this message get this priority?"""
    reasons = []
    crit_hits = _matched_keywords(text, CRITICAL_KEYWORDS) + _matched_keywords(text, CRITICAL_SEMANTIC_PHRASES)
    vip_hits = _matched_keywords(text, VERY_IMPORTANT_KEYWORDS)

    if crit_hits:
        reasons.append(f"Contains critical signal word(s): {', '.join(crit_hits[:3])}")
    if vip_hits:
        reasons.append(f"Contains high-priority signal word(s): {', '.join(vip_hits[:3])}")
    if category == "finance":
        reasons.append("Message relates to a payment/financial issue")
    if category == "complaint":
        reasons.append("Message expresses a complaint or dissatisfaction")
    if sentiment in ("negative", "very_negative"):
        reasons.append(f"Customer sentiment detected as {sentiment.replace('_', ' ')}")
    if urgency == "high":
        reasons.append("Message implies high urgency / time-sensitivity")
    if follow_up:
        reasons.append("Customer is following up on a previous unanswered message")
    if not reasons:
        reasons.append("No strong urgency, complaint, or financial signals detected")

    return reasons


def analyze_message(text, history=None):
    """
    Full pipeline for a single message (optionally with recent conversation
    history as a list of prior strings from the same customer, oldest first)
    implementing FR-02 through FR-15.
    """
    _load_models()
    history = history or []
    repeated = len(history) >= 2  # FR-08: repeated unanswered messages

    intent = _intent_model.predict([text])[0]
    category = INTENT_TAXONOMY.get(intent, "other")

    sentiment = _sentiment_model.predict([text])[0]
    urgency = detect_urgency(text)
    follow_up = detect_follow_up(text) or repeated
    response_required = detect_response_required(text)

    band_key = _priority_model.predict(__import__("pandas").DataFrame({"text": [text]}))[0]

    # --- Rules-override layer (Layer 1 overriding Layer 2) -----------------
    # Chat-list previews are often very short ("PAYMENT PENDING", "urgent
    # pls call") with little context for the ML model's TF-IDF features to
    # latch onto. Per the SRD's hybrid architecture (Section 25), keyword
    # rules act as a fast, reliable floor under the ML prediction rather
    # than being overridden by it — this matters most exactly in the
    # short-preview case this extension now scans by default.
    crit_hits = _matched_keywords(text, CRITICAL_KEYWORDS) + _matched_keywords(text, CRITICAL_SEMANTIC_PHRASES)
    vip_hits = _matched_keywords(text, VERY_IMPORTANT_KEYWORDS)
    band_order = ["low", "normal", "important", "very_important", "critical"]

    if crit_hits and band_order.index(band_key) < band_order.index("critical"):
        band_key = "critical"
    elif vip_hits and band_order.index(band_key) < band_order.index("important"):
        band_key = "important"

    # bump priority if this is a repeated/escalating conversation (FR-08)
    if repeated and band_order.index(band_key) < band_order.index("important"):
        band_key = "important"

    band = _band_meta(band_key)
    # pseudo-score: midpoint of predicted band, nudged by keyword density
    lo, hi = band["range"]
    score = int((lo + hi) / 2)
    if crit_hits:
        score = max(score, 92)
    elif vip_hits:
        score = max(score, 65)

    explanation = build_explanation(text, intent, category, sentiment, urgency, follow_up, band_key)
    recommended_action = RECOMMENDED_ACTIONS.get(category, RECOMMENDED_ACTIONS["other"])

    return {
        "text": text,
        "intent": intent,
        "category": category,
        "category_emoji": CATEGORY_EMOJI.get(category, "💬"),
        "sentiment": sentiment,
        "sentiment_emoji": SENTIMENT_EMOJI.get(sentiment, "😐"),
        "urgency": urgency,
        "response_required": response_required,
        "follow_up_required": follow_up,
        "priority_score": score,
        "priority_band": band_key,
        "priority_label": band["label"],
        "priority_emoji": band["emoji"],
        "explanation": explanation,
        "recommended_action": recommended_action,
    }


def summarize_conversation(messages):
    """
    FR-09 — Conversation Summary.
    Rule-based extractive summary (Layer 1/2). Swap in an LLM call here
    (Layer 3) for higher-quality abstractive summaries — see module docstring.
    """
    if not messages:
        return "No messages to summarize."

    analyses = [analyze_message(m) for m in messages]
    categories = {a["category"] for a in analyses}
    last = analyses[-1]

    lines = []
    if "finance" in categories:
        lines.append("Customer raised a payment/financial concern.")
    if "complaint" in categories:
        lines.append("Customer expressed dissatisfaction with the service.")
    if "support" in categories:
        lines.append("Customer reported a product/service issue.")
    if "sales" in categories:
        lines.append("Customer is showing sales interest.")
    if any(a["follow_up_required"] for a in analyses):
        lines.append("Customer has followed up without receiving a response.")

    lines.append(f"Most recent priority: {last['priority_emoji']} {last['priority_label']} ({last['priority_score']}/100).")
    lines.append(f"Recommended action: {last['recommended_action']}")
    return " ".join(lines)
