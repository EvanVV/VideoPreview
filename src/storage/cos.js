/**
 * 腾讯云 COS（官方 SDK）
 */
const fs = require('node:fs');

module.exports = function create(cfg) {
  function needConfig() {
    const missing = [];
    if (!cfg.bucket) missing.push('Bucket');
    if (!cfg.secretId) missing.push('SecretId');
    if (!cfg.secretKey) missing.push('SecretKey');
    if (missing.length) throw new Error(`腾讯云 COS 配置不完整：缺少 ${missing.join('、')}`);
  }

  let client = null;
  function getClient() {
    if (client) return client;
    needConfig();
    const COS = require('cos-nodejs-sdk-v5');
    client = new COS({ SecretId: cfg.secretId, SecretKey: cfg.secretKey });
    return client;
  }

  return {
    name: 'cos',

    async put(filePath, key, meta) {
      const stat = await fs.promises.stat(filePath);
      await new Promise((resolve, reject) => {
        getClient().putObject(
          {
            Bucket: cfg.bucket,
            Region: cfg.region || 'ap-guangzhou',
            Key: key,
            Body: fs.createReadStream(filePath),
            ContentLength: stat.size,
            ContentType: (meta && meta.mime) || 'video/mp4',
          },
          (err, data) => (err ? reject(err) : resolve(data))
        );
      });
      return { key, ref: null, size: stat.size };
    },

    async remove(rec) {
      await new Promise((resolve) => {
        getClient().deleteObject({ Bucket: cfg.bucket, Region: cfg.region || 'ap-guangzhou', Key: rec.key }, () => resolve());
      });
    },

    async playUrl(rec, { ttlSeconds }) {
      if (cfg.cdnBase) return { url: `${cfg.cdnBase}/${rec.key}`, type: 'video/mp4' };
      const url = await new Promise((resolve, reject) => {
        getClient().getObjectUrl(
          { Bucket: cfg.bucket, Region: cfg.region || 'ap-guangzhou', Key: rec.key, Sign: true, Expires: ttlSeconds },
          (err, data) => (err ? reject(err) : resolve(data.URL))
        );
      });
      return { url, type: 'video/mp4' };
    },

    async test() {
      needConfig();
      await new Promise((resolve, reject) => {
        getClient().headBucket({ Bucket: cfg.bucket, Region: cfg.region || 'ap-guangzhou' }, (err, data) =>
          err ? reject(err) : resolve(data)
        );
      });
      return { ok: true, message: `桶 ${cfg.bucket} 可访问` };
    },
  };
};
