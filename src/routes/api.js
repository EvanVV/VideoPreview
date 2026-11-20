const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const qrcode = require('qrcode');

const config = require('../config');
const store = require('../store');
const storage = require('../storage');
const settings = require('../settings');
const auth = require('../auth');
const security = require('../security');

const router = express.Router();

/* ---------------------------------- 工具 ---------------------------------- */

const EXT_WHITELIST = ['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.mkv', '.avi'];
const MIME_WHITELIST = ['video/mp4', 'video/quicktime', 'video/webm', 'video/ogg', 'video/x-matroska', 'video/x-msvideo'];

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

/** 浏览器/curl 有时上报 application/octet-stream，按扩展名兜底 */
function guessMime(mime, ext) {
  const clean = String(mime || '').toLowerCase();
  if (MIME_WHITELIST.includes(clean)) return clean;
  return MIME_BY_EXT[ext] || (clean.startsWith('video/') ? clean : 'video/mp4');
}

function newId() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/** 分享页展示用播放量：按视频 ID 生成稳定的五位随机基数，再叠加真实播放次数 */
function displayViews(rec) {
  const real = Number(rec.views) || 0;
  let h = 0;
  const id = String(rec.id || '');
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  const base = 10000 + (h % 90000);
  return base + real;
}

function baseUrl(req) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const https = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
  return `${https ? 'https' : 'http'}://${req.headers.host}`;
}

const shareUrl = (req, id) => `${baseUrl(req)}/v/${id}`;

