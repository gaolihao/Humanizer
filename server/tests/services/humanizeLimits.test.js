import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import humanizeService from '../../src/services/humanizeService.js';
import detectionService from '../../src/services/detectionService.js';
import paraphraseService from '../../src/services/paraphraseService.js';

/** Build a document where sentence n has the given score. */
function mockDocument(scores, extra = {}) {
    let text = '';
    const sentences = scores.map((score, index) => {
        const sentence = `Sentence ${index + 1}.`;
        const start = text.length;
        text += `${sentence} `;
        return { id: index + 1, text: sentence, start, end: start + sentence.length, score };
    });
    mock.method(detectionService, 'detectSentences', async () => ({
        overallScore: 0.8,
        backend: 'tfidf',
        sentences,
        ...extra,
    }));
    return text.trim();
}

const start = (text) => humanizeService.turn({ action: 'start', text });
const confirm = (sessionId) => humanizeService.turn({ action: 'confirm', sessionId });

describe('humanizeService limits and failures', () => {
    beforeEach(() => {
        mock.method(console, 'error', () => {});
        mock.method(paraphraseService, 'isEnabled', () => true);
        mock.method(paraphraseService, 'humanize', async (text) => `H:${text}`);
        mock.method(detectionService, 'detect', async () => ({ score: 0.2, backend: 'tfidf' }));
    });

    afterEach(() => {
        mock.restoreAll();
        humanizeService.clearSessions();
    });

    it('rewrites the highest scores first and says when it hit the limit', async () => {
        const text = mockDocument([0.61, 0.62, ...Array(12).fill(0.9)]);
        const started = await start(text);
        assert.match(started.message, /Flagged 14 .*up to 12 per run/);

        const { analysis } = await confirm(started.sessionId);
        assert.match(analysis.rewrittenText, /^Sentence 1\. Sentence 2\. H:Sentence 3\./);
        assert.ok(analysis.caveats.some((c) => /12 highest-scoring of 14/.test(c)));
    });

    it('keeps the other rewrites when one fails', async () => {
        const text = mockDocument([0.9, 0.9, 0.9]);
        paraphraseService.humanize.mock.mockImplementation(async (value) => {
            if (value === 'Sentence 2.') throw new Error('busy');
            return `H:${value}`;
        });
        const result = await confirm((await start(text)).sessionId);
        assert.equal(result.analysis.rewrittenText, 'H:Sentence 1. Sentence 2. H:Sentence 3.');
        assert.match(result.message, /2 sentences rewritten.*1 sentence couldn’t be rewritten/);
        assert.ok(result.analysis.caveats.some((c) => c.includes('#2')));
    });

    it('says so when every rewrite fails', async () => {
        const text = mockDocument([0.9]);
        paraphraseService.humanize.mock.mockImplementation(async () => {
            throw new Error('down');
        });
        const result = await confirm((await start(text)).sessionId);
        assert.match(result.message, /didn’t respond/);
        assert.equal(result.analysis.rewrittenText, text);
        assert.equal(result.analysis.rewrittenOverallScore, 0.8);
    });

    it('keeps the rewrite when only the second scoring fails', async () => {
        const text = mockDocument([0.9]);
        detectionService.detect.mock.mockImplementation(async () => {
            throw new Error('down');
        });
        const { analysis } = await confirm((await start(text)).sessionId);
        assert.equal(analysis.rewrittenText, 'H:Sentence 1.');
        assert.equal(analysis.rewrittenOverallScore, null);
    });

    it('does not compare scores from two different detectors', async () => {
        const text = mockDocument([0.9], { backend: 'hf' });
        const { analysis } = await confirm((await start(text)).sessionId);
        assert.equal(analysis.rewrittenOverallScore, null);
        assert.equal(analysis.sections[0].rewrittenScore, null);
    });

    it('rewrites several sentences at once', async () => {
        const text = mockDocument(Array(8).fill(0.9));
        let active = 0;
        let peak = 0;
        paraphraseService.humanize.mock.mockImplementation(async (value) => {
            peak = Math.max(peak, ++active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;
            return value;
        });
        await confirm((await start(text)).sessionId);
        assert.equal(peak, 4);
    });

    it('rejects a second confirm while the first is running', async () => {
        const { sessionId } = await start(mockDocument([0.9]));
        const first = confirm(sessionId);
        await assert.rejects(() => confirm(sessionId), { statusCode: 409 });
        assert.equal((await first).status, 'completed');
    });

    it('rejects text over the limit before scoring it', async () => {
        mockDocument([0.9]);
        await assert.rejects(() => start('a'.repeat(20_001)), { statusCode: 400 });
        assert.equal(detectionService.detectSentences.mock.callCount(), 0);
    });

    it('forgets sessions after 30 minutes', async () => {
        const { sessionId } = await start(mockDocument([0.9]));
        humanizeService.pruneSessions(Date.now() + 31 * 60 * 1000);
        await assert.rejects(() => confirm(sessionId), { statusCode: 404 });
    });

    it('reports sentences past the scoring limit', async () => {
        const started = await start(mockDocument([0.9], { unscoredSentences: 3 }));
        const { analysis } = await confirm(started.sessionId);
        assert.ok(analysis.caveats.some((c) => /last 3 sentences .* were left unchanged/.test(c)));
    });
});
