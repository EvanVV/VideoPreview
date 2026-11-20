const { request } = require('../../utils/request');

function humanSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return n.toFixed(i >= 2 ? 1 : 0) + ' ' + units[i];
}

Page({
  data: {
    state: 'loading', // loading | gate | playing | processing | error
    title: '',
    badge: '',
    url: '',
    password: '',
    errorMsg: '',
    retrySeconds: 8,
    unlockBusy: false
  },

  _id: '',
  _meta: null,
  _reported: false,
  _timer: null,

  onLoad(options) {
    this._id = this._resolveId(options);
    console.log('[play] onLoad options=', options, 'resolved id=', this._id);
    if (!this._id) {
      this.setData({ state: 'error', errorMsg: '链接不完整' });
      return;
    }
    this.loadMeta();
  },

  onUnload() {
    this._clearTimer();
  },

  /** 兼容三种进入方式：?id=xxx；scene=`id=<视频ID>`；scene 直接就是视频ID */
  _resolveId(options) {
    if (options && options.id) return String(options.id).trim();
    const scene = options && options.scene;
    if (!scene) return '';
    const raw = decodeURIComponent(String(scene)).trim();
    const params = {};
    raw.split('&').forEach((pair) => {
      const kv = pair.split('=');
      if (kv[0]) params[kv[0].trim()] = (kv[1] || '').trim();
    });
    return params.id || raw;
  },

  loadMeta() {
    this.setData({ state: 'loading', errorMsg: '' });
    request(`/api/play/${this._id}/meta`)
      .then((meta) => {
        this._meta = meta;
        this.setData({
          title: meta.title || '未命名视频',
          badge: [humanSize(meta.size), `观看 ${meta.views || 0} 次`].filter(Boolean).join(' · ')
        });
        if (meta.protected) {
          this.setData({ state: 'gate' });
        } else {
          this.unlock('');
        }
      })
      .catch((e) => {
        this.setData({ state: 'error', errorMsg: e.message || '视频不存在或链接已失效' });
      });
  },

  unlock(password) {
    this.setData({ unlockBusy: true, password: password || '' });
    request(`/api/play/${this._id}/unlock`, {
      method: 'POST',
      data: { password: password || '' }
    })
      .then((data) => {
        this._reported = false;
        this.setData({ state: 'playing', url: data.url, unlockBusy: false });
      })
      .catch((e) => {
        this.setData({ unlockBusy: false });
        if (e.processing) {
          this.scheduleRetry(e.message);
          return;
        }
        if (this.data.state === 'gate') {
          this.setData({ errorMsg: e.message || '密码不正确' });
          return;
        }
        this.setData({ state: 'error', errorMsg: e.message || '获取播放地址失败' });
      });
  },

  scheduleRetry(msg) {
    this.setData({ state: 'processing', retrySeconds: 8, errorMsg: msg || '云端还在转码' });
    this._clearTimer();
    this._timer = setInterval(() => {
      const next = this.data.retrySeconds - 1;
      if (next > 0) {
        this.setData({ retrySeconds: next });
        return;
      }
      this._clearTimer();
      this.unlock(this.data.password);
    }, 1000);
  },

  _clearTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value });
  },

  onUnlockTap() {
    if (this.data.unlockBusy) return;
    this.unlock(this.data.password);
  },

  onRetryTap() {
    this.loadMeta();
  },

  onPlay() {
    if (this._reported) return;
    this._reported = true;
    request(`/api/play/${this._id}/seen`, { method: 'POST' }).catch(() => {});
  },

  onError() {
    if (this.data.state !== 'playing') return;
    this.setData({
      state: 'error',
      errorMsg: '视频加载失败，可能是网络不稳或格式不被支持（建议 H.264 MP4 / HLS）'
    });
  }
});
