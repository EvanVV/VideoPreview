/**
 * 阿里云 OSS（官方 SDK，签名交给 SDK）
 * 播放：优先用你绑定的自定义 CDN 域名，否则返回带时效的签名外链。
 */
const fs = require('node:fs');

module.exports = function create(cfg) {
  function needConfig() {
    const missing = [];
    if (!cfg.bucket) missing.push('Bucket');
    if (!cfg.accessKeyId) missing.push('AccessKey ID');
    if (!cfg.accessKeySecret) missing.push('AccessKey Secret');
    if (missing.length) throw new Error(`阿里云 OSS 配置不完整：缺少 ${missing.join('、')}`);
  }

  let client = null;
  function getClient() {
    if (client) return client;
    needConfig();
    let OSS;
    try {
      OSS = require('aliyun-sdk-oss');
    } catch {
      throw new Error('缺少依赖 aliyun-sdk-oss，请在项目目录执行 npm install aliyun-sdk-oss（Docker 构建时会自动装上）');
    }
    client = new OSS({
      region: cfg.region || 'oss-cn-hangzhou',
      bucket: cfg.bucket,
      accessKeyId: cfg.accessKeyId,
      accessKeySecret: cfg.accessKeySecret,
      timeout: 600000,
    });
    return client;
  }

  return {
    name: 'oss',

    async put(filePath, key, meta) {
      const stat = await fs.promises.stat(filePath);
      const mime = (meta && meta.mime) || 'video/mp4';
      const res = await getClient().put(key, filePath, { mime, headers: { 'Content-Type': mime } });
      return { key: (res && res.name) || key, ref: null, size: stat.size };
    },

    async remove(rec) {
      await getClient().delete(rec.key).catch(() => {});
    },

    async playUrl(rec, { ttlSeconds }) {
      if (cfg.cdnBase) return { url: `${cfg.cdnBase}/${rec.key}`, type: 'video/mp4' };
      const url = getClient().signatureUrl(rec.key, {
        expires: ttlSeconds,
        response: { 'content-type': 'video/mp4' },
      });
      return { url, type: 'video/mp4' };
    },

    async test() {
      needConfig();
      await new Promise((resolve, reject) => {
        getClient().headBucket((err, data) => (err ? reject(err) : resolve(data)));
      });
      return { ok: true, message: `桶 ${cfg.bucket} 可访问` };
    },
  };
};
