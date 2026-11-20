const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const bool = (v) => /^(1|true|yes|on)$/i.test(String(v || ''));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
const str = (v, d = '') => (v == null || v === '' ? d : String(v).trim());

module.exports = {
  port: num(process.env.PORT, 8080),
  siteTitle: str(process.env.SITE_TITLE, '李狗嫌的内容仓库'),

  dataDir: DATA_DIR,
  storageDir: path.join(DATA_DIR, 'storage'),
  assetsDir: path.join(DATA_DIR, 'assets'),
  tmpDir: path.join(DATA_DIR, 'tmp'),
  dbFile: path.join(DATA_DIR, 'db.json'),
  secretFile: path.join(DATA_DIR, '.secret'),

  // 生成二维码/播放链接时使用的对外地址，例如 https://video.example.com
  // 留空则自动取请求头里的 Host（生产环境建议显式配置）
  publicBaseUrl: str(process.env.PUBLIC_BASE_URL).replace(/\/+$/, ''),

  adminPassword: str(process.env.ADMIN_PASSWORD),
  maxUploadMB: num(process.env.MAX_UPLOAD_MB, 2048),
  shareTtlHours: num(process.env.SHARE_TTL_HOURS, 24),
  trustProxy: bool(process.env.TRUST_PROXY),

  storage: {
    driver: str(process.env.STORAGE_DRIVER, 'local').toLowerCase(),
    prefix: str(process.env.STORAGE_PREFIX, 'videos').replace(/^\/+|\/+$/g, ''),
    s3: {
      endpoint: str(process.env.S3_ENDPOINT),
      region: str(process.env.S3_REGION, 'us-east-1'),
      bucket: str(process.env.S3_BUCKET),
      accessKeyId: str(process.env.S3_ACCESS_KEY_ID),
      secretAccessKey: str(process.env.S3_SECRET_ACCESS_KEY),
      forcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE),
    },
    oss: {
      region: str(process.env.OSS_REGION, 'oss-cn-hangzhou'),
      bucket: str(process.env.OSS_BUCKET),
      accessKeyId: str(process.env.OSS_ACCESS_KEY_ID),
      accessKeySecret: str(process.env.OSS_ACCESS_KEY_SECRET),
      // 绑定的自定义加速域名，例如 https://video-oss.example.com ，留空用官方域名
      cdnBase: str(process.env.OSS_CDN_BASE).replace(/\/+$/, ''),
    },
    cos: {
      bucket: str(process.env.COS_BUCKET),
      region: str(process.env.COS_REGION, 'ap-guangzhou'),
      secretId: str(process.env.COS_SECRET_ID),
      secretKey: str(process.env.COS_SECRET_KEY),
      cdnBase: str(process.env.COS_CDN_BASE).replace(/\/+$/, ''),
    },
  },
};
