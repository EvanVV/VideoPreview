const path = require('node:path');
const fs = require('node:fs');
const express = require('express');

const config = require('./config');
const store = require('./store');
const settings = require('./settings');
const auth = require('./auth');
const security = require('./security');
const apiRouter = require('./routes/api');
const streamRouter = require('./routes/stream');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

store.load();
settings.load();

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);
app.use(security.securityHeaders());

/* 极简 cookie 解析，省掉一个依赖 */
app.use((req, res, next) => {
  req.cookies = {};
  const raw = req.headers.cookie;
  if (raw) {
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      try {
        req.cookies[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        req.cookies[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
      }
    }
  }
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

const loggedIn = (req) => !config.adminPassword || auth.verifySession(req.cookies && req.cookies.sid);

app.get('/healthz', (req, res) =>
  res.json({
    ok: true,
    uptime: process.uptime(),
    driver: settings.get().storage.driver,
  })
);

/* 静态资源（CSP 要求脚本必须走外部文件） */
app.use(
  '/assets',
  express.static(path.join(PUBLIC_DIR, 'assets'), { maxAge: '1h', index: false })
);

/* hls.js：VOD 返回 m3u8 时给 Chrome/安卓用，直接从依赖里取，不引外部 CDN */
app.get('/vendor/hls.min.js', (req, res) => {
  const candidates = [
    path.join(__dirname, '..', 'node_modules', 'hls.js', 'dist', 'hls.min.js'),
    path.join(__dirname, '..', 'node_modules', 'hls.js', 'dist', 'hls.js'),
  ];
  const fs = require('node:fs');
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) return res.status(404).type('text/plain').send('hls.js not found');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(hit);
});

/* 页面 */
const sendPage = (name) => (req, res) => res.sendFile(path.join(PUBLIC_DIR, name));

app.get('/', (req, res) => {
  if (!loggedIn(req)) return res.redirect('/login');
  return res.sendFile(path.join(PUBLIC_DIR, 'console.html'));
});

app.get('/login', (req, res) => {
  if (loggedIn(req)) return res.redirect('/');
  return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/v/:id', sendPage('play.html'));
/* favicon：后台自定义图标优先，否则用内置 public/favicon.svg */
const FAVICON_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

app.get(['/favicon.ico', '/favicon.svg', '/favicon.png'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  const custom = settings.get().app.favicon;
  if (custom) {
    const filePath = path.join(config.assetsDir, custom);
    if (fs.existsSync(filePath)) {
      res.type(FAVICON_MIME[path.extname(custom).toLowerCase()] || 'application/octet-stream');
      return res.sendFile(filePath);
    }
  }
  res.sendFile(path.join(PUBLIC_DIR, 'favicon.svg'));
});

app.use('/api', security.csrfGuard(), apiRouter);
app.use(streamRouter);

/* 兜底 */
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: '接口不存在' });
  return res.status(404).send('404 Not Found');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: '请求体不是合法 JSON' });
  }
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ ok: false, error: `文件超过上限 ${config.maxUploadMB} MB` });
  }
  console.error('[error]', err && err.stack ? err.stack : err);
  if (res.headersSent) return null;
  return res.status(500).json({ ok: false, error: '服务端内部错误，请查看容器日志' });
});

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`▶ ${config.siteTitle} 已启动  http://0.0.0.0:${config.port}`);
  console.log(`  存储驱动: ${settings.get().storage.driver}   数据目录: ${config.dataDir}`);
  if (!config.adminPassword) console.warn('  ⚠ 未设置 ADMIN_PASSWORD，后台没有密码保护（仅建议本机调试）');
});

function shutdown(sig) {
  console.log(`收到 ${sig}，正在关闭...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
