import warnings

import pytest
from fastapi.testclient import TestClient

import hf_classifier
import main
from predict_tfidf_logreg import load_model


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("DETECTOR_BACKEND", "tfidf")
    with TestClient(main.app) as test_client:
        yield test_client


class FakeHF:
    def __init__(self, fail_on: str | None = None):
        self.fail_on, self.calls = fail_on, []

    def text_classification(self, text, model):
        self.calls.append(text)
        if self.fail_on and self.fail_on in text:
            raise RuntimeError("rate limited")
        return [{"label": "ChatGPT", "score": 0.9}, {"label": "Human", "score": 0.1}]


def use_hf(monkeypatch, fake):
    monkeypatch.setattr(hf_classifier, "_backend", "hf")
    monkeypatch.setattr(hf_classifier, "_hf_client", fake)


def test_saved_model_matches_the_installed_scikit_learn():
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        load_model()


def test_sentences_are_scored_with_correct_spans(client):
    text = "It costs 3.5 dollars today. Dr. Smith agreed."
    body = client.post("/predict/sentences", json={"text": text}).json()
    assert [s["text"] for s in body["sentences"]] == ["It costs 3.5 dollars today.", "Dr. Smith agreed."]
    assert all(0 <= s["score"] <= 1 for s in body["sentences"])
    assert body["backend"] == "tfidf"
    assert body["unscoredSentences"] == 0


def test_long_text_reports_what_was_not_scored(client):
    body = client.post("/predict/sentences", json={"text": "Hello there friend. " * 130}).json()
    assert len(body["sentences"]) == 100
    assert body["sentences"][-1]["text"] == "Hello there friend."
    assert body["unscoredSentences"] == 30


def test_batch_matches_single_scores_and_blank_is_zero(client):
    batch = client.post("/predict/batch", json={"texts": ["Hello there friend.", " "]}).json()["scores"]
    single = client.post("/predict", json={"text": "Hello there friend."}).json()["score"]
    assert batch == pytest.approx([single, 0.0])


def test_text_over_the_limit_is_refused(client):
    assert client.post("/predict", json={"text": "a" * 50_001}).status_code == 422


def test_hugging_face_scores_are_used(monkeypatch):
    use_hf(monkeypatch, FakeHF())
    assert hf_classifier.score_texts(["One.", ""]) == ([0.9, 0.0], "hf")


def test_one_failed_call_moves_the_whole_request_to_tfidf(monkeypatch):
    use_hf(monkeypatch, FakeHF(fail_on="Two"))
    scores, backend = hf_classifier.score_texts(["One.", "Two."])
    assert backend == "tfidf"
    assert 0.9 not in scores


def test_long_text_is_sent_to_hugging_face_in_pieces(monkeypatch):
    fake = FakeHF()
    use_hf(monkeypatch, fake)
    scores, _ = hf_classifier.score_texts(["This is sentence number %d. " % 1 * 200])
    assert scores == [pytest.approx(0.9)]
    assert max(map(len, fake.calls)) <= hf_classifier.HF_MAX_CHARS
