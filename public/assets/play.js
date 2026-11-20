/* 手机播放页逻辑（CSP 要求脚本独立文件） */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var vid = (location.pathname.match(/\/v\/([^/?#]+)/) || [])[1] || '';
  var meta = null;
  var unlocked = false;
  var reported = false;
  var hls = null;
  var retryTimer = null;
  var qualitySelect = null;
  var qualityLevels = [];
  var manualLevel = -1;

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function showError(msg) {
    $('loading').style.display = 'none';
    $('gate').style.display = 'none';
    $('processing').style.display = 'none';
    $('stage').style.display = 'none';
    var box = $('errorBox');
    box.style.display = 'flex';
    box.innerHTML = '<div>⚠️</div><div></div>';
    box.lastChild.textContent = msg;
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'X-Requested-With': 'XMLHttpRequest' }, opts.headers || {});
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(path, Object.assign({ credentials: 'same-origin', headers: headers }, opts)).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          var err = new Error((data && data.error) || ('HTTP ' + res.status));
          err.status = res.status;
          err.processing = !!(data && data.processing);
          throw err;
        }
        return data;
      });
    });
  }

  function humanSize(bytes) {
    if (!bytes) return '';
    var u = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var n = bytes;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(i >= 2 ? 1 : 0) + ' ' + u[i];
  }

  function loadHlsLib() {
    return new Promise(function (resolve, reject) {
      if (window.Hls) return resolve(window.Hls);
      var s = document.createElement('script');
      s.src = '/vendor/hls.min.js';
      s.onload = function () { resolve(window.Hls); };
      s.onerror = function () { reject(new Error('播放器组件加载失败')); };
      document.head.appendChild(s);
    });
  }

  function resetQuality() {
    qualityLevels = [];
    manualLevel = -1;
    if (!qualitySelect) return;
    qualitySelect.innerHTML = '';
    qualitySelect.hidden = true;
  }

  function levelLabel(level, index) {
    if (level.height) return level.height + 'P';
    if (level.name) return level.name;
    var bitrate = Math.round((level.bitrate || 0) / 1000);
    return bitrate ? bitrate + ' kbps' : '线路 ' + (index + 1);
  }

  function renderQuality() {
    if (!hls || !qualitySelect) return;
    var levels = hls.levels || [];
    if (levels.length < 2) {
      qualitySelect.hidden = true;
      return;
    }

    qualityLevels = levels.map(function (level, index) {
      return {
        index: index,
        label: levelLabel(level, index),
        height: level.height || 0,
        bitrate: level.bitrate || 0,
      };
    });
    qualityLevels.sort(function (a, b) { return (b.height || b.bitrate) - (a.height || a.bitrate); });

    qualitySelect.innerHTML = '';
    var auto = document.createElement('option');
    auto.value = '-1';
    auto.textContent = '自动';
    qualitySelect.appendChild(auto);

    qualityLevels.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = String(item.index);
      opt.textContent = item.label;
      qualitySelect.appendChild(opt);
    });
    qualitySelect.value = String(manualLevel);
    qualitySelect.hidden = false;
  }

  function bindQuality() {
    if (!qualitySelect) return;
    qualitySelect.onchange = function () {
      if (!hls) return;
      manualLevel = Number(qualitySelect.value);
      hls.currentLevel = manualLevel;
    };
  }

  function attach(url, type) {
    var player = $('player');
    qualitySelect = $('quality');
    resetQuality();
    $('loading').style.display = 'none';
    $('gate').style.display = 'none';
    $('processing').style.display = 'none';
    $('stage').style.display = 'flex';

    var isHls = /mpegurl|m3u8/i.test(type || '') || /\.m3u8($|\?)/i.test(url || '');
    if (!isHls) {
      player.src = url;
      player.load();
      var p = player.play();
      if (p && p.catch) p.catch(function () {});
      return;
    }

    if (player.canPlayType('application/vnd.apple.mpegurl')) {
      // 原生 HLS（主要是 iOS/Safari）不暴露码率档位，清晰度选择器保持隐藏
      player.src = url;
      player.load();
      var p2 = player.play();
      if (p2 && p2.catch) p2.catch(function () {});
      return;
    }

    loadHlsLib().then(function (Hls) {
      if (!Hls || !Hls.isSupported()) {
        showError('这个浏览器不支持 HLS 播放，请用微信/系统浏览器打开，或让站长改成 MP4 输出');
        return;
      }
      if (hls) { hls.destroy(); }
      resetQuality();
      hls = new Hls({ maxBufferLength: 30 });
      bindQuality();
      hls.on(Hls.Events.MANIFEST_PARSED, renderQuality);
      hls.on(Hls.Events.LEVELS_UPDATED, renderQuality);
      hls.loadSource(url);
      hls.attachMedia(player);
      var p3 = player.play();
      if (p3 && p3.catch) p3.catch(function () {});
    }).catch(function (e) { showError(e.message); });
  }

  function showProcessing(msg) {
    $('loading').style.display = 'none';
    $('gate').style.display = 'none';
    $('stage').style.display = 'none';
    $('processing').style.display = 'flex';
    if (msg) $('processingText').textContent = msg;
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    var seconds = 8;
    var tick = setInterval(function () {
      seconds -= 1;
      if (seconds > 0) {
        $('processingText').textContent = '云端还在转码，' + seconds + ' 秒后自动重试…';
        return;
      }
      clearInterval(tick);
      $('processingText').textContent = '云端还在转码，正在重试…';
      unlock(passwordValue);
    }, 1000);
    retryTimer = tick;
  }

  var passwordValue = '';

  function unlock(password) {
    var btn = $('gateBtn');
    if (btn) btn.disabled = true;
    passwordValue = password || '';

    api('/api/play/' + vid + '/unlock', {
      method: 'POST',
      body: JSON.stringify({ password: passwordValue })
    }).then(function (data) {
      unlocked = true;
      attach(data.url, data.type);
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      if (e.processing) {
        showProcessing(e.message);
        scheduleRetry();
        return;
      }
      if (meta && meta.protected && $('gate').style.display === 'flex') {
        toast(e.message || '密码不正确');
        return;
      }
      showError(e.message || '获取播放地址失败');
    });
  }

  function load() {
    if (!vid) { showError('链接不完整'); return; }
    api('/api/play/' + vid + '/meta').then(function (data) {
      meta = data;
      $('title').textContent = meta.title || '未命名视频';
      document.title = meta.title || '未命名视频';
      $('badge').textContent = [humanSize(meta.size), '观看 ' + (meta.views || 0) + ' 次'].filter(Boolean).join(' · ');
      $('meta').style.display = 'block';

      if (meta.protected) {
        $('loading').style.display = 'none';
        $('gate').style.display = 'flex';
        $('pwd').focus();
      } else {
        unlock('');
      }
    }).catch(function (e) {
      showError(e.message || '视频不存在或链接已失效');
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var link = document.querySelector("link[rel='icon']");
    if (link) link.href = '/favicon.ico?v=' + Date.now();
    $('player').addEventListener('playing', function () {
      if (reported || !unlocked) return;
      reported = true;
      fetch('/api/play/' + vid + '/seen', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      }).catch(function () {});
    });

    $('player').addEventListener('error', function () {
      if (!unlocked) return;
      showError('视频加载失败，可能是网络不稳或格式不被浏览器支持（建议 H.264 编码的 MP4 / HLS）');
    });

    $('gateBtn').addEventListener('click', function () { unlock($('pwd').value); });
    $('pwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('gateBtn').click(); });

    load();
  });
})();
