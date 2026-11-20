/**
 * 阿里云 视频点播（VOD）驱动
 *
 * 上传链路（官方文档的标准做法）：
 *   1) 调 CreateUploadVideo → 拿到 VideoId + UploadAddress(Base64) + UploadAuth(Base64)
 *   2) Base64 解码后，用 UploadAddress.Endpoint/Bucket/FileName 和 UploadAuth 里的
 *      临时 AccessKeyId/AccessKeySecret/SecurityToken 初始化 OSS SDK，put 到点播的存储桶
 *   3) 点播服务按你配置的转码模板自动转码（需要转码模板组，否则只有原片）
 *   4) 播放：GetPlayInfo 拿到带时效的 m3u8 / mp4 地址（无需玩家 playauth）
 *
 * 注意：上传完到能播放之间有一段转码时间（几秒到几分钟），这里会返回 PROCESSING，
 *      前端提示"云端转码中"并自动重试。
 */
const fs = require('node:fs');

const BASE64_JSON = (v) => JSON.parse(Buffer.from(String(v), 'base64').toString('utf8'));

function processing(message) {
  const err = new Error(message || '云端转码中，请稍候');
  err.code = 'PROCESSING';
  return err;
}

module.exports = function create(cfg) {
  const { RPCClient } = require('@alicloud/pop-core');

  function needConfig() {
    const missing = [];
    if (!cfg.accessKeyId) missing.push('AccessKeyId');
    if (!cfg.accessKeySecret) missing.push('AccessKeySecret');
    if (!cfg.region) missing.push('Region');
    if (missing.length) throw new Error(`阿里云 VOD 配置不完整：缺少 ${missing.join('、')}`);
  }

  let client = null;
  function rpc() {
    if (client) return client;
    needConfig();
    client = new RPCClient({
      accessKeyId: cfg.accessKeyId,
      accessKeySecret: cfg.accessKeySecret,
      endpoint: `https://vod.${cfg.region}.aliyuncs.com`,
      apiVersion: '2017-03-21',
    });
    return client;
  }

  function call(action, params) {
    return rpc().request(action, params || {}, { method: 'POST', format: 'JSON', timeout: 60000 });
  }

  return {
    name: 'vod-aliyun',

    async put(filePath, key, meta) {
      const stat = await fs.promises.stat(filePath);
      const fileName = (meta && meta.filename) || 'video.mp4';
      const createParams = {
        Title: ((meta && meta.title) || fileName).slice(0, 100),
        FileName: fileName,
        FileSize: stat.size,
      };
      if (cfg.templateGroupId) createParams.TemplateGroupId = cfg.templateGroupId;

      const created = await call('CreateUploadVideo', createParams);
      const videoId = created.VideoId;
      if (!videoId) throw new Error('CreateUploadVideo 未返回 VideoId');

      const address = BASE64_JSON(created.UploadAddress);
      const auth = BASE64_JSON(created.UploadAuth);

      const endpoint = String(address.Endpoint || '').replace(/^https?:\/\//, '');
      if (!endpoint || !address.Bucket || !address.FileName) {
        throw new Error('CreateUploadVideo 返回的上传地址不完整');
      }

      let OSS;
      try {
        OSS = require('aliyun-sdk-oss');
      } catch {
    throw new Error('缺少依赖 aliyun-sdk-oss，请执行 npm install aliyun-sdk-oss（Docker 构建时会自动装上）');
      }
      const oss = new OSS({
        endpoint,
        accessKeyId: auth.AccessKeyId,
        accessKeySecret: auth.AccessKeySecret,
        stsToken: auth.SecurityToken,
        bucket: address.Bucket,
        timeout: 600000,
      });

      const mime = (meta && meta.mime) || 'video/mp4';
      await oss.multipartUpload(address.FileName, filePath, {
        mime,
        headers: { 'Content-Type': mime },
      });

      return { key: '', ref: videoId, size: stat.size };
    },

    async remove(rec) {
      if (!rec.ref) return;
      await call('DeleteVideo', { VideoIds: rec.ref }).catch(() => {});
    },

    async playUrl(rec, { ttlSeconds }) {
      const res = await call('GetPlayInfo', {
        VideoId: rec.ref,
        Formats: 'm3u8,mp4',
        AuthTimeout: Math.max(600, ttlSeconds),
      });
      const list = (res.PlayInfoList && res.PlayInfoList.PlayInfo) || [];
      if (!list.length) throw processing('视频还在云端转码，稍后自动重试');

      const m3u8 = list.filter((p) => String(p.Format).toLowerCase() === 'm3u8' && p.PlayURL);
      if (m3u8.length) {
        // 取码率最高的一档作为默认播放地址
        const best = m3u8.sort((a, b) => Number(b.Bitrate || 0) - Number(a.Bitrate || 0))[0];
        return { url: best.PlayURL, type: 'application/x-mpegURL' };
      }
      const mp4 = list.find((p) => p.PlayURL);
      if (!mp4) throw processing('视频还在云端转码，稍后自动重试');
      return { url: mp4.PlayURL, type: 'video/mp4' };
    },

    /** 后台列表轮询用：判断是否已经产出可播放的 m3u8 / mp4 */
    async status(rec) {
      const res = await call('GetPlayInfo', {
        VideoId: rec.ref,
        Formats: 'm3u8,mp4',
      });
      const list = (res.PlayInfoList && res.PlayInfoList.PlayInfo) || [];
      return list.some((p) => p && p.PlayURL) ? 'ready' : 'processing';
    },

    async test() {
      needConfig();
      const res = await call('GetVideoList', { PageSize: 1, PageNo: 1 });
      return { ok: true, message: `点播服务可用，当前账号可见媒资 ${(res.VideoList && res.VideoList.Video) ? res.VideoList.Video.length : 0} 条（第 1 页）` };
    },
  };
};
