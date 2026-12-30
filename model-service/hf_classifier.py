"""AI-vs-human scoring via Hugging Face Inference API, with TF-IDF fallback.

The two detectors use different scales, so one request is always scored by one
detector. If any Hugging Face call fails, the whole request is scored by TF-IDF.
"""

from __future__ import annotations

import logging
import os
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

from predict_tfidf_logreg import predict_proba_batch
from sentence_split import split_sentences

logger = logging.getLogger(__name__)

DEFAULT_HF_MODEL = "Hello-SimpleAI/chatgpt-detector-roberta"
HF_WORKERS = 8
HF_TIMEOUT_SECONDS = 20
# RoBERTa reads at most 512 tokens, so longer text is scored in pieces.
HF_MAX_CHARS = 1500

_backend: Literal["hf", "tfidf"] | None = None
_hf_client = None
_hf_model = DEFAULT_HF_MODEL


def _configured_backend() -> str:
    return (os.getenv("DETECTOR_BACKEND") or "auto").strip().lower()


def _ai_score_from_hf_labels(results: list[dict]) -> float:
    """Map text-classification outputs to P(AI)."""
    if not results:
        return 0.0

    by_label = {
        str(item.get("label", "")).strip().lower(): float(item.get("score", 0.0))
        for item in results
    }

    for ai_label in ("fake", "ai", "gpt", "chatgpt", "generated", "label_1", "1"):
        if ai_label in by_label:
            return by_label[ai_label]

    for human_label in ("real", "human", "label_0", "0"):
        if human_label in by_label:
            return 1.0 - by_label[human_label]

    # Fall back to the top label heuristic.
    top = max(results, key=lambda item: float(item.get("score", 0.0)))
    label = str(top.get("label", "")).lower()
    score = float(top.get("score", 0.0))
    if any(token in label for token in ("fake", "ai", "gpt", "generated")):
        return score
    if any(token in label for token in ("real", "human")):
        return 1.0 - score
    return score


def init_classifier() -> str:
    """Initialize scoring backend. Returns 'hf' or 'tfidf'."""
    global _backend, _hf_client, _hf_model

    preferred = _configured_backend()
    _hf_model = os.getenv("HF_DETECTOR_MODEL") or DEFAULT_HF_MODEL
    token = os.getenv("HF_TOKEN") or os.getenv("HUGGINGFACE_HUB_TOKEN")

    if preferred == "tfidf":
        _backend = "tfidf"
        logger.info("Detector backend: tfidf (forced)")
        return _backend

    if preferred in {"auto", "hf"} and token:
        try:
            from huggingface_hub import InferenceClient

            _hf_client = InferenceClient(token=token, timeout=HF_TIMEOUT_SECONDS)
            # Warmup / validate with a tiny request is optional; defer to first call.
            _backend = "hf"
            logger.info(
                "Detector backend: Hugging Face Inference (%s)",
                _hf_model,
            )
            return _backend
        except Exception as exc:  # noqa: BLE001
            logger.warning("HF Inference init failed (%s); falling back to tfidf", exc)

    if preferred == "hf" and not token:
        logger.warning("DETECTOR_BACKEND=hf but HF_TOKEN missing; using tfidf")

    _backend = "tfidf"
    logger.info("Detector backend: tfidf")
    return _backend


def get_backend() -> str:
    if _backend is None:
        return init_classifier()
    return _backend


def score_texts(texts: list[str]) -> tuple[list[float], str]:
    """Score every text with the same detector. Returns (scores, detector name)."""
    if get_backend() == "hf" and _hf_client is not None:
        try:
            return _hf_scores(texts), "hf"
        except Exception as exc:  # noqa: BLE001
            logger.warning("HF scoring failed (%s); using tfidf for this request", exc)
    return _tfidf_scores(texts), "tfidf"


def _tfidf_scores(texts: list[str]) -> list[float]:
    filled = [text for text in texts if text.strip()]
    scores = iter(predict_proba_batch(filled))
    return [next(scores).probability_ai if text.strip() else 0.0 for text in texts]


def _hf_scores(texts: list[str]) -> list[float]:
    chunks = [_chunks(text) for text in texts]
    # Each distinct chunk is sent once, however many texts contain it.
    unique = list(dict.fromkeys(chunk for group in chunks for chunk in group))
    with ThreadPoolExecutor(max_workers=HF_WORKERS) as pool:
        by_chunk = dict(zip(unique, pool.map(_hf_score, unique)))
    return [
        sum(by_chunk[c] * len(c) for c in group) / sum(map(len, group)) if group else 0.0
        for group in chunks
    ]


def _hf_score(text: str) -> float:
    results = _hf_client.text_classification(text, model=_hf_model)
    # huggingface_hub may return list[dict] or nested structures
    if results and isinstance(results[0], list):
        results = results[0]
    if not results:
        raise ValueError("empty response")
    return max(0.0, min(1.0, _ai_score_from_hf_labels(list(results))))


def _chunks(text: str) -> list[str]:
    """Group sentences into pieces that fit the Hugging Face model."""
    if len(text) <= HF_MAX_CHARS:
        return [text] if text.strip() else []
    pieces = [
        span.text[i : i + HF_MAX_CHARS]
        for span in split_sentences(text)
        for i in range(0, len(span.text), HF_MAX_CHARS)
    ]
    chunks: list[str] = []
    for piece in pieces:
        if chunks and len(chunks[-1]) + len(piece) < HF_MAX_CHARS:
            chunks[-1] += " " + piece
        else:
            chunks.append(piece)
    return chunks
