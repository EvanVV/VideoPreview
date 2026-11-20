/**
 * 运行时可配置的参数（存 data/settings.json，后台页面可改，改完即时生效）
 *
 * 优先级：settings.json 里显式写过的值 > 环境变量默认值。
 * 密钥类字段不出现在任何 API 响应里，只回一个「已配置」的布尔。
 */
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const FILE = path.join(config.dataDir, 'settings.json');

const DRIVERS = ['local', 's3', 'oss', 'cos', 'vod-aliyun', 'vod-tencent'];

/** 每个驱动下哪些字段是敏感信息（读写都要特殊处理） */
const SECRET_FIELDS = {
  local: [],
  s3: ['accessKeyId', 'secretAccessKey'],
  oss: ['accessKeyId', 'accessKeySecret'],
  cos: ['secretId', 'secretKey'],
  'vod-aliyun': ['accessKeyId', 'accessKeySecret'],
  'vod-tencent': ['secretId', 'secretKey'],
};

const SECRET_LABEL = {
  accessKeyId: 'AccessKey ID',
  accessKeySecret: 'AccessKey Secret',
  secretId: 'SecretId',
  secretKey: 'SecretKey',
};

function envDefaults() {
  const s = config.storage;
  return {
    driver: DRIVERS.includes(s.driver) ? s.driver : 'local',
    prefix: s.prefix,
    s3: {
      endpoint: s.s3.endpoint,
      region: s.s3.region,
      bucket: s.s3.bucket,
      accessKeyId: s.s3.accessKeyId,
      secretAccessKey: s.s3.secretAccessKey,
      forcePathStyle: s.s3.forcePathStyle,
      cdnBase: '',
    },
    oss: {
      region: s.oss.region,
      bucket: s.oss.bucket,
      accessKeyId: s.oss.accessKeyId,
      accessKeySecret: s.oss.accessKeySecret,
      cdnBase: s.oss.cdnBase,
    },
    cos: {
      region: s.cos.region,
      bucket: s.cos.bucket,
      secretId: s.cos.secretId,
      secretKey: s.cos.secretKey,
      cdnBase: s.cos.cdnBase,
    },
    'vod-aliyun': {
      region: process.env.VOD_ALIYUN_REGION || 'cn-shanghai',
      templateGroupId: process.env.VOD_ALIYUN_TEMPLATE_GROUP_ID || '',
      accessKeyId: process.env.VOD_ALIYUN_ACCESS_KEY_ID || '',
      accessKeySecret: process.env.VOD_ALIYUN_ACCESS_KEY_SECRET || '',
    },
    'vod-tencent': {
      subAppId: process.env.VOD_TENCENT_SUB_APP_ID || '',
      region: process.env.VOD_TENCENT_REGION || 'ap-guangzhou',
      secretId: process.env.VOD_TENCENT_SECRET_ID || '',
      secretKey: process.env.VOD_TENCENT_SECRET_KEY || '',
      procedure: process.env.VOD_TENCENT_PROCEDURE || '',
      // 绑定的自定义加速域名，例如 https://vp.example.com，留空用官方 vod-qcloud 域名
      cdnBase: (process.env.VOD_TENCENT_CDN_BASE || '').replace(/\/+$/, ''),
    },
  };
}

function defaults() {
  const storage = envDefaults();
  return {
    storage,
    app: {
      // 留空则回退到环境变量 SITE_TITLE / config.js 默认值
      siteTitle: '',
      // 自定义 favicon 文件名，存在 data/assets 下；留空用内置默认图标
      favicon: '',
    },
    security: {
      loginMaxFail: Number(process.env.LOGIN_MAX_FAIL || 5),
      loginLockMinutes: Number(process.env.LOGIN_LOCK_MINUTES || 15),
      sessionHours: Number(process.env.SESSION_HOURS || 12),
    },
  };
}

let state = null;
let rev = 0;

function deepMerge(base, extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [k, v] of Object.entries(extra)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function load() {
  const base = defaults();
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[settings] 读取失败，用默认值:', e.message);
  }
  state = deepMerge(base, stored);
  if (!DRIVERS.includes(state.storage.driver)) state.storage.driver = 'local';
  rev += 1;
  return state;
}

function get() {
  if (!state) load();
  return state;
}

function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  try {
    fs.chmodSync(FILE, 0o600);
  } catch { /* windows 下忽略 */ }
}

