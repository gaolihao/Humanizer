import express from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import healthRouter from './routers/healthRouter.js';
import detectionRouter from './routers/detectionRouter.js';
import humanizeRouter from './routers/humanizeRouter.js';

const app = express();

// Behind a proxy (Render), set TRUST_PROXY=1 so limits apply per visitor.
app.set('trust proxy', Number(process.env.TRUST_PROXY) || false);

const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim());

app.use(
    cors({
        origin: allowedOrigins,
        methods: ['GET', 'POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type'],
    }),
);

app.use('/', healthRouter);

// Every request below can cost model or LLM time.
app.use(
    rateLimit({
        windowMs: 60_000,
        limit: Number(process.env.RATE_LIMIT_PER_MINUTE) || 30,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many requests. Please wait a minute and try again.' },
    }),
);
app.use(express.json({ limit: '200kb' }));
app.use('/detection', detectionRouter);
app.use('/humanize', humanizeRouter);

app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ error: 'That text is too long.' });
    }
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    console.error('Unexpected error:', err);
    return res.status(500).json({ error: 'Something went wrong.' });
});

export default app;
