/**
 * 安全相关的公共件：响应头、来源校验、限流、输入校验、文件类型嗅探。
 * 这套东西的目标很朴素：别让后台被扫、别让上传塞进来别的东西、别让页面被点了就跑。
 */
const fs = require('node:fs');

/* ------------------------------- 安全响应头 ------------------------------- */

function securityHeaders() {
  return function (req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "media-src 'self' https: blob:",
        "connect-src 'self' https:",
        "font-src 'self' data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; ')
    );

    const https = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
    if (https) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    next();
  };
}

/* ------------------------------- 限流 ------------------------------- */

class Bucket {
  constructor() {
    this.map = new Map();
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.map) {
        if (now - v.updatedAt > 3600_000) this.map.delete(k);
      }
    }, 60_000);
    if (timer.unref) timer.unref();
  }

  take(key) {
    const now = Date.now();
    let v = this.map.get(key);
    if (!v) {
      v = { count: 0, updatedAt: now, lockedUntil: 0 };
      this.map.set(key, v);
    }
    v.updatedAt = now;
    return v;
  }

  reset(key) {
    this.map.delete(key);
  }
}

/** 通用的滑动窗口计数限流中间件 */
function limit({ windowMs, max, message }) {
  const bucket = new Bucket();
  return function (req, res, next) {
    const key = `${req.ip}|${req.baseUrl}${req.path}`;
    const v = bucket.take(key);
    if (v.blockedUntil && v.blockedUntil > Date.now()) {
      return res.status(429).json({ ok: false, error: message || '操作太频繁，请稍后再试' });
    }
    if (Date.now() - v.windowStart > windowMs || !v.windowStart) {
      v.windowStart = Date.now();
      v.count = 0;
    }
    v.count += 1;
    if (v.count > max) {
      v.blockedUntil = Date.now() + windowMs;
      return res.status(429).json({ ok: false, error: message || '操作太频繁，请稍后再试' });
    }
    return next();
  };
}

/** 登录失败计数（按 IP），达到阈值后锁定一段时间 */
const loginBucket = new Bucket();

const loginGuard = {
  check(ip, maxFail, lockMinutes) {
    const v = loginBucket.take(ip);
    if (v.lockedUntil && v.lockedUntil > Date.now()) {
      return { locked: true, retryAfter: Math.ceil((v.lockedUntil - Date.now()) / 1000) };
    }
    if (v.fails > maxFail) {
      v.lockedUntil = Date.now() + lockMinutes * 60_000;
      v.fails = 0;
      return { locked: true, retryAfter: lockMinutes * 60 };
    }
    return { locked: false, remaining: maxFail - (v.fails || 0) };
  },
  fail(ip) {
    const v = loginBucket.take(ip);
    v.fails = (v.fails || 0) + 1;
    return v.fails;
  },
  reset(ip) {
    loginBucket.reset(ip);
  },
};

/* --------------------------- 跨站请求伪造防护 --------------------------- */

/**
 * 两层：
 *   1) 有 Origin 头就必须和本站一致（浏览器跨站提交一定带 Origin）
 *   2) 必须带自定义头 X-Requested-With: XMLHttpRequest —— 跨域请求发不了自定义头（会先被预检拦掉）
 * 配合 Cookie 的 SameSite=Lax，足够挡住常规 CSRF。
 */
function csrfGuard() {
  return function (req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();

    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers.host;
      const allowed = new Set([`http://${host}`, `https://${host}`]);
      if (!allowed.has(origin)) {
        return res.status(403).json({ ok: false, error: '请求来源不被允许' });
      }
    }

    const marker = String(req.headers['x-requested-with'] || '').toLowerCase();
    if (marker !== 'xmlhttprequest') {
      return res.status(403).json({ ok: false, error: '缺少 X-Requested-With 请求头' });
    }
    return next();
  };
}

/* ------------------------------- 输入校验 ------------------------------- */

const ID_RE = /^[abcdefghijkmnpqrstuvwxyz23456789]{10}$/;

function validId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

function cleanText(v, maxLen) {
  if (v == null) return '';
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s.slice(0, maxLen);
}

/* ------------------------------- 文件嗅探 ------------------------------- */

/**
 * 只认真正的视频容器头，防止有人把任意文件改名成 .mp4 传上来当网盘用。
 * 返回识别出的容器名，识别不出返回 null。
 */
async function sniffVideo(filePath) {
  let fd;
  try {
    fd = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(32);
    await fd.read(buf, 0, 32, 0);
    const head = buf;

    if (head.slice(4, 8).toString('ascii') === 'ftyp') return 'mp4/mov';
    if (head.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm/mkv';
    if (head.slice(0, 4).toString('ascii') === 'OggS') return 'ogg';
    if (head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'AVI ') return 'avi';
    if (head.slice(0, 3).equals(Buffer.from([0x00, 0x00, 0x01]))) return 'mpeg';
    return null;
  } catch {
    return null;
  } finally {
    if (fd) await fd.close().catch(() => {});
  }
}

module.exports = { securityHeaders, limit, loginGuard, csrfGuard, validId, cleanText, sniffVideo };
