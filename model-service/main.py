from contextlib import asynccontextmanager
import logging
import os

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from hf_classifier import get_backend, init_classifier, score_texts
from predict_tfidf_logreg import load_model
from sentence_split import split_sentences

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

MAX_SENTENCES = int(os.getenv("MAX_SENTENCES") or "100")
MAX_TEXT_CHARS = int(os.getenv("MAX_TEXT_CHARS") or "50000")
MAX_BATCH = 200


class PredictRequest(BaseModel):
    text: str = Field(default="", max_length=MAX_TEXT_CHARS)


class PredictResponse(BaseModel):
    score: float = Field(ge=0, le=1)
    backend: str | None = None


class SentenceScore(BaseModel):
    id: int
    text: str
    start: int
    end: int
    score: float = Field(ge=0, le=1)


class SentencesPredictResponse(BaseModel):
    overallScore: float = Field(ge=0, le=1)
    backend: str
    sentences: list[SentenceScore]
    # Sentences past MAX_SENTENCES, which only count toward overallScore.
    unscoredSentences: int = 0


class BatchPredictRequest(BaseModel):
    texts: list[str] = Field(default_factory=list, max_length=MAX_BATCH)


class BatchPredictResponse(BaseModel):
    scores: list[float]
    backend: str


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting model service")
    load_model()
    backend = init_classifier()
    logger.info("Model service ready (detector=%s)", backend)
    yield


app = FastAPI(title="AI Detector Model Service", lifespan=lifespan)


@app.get("/health")
def health():
    return {"status": "ok", "detector": get_backend()}


def _score(texts: list[str]) -> tuple[list[float], str]:
    try:
        return score_texts(texts)
    except Exception as exc:
        logger.exception("Scoring failed")
        raise HTTPException(status_code=500, detail="Scoring failed") from exc


@app.post("/predict", response_model=PredictResponse)
def predict_endpoint(request: PredictRequest):
    scores, backend = _score([request.text])
    return PredictResponse(score=scores[0], backend=backend)


@app.post("/predict/sentences", response_model=SentencesPredictResponse)
def predict_sentences_endpoint(request: PredictRequest):
    spans = split_sentences(request.text)
    scored = spans[:MAX_SENTENCES]
    (overall, *scores), backend = _score([request.text, *(span.text for span in scored)])
    return SentencesPredictResponse(
        overallScore=overall,
        backend=backend,
        sentences=[
            SentenceScore(id=i, text=span.text, start=span.start, end=span.end, score=score)
            for i, (span, score) in enumerate(zip(scored, scores), start=1)
        ],
        unscoredSentences=len(spans) - len(scored),
    )


@app.post("/predict/batch", response_model=BatchPredictResponse)
def predict_batch_endpoint(request: BatchPredictRequest):
    scores, backend = _score(request.texts)
    return BatchPredictResponse(scores=scores, backend=backend)
