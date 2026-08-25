"""
FastAPI backend for the AI WhatsApp Business Message Intelligence system.

Run:
    pip install -r requirements.txt --break-system-packages   # if needed
    python ai_engine/generate_dataset.py   # (already generated, re-run if you edit templates)
    python ai_engine/train_model.py        # (already trained, re-run if you edit data)
    uvicorn main:app --reload --port 8000

Endpoints match what extension/background.js calls.
"""

import os
import json
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from ai_engine.classifier import analyze_message, summarize_conversation

app = FastAPI(title="AI WhatsApp Business Message Intelligence (Nexa)", version="1.0.0")

# Chrome extensions call this from a content/background script context.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
METRICS_PATH = os.path.join(BASE_DIR, "models", "metrics.json")


class MessageIn(BaseModel):
    sender: str
    text: str
    chat_name: Optional[str] = None
    timestamp: Optional[str] = None
    history: Optional[List[str]] = None  # recent prior messages from same chat


class ConversationIn(BaseModel):
    chat_name: str
    messages: List[str]


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/metrics")
def metrics():
    """Real accuracy numbers from the last training run — shown in the
    extension's Analysis / Config tabs so the accuracy displayed is honest,
    not a placeholder."""
    if not os.path.exists(METRICS_PATH):
        raise HTTPException(404, "No metrics found — run ai_engine/train_model.py first.")
    with open(METRICS_PATH) as f:
        return json.load(f)


@app.post("/analyze")
def analyze(msg: MessageIn):
    """FR-02..FR-15 for a single incoming message."""
    try:
        result = analyze_message(msg.text, history=msg.history)
    except Exception as e:
        raise HTTPException(500, f"Analysis failed: {e}")
    result["sender"] = msg.sender
    result["chat_name"] = msg.chat_name
    result["timestamp"] = msg.timestamp
    return result


@app.post("/analyze_batch")
def analyze_batch(messages: List[MessageIn]):
    """Analyze many messages in one call — used on extension startup/refresh
    when scanning all visible WhatsApp Web chats (FR-01, FR-12)."""
    results = []
    for msg in messages:
        try:
            r = analyze_message(msg.text, history=msg.history)
        except Exception as e:
            continue
        r["sender"] = msg.sender
        r["chat_name"] = msg.chat_name
        r["timestamp"] = msg.timestamp
        results.append(r)
    return {"results": results}


@app.post("/summarize")
def summarize(conv: ConversationIn):
    """FR-09 — Conversation Summary."""
    summary = summarize_conversation(conv.messages)
    return {"chat_name": conv.chat_name, "summary": summary}
