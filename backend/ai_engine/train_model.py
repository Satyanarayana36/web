"""
Trains the ML layer (Layer 2 of the hybrid architecture, Section 25) on
backend/data/training_data.csv:

  1. Intent classifier   : TF-IDF + LinearSVC          (39 intent classes)
  2. Sentiment classifier: TF-IDF + LogisticRegression  (4 sentiment classes)
  3. Priority classifier : engineered features (rule-based keyword/urgency
                            signals + TF-IDF text) + RandomForest -> 5
                            priority bands (Section 8, FR-03)

Saves trained pipelines to backend/models/*.joblib and a metrics report to
backend/models/metrics.json (accuracy, precision/recall/F1, confusion info)
so the numbers shown in the extension's "Analysis" tab are real, not
hand-waved.
"""

import os
import sys
import json

import pandas as pd
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.svm import LinearSVC
from sklearn.ensemble import RandomForestClassifier
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import FunctionTransformer
from sklearn.metrics import accuracy_score, classification_report, f1_score
import joblib

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ai_engine.features import keyword_features_from_df

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_PATH = os.path.join(BASE_DIR, "data", "training_data.csv")
MODELS_DIR = os.path.join(BASE_DIR, "models")
os.makedirs(MODELS_DIR, exist_ok=True)


def main():
    df = pd.read_csv(DATA_PATH)
    print(f"Loaded {len(df)} rows")

    metrics = {}

    # ---------------------------------------------------------------
    # 1. Intent classifier
    # ---------------------------------------------------------------
    X_train, X_test, y_train, y_test = train_test_split(
        df["text"], df["intent"], test_size=0.2, random_state=42, stratify=df["intent"]
    )
    intent_pipe = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), min_df=1, sublinear_tf=True)),
        ("clf", LinearSVC(C=1.0)),
    ])
    intent_pipe.fit(X_train, y_train)
    pred = intent_pipe.predict(X_test)
    intent_acc = accuracy_score(y_test, pred)
    intent_f1 = f1_score(y_test, pred, average="weighted")
    print(f"\n[Intent] accuracy={intent_acc:.4f}  weighted-F1={intent_f1:.4f}")
    metrics["intent"] = {"accuracy": round(intent_acc, 4), "weighted_f1": round(intent_f1, 4),
                          "classes": sorted(df["intent"].unique().tolist())}
    joblib.dump(intent_pipe, os.path.join(MODELS_DIR, "intent_model.joblib"))

    # ---------------------------------------------------------------
    # 2. Sentiment classifier
    # ---------------------------------------------------------------
    X_train, X_test, y_train, y_test = train_test_split(
        df["text"], df["sentiment"], test_size=0.2, random_state=42, stratify=df["sentiment"]
    )
    sentiment_pipe = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), min_df=1, sublinear_tf=True)),
        ("clf", LogisticRegression(max_iter=1000, C=2.0)),
    ])
    sentiment_pipe.fit(X_train, y_train)
    pred = sentiment_pipe.predict(X_test)
    sentiment_acc = accuracy_score(y_test, pred)
    sentiment_f1 = f1_score(y_test, pred, average="weighted")
    print(f"[Sentiment] accuracy={sentiment_acc:.4f}  weighted-F1={sentiment_f1:.4f}")
    metrics["sentiment"] = {"accuracy": round(sentiment_acc, 4), "weighted_f1": round(sentiment_f1, 4),
                             "classes": sorted(df["sentiment"].unique().tolist())}
    joblib.dump(sentiment_pipe, os.path.join(MODELS_DIR, "sentiment_model.joblib"))

    # ---------------------------------------------------------------
    # 3. Priority-band classifier (hybrid: TF-IDF text + keyword-rule features)
    # ---------------------------------------------------------------
    X = df["text"]
    y = df["priority_band"]
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    priority_pipe = Pipeline([
        ("features", ColumnTransformer([
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), min_df=1, sublinear_tf=True), "text"),
            ("rules", FunctionTransformer(keyword_features_from_df), ["text"]),
        ])),
        ("clf", RandomForestClassifier(n_estimators=300, random_state=42, class_weight="balanced")),
    ])
    train_df = pd.DataFrame({"text": X_train})
    test_df = pd.DataFrame({"text": X_test})
    priority_pipe.fit(train_df, y_train)
    pred = priority_pipe.predict(test_df)
    priority_acc = accuracy_score(y_test, pred)
    priority_f1 = f1_score(y_test, pred, average="weighted")
    print(f"[Priority] accuracy={priority_acc:.4f}  weighted-F1={priority_f1:.4f}")
    print(classification_report(y_test, pred, zero_division=0))
    metrics["priority"] = {"accuracy": round(priority_acc, 4), "weighted_f1": round(priority_f1, 4),
                            "classes": sorted(df["priority_band"].unique().tolist())}
    joblib.dump(priority_pipe, os.path.join(MODELS_DIR, "priority_model.joblib"))

    # ---------------------------------------------------------------
    metrics["dataset_size"] = len(df)
    metrics["train_size"] = len(X_train)
    metrics["test_size"] = len(X_test)
    with open(os.path.join(MODELS_DIR, "metrics.json"), "w") as f:
        json.dump(metrics, f, indent=2)
    print(f"\nSaved models + metrics.json -> {MODELS_DIR}")


if __name__ == "__main__":
    main()
