/** The selected sentence, with its score and its rewrite if there is one. */
export default function SentenceDetail({ section, original, threshold }) {
  const { aiScore, rewrittenText, rewrittenScore } = section;
  const changed = rewrittenText !== null && rewrittenText !== original;

  if (!changed) {
    return (
      <section className="detail" aria-live="polite">
        <h3>
          {section.flagged ? 'Sounds like AI' : 'Below the flag line'}
          {aiScore !== null && `: ${aiScore}%`}
        </h3>
        <blockquote>{original}</blockquote>
      </section>
    );
  }

  const stillHigh = rewrittenScore !== null && rewrittenScore >= threshold;
  return (
    <section className="detail" aria-live="polite">
      <h3>Rewritten sentence</h3>
      <blockquote className="was">
        <s>{original}</s>
      </blockquote>
      <blockquote>{rewrittenText}</blockquote>
      {rewrittenScore !== null && (
        <p className={`detail-scores ${stillHigh ? 'still-high' : 'improved'}`}>
          {aiScore}% before, {rewrittenScore}% now
          {stillHigh && '. Still flagged, so edit this one yourself.'}
        </p>
      )}
    </section>
  );
}
