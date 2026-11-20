/**
 * 腾讯云 点播（VOD）驱动
 *
 * 上传链路（服务端 API 直调，对应官方 ApplyUpload / CommitUpload 两步）：
 *   1) ApplyUpload → 拿到 StorageBucket / StorageRegion / MediaStoragePath / VodSessionKey
 *      + TempCertificate（临时密钥：SecretId / SecretKey / Token）
 *   2) 用临时密钥通过 COS SDK 把文件 put 到 MediaStoragePath
 *   3) CommitUpload(VodSessionKey) → 得到 FileId
 *   4) 播放：DescribeMediaInfos 拿 MediaUrl（可能是 m3u8 也可能是 mp4，这里按扩展名判断）
 *
 * 想在腾讯云侧真正"转码成 HLS"，需要在控制台建一个任务流模板，把模板名填到「任务流模板」
 * 这一项；不填就只保存原片（原片是 H.264 MP4 时也能直接播）。
 */
const fs = require('node:fs');

function processing(message) {
  const err = new Error(message || '云端处理中，请稍候');
  err.code = 'PROCESSING';
  return err;
}

module.exports = function create(cfg) {
  const tencentcloud = require('tencentcloud-sdk-nodejs-vod');
  const VodClient = tencentcloud.vod.v20180717.Client;

  function needConfig() {
    const missing = [];
    if (!cfg.secretId) missing.push('SecretId');
    if (!cfg.secretKey) missing.push('SecretKey');
    if (missing.length) throw new Error(`腾讯云 VOD 配置不完整：缺少 ${missing.join('、')}`);
  }

  function subAppId() {
    const n = Number(cfg.subAppId);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }

  let client = null;
  function vod() {
    if (client) return client;
    needConfig();
    client = new VodClient({
      credential: { secretId: cfg.secretId, secretKey: cfg.secretKey },
      region: cfg.region || 'ap-guangzhou',
      profile: { httpProfile: { endpoint: 'vod.tencentcloudapi.com', reqTimeout: 60 } },
    });
    return client;
  }

  function withSub(params) {
    const id = subAppId();
    return id ? { ...params, SubAppId: id } : params;
  }

  async function describeInfo(rec) {
    const res = await vod().DescribeMediaInfos(withSub({ FileIds: [rec.ref] }));
    const info = (res.MediaInfoSet && res.MediaInfoSet[0]) || null;
    if (!info) throw processing('媒体信息尚未生成，稍后自动重试');
    return info;
  }

  function pickPlayableUrl(info) {
    const basic = info.BasicInfo || {};

    // 1) 自适应码流（HLS master playlist，内含多码率子流）优先
    const adaptive = (info.AdaptiveDynamicStreamingInfo && info.AdaptiveDynamicStreamingInfo.AdaptiveDynamicStreamingSet) || [];
    const adaptiveHit = adaptive.find((a) => a && a.Url);
    if (adaptiveHit) return adaptiveHit.Url;

    // 2) 普通转码各规格（注意 SDK / 官方字段是 TranscodeSet，不是 TranscodeTaskSet）
    if (info.TranscodeInfo && Array.isArray(info.TranscodeInfo.TranscodeSet)) {
      const done = info.TranscodeInfo.TranscodeSet.find((t) => t.Url);
      if (done) return done.Url;
    }

    // 3) 原片兜底
    return basic.MediaUrl || '';
  }

  return {
    name: 'vod-tencent',

    async put(filePath, key, meta) {
      const stat = await fs.promises.stat(filePath);
      const fileName = (meta && meta.filename) || 'video.mp4';
      const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [, 'mp4'])[1].toLowerCase();

      const applyParams = withSub({
        MediaType: ext,
        MediaName: fileName.slice(0, 120),
      });
      if (cfg.procedure) applyParams.Procedure = cfg.procedure;

      const applied = await vod().ApplyUpload(applyParams);
      const bucket = applied.StorageBucket;
      const region = applied.StorageRegion;
      const objectKey = applied.MediaStoragePath;
      const sessionKey = applied.VodSessionKey;
      const temp = applied.TempCertificate;
      if (!bucket || !objectKey || !sessionKey || !temp) {
        throw new Error('ApplyUpload 返回信息不完整（缺 StorageBucket / MediaStoragePath / VodSessionKey / TempCertificate）');
      }

      const COS = require('cos-nodejs-sdk-v5');
      const cos = new COS({ SecretId: temp.SecretId, SecretKey: temp.SecretKey, SecurityToken: temp.Token });

      await new Promise((resolve, reject) => {
        cos.putObject(
          {
            Bucket: bucket,
            Region: region,
            Key: objectKey,
            Body: fs.createReadStream(filePath),
            ContentLength: stat.size,
            ContentType: (meta && meta.mime) || 'video/mp4',
          },
          (err, data) => (err ? reject(err) : resolve(data))
        );
      });

      const committed = await vod().CommitUpload(withSub({ VodSessionKey: sessionKey }));
      const fileId = committed.FileId;
      if (!fileId) throw new Error('CommitUpload 未返回 FileId');

      return { key: '', ref: fileId, size: stat.size };
    },

    async remove(rec) {
      if (!rec.ref) return;
      await vod().DeleteMedia(withSub({ FileIds: [rec.ref] })).catch(() => {});
    },

    async playUrl(rec, { ttlSeconds }) {
      const info = await describeInfo(rec);
      const url = pickPlayableUrl(info);
      if (!url) throw processing('视频还在云端转码，稍后自动重试');

      // 绑定了自定义加速域名时，把官方 vod-qcloud 域名前缀替换掉
      const finalUrl = cfg.cdnBase ? url.replace(/^https?:\/\/[^/]+/, cfg.cdnBase) : url;
      const type = /\.m3u8($|\?)/i.test(finalUrl) ? 'application/x-mpegURL' : 'video/mp4';
      void ttlSeconds; // MediaUrl 的有效期由控制台「播放设置」决定
      return { url: finalUrl, type };
    },

    /** 后台列表轮询用：只判断云端是否已经产出可播放地址，不生成/替换 CDN 域名 */
    async status(rec) {
      try {
        const info = await describeInfo(rec);
        return pickPlayableUrl(info) ? 'ready' : 'processing';
      } catch (e) {
        if (e && e.code === 'PROCESSING') return 'processing';
        throw e;
      }
    },

    async test() {
      needConfig();
      try {
        await vod().DescribeMediaInfos(withSub({ FileIds: ['not_exists_for_test'] }));
        return { ok: true, message: '鉴权通过，点播服务可访问' };
      } catch (e) {
        const code = e && e.code ? String(e.code) : '';
        const msg = (e && e.message) || '';
        if (/AuthFailure|UnauthorizedOperation|InvalidCredential|Signature/i.test(code + msg)) throw e;
        // 参数错误说明签名已经通过，凭证没问题
        return { ok: true, message: `鉴权通过（接口返回非鉴权类错误：${code || msg.slice(0, 80)}）` };
      }
    },
  };
};
