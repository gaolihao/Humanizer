import { describe, it, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

describe('app', () => {
    let app;

    before(async () => {
        process.env.RATE_LIMIT_PER_MINUTE = '4';
        process.env.CLIENT_URL = 'https://one.example, https://two.example';
        ({ default: app } = await import('../../src/app.js'));
    });

    after(() => {
        delete process.env.RATE_LIMIT_PER_MINUTE;
        delete process.env.CLIENT_URL;
    });

    afterEach(() => mock.restoreAll());

    it('allows only the configured sites', async () => {
        const allowed = await request(app).options('/humanize/turn').set('Origin', 'https://two.example');
        assert.equal(allowed.status, 204);
        assert.equal(allowed.headers['access-control-allow-origin'], 'https://two.example');

        const other = await request(app).get('/').set('Origin', 'https://evil.example');
        assert.equal(other.headers['access-control-allow-origin'], undefined);
    });

    it('answers bad input with JSON errors, then limits the rate', async () => {
        const post = () => request(app).post('/humanize/turn').set('Content-Type', 'application/json');

        const broken = await post().send('{oops');
        assert.equal(broken.status, 400);
        assert.match(broken.body.error, /valid JSON/);

        const huge = await post().send(JSON.stringify({ text: 'a'.repeat(210_000) }));
        assert.equal(huge.status, 413);
        assert.match(huge.body.error, /too long/);

        const noOptions = await post().send(JSON.stringify({ action: 'nope', options: null }));
        assert.equal(noOptions.status, 400);
        assert.equal(noOptions.body.error, 'Invalid action');

        await post().send('{}');
        const limited = await post().send('{}');
        assert.equal(limited.status, 429);
        assert.match(limited.body.error, /Too many requests/);

        assert.equal((await request(app).get('/')).status, 200);
    });
});
