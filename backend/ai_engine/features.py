"""Feature engineering functions used inside the priority model's sklearn
Pipeline. Kept in their own module (rather than train_model.py) so joblib
can always resolve them by import path, both when training and when the
FastAPI backend loads the pickled model at inference time.
"""
import numpy as np
from .keywords import (
    CRITICAL_KEYWORDS, CRITICAL_SEMANTIC_PHRASES, VERY_IMPORTANT_KEYWORDS,
    FOLLOWUP_KEYWORDS,
)


def keyword_features(texts):
    feats = []
    for t in texts:
        tl = str(t).lower()
        feats.append([
            sum(1 for k in CRITICAL_KEYWORDS if k in tl),
            sum(1 for k in CRITICAL_SEMANTIC_PHRASES if k in tl),
            sum(1 for k in VERY_IMPORTANT_KEYWORDS if k in tl),
            sum(1 for k in FOLLOWUP_KEYWORDS if k in tl),
            len(tl.split()),
        ])
    return np.array(feats, dtype=float)


def keyword_features_from_df(df_):
    return keyword_features(df_["text"])
