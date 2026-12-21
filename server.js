const path = require('path');
const express = require('express');
const cors = require('cors');
const { LinkStore } = require('./lib/store');
const { validateUrl, validateCustomCode, generateCode } = require('./lib/validation');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_FILE = path.join(__dirname, 'data', 'links.json');

function getBaseUrl(req) {
  if (process.env.BASE_URL) {
    return process.env.BASE_URL.replace(/\/+$/, '');
  }
  const host = req.get('host');
  if (!host) return '';
  return `${req.protocol}://${host}`;
}

function serializeLink(record, req) {
  const baseUrl = getBaseUrl(req);
  return {
    code: record.code,
    shortUrl: baseUrl ? `${baseUrl}/${record.code}` : `/${record.code}`,
    originalUrl: record.originalUrl,
    isCustom: Boolean(record.isCustom),
    clicks: record.clicks,
    createdAt: record.createdAt,
    lastClickedAt: record.lastClickedAt
  };
}

function createApp({ dataFile = process.env.DATA_FILE || DEFAULT_DATA_FILE } = {}) {
  const app = express();
  const store = new LinkStore(dataFile);

  app.disable('x-powered-by');
  app.set('trust proxy', true);

  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  app.use(cors({ origin: allowedOrigin }));
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      ...store.stats(),
      uptimeSeconds: Math.floor(process.uptime())
    });
  });

  app.get('/api/links', (req, res) => {
    const { q = '', sort = 'newest' } = req.query;
    const links = store.getAll({ q, sort }).map((item) => serializeLink(item, req));
    res.json({
      links,
      stats: store.stats()
    });
  });

  app.get('/api/links/:code', (req, res) => {
    const record = store.findByCode(req.params.code);
    if (!record) {
      return res.status(404).json({ error: 'Short link not found.' });
    }
    return res.json(serializeLink(record, req));
  });

  app.post('/api/links', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const ownOrigin = getBaseUrl(req);

      const urlCheck = validateUrl(body.url, ownOrigin);
      if (!urlCheck.ok) {
        return res.status(400).json({ error: urlCheck.error });
      }

      const customCheck = validateCustomCode(body.customCode);
      if (!customCheck.ok) {
        return res.status(400).json({ error: customCheck.error });
      }

      let code;
      let isCustom = false;

      if (customCheck.value) {
        if (store.findByCode(customCheck.value)) {
          return res.status(409).json({
            error: `"${customCheck.value}" is already taken. Try another alias.`
          });
        }
        code = customCheck.value;
        isCustom = true;
      } else {
        code = generateCode(store.getCodeSet());
      }

      const record = await store.create({
        code,
        originalUrl: urlCheck.value,
        isCustom
      });

      return res.status(201).json(serializeLink(record, req));
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/links/:code', async (req, res, next) => {
    try {
      const removed = await store.remove(req.params.code);
      if (!removed) {
        return res.status(404).json({ error: 'Short link not found.' });
      }
      return res.json({ deleted: true, code: req.params.code });
    } catch (err) {
      return next(err);
    }
  });

  // Unknown API paths stay JSON 404 instead of falling into the /:code redirect handler.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use(express.static(PUBLIC_DIR));

  app.get('/:code', async (req, res, next) => {
    try {
      const record = await store.recordClick(req.params.code);
      if (!record) {
        if (req.accepts('html')) {
          return res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'));
        }
        return res.status(404).json({ error: 'Short link not found.' });
      }

      // Disable caching so repeated visits still hit the server and increment the click count.
      res.set('Cache-Control', 'no-store');
      return res.redirect(302, record.originalUrl);
    } catch (err) {
      return next(err);
    }
  });

  app.use((err, _req, res, _next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    console.error('[shrinkr]', err.message);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return { app, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`Shrinkr running at http://localhost:${port}`);
  });
}

module.exports = { createApp };