/** 校验 + 合并一次提交（只接受白名单字段，避免被塞任意 key） */
function update(patch) {
  const st = get();
  const errors = [];

  if (patch && patch.storage) {
    const p = patch.storage;
    const next = { ...st.storage };

    if (p.driver !== undefined) {
      if (!DRIVERS.includes(p.driver)) errors.push(`不支持的存储驱动：${p.driver}`);
      else next.driver = p.driver;
    }
    if (p.prefix !== undefined) {
      const v = String(p.prefix).trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{0,63}$/.test(v)) errors.push('目录前缀只能包含字母数字 / _ -，且以字母数字开头');
      else next.prefix = v.replace(/\/+$/, '');
    }

    for (const driver of DRIVERS) {
      if (!p[driver] || typeof p[driver] !== 'object') continue;
      const current = next[driver] || {};
      const merged = { ...current };
      const secrets = SECRET_FIELDS[driver];

      for (const [k, raw] of Object.entries(p[driver])) {
        if (!(k in current) && k !== 'cdnBase') {
          errors.push(`未知字段 ${driver}.${k}`);
          continue;
        }
        let v = raw;
        if (typeof v === 'boolean') {
          merged[k] = v;
          continue;
        }
        v = v === null || v === undefined ? '' : String(v).trim();

        if (k === 'forcePathStyle') {
          merged[k] = v === 'true' || v === true;
          continue;
        }
        // 敏感字段：留空表示"不修改"，只有明确给了新值才覆盖
        if (secrets.includes(k)) {
          if (v === '') continue;
          if (v.length > 200 || /[\r\n]/.test(v)) {
            errors.push(`${SECRET_LABEL[k]} 格式不合法`);
            continue;
          }
          merged[k] = v;
          continue;
        }
        if (v.length > 300 || /[\r\n]/.test(v)) {
          errors.push(`${driver}.${k} 太长或含换行`);
          continue;
        }
        if ((k === 'region' || k === 'endpoint' || k === 'cdnBase') && v && /[^\w.:/-]/.test(v)) {
          errors.push(`${driver}.${k} 只能包含字母数字和 . : / - _`);
          continue;
        }
        merged[k] = v;
      }

      if (merged.cdnBase) merged.cdnBase = merged.cdnBase.replace(/\/+$/, '');
      if (merged.endpoint) merged.endpoint = merged.endpoint.replace(/\/+$/, '');
      next[driver] = merged;
    }
    if (errors.length === 0) st.storage = next;
  }

  if (patch && patch.app) {
    const p = patch.app;
    if (p.siteTitle !== undefined) {
      const v = String(p.siteTitle || '')
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, 60);
      st.app.siteTitle = v;
    }
    if (p.favicon !== undefined) {
      const v = String(p.favicon || '').trim();
      if (v === '') st.app.favicon = '';
      else if (/^[A-Za-z0-9._-]{1,64}$/.test(v)) st.app.favicon = v;
      else errors.push('图标文件名不合法');
    }
  }

  if (patch && patch.security) {
    const p = patch.security;
    if (p.loginMaxFail !== undefined) {
      const n = Number(p.loginMaxFail);
      if (!Number.isInteger(n) || n < 3 || n > 50) errors.push('登录失败上限需在 3~50 之间');
      else st.security.loginMaxFail = n;
    }
    if (p.loginLockMinutes !== undefined) {
      const n = Number(p.loginLockMinutes);
      if (!Number.isInteger(n) || n < 1 || n > 1440) errors.push('锁定时长需在 1~1440 分钟之间');
      else st.security.loginLockMinutes = n;
    }
    if (p.sessionHours !== undefined) {
      const n = Number(p.sessionHours);
      if (!Number.isInteger(n) || n < 1 || n > 168) errors.push('登录有效期需在 1~168 小时之间');
      else st.security.sessionHours = n;
    }
  }

  if (errors.length) {
    const err = new Error(errors.join('；'));
    err.code = 'VALIDATION';
    throw err;
  }
  save();
  rev += 1;
  return st;
}

/** 给前端看的视图：密钥换成 hasXxx 布尔 */
function publicView() {
  const st = get();
  const out = { storage: {}, security: { ...st.security }, drivers: DRIVERS };
  out.storage.driver = st.storage.driver;
  out.storage.prefix = st.storage.prefix;

  for (const driver of DRIVERS) {
    const cfg = st.storage[driver] || {};
    const view = {};
    for (const [k, v] of Object.entries(cfg)) {
      if (SECRET_FIELDS[driver].includes(k)) {
        view[`has_${k}`] = !!v;
      } else {
        view[k] = v;
      }
    }
    out.storage[driver] = view;
  }
  out.storage.secretFields = SECRET_FIELDS;
  out.app = {
    siteTitle: st.app.siteTitle,
    hasFavicon: !!st.app.favicon,
    faviconUrl: '/favicon.ico',
  };
  return out;
}

/** 当前生效的站点标题：后台自定义优先，否则回退到环境变量 / 代码默认值 */
function title() {
  return get().app.siteTitle || config.siteTitle;
}

module.exports = {
  get,
  update,
  load,
  publicView,
  title,
  DRIVERS,
  SECRET_FIELDS,
  get revision() { return rev; },
  FILE,
};
