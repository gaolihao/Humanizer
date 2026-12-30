import recording from './recording.json';

/** Set by `npm run build:demo`. The demo page needs no server or API key. */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

const DELAY_MS = 900;

/** Replays the responses saved by server/scripts/record-demo.mjs. */
export async function demoTurn(action) {
  await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
  return recording[action];
}
