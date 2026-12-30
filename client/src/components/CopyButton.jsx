import { useEffect, useState } from 'react';

const LABELS = { idle: 'Copy', copied: 'Copied', failed: 'Copy failed' };

export default function CopyButton({ text }) {
  const [state, setState] = useState('idle');

  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <button type="button" className="link-btn copy-btn" onClick={copy} aria-live="polite">
      {LABELS[state]}
    </button>
  );
}
