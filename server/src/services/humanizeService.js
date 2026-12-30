import { randomUUID } from 'node:crypto';
import detectionService from './detectionService.js';
import paraphraseService from './paraphraseService.js';

const MAX_SENTENCES = 40;
const EXCERPT_CHARS = 180;
const DEFAULT_FLAG_THRESHOLD = 0.6;
const MAX_REWRITES = 12;
const REWRITE_CONCURRENCY = 4;
const MAX_TEXT_CHARS = 20_000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 500;

/** @type {Map<string, object>} */
const sessions = new Map();

function httpError(statusCode, message) {
    return Object.assign(new Error(message), { statusCode });
}

/** Drop sessions people walked away from, so memory use stays bounded. */
function pruneSessions(now = Date.now()) {
    for (const [id, session] of sessions) {
        // The map keeps insertion order, so the oldest sessions come first.
        if (
            now - session.createdAt < SESSION_TTL_MS &&
            sessions.size < MAX_SESSIONS
        ) {
            break;
        }
        sessions.delete(id);
    }
}

function plural(count, noun = 'sentence') {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Split text into sentence spans (for preview before model scoring).
 */
export function splitSentences(text, { maxSentences = MAX_SENTENCES } = {}) {
    const raw = String(text ?? '');
    if (!raw.trim()) {
        return [];
    }

    const pattern =
        /[^.!?]*?(?:[.!?]+["'\u201d\u2019)\]]*)(?=\s+|$)|(?:\S[^.!?]*$)/gs;
    const spans = [];

    for (const match of raw.matchAll(pattern)) {
        const full = match[0];
        if (!full) continue;
        const absoluteStart = match.index ?? 0;
        const leading = full.length - full.trimStart().length;
        const trailing = full.length - full.trimEnd().length;
        const start = absoluteStart + leading;
        const end = absoluteStart + full.length - trailing;
        const piece = raw.slice(start, end);
        if (piece.trim()) {
            spans.push({ text: piece, start, end });
        }
    }

    if (spans.length === 0) {
        const stripped = raw.trim();
        const start = raw.indexOf(stripped);
        return [
            {
                id: 1,
                text: stripped,
                excerpt: makeExcerpt(stripped),
                start,
                end: start + stripped.length,
            },
        ];
    }

    let limited = spans;
    if (spans.length > maxSentences) {
        const head = spans.slice(0, maxSentences - 1);
        const tail = spans.slice(maxSentences - 1);
        const mergedStart = tail[0].start;
        const mergedEnd = tail[tail.length - 1].end;
        limited = [
            ...head,
            {
                text: raw.slice(mergedStart, mergedEnd),
                start: mergedStart,
                end: mergedEnd,
            },
        ];
    }

    return limited.map((span, index) => ({
        id: index + 1,
        text: span.text,
        excerpt: makeExcerpt(span.text),
        start: span.start,
        end: span.end,
    }));
}

/** @deprecated Use splitSentences */
export function splitSections(text) {
    return splitSentences(text).map(({ id, text: sectionText, excerpt }) => ({
        id,
        text: sectionText,
        excerpt,
    }));
}

export function shouldRewriteSection(score, threshold = DEFAULT_FLAG_THRESHOLD) {
    return typeof score === 'number' && score >= threshold;
}

export function shouldRecheckSection(score, threshold = DEFAULT_FLAG_THRESHOLD) {
    return shouldRewriteSection(score, threshold);
}

export function normalizeFlagThreshold(value) {
    if (typeof value !== 'number' || Number.isNaN(value)) {
        return DEFAULT_FLAG_THRESHOLD;
    }
    // Accept either 0–1 or 0–100
    const ratio = value > 1 ? value / 100 : value;
    return Math.min(1, Math.max(0, ratio));
}

/**
 * Replace rewritten spans in the original document (end → start).
 */
export function stitchRewrites(original, sections) {
    let output = String(original ?? '');
    const ordered = [...sections].sort((a, b) => b.start - a.start);

    for (const section of ordered) {
        if (typeof section.start !== 'number' || typeof section.end !== 'number') {
            continue;
        }
        const replacement = section.rewrittenText ?? section.text ?? '';
        output =
            output.slice(0, section.start) +
            replacement +
            output.slice(section.end);
    }

    return output;
}

function makeExcerpt(sectionText) {
    if (sectionText.length <= EXCERPT_CHARS) {
        return sectionText;
    }
    return `${sectionText.slice(0, EXCERPT_CHARS).trimEnd()}…`;
}

function riskBand(score) {
    if (score < 0.4) return 'low';
    if (score <= 0.75) return 'medium';
    return 'high';
}

export function buildReport({
    overallScore,
    rewrittenOverallScore,
    sections,
    rewrittenCount,
    backend,
    flagThreshold = DEFAULT_FLAG_THRESHOLD,
}) {
    const band = riskBand(overallScore);
    const pct = Math.round(overallScore * 100);
    const thresholdPct = Math.round(flagThreshold * 100);
    const flagged = sections.filter((s) =>
        shouldRewriteSection(s.score, flagThreshold),
    ).length;
    const lines = [
        `Original AI-likelihood estimate: ${pct}% (${band} risk band).`,
        `Scored ${sections.length} sentence${sections.length === 1 ? '' : 's'}` +
            (backend ? ` via ${backend}` : '') +
            `.`,
        `Flagged ${flagged} sentence${flagged === 1 ? '' : 's'} at or above ${thresholdPct}% AI-likelihood.`,
    ];

    if (rewrittenCount > 0) {
        lines.push(
            `Humanized ${rewrittenCount} flagged sentence${rewrittenCount === 1 ? '' : 's'} and stitched them back into the document.`,
        );
    } else {
        lines.push('No sentences were rewritten.');
    }

    if (typeof rewrittenOverallScore === 'number') {
        lines.push(
            `Rewritten text AI-likelihood estimate: ${Math.round(rewrittenOverallScore * 100)}%.`,
        );
    }

    lines.push(
        'This is a drafting aid — review the rewrite before using it anywhere that requires authentic voice.',
    );

    return lines.join(' ');
}

const DEFAULT_CAVEATS = [
    'Rewrites can change tone or nuance; verify meaning before publishing.',
    'Lower AI-detector scores are not proof the text is human-written.',
    'Sentence-level detectors are imperfect, especially on short sentences.',
    'Use this as an editing assistant, not as a way to misrepresent authorship.',
];

function publicSections(sections = [], flagThreshold = DEFAULT_FLAG_THRESHOLD) {
    return sections.map((section) => ({
        id: section.id,
        excerpt: section.excerpt,
        start: section.start,
        end: section.end,
        score: typeof section.score === 'number' ? section.score : null,
        flagged: shouldRewriteSection(section.score, flagThreshold),
        rewrittenText: section.rewrittenText ?? null,
        rewrittenExcerpt: section.rewrittenText
            ? makeExcerpt(section.rewrittenText)
            : null,
        rewrittenScore:
            typeof section.rewrittenScore === 'number'
                ? section.rewrittenScore
                : null,
    }));
}

function countFlagged(session) {
    return session.sections.filter((s) =>
        shouldRewriteSection(s.score, session.flagThreshold),
    ).length;
}

/** The highest-scoring flagged sentences, up to MAX_REWRITES. */
function rewriteCandidates(sections = [], flagThreshold = DEFAULT_FLAG_THRESHOLD) {
    return sections
        .filter((s) => shouldRewriteSection(s.score, flagThreshold))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_REWRITES);
}

function buildPartial(session) {
    return {
        overallScore: session.overallScore,
        rewrittenOverallScore: session.rewrittenOverallScore,
        originalText: session.text,
        rewrittenText: session.rewrittenText,
        detectorBackend: session.detectorBackend ?? null,
        flagThreshold: session.flagThreshold,
        sections: publicSections(session.sections, session.flagThreshold),
        actionsTaken: [...session.actionsTaken],
    };
}

function buildFinalAnalysis(session) {
    const sections = publicSections(session.sections, session.flagThreshold);
    const rewrittenCount = session.sections.filter(
        (s) => s.rewrittenText && s.rewrittenText !== s.text,
    ).length;
    return {
        overallScore: session.overallScore,
        rewrittenOverallScore: session.rewrittenOverallScore,
        originalText: session.text,
        rewrittenText: session.rewrittenText ?? session.text,
        detectorBackend: session.detectorBackend ?? null,
        flagThreshold: session.flagThreshold,
        sections,
        actionsTaken: [...session.actionsTaken],
        report: buildReport({
            overallScore: session.overallScore,
            rewrittenOverallScore: session.rewrittenOverallScore,
            sections,
            rewrittenCount,
            backend: session.detectorBackend,
            flagThreshold: session.flagThreshold,
        }),
        caveats: [...session.caveats],
    };
}

async function runDetect(session) {
    const result = await detectionService.detectSentences(session.text);
    session.overallScore = result.overallScore;
    session.detectorBackend = result.backend;
    if (result.unscoredSentences > 0) {
        session.caveats.push(
            `The last ${plural(result.unscoredSentences)} went past the per-document limit and ${result.unscoredSentences === 1 ? 'was' : 'were'} left unchanged.`,
        );
    }

    if (!session.actionsTaken.includes('detect')) {
        session.actionsTaken.push('detect');
    }

    session.sections = (result.sentences ?? []).map((sentence) => ({
        id: sentence.id,
        text: sentence.text,
        excerpt: makeExcerpt(sentence.text),
        start: sentence.start,
        end: sentence.end,
        score: sentence.score,
        rewrittenText: null,
        rewrittenScore: null,
    }));
}

async function runHumanize(session) {
    if (!paraphraseService.isEnabled()) {
        throw new Error(
            'Rewrite API key not configured (set GEMINI_API_KEY or OPENAI_API_KEY)',
        );
    }

    const flagged = countFlagged(session);
    const queue = rewriteCandidates(session.sections, session.flagThreshold);
    if (flagged > queue.length) {
        session.caveats.push(
            `Only the ${queue.length} highest-scoring of ${flagged} flagged sentences were rewritten.`,
        );
    }

    for (const section of session.sections) {
        section.rewrittenText = section.text;
        section.rewrittenScore = section.score;
    }

    let rewrittenCount = 0;
    const failedIds = [];
    const worker = async () => {
        for (let section = queue.shift(); section; section = queue.shift()) {
            try {
                section.rewrittenText = await paraphraseService.humanize(
                    section.text,
                );
                rewrittenCount += 1;
            } catch (err) {
                console.error(
                    `Humanize failed for sentence #${section.id}:`,
                    err.message,
                );
                failedIds.push(section.id);
                continue;
            }
            section.rewrittenScore = await rescore(
                session,
                section.rewrittenText,
            );
        }
    };
    await Promise.all(Array.from({ length: REWRITE_CONCURRENCY }, worker));

    if (failedIds.length > 0) {
        failedIds.sort((a, b) => a - b);
        session.caveats.push(
            `Rewrite failed for ${failedIds.map((id) => `#${id}`).join(', ')}; original text kept.`,
        );
    }

    session.rewrittenText = stitchRewrites(session.text, session.sections);
    session.rewrittenOverallScore =
        rewrittenCount > 0
            ? await rescore(session, session.rewrittenText)
            : session.overallScore;
    if (rewrittenCount > 0 && session.rewrittenOverallScore === null) {
        session.caveats.push(
            'The rewritten text could not be scored, so there is no after score.',
        );
    }

    if (rewrittenCount > 0 && !session.actionsTaken.includes('humanize')) {
        session.actionsTaken.push('humanize');
    }

    return { rewrittenCount, failedCount: failedIds.length };
}

/**
 * Score rewritten text. Returns null if scoring fails or a different detector
 * answered, because scores from two detectors cannot be compared.
 */
async function rescore(session, text) {
    try {
        const { score, backend } = await detectionService.detect(text);
        const sameDetector =
            !backend ||
            !session.detectorBackend ||
            backend === session.detectorBackend;
        return sameDetector ? score : null;
    } catch (err) {
        console.error('Scoring the rewrite failed:', err.message);
        return null;
    }
}

function awaiting({
    sessionId,
    stepCompleted,
    nextStep,
    message,
    partial,
    confirmOptions = ['confirm', 'cancel'],
}) {
    return {
        sessionId,
        status: 'awaiting_confirmation',
        stepCompleted,
        nextStep,
        message,
        partial,
        analysis: null,
        confirmOptions,
    };
}

function completed(sessionId, analysis, message) {
    sessions.delete(sessionId);
    return {
        sessionId,
        status: 'completed',
        stepCompleted: 'humanize',
        nextStep: null,
        message,
        partial: null,
        analysis,
        confirmOptions: [],
    };
}

async function turn({ action, sessionId, text, options = {} } = {}) {
    if (action === 'start') {
        const trimmed = String(text ?? '').trim();
        if (!trimmed) {
            throw httpError(400, 'Text is required to start');
        }
        if (trimmed.length > MAX_TEXT_CHARS) {
            throw httpError(
                400,
                `Text is too long (${trimmed.length.toLocaleString('en-US')} characters). The limit is ${MAX_TEXT_CHARS.toLocaleString('en-US')}.`,
            );
        }

        if (sessionId) {
            sessions.delete(sessionId);
        }

        const flagThreshold = normalizeFlagThreshold(
            options.flagThreshold ?? DEFAULT_FLAG_THRESHOLD,
        );
        const thresholdPct = Math.round(flagThreshold * 100);
        const id = randomUUID();
        const session = {
            createdAt: Date.now(),
            busy: false,
            text: trimmed,
            flagThreshold,
            sections: [],
            overallScore: null,
            rewrittenOverallScore: null,
            rewrittenText: null,
            detectorBackend: null,
            actionsTaken: [],
            caveats: [...DEFAULT_CAVEATS],
        };

        await runDetect(session);
        pruneSessions();
        sessions.set(id, session);

        const flagged = countFlagged(session);
        const llmReady = paraphraseService.isEnabled();
        const confirmOptions =
            llmReady && flagged > 0
                ? ['confirm', 'skip', 'cancel']
                : ['skip', 'cancel'];

        const backendNote = session.detectorBackend
            ? ` (detector: ${session.detectorBackend})`
            : '';
        const scored = `Scored ${plural(session.sections.length)}${backendNote} — overall ${Math.round(session.overallScore * 100)}%`;
        let message;
        if (!llmReady) {
            message = `${scored}, flagged ${flagged} at ≥${thresholdPct}%. Rewriting needs GEMINI_API_KEY or OPENAI_API_KEY. Skip to keep the original text?`;
        } else if (flagged > 0) {
            const limitNote =
                flagged > MAX_REWRITES
                    ? ` (up to ${MAX_REWRITES} per run, highest scores first)`
                    : '';
            message = `${scored}. Flagged ${flagged} at ≥${thresholdPct}% AI-likelihood. Continue to humanize those${limitNote} and return the draft with before/after scores, or skip rewriting?`;
        } else {
            message = `${scored}. Nothing met the ≥${thresholdPct}% flag threshold. Skip to keep the original text?`;
        }

        return awaiting({
            sessionId: id,
            stepCompleted: 'detect',
            nextStep: 'humanize',
            message,
            partial: buildPartial(session),
            confirmOptions,
        });
    }

    if (action === 'cancel') {
        if (sessionId) {
            sessions.delete(sessionId);
        }
        return {
            sessionId: sessionId ?? null,
            status: 'cancelled',
            stepCompleted: null,
            nextStep: null,
            message: 'Cancelled. Paste new text whenever you’re ready.',
            partial: null,
            analysis: null,
            confirmOptions: [],
        };
    }

    if (action !== 'confirm' && action !== 'skip') {
        throw httpError(400, 'Invalid action');
    }

    pruneSessions();
    const session = sessions.get(sessionId);
    if (!session) {
        throw httpError(404, 'Session not found or expired. Please send the text again.');
    }
    if (session.busy) {
        throw httpError(409, 'This draft is already being processed.');
    }

    if (action === 'skip') {
        session.caveats.push('Rewrite skipped by user; original text returned.');
        return completed(
            sessionId,
            keepOriginal(session),
            'Kept your original wording. Here’s the scored draft for review.',
        );
    }

    if (countFlagged(session) === 0) {
        return completed(
            sessionId,
            keepOriginal(session),
            'No sentences met the flag threshold, so nothing was rewritten. Here’s the scored draft.',
        );
    }

    session.busy = true;
    try {
        const { rewrittenCount, failedCount } = await runHumanize(session);
        return completed(
            sessionId,
            buildFinalAnalysis(session),
            finishedMessage(session, rewrittenCount, failedCount),
        );
    } finally {
        // If something threw, the session is still there and can be retried.
        session.busy = false;
    }
}

function keepOriginal(session) {
    session.rewrittenText = session.text;
    session.rewrittenOverallScore = session.overallScore;
    for (const section of session.sections) {
        section.rewrittenText = section.text;
        section.rewrittenScore = section.score;
    }
    return buildFinalAnalysis(session);
}

function finishedMessage(session, rewrittenCount, failedCount) {
    if (rewrittenCount === 0) {
        return 'The rewriting service didn’t respond, so your original text is unchanged. Please try again in a minute.';
    }
    const before = Math.round(session.overallScore * 100);
    const scoreNote =
        session.rewrittenOverallScore === null
            ? ''
            : ` Before/after AI-likelihood: ${before}% → ${Math.round(session.rewrittenOverallScore * 100)}%.`;
    const failedNote =
        failedCount > 0 ? ` ${plural(failedCount)} couldn’t be rewritten.` : '';
    return `Here’s your humanized draft (${plural(rewrittenCount)} rewritten).${scoreNote}${failedNote} Review it before you use it.`;
}

async function analyze(text, options = {}) {
    const start = await turn({
        action: 'start',
        text,
        options,
    });

    let current = start;
    while (current.status === 'awaiting_confirmation') {
        if (
            current.nextStep === 'humanize' &&
            !current.confirmOptions.includes('confirm')
        ) {
            current = await turn({
                action: 'skip',
                sessionId: current.sessionId,
            });
            continue;
        }
        current = await turn({
            action: 'confirm',
            sessionId: current.sessionId,
        });
    }

    if (current.status !== 'completed' || !current.analysis) {
        throw new Error('One-shot humanize did not complete');
    }

    return current.analysis;
}

function clearSessions() {
    sessions.clear();
}

export default {
    analyze,
    turn,
    splitSentences,
    splitSections,
    stitchRewrites,
    shouldRewriteSection,
    shouldRecheckSection,
    buildReport,
    clearSessions,
    pruneSessions,
    DEFAULT_FLAG_THRESHOLD,
    normalizeFlagThreshold,
};
