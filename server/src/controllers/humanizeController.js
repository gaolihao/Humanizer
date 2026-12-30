import humanizeService from '../services/humanizeService.js';

class HumanizeController {
    analyze = async (req, res) => {
        try {
            const text = req.body?.text ?? '';
            const options = normalizeOptions(req.body?.options);
            const analysis = await humanizeService.analyze(text, options);
            res.status(200).json(analysis);
        } catch (err) {
            sendError(res, err);
        }
    };

    turn = async (req, res) => {
        try {
            const result = await humanizeService.turn({
                action: req.body?.action,
                sessionId: req.body?.sessionId ?? null,
                text: req.body?.text,
                options: normalizeOptions(req.body?.options),
            });
            res.status(200).json(result);
        } catch (err) {
            sendError(res, err);
        }
    };
}

function sendError(res, err) {
    if (err.statusCode) {
        res.status(err.statusCode).json({ error: err.message });
        return;
    }
    console.error('Humanize failed:', err);
    res.status(503).json({ error: 'Detection service unavailable' });
}

function normalizeOptions(value) {
    const options = value ?? {};
    const normalized = {};
    if (typeof options.flagThreshold === 'number') {
        normalized.flagThreshold = options.flagThreshold;
    } else if (typeof options.flagThresholdPercent === 'number') {
        normalized.flagThreshold = options.flagThresholdPercent / 100;
    }
    return normalized;
}

export default new HumanizeController();
