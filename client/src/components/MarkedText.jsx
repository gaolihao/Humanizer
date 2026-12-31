/**
 * The document with every scored sentence marked in place.
 * `version` picks the original wording or the rewritten one.
 */
export default function MarkedText({
  text,
  sections,
  version,
  selectedId,
  onSelect,
}) {
  const parts = [];
  let cursor = 0;

  for (const section of sections) {
    if (section.start > cursor) parts.push(text.slice(cursor, section.start));
    cursor = section.end;

    const original = text.slice(section.start, section.end);
    const changed =
      version === 'rewritten' &&
      section.rewrittenText !== null &&
      section.rewrittenText !== original;
    const classes = ['sentence'];
    if (changed) classes.push('is-rewritten');
    else if (section.flagged) classes.push('is-flagged');
    if (section.id === selectedId) classes.push('is-selected');

    const select = () => onSelect(section.id);
    parts.push(
      <span
        key={section.id}
        role="button"
        tabIndex={0}
        aria-pressed={section.id === selectedId}
        className={classes.join(' ')}
        style={{ '--heat': 0.12 + ((section.aiScore ?? 0) / 100) ** 3 * 0.55 }}
        onClick={select}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            select();
          }
        }}
      >
        {changed ? section.rewrittenText : original}
      </span>,
    );
  }
  parts.push(text.slice(cursor));

  return <div className="document">{parts}</div>;
}
