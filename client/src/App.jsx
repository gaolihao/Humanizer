import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import CopyButton from './components/CopyButton';
import Gauge from './components/Gauge';
import MarkedText from './components/MarkedText';
import SentenceDetail from './components/SentenceDetail';
import { DEMO_MODE } from './demo/demoTurn';
import { SAMPLE_TEXT } from './demo/sampleText';
import { humanizeTurn, clearSession } from './store/detectionSlice';
import './App.css';

const MAX_TEXT_CHARS = 20000;
const REPO_URL = 'https://github.com/gaolihao/ai-text-revision-app';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function App() {
  const dispatch = useDispatch();
  const { status, sessionId, pending, result, error } = useSelector(
    (state) => state.detection,
  );
  const [text, setText] = useState(DEMO_MODE ? SAMPLE_TEXT : '');
  const [threshold, setThreshold] = useState(60);
  const [version, setVersion] = useState('rewritten');
  const [selectedId, setSelectedId] = useState(null);

  const isBusy = status === 'loading';
  const data = result ?? pending?.partial ?? null;
  const step = result ? 'done' : pending ? 'scored' : 'edit';

  const length = text.trim().length;
  const tooLong = length > MAX_TEXT_CHARS;

  const sections = data?.sections ?? [];
  const flagged = sections.filter((s) => s.flagged);
  const isRewritten = (s) =>
    s.rewrittenText !== null &&
    s.rewrittenText !== data.originalText.slice(s.start, s.end);
  const rewritten = sections.filter(isRewritten);
  const selected = sections.find((s) => s.id === selectedId);

  const run = async (action) => {
    if (isBusy) return;
    try {
      const turn = await dispatch(
        humanizeTurn({
          action,
          sessionId: action === 'start' ? null : sessionId,
          text: action === 'start' ? text.trim() : undefined,
          flagThresholdPercent: threshold,
        }),
      ).unwrap();
      const scored = (turn.analysis ?? turn.partial)?.sections ?? [];
      const top = scored
        .filter((s) => s.flagged)
        .sort((a, b) => b.aiScore - a.aiScore)[0];
      setSelectedId(top?.id ?? null);
      setVersion('rewritten');
    } catch {
      // The error is kept in the store and shown in the panel.
    }
  };

  const startOver = async () => {
    if (pending) await run('cancel');
    dispatch(clearSession());
    setSelectedId(null);
  };

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">AI Text Revision</span>
        <a href={REPO_URL}>Code on GitHub</a>
      </header>

      <div className="intro">
        <h1>Find the sentences that sound like AI</h1>
        <p>
          {DEMO_MODE
            ? 'This demo runs one sample text. The scores are real results from this project’s detector. The rewrites were written in advance, not by a live AI.'
            : 'Every sentence gets its own score, and only the ones you flag are rewritten.'}
        </p>
      </div>

      <main className="workspace">
        <section className="sheet" aria-label="Your text" aria-busy={isBusy}>
          <div className="sheet-bar">
            {step === 'done' && rewritten.length > 0 ? (
              <>
                <div className="tabs">
                  {['rewritten', 'original'].map((name) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={version === name}
                      onClick={() => setVersion(name)}
                    >
                      {name === 'rewritten' ? 'Rewritten' : 'Original'}
                    </button>
                  ))}
                </div>
                <CopyButton
                  text={
                    version === 'rewritten'
                      ? data.rewrittenText
                      : data.originalText
                  }
                />
              </>
            ) : (
              <>
                <span>
                  {step !== 'edit'
                    ? 'Select a sentence to see its score'
                    : DEMO_MODE
                      ? 'Sample text'
                      : 'Your text'}
                </span>
                {step === 'edit' && !DEMO_MODE && (
                  <span
                    className={tooLong ? 'char-count-over' : undefined}
                    role={tooLong ? 'alert' : undefined}
                  >
                    {length.toLocaleString('en-US')} /{' '}
                    {MAX_TEXT_CHARS.toLocaleString('en-US')}
                  </span>
                )}
              </>
            )}
          </div>

          {step !== 'edit' && !isBusy ? (
            <MarkedText
              text={data.originalText}
              sections={sections}
              version={step === 'done' ? version : 'original'}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          ) : DEMO_MODE || isBusy ? (
            <div className={`document${isBusy ? ' is-busy' : ''}`}>
              {data?.originalText ?? text}
            </div>
          ) : (
            <textarea
              id="text"
              className="document"
              aria-label="Text to check"
              placeholder="Paste your text here"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </section>

        <aside className="panel">
          <div className="panel-top" aria-live="polite">
            <h2>
              {step === 'done' && rewritten.length > 0
                ? 'AI-likelihood after rewriting'
                : 'AI-likelihood'}
            </h2>
            <Gauge
              value={
                step === 'done' ? data.rewrittenAiScore : (data?.aiScore ?? null)
              }
              before={
                step === 'done' && rewritten.length > 0 ? data.aiScore : null
              }
            />
            <p>
              {isBusy
                ? pending
                  ? 'Rewriting the flagged sentences…'
                  : 'Reading each sentence…'
                : step === 'edit'
                  ? 'Not checked yet.'
                  : step === 'scored'
                    ? `${flagged.length} of ${plural(sections.length, 'sentence')} flagged at ${threshold}% or more.`
                    : rewritten.length > 0
                      ? `${plural(rewritten.length, 'sentence')} rewritten, the rest left alone.`
                      : 'Your original wording was kept.'}
            </p>
          </div>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {step === 'edit' && !DEMO_MODE && (
            <label className="threshold" htmlFor="threshold">
              <span>
                Flag sentences at <strong>{threshold}%</strong> or more
              </span>
              <input
                id="threshold"
                type="range"
                min={0}
                max={100}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                disabled={isBusy}
              />
            </label>
          )}

          <div className="actions">
            {step === 'edit' && (
              <button
                type="button"
                className="btn"
                onClick={() => run('start')}
                disabled={!length || tooLong || isBusy}
              >
                {isBusy ? 'Checking…' : 'Check this text'}
              </button>
            )}
            {step === 'edit' && !DEMO_MODE && (
              <button
                type="button"
                className="text-btn"
                onClick={() => setText(SAMPLE_TEXT)}
                disabled={isBusy}
              >
                Use sample text
              </button>
            )}
            {step === 'scored' && (
              <>
                {pending.confirmOptions.includes('confirm') && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => run('confirm')}
                    disabled={isBusy}
                  >
                    {isBusy
                      ? 'Rewriting…'
                      : `Rewrite ${plural(flagged.length, 'sentence')}`}
                  </button>
                )}
                {pending.confirmOptions.includes('skip') && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => run('skip')}
                    disabled={isBusy}
                  >
                    Keep my wording
                  </button>
                )}
                <button
                  type="button"
                  className="text-btn"
                  onClick={startOver}
                  disabled={isBusy}
                >
                  Start over
                </button>
              </>
            )}
            {step === 'done' && (
              <button type="button" className="btn" onClick={startOver}>
                {DEMO_MODE ? 'Run it again' : 'Check another text'}
              </button>
            )}
          </div>

          {selected && !isBusy && (
            <SentenceDetail
              section={selected}
              original={data.originalText.slice(selected.start, selected.end)}
              threshold={threshold}
            />
          )}
        </aside>
      </main>

      {step === 'done' && data.caveats.length > 0 && (
        <footer className="caveats">
          <h2>Before you use it</h2>
          <ul>
            {data.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </footer>
      )}
    </div>
  );
}

export default App;