function publicView(req, v) {
  return {
    id: v.id,
    title: v.title,
    size: v.size,
    mime: v.mime,
    driver: v.driver || 'local',
    createdAt: v.createdAt,
    views: v.views || 0,
    protected: !!v.password,
    shareUrl: shareUrl(req, v.id),
    qrUrl: `${baseUrl(req)}/api/qr/${v.id}.png`,
  };
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const STATUS_TTL = 10_000;
const statusCache = new Map();

async function videoStatus(rec) {
  try {
    const driver = storage.forRecord(rec);
    if (typeof driver.status === 'function') return await driver.status(rec);
    return 'ready';
  } catch (e) {
    if (e && e.code === 'PROCESSING') return 'processing';
    return 'unknown';
  }
}

async function videoStatusCached(rec) {
  const hit = statusCache.get(rec.id);
  if (hit && Date.now() - hit.at < STATUS_TTL) return hit.status;
  const status = await videoStatus(rec);
  statusCache.set(rec.id, { at: Date.now(), status });
  return status;
}

function invalidateStatus(id) {
  statusCache.delete(id);
}

function isLoggedIn(req) {
  return !config.adminPassword || auth.verifySession(req.cookies && req.cookies.sid);
}

function requireAdmin(req, res, next) {
  if (isLoggedIn(req)) return next();
  return res.status(401).json({ ok: false, error: '未登录' });
}

/* ---------------------------------- 登录 ---------------------------------- */

router.post('/login', security.limit({ windowMs: 10 * 60_000, max: 20 }), (req, res) => {
  const sel = settings.get().security;
  const ip = req.ip;

  const gate = security.loginGuard.check(ip, sel.loginMaxFail, sel.loginLockMinutes);
  if (gate.locked) {
    res.setHeader('Retry-After', String(gate.retryAfter));
    return res.status(429).json({
      ok: false,
      error: `尝试次数太多，请 ${Math.ceil(gate.retryAfter / 60)} 分钟后再试`,
    });
  }

  const password = security.cleanText((req.body && req.body.password) || '', 200);
  if (!auth.checkPassword(password)) {
    security.loginGuard.fail(ip);
    const next = security.loginGuard.check(ip, sel.loginMaxFail, sel.loginLockMinutes);
    return res.status(401).json({
      ok: false,
      error: next.locked ? '尝试次数太多，已临时锁定' : `密码不正确${next.remaining != null ? `，还可尝试 ${Math.max(0, next.remaining)} 次` : ''}`,
    });
  }

  security.loginGuard.reset(ip);
  // Secure 标志按「本次请求是否真的走 HTTPS」决定，而不是按 trustProxy：
  // trustProxy 只表示信任 X-Forwarded-Proto 头；若按它把 cookie 永久标成 Secure，
  // 通过 HTTP（NPM 还没绑证书时）访问，浏览器会直接丢弃该 Cookie，表现为登录后又被弹回登录页。
  const useSecure = req.secure;
  res.cookie('sid', auth.issueSession(sel.sessionHours * 3600 * 1000), {
    httpOnly: true,
    sameSite: 'lax',
    secure: useSecure,
    maxAge: sel.sessionHours * 3600 * 1000,
    path: '/',
  });
  return res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({
    ok: true,
    loggedIn: isLoggedIn(req),
    needPassword: !!config.adminPassword,
    siteTitle: settings.title(),
    faviconUrl: '/favicon.ico',
    driver: settings.get().storage.driver,
    maxUploadMB: config.maxUploadMB,
    shareTtlHours: config.shareTtlHours,
  });
});

/* ---------------------------------- 设置 --------------------------------- */

router.get('/settings', requireAdmin, (req, res) => {
  res.json({ ok: true, settings: settings.publicView() });
});

router.put('/settings', requireAdmin, (req, res, next) => {
  try {
    settings.update(req.body || {});
    return res.json({ ok: true, settings: settings.publicView() });
  } catch (e) {
    if (e.code === 'VALIDATION') return res.status(400).json({ ok: false, error: e.message });
    return next(e);
  }
});

/* ------------------------------- 站点图标 ------------------------------- */

const FAVICON_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const faviconUpload = multer({
  dest: config.tmpDir,
  limits: { fileSize: 512 * 1024, files: 1 },
});

async function sniffIcon(filePath, ext) {
  if (ext === '.svg') {
    const text = await fs.promises.readFile(filePath, 'utf8').catch(() => '');
    return /<svg[\s>]/i.test(text.slice(0, 512)) ? 'svg' : null;
  }
  const fd = await fs.promises.open(filePath, 'r');
  const head = Buffer.alloc(16);
  await fd.read(head, 0, 16, 0);
  await fd.close().catch(() => {});
  if (head.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.slice(0, 6).toString('ascii') === 'GIF87a' || head.slice(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  if (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0) return 'ico';
  if (head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

router.post(
  '/settings/favicon',
  requireAdmin,
  faviconUpload.single('file'),
  wrap(async (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ ok: false, error: '没有收到图标文件' });
    const cleanup = () => fs.promises.unlink(file.path).catch(() => {});

    const origName = Buffer.from(file.originalname || 'icon', 'latin1').toString('utf8');
    const ext = path.extname(origName).toLowerCase();
    if (!FAVICON_EXT[ext]) {
      await cleanup();
      return res.status(400).json({ ok: false, error: '图标仅支持 PNG / JPG / GIF / ICO / WEBP / SVG' });
    }
    const kind = await sniffIcon(file.path, ext);
    if (!kind) {
      await cleanup();
      return res.status(400).json({ ok: false, error: '文件内容不是可识别的图标格式' });
    }

    await fs.promises.mkdir(config.assetsDir, { recursive: true });
    const prev = settings.get().app.favicon;
    const name = `favicon-${crypto.randomBytes(6).toString('hex')}${ext}`;
    const dest = path.join(config.assetsDir, name);
    await fs.promises.rename(file.path, dest);
    if (prev) await fs.promises.unlink(path.join(config.assetsDir, prev)).catch(() => {});

    settings.update({ app: { favicon: name } });
    return res.json({ ok: true, faviconUrl: '/favicon.ico' });
  })
);

router.delete(
  '/settings/favicon',
  requireAdmin,
  wrap(async (req, res) => {
    const prev = settings.get().app.favicon;
    if (prev) await fs.promises.unlink(path.join(config.assetsDir, prev)).catch(() => {});
    settings.update({ app: { favicon: '' } });
    return res.json({ ok: true });
  })
);

/** 保存前先测一下连通性：可以带上还没保存的表单值 */
router.post(
  '/settings/test',
  requireAdmin,
  security.limit({ windowMs: 60_000, max: 12, message: '测试太频繁，等一会儿再试' }),
  wrap(async (req, res) => {
    const body = req.body || {};
    const driverName = security.cleanText(body.driver || '', 40) || settings.get().storage.driver;
    if (!settings.DRIVERS.includes(driverName)) {
      return res.status(400).json({ ok: false, error: `不支持的驱动：${driverName}` });
    }

    // 允许带未保存的表单值；密钥留空则沿用已保存的
    const patch = body.config && typeof body.config === 'object' ? body.config : {};
    const saved = settings.get().storage[driverName] || {};
    const merged = { ...saved };
    for (const [k, v] of Object.entries(patch)) {
      if (typeof v === 'string') {
        const val = v.trim();
        if (val === '') continue;
        merged[k] = val;
      } else if (typeof v === 'boolean') {
        merged[k] = v;
      }
    }
    merged.prefix = settings.get().storage.prefix;

    try {
      const factory = require('../storage').get; // 仅为确保模块已加载
      void factory;
      const driver = buildTemp(driverName, merged);
      const result = await driver.test();
      return res.json({ ok: true, ...result });
    } catch (e) {
      return res.status(400).json({ ok: false, error: describeError(e) });
    }
  })
);

/** 用一份临时配置构造驱动（不写进 settings，只为测试） */
function buildTemp(driverName, cfg) {
  const factories = {
    local: require('../storage/local'),
    s3: require('../storage/s3'),
    oss: require('../storage/oss'),
    cos: require('../storage/cos'),
    'vod-aliyun': require('../storage/vod-aliyun'),
    'vod-tencent': require('../storage/vod-tencent'),
  };
  return factories[driverName](cfg);
}

function describeError(e) {
  const msg = (e && e.message) || String(e);
  if (/AuthFailure|Unauthorized|AccessDenied|InvalidAccessKey|SignatureDoesNotMatch|Forbidden/i.test(msg)) {
    return '鉴权失败：AccessKey / SecretKey 不对，或者这个账号没有该产品的权限';
  }
  if (/NoSuchBucket|does not exist|NotFound/i.test(msg)) {
    return '找不到桶：桶名或区域填错了';
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|ETIMEDOUT|ECONNREFUSED/i.test(msg)) {
    return '连不上服务端：检查 Region/Endpoint 是否可访问（内网机器要注意出网）';
  }
  return msg.slice(0, 300);
}

/* --------------------------------- 管理列表 -------------------------------- */

router.get('/videos', requireAdmin, wrap(async (req, res) => {
  const videos = await Promise.all(store.list().map(async (v) => {
    const view = publicView(req, v);
    view.status = await videoStatusCached(v);
    return view;
  }));
  res.json({ ok: true, videos });
}));

/* ---------------------------------- 上传 --------------------------------- */

const upload = multer({
  dest: config.tmpDir,
  limits: { fileSize: config.maxUploadMB * 1024 * 1024, files: 1 },
});

router.post(
  '/upload',
  requireAdmin,
  upload.single('file'),
  wrap(async (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ ok: false, error: '没有收到文件' });

    const cleanup = () => fs.promises.unlink(file.path).catch(() => {});

    const origName = Buffer.from(file.originalname || 'video', 'latin1').toString('utf8');
    const ext = path.extname(origName).toLowerCase() || '.mp4';
    const rawMime = file.mimetype || 'video/mp4';
    const mime = guessMime(rawMime, ext);
    const okExt = EXT_WHITELIST.includes(ext);
    const okMime = MIME_WHITELIST.includes(rawMime) || rawMime.startsWith('video/');

    if (!okExt && !okMime) {
      await cleanup();
      return res.status(400).json({ ok: false, error: `不支持的视频格式：${ext || rawMime}` });
    }

    // 内容嗅探：改了扩展名的非视频文件直接拒掉
    const sniffed = await security.sniffVideo(file.path);
    if (!sniffed) {
      await cleanup();
      return res.status(400).json({ ok: false, error: '文件内容不是可识别的视频容器（仅支持 MP4/MOV/WebM/MKV/OGG/AVI）' });
    }

    const id = newId();
    const title = security.cleanText((req.body && req.body.title) || '', 100) || security.cleanText(origName.replace(/\.[^.]+$/, ''), 100);
    const password = security.cleanText((req.body && req.body.password) || '', 64);

    let driver;
    try {
      driver = storage.current();
    } catch (e) {
      await cleanup();
      return res.status(400).json({ ok: false, error: `存储未就绪：${describeError(e)}` });
    }

    const key = `${settings.get().storage.prefix}/${id}${ext}`;
    let put;
    try {
      put = await driver.put(file.path, key, { mime, filename: origName, title });
    } catch (e) {
      await cleanup();
      return res.status(502).json({ ok: false, error: `上传到存储失败：${describeError(e)}` });
    }
    await cleanup();

    const record = store.insert({
      id,
      title,
      filename: origName,
      size: file.size,
      mime,
      ext,
      driver: driver.name,
      key: put.key || '',
      ref: put.ref || null,
      password: password || null,
      views: 0,
      createdAt: Date.now(),
    });

    return res.json({ ok: true, video: publicView(req, record) });
  })
);

/* ------------------------------- 删除 / 二维码 ------------------------------ */

router.delete(
  '/videos/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const id = req.params.id;
    if (!security.validId(id)) return res.status(400).json({ ok: false, error: 'id 不合法' });
    const rec = store.get(id);
    if (!rec) return res.status(404).json({ ok: false, error: '视频不存在' });
    try {
      await storage.forRecord(rec).remove(rec);
    } catch (e) {
      console.warn('[delete] 存储删除失败（已忽略）:', e.message);
    }
    store.remove(rec.id);
    invalidateStatus(rec.id);
    return res.json({ ok: true });
  })
);

