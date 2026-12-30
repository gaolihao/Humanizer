/**
 * Records the responses used by the client's demo mode.
 *
 * The rewrites below are prepared examples. Splitting, scoring, selection and
 * stitching are done by the real services, so start the model service first:
 *   cd model-service && DETECTOR_BACKEND=tfidf python -m uvicorn main:app --port 8000
 *   cd server && npm run record-demo
 */
import { writeFile } from 'node:fs/promises';
import { SAMPLE_TEXT } from '../../client/src/demo/sampleText.js';
import humanizeService from '../src/services/humanizeService.js';
import paraphraseService from '../src/services/paraphraseService.js';

const PREPARED = [
    ['Artificial intelligence has', 'AI has changed how we write things and how we read them.'],
    [
        'While these tools',
        'The tools save a lot of time, but it’s getting harder, and more important, to know whether a person wrote what you’re reading.',
    ],
    ['Breaking a document', 'Go through a document piece by piece and you can see which parts look off.'],
];

paraphraseService.isEnabled = () => true;
paraphraseService.humanize = async (text) => {
    const match = PREPARED.find(([opening]) => text.startsWith(opening));
    if (!match) {
        throw new Error(`No prepared rewrite for: ${text}`);
    }
    return match[1];
};

const start = () => humanizeService.turn({ action: 'start', text: SAMPLE_TEXT });
const first = await start();
const recording = { start: first };
for (const action of ['confirm', 'skip', 'cancel']) {
    const { sessionId } = await start();
    recording[action] = await humanizeService.turn({ action, sessionId });
}
if (recording.confirm.analysis.caveats.some((c) => c.startsWith('Rewrite failed'))) {
    throw new Error('A prepared rewrite is missing');
}
for (const response of Object.values(recording)) {
    response.sessionId = 'demo';
}

const output = new URL('../../client/src/demo/recording.json', import.meta.url);
await writeFile(output, `${JSON.stringify(recording, null, 2)}\n`);
console.log(recording.confirm.message);
