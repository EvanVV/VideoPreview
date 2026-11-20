/**
 * S3 兼容对象存储（AWS S3 / MinIO / Cloudflare R2 / 部分厂商的 S3 接口）
 * 上传走服务器转发；播放返回「签名 URL」，手机直接拉对象存储/CDN，不占服务器带宽。
 */
const fs = require('node:fs');

module.exports = function create(cfg) {
  const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

  function needConfig() {
    const missing = [];
    if (!cfg.bucket) missing.push('Bucket');
    if (!cfg.accessKeyId) missing.push('Access Key ID');
    if (!cfg.secretAccessKey) missing.push('Secret Access Key');
    if (missing.length) throw new Error(`S3 配置不完整：缺少 ${missing.join('、')}`);
  }

  let client = null;
  function getClient() {
    if (client) return client;
    needConfig();
    client = new S3Client({
      region: cfg.region || 'us-east-1',
      endpoint: cfg.endpoint || undefined,
      forcePathStyle: !!cfg.forcePathStyle,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
    return client;
  }

  return {
    name: 's3',

    async put(filePath, key, meta) {
      const stat = await fs.promises.stat(filePath);
      await getClient().send(new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        Body: fs.createReadStream(filePath),
        ContentLength: stat.size,
        ContentType: (meta && meta.mime) || 'video/mp4',
      }));
      return { key, ref: null, size: stat.size };
    },

    async remove(rec) {
      await getClient().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: rec.key })).catch(() => {});
    },

    async playUrl(rec, { ttlSeconds, filename }) {
      if (cfg.cdnBase) return { url: `${cfg.cdnBase}/${rec.key}`, type: 'video/mp4' };
      const cmd = new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: rec.key,
        ResponseContentType: 'video/mp4',
        ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(filename || 'video.mp4')}`,
      });
      return { url: await getSignedUrl(getClient(), cmd, { expiresIn: ttlSeconds }), type: 'video/mp4' };
    },

    async test() {
      needConfig();
      await getClient().send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      return { ok: true, message: `桶 ${cfg.bucket} 可访问` };
    },
  };
};
