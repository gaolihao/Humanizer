/** AI-likelihood as a big number and a bar. `before` adds the score it started from. */
export default function Gauge({ value, before = null }) {
  const hasValue = value !== null;
  const percent = hasValue ? Math.min(100, Math.max(0, value)) : 0;

  return (
    <div className="gauge">
      <div className="gauge-value">
        {hasValue ? (
          <span>{percent}%</span>
        ) : (
          <span className="gauge-empty">?</span>
        )}
        {before !== null && (
          <span className="gauge-before" aria-label={`was ${before}%`}>
            {before}%
          </span>
        )}
      </div>
      <div className="gauge-track" aria-hidden="true">
        <div className="gauge-fill" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