router.get(
  '/qr/:id.png',
  wrap(async (req, res) => {
    const id = req.params.id;
    if (!security.validId(id)) return res.status(404).send('not found');
    const rec = store.get(id);
    if (!rec) return res.status(404).send('not found');
    const png = await qrcode.toBuffer(shareUrl(req, rec.id), {
      type: 'png',
      margin: 1,
      width: 480,
      color: { dark: '#111111', light: '#ffffff' },
    });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(png);
  })
);

/* ----------------------------- 手机端播放页接口 ----------------------------- */

router.get(
  '/play/:id/meta',
  wrap(async (req, res) => {
    const id = req.params.id;
    if (!security.validId(id)) return res.status(404).json({ ok: false, error: '链接无效或视频已删除' });
    const rec = store.get(id);
    if (!rec) return res.status(404).json({ ok: false, error: '链接无效或视频已删除' });
    return res.json({
      ok: true,
      id: rec.id,
      title: rec.title,
      size: rec.size,
      createdAt: rec.createdAt,
      views: displayViews(rec),
      protected: !!rec.password,
				      driver: rec.driver || 'local',
    });
  })
);

router.post(
  '/play/:id/unlock',
  security.limit({ windowMs: 10 * 60_000, max: 30, message: '尝试太频繁，请稍后再试' }),
  wrap(async (req, res) => {
    const id = req.params.id;
    if (!security.validId(id)) return res.status(404).json({ ok: false, error: '链接无效或视频已删除' });
    const rec = store.get(id);
    if (!rec) return res.status(404).json({ ok: false, error: '链接无效或视频已删除' });

    if (rec.password) {
      const input = security.cleanText((req.body && req.body.password) || '', 64);
      const ba = Buffer.from(input);
      const bb = Buffer.from(rec.password);
      let same = false;
      if (ba.length === bb.length) same = crypto.timingSafeEqual(ba, bb);
      if (!same) return res.status(403).json({ ok: false, error: '访问密码不正确' });
    }

    const ttl = Math.max(60, Math.round(config.shareTtlHours * 3600));
    let play = null;
    try {
      play = await storage.forRecord(rec).playUrl(rec, {
        ttlSeconds: ttl,
        filename: rec.filename,
        mime: rec.mime,
        baseUrl: baseUrl(req),
      });
    } catch (e) {
      if (e && e.code === 'PROCESSING') {
        return res.status(409).json({ ok: false, error: e.message, processing: true });
      }
      return res.status(502).json({ ok: false, error: `获取播放地址失败：${describeError(e)}` });
    }

    if (!play || !play.url) {
      const token = auth.issuePlayToken(rec.id, ttl);
      play = { url: `${baseUrl(req)}/stream/${rec.id}?t=${encodeURIComponent(token)}`, type: rec.mime || 'video/mp4' };
    }
    invalidateStatus(rec.id);

    return res.json({ ok: true, url: play.url, type: play.type || 'video/mp4', expiresIn: ttl });
  })
);

router.post(
  '/play/:id/seen',
  wrap(async (req, res) => {
    if (!security.validId(req.params.id)) return res.status(400).json({ ok: false, error: 'id 不合法' });
    store.touch(req.params.id);
    res.json({ ok: true });
  })
);

module.exports = router;
