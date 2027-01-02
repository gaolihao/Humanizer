# AI Text Revision App

A full-stack app that scores each sentence for how AI-written it sounds, then rewrites only the ones you approve. The UI walks you **step by step with confirmations**: split into **sentences** → score each with an AI-vs-human detector (Hugging Face Inference when `HF_TOKEN` is set, otherwise TF-IDF) → rewrite only sentences ≥60% AI-likelihood → stitch the document back.

The detection model (`models/tfidf_ovr_logreg/pipeline.joblib`) comes from [ai-text-classifier](https://github.com/gaolihao/ai-text-classifier) by [gaolihao](https://github.com/gaolihao).

## Demo

**[Open the live demo](https://gaolihao.github.io/ai-text-revision-app/)** (free, no sign-in). It runs one sample text. The rewrites are prepared examples, not live AI output; the scores are real results recorded from this project's TF-IDF detector.

To run the demo locally:

```bash
cd client
npm install
npx vite --mode demo
```

`npm run record-demo` in `server/` records the responses again after a change. GitHub Actions publishes the demo when `client/` changes on `main`.

## Architecture

```
client (React UI)
    ↓  POST /humanize/turn      (stepwise rewrite + confirmations)
    ↓  POST /humanize/analyze   (one-shot rewrite)
    ↓  POST /detection           (single score; still available)
server (Express)
    ├─ detect sentences → model-service /predict/sentences
    └─ rewrite flagged sentences → Gemini or OpenAI
model-service (FastAPI)
    ├─ sentence split + HF Inference classifier (optional HF_TOKEN)
    └─ TF-IDF fallback (scikit-learn)
```

## Project structure

```
ai-text-revision-app/
├── client/                 # React frontend
│   └── src/
│       ├── components/     # UI (marked-up document, score, sentence detail)
│       └── store/          # Redux store + detection async thunk
├── server/                 # Express API
│   ├── src/
│   │   ├── controllers/
│   │   ├── routers/
│   │   └── services/       # detection + rewriting (split/detect/report)
│   └── tests/
└── model-service/          # Python inference service
```

## Run locally

You need **Node.js 20+** and **Python 3.11+**. Run all three services in separate terminals.

### 1. Model service (port 8000)

```bash
cd model-service
pip install -r requirements.txt
python -m uvicorn main:app --port 8000
```

Optional `model-service/.env`:

```env
HF_TOKEN=hf_...
HF_DETECTOR_MODEL=Hello-SimpleAI/chatgpt-detector-roberta
DETECTOR_BACKEND=auto
```

With `HF_TOKEN`, scoring uses Hugging Face Inference. Without it, or if a Hugging Face call fails, the local TF-IDF detector scores the whole request, because scores from two detectors can't be compared.

`scikit-learn` is pinned to the version that saved the model.

### 2. API server (port 3000)

```bash
cd server
npm install
npm run dev
```

Optional: copy `.env.example` to `.env` and adjust values:

```env
MODEL_SERVICE_URL=http://localhost:8000
CLIENT_URL=http://localhost:5173
PARAPHRASE_PROVIDER=auto
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.5-flash-lite
# or: OPENAI_API_KEY=sk-...
```

Set `GEMINI_API_KEY` (preferred; free tier via Google AI Studio) or `OPENAI_API_KEY` to enable rewriting. Without a key, the app can still split/score and skip to returning the original text.

### 3. Frontend (port 5173)

```bash
cd client
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

The client calls `http://localhost:3000` by default. To override, set `VITE_API_URL` in `client/.env`:

```env
VITE_API_URL=http://localhost:3000
```

Scan requests are dispatched via Redux Toolkit (`createAsyncThunk` in `client/src/store/detectionSlice.js`).

## API

### `GET /`

Health check.

```json
{ "status": "ok" }
```

### `POST /humanize/turn`

Stepwise rewrite flow with confirmation gates:

1. `action: "start"` + text → **immediately** scores each sentence and flags ≥60%
2. `action: "confirm"` → rewrite flagged sentences and **return the final draft** (with before/after scores when verification is on)
3. Optional `action: "skip"` → return original text immediately
4. `action: "cancel"` ends the session

Request example:

```json
{ "action": "start", "text": "Paragraph one.\n\nParagraph two.", "options": { "flagThresholdPercent": 60 } }
```

Response after start (scoring already done):

```json
{
  "sessionId": "...",
  "status": "awaiting_confirmation",
  "stepCompleted": "detect",
  "nextStep": "humanize",
  "message": "Scored N sentences… Flagged K at ≥60%… Continue, or skip rewriting?",
  "partial": { "overallScore": 0.72, "sections": [] },
  "analysis": null,
  "confirmOptions": ["confirm", "skip", "cancel"]
}
```

Completed analysis includes `rewrittenText`, optional `rewrittenOverallScore`, and per-section rewrite fields.

Limits:

- Text can be up to 20,000 characters. The first 100 sentences are scored.
- Up to 12 flagged sentences are rewritten per run, highest scores first. The result says when a limit was reached.
- Sessions expire after 30 minutes.
- Each visitor can send 30 requests a minute (`RATE_LIMIT_PER_MINUTE`). Behind a proxy such as Render, set `TRUST_PROXY=1` so the limit applies per visitor.

If one rewrite fails, the others are kept and the original sentence stays in place.

### `POST /humanize/analyze`

One-shot helper that auto-confirms every step (useful for scripts/tests). Same final payload as a completed turn session.

### `POST /detection`

Single overall score (kept for simple clients and tests).

Request:

```json
{ "text": "Your text to analyze." }
```

Response:

```json
{ "score": 0.72 }
```

`score` is the estimated probability the text is AI-generated (0–1).

## Tests

Server tests use Node's built-in test runner with Supertest.

```bash
cd server
npm test
```

Model service tests cover sentence splitting and scoring:

```bash
cd model-service
pip install -r requirements-dev.txt
pytest
```

Coverage report (used in CI):

```bash
npm run test:coverage
```

GitHub Actions runs the server tests, the client lint and build, and the model service tests on push and pull request (see `.github/workflows/test.yml`).

## Train the TF-IDF model (optional)

The training pipeline in this repo is adapted from [ai-text-classifier](https://github.com/gaolihao/ai-text-classifier). To retrain locally:

```bash
cd model-service
python predict_tfidf_logreg.py --train
```

Or with a custom dataset:

```bash
python predict_tfidf_logreg.py --train --dataset-csv path/to/ai_detector_dataset.csv
```

## Storybook

```bash
cd client
npm run storybook
```

## Tech stack

- **Frontend:** React, Vite, Redux Toolkit, react-redux
- **API:** Express, CORS, Supertest
- **Model:** scikit-learn (TF-IDF + OneVsRest Logistic Regression), FastAPI, uvicorn — model from [ai-text-classifier](https://github.com/gaolihao/ai-text-classifier)
- **CI:** GitHub Actions (server, client and model service)

## Licence

[MIT](LICENSE)

---

This project was built with the assistance of [Cursor](https://cursor.com).
