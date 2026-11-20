/* 后台页逻辑 */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var selectedFile = null;
  var currentSettings = null;

  /* ------------------------------ 基础工具 ------------------------------ */

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'X-Requested-With': 'XMLHttpRequest' }, opts.headers || {});
    var init = { credentials: 'same-origin', method: opts.method || 'GET', headers: headers };
    if (opts.body) {
      headers['Content-Type'] = 'application/json';
      init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.status === 401) {
          location.replace('/login');
          throw new Error('未登录');
        }
        if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
        return data;
      });
    });
  }

  function humanSize(bytes) {
    if (!bytes) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = 0;
    var n = bytes;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + ' ' + u[i];
  }

  function fmtDate(ms) {
    var d = new Date(ms);
    var p = function (x) { return String(x).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function applyBrand(title) {
    var name = title || '李狗嫌的内容仓库';
    $('siteTitle').textContent = name;
    document.title = name;
  }

  function refreshFavicon() {
    var bust = '/favicon.ico?v=' + Date.now();
    var link = document.querySelector("link[rel='icon']");
    if (link) link.href = bust;
    if ($('faviconPreview')) $('faviconPreview').src = bust;
  }

  /* ------------------------------ 启动 ------------------------------ */

  var me = null;

  function boot() {
    api('/api/me').then(function (data) {
      me = data;
      applyBrand(data.siteTitle);
      refreshFavicon();
      $('driverChip').textContent = 'storage: ' + data.driver;
      $('maxMb').textContent = data.maxUploadMB;
      loadList();
      loadSettings();
    }).catch(function () {});
  }

  $('logoutBtn').addEventListener('click', function () {
    api('/api/logout', { method: 'POST' }).catch(function () {}).then(function () { location.replace('/login'); });
  });

  /* ------------------------------ 标签切换 ------------------------------ */

  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
    tab.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      var view = tab.getAttribute('data-view');
      $('view-videos').className = view === 'videos' ? '' : 'none';
      $('view-settings').className = view === 'settings' ? '' : 'none';
      if (view === 'settings') loadSettings();
    });
  });

  /* ------------------------------ 上传 ------------------------------ */

  var dz = $('dropZone');
  dz.addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) { pickFile(e.target.files[0]); });
  dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', function () { dz.classList.remove('drag'); });
  dz.addEventListener('drop', function (e) {
    e.preventDefault();
    dz.classList.remove('drag');
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) pickFile(f);
  });

  function pickFile(f) {
    if (!f) return;
    selectedFile = f;
    $('fileMeta').textContent = f.name + ' · ' + humanSize(f.size) + ' · ' + (f.type || '未知类型');
    $('uploadBtn').disabled = false;
    if (!$('titleInput').value) $('titleInput').value = f.name.replace(/\.[^.]+$/, '');
  }

  $('uploadBtn').addEventListener('click', function () {
    if (!selectedFile) return;
    var fd = new FormData();
    fd.append('file', selectedFile);
    fd.append('title', $('titleInput').value || '');
    fd.append('password', $('videoPwdInput').value || '');

    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

    var bar = $('bar');
    var fill = bar.querySelector('i');
    bar.style.display = 'block';
    fill.style.width = '0%';
    $('uploadBtn').disabled = true;
    $('uplHint').textContent = '正在上传…';

    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) fill.style.width = (e.loaded / e.total * 100).toFixed(1) + '%';
    };
    xhr.onload = function () {
      $('uploadBtn').disabled = false;
      var data = null;
      try { data = JSON.parse(xhr.responseText); } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && data && data.ok) {
        fill.style.width = '100%';
        toast('上传成功，已生成二维码');
        selectedFile = null;
        $('fileMeta').textContent = '';
        $('titleInput').value = '';
        $('videoPwdInput').value = '';
        $('uplHint').textContent = '上传完成会自动生成播放页链接和二维码';
        setTimeout(function () { bar.style.display = 'none'; fill.style.width = '0'; }, 700);
        loadList();
      } else {
        fill.style.width = '0%';
        $('uplHint').textContent = (data && data.error) || ('上传失败 HTTP ' + xhr.status);
        toast((data && data.error) || ('上传失败 HTTP ' + xhr.status));
      }
    };
    xhr.onerror = function () {
      $('uploadBtn').disabled = false;
      toast('网络错误，上传失败');
    };
    xhr.send(fd);
  });

  /* ------------------------------ 视频列表 ------------------------------ */

  function statusTag(v) {
    if (v.status === 'processing') return '<span class="tag loading">转码中</span>';
    if (v.status === 'ready') return '<span class="tag ok">可播放</span>';
    if (v.status === 'unknown') return '<span class="tag unknown">状态未知</span>';
    return '';
  }

  function loadList(silent) {
    var box = $('cards');
    box.innerHTML = '';
    api('/api/videos').then(function (data) {
      var videos = data.videos || [];
      $('count').textContent = videos.length;
      $('empty').style.display = videos.length ? 'none' : 'block';

      videos.forEach(function (v) {
        var card = document.createElement('div');
        card.className = 'card';
        var driverTag = v.driver && v.driver !== 'local' ? '<span class="tag">' + esc(v.driver) + '</span>' : '';
        var pwdTag = v.protected ? '<span class="tag warn">有密码</span>' : '';
        card.innerHTML =
          '<div class="qr"><img loading="lazy" src="' + v.qrUrl + '" alt="二维码" /></div>' +
          '<div class="info">' +
            '<div class="title" title="' + esc(v.title) + '">' + esc(v.title) + driverTag + pwdTag + statusTag(v) + '</div>' +
            '<div class="sub">' + humanSize(v.size) + ' · ' + fmtDate(v.createdAt) + ' · 观看 ' + v.views + '</div>' +
            '<div class="link">' + esc(v.shareUrl) + '</div>' +
            '<div class="acts">' +
              '<button class="btn small" data-act="copy">复制链接</button>' +
              '<button class="btn small" data-act="open">打开</button>' +
              '<button class="btn small" data-act="qr">大图</button>' +
              '<button class="btn small danger" data-act="del">删除</button>' +
            '</div>' +
          '</div>';

        card.querySelector('.qr').addEventListener('click', function () { openQr(v); });
        card.querySelector('[data-act=copy]').addEventListener('click', function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(v.shareUrl).then(function () { toast('链接已复制'); }, function () { toast('复制失败，请手动选中'); });
          } else {
            toast('当前浏览器不支持自动复制');
          }
        });
        card.querySelector('[data-act=open]').addEventListener('click', function () { window.open(v.shareUrl, '_blank'); });
        card.querySelector('[data-act=qr]').addEventListener('click', function () { openQr(v); });
        card.querySelector('[data-act=del]').addEventListener('click', function () {
          if (!confirm('删除「' + v.title + '」？文件和链接都会失效。')) return;
          api('/api/videos/' + v.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            loadList();
          }).catch(function (e) { toast(e.message); });
        });
        box.appendChild(card);
      });
    }).catch(function (e) { if (!silent && e.message !== '未登录') toast(e.message); });
  }

  function openQr(v) {
    $('qrBig').src = v.qrUrl;
    $('qrLink').textContent = v.shareUrl;
    $('qrModal').classList.add('show');
  }
  $('closeQr').addEventListener('click', function () { $('qrModal').classList.remove('show'); });
  $('qrModal').addEventListener('click', function (e) { if (e.target === $('qrModal')) $('qrModal').classList.remove('show'); });

  /* ------------------------------ 设置页 ------------------------------ */

  /* 每个驱动的表单字段定义（secret 字段留空表示不修改） */
  var FIELDS = {
    local: [],
    oss: [
      { k: 'region', label: 'Region', ph: 'oss-cn-hangzhou' },
      { k: 'bucket', label: 'Bucket', ph: 'my-bucket' },
      { k: 'accessKeyId', label: 'AccessKey ID', secret: true },
      { k: 'accessKeySecret', label: 'AccessKey Secret', secret: true },
      { k: 'cdnBase', label: '自定义加速域名（可选）', ph: 'https://video-oss.example.com' }
    ],
    cos: [
      { k: 'region', label: 'Region', ph: 'ap-guangzhou' },
      { k: 'bucket', label: 'Bucket', ph: 'video-1250000000' },
      { k: 'secretId', label: 'SecretId', secret: true },
      { k: 'secretKey', label: 'SecretKey', secret: true },
      { k: 'cdnBase', label: '自定义加速域名（可选）', ph: 'https://video-cos.example.com' }
    ],
    s3: [
      { k: 'endpoint', label: 'Endpoint（AWS 可留空）', ph: 'https://minio.example.com:9000' },
      { k: 'region', label: 'Region', ph: 'us-east-1' },
      { k: 'bucket', label: 'Bucket', ph: 'video' },
      { k: 'accessKeyId', label: 'Access Key ID', secret: true },
      { k: 'secretAccessKey', label: 'Secret Access Key', secret: true },
      { k: 'cdnBase', label: '自定义域名（可选）', ph: 'https://cdn.example.com' }
    ],
    'vod-aliyun': [
      { k: 'region', label: '接入地域', ph: 'cn-shanghai' },
      { k: 'templateGroupId', label: '转码模板组 ID（可选）', ph: '不填用默认模板组' },
      { k: 'accessKeyId', label: 'AccessKey ID', secret: true },
      { k: 'accessKeySecret', label: 'AccessKey Secret', secret: true }
    ],
    'vod-tencent': [
      { k: 'subAppId', label: '子应用 ID（SubAppId）', ph: '2023 年后开通必须填' },
      { k: 'region', label: 'Region', ph: 'ap-guangzhou' },
      { k: 'secretId', label: 'SecretId', secret: true },
      { k: 'secretKey', label: 'SecretKey', secret: true },
      { k: 'procedure', label: '任务流模板名（可选）', ph: '填了才会转码出 HLS' },
      { k: 'cdnBase', label: '自定义加速域名（可选）', ph: 'https://vp.example.com' }
    ]
  };

  var VOD_NOTICE = {
    'vod-aliyun': '阿里云点播：上传会先申请上传地址和凭证，再直传点播存储桶；转码由点播的模板组完成。上传完到能播放之间有几十秒到几分钟的转码时间，播放页会自动重试。会产生转码费和存储/CDN 流量费，先传个小文件验证。',
    'vod-tencent': '腾讯云点播：走 ApplyUpload → 直传 → CommitUpload 三步；如果想拿到 HLS 自适应输出，需要在控制台建好任务流模板并把模板名填到「任务流模板名」，不填只保存原片。会产生转码和流量费用。'
  };

  function loadSettings() {
    api('/api/settings').then(function (data) {
      currentSettings = data.settings;
      renderSettings();
    }).catch(function (e) { if (e.message !== '未登录') toast(e.message); });
  }

  function renderSettings() {
    var st = currentSettings;
    $('driverSelect').value = st.storage.driver;
    $('prefixInput').value = st.storage.prefix || '';
    $('loginMaxFail').value = st.security.loginMaxFail;
    $('loginLockMinutes').value = st.security.loginLockMinutes;
    $('sessionHours').value = st.security.sessionHours;
    if ($('appSiteTitle')) $('appSiteTitle').value = (st.app && st.app.siteTitle) || '';
    refreshFavicon();
    renderDriverFields();
  }

  function renderDriverFields() {
    var driver = $('driverSelect').value;
    var box = $('driverFields');
    box.innerHTML = '';
    var defs = FIELDS[driver] || [];
    var cfg = (currentSettings && currentSettings.storage[driver]) || {};

    var notice = VOD_NOTICE[driver];
    $('vodNotice').className = notice ? 'notice' : 'notice none';
    $('vodNotice').textContent = notice || '';

    if (!defs.length) {
      if (driver === 'local') {
        var p = document.createElement('div');
        p.className = 'kicker';
        p.textContent = '文件会存在容器的 /data/storage 下，也就是宿主机 ./data/storage，不需要额外配置。';
        box.appendChild(p);
      }
      return;
    }

    var grid = document.createElement('div');
    grid.className = 'grid';
    defs.forEach(function (def) {
      var wrap = document.createElement('div');
      wrap.className = 'field';
      var label = document.createElement('label');
      label.textContent = def.label;
      var input = document.createElement('input');
      input.type = def.secret ? 'password' : 'text';
      input.setAttribute('data-key', def.k);
      input.setAttribute('data-secret', def.secret ? '1' : '0');

      if (def.secret) {
        var has = cfg['has_' + def.k];
        input.placeholder = has ? '已配置，留空则不修改' : '未配置';
        input.value = '';
      } else {
        input.value = cfg[def.k] == null ? '' : cfg[def.k];
        if (def.ph) input.placeholder = def.ph;
      }
      wrap.appendChild(label);
      wrap.appendChild(input);
      if (def.secret && cfg['has_' + def.k]) {
        var hint = document.createElement('span');
        hint.className = 'hint';
        hint.textContent = '服务器上已有值，不会回显';
        wrap.appendChild(hint);
      }
      grid.appendChild(wrap);
    });
    box.appendChild(grid);
  }

  $('driverSelect').addEventListener('change', function () {
    setMsg('');
    renderDriverFields();
  });

  /* 收集当前表单（密钥留空则不带） */
  function collectDriverForm() {
    var driver = $('driverSelect').value;
    var out = {};
    Array.prototype.forEach.call($('driverFields').querySelectorAll('input'), function (input) {
      var k = input.getAttribute('data-key');
      var isSecret = input.getAttribute('data-secret') === '1';
      var v = input.value.trim();
      if (isSecret && v === '') return;
      out[k] = v;
    });
    return { driver: driver, config: out };
  }

  function setMsg(text, ok) {
    $('settingsMsg').textContent = text || '';
    $('settingsMsg').style.color = ok ? '#4cc38a' : '#e5686f';
  }

  function setAppMsg(text, ok) {
    var el = $('appMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.color = ok ? '#4cc38a' : '#e5686f';
  }

  $('testBtn').addEventListener('click', function () {
    var form = collectDriverForm();
    $('testBtn').disabled = true;
    setMsg('测试中…', true);
    api('/api/settings/test', { method: 'POST', body: { driver: form.driver, config: form.config } })
      .then(function (data) {
        setMsg(data.message || '连接正常', true);
        toast('连接正常');
      })
      .catch(function (e) { setMsg(e.message, false); toast(e.message); })
      .then(function () { $('testBtn').disabled = false; });
  });

  $('saveBtn').addEventListener('click', function () {
    var form = collectDriverForm();
    var patch = { storage: {} };
    patch.storage.driver = form.driver;
    patch.storage.prefix = $('prefixInput').value.trim();
    var fields = {};
    Object.keys(form.config).forEach(function (k) { fields[k] = form.config[k]; });
    patch.storage[form.driver] = fields;

    $('saveBtn').disabled = true;
    api('/api/settings', { method: 'PUT', body: patch })
      .then(function (data) {
        currentSettings = data.settings;
        renderSettings();
        $('driverChip').textContent = 'storage: ' + data.settings.storage.driver;
        setMsg('已保存，立即生效', true);
        toast('设置已保存');
      })
      .catch(function (e) { setMsg(e.message, false); })
      .then(function () { $('saveBtn').disabled = false; });
  });

  $('saveSecBtn').addEventListener('click', function () {
    var patch = {
      security: {
        loginMaxFail: Number($('loginMaxFail').value),
        loginLockMinutes: Number($('loginLockMinutes').value),
        sessionHours: Number($('sessionHours').value)
      }
    };
    api('/api/settings', { method: 'PUT', body: patch })
      .then(function (data) {
        currentSettings = data.settings;
        renderSettings();
        toast('安全设置已保存');
      })
      .catch(function (e) { toast(e.message); });
  });

  /* ------------------------------ 外观设置 ------------------------------ */

  $('saveAppBtn').addEventListener('click', function () {
    var patch = { app: { siteTitle: $('appSiteTitle').value.trim() } };
    $('saveAppBtn').disabled = true;
    api('/api/settings', { method: 'PUT', body: patch })
      .then(function (data) {
        currentSettings = data.settings;
        renderSettings();
        applyBrand(data.settings.app.siteTitle || (me && me.siteTitle));
        setAppMsg('已保存，立即生效', true);
        toast('外观已保存');
      })
      .catch(function (e) { setAppMsg(e.message, false); })
      .then(function () { $('saveAppBtn').disabled = false; });
  });

  $('faviconUploadBtn').addEventListener('click', function () { $('faviconInput').click(); });

  $('faviconInput').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
    var fd = new FormData();
    fd.append('file', file);
    fetch('/api/settings/favicon', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: fd,
    })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (d) {
          if (!res.ok) throw new Error((d && d.error) || ('HTTP ' + res.status));
          return d;
        });
      })
      .then(function () {
        loadSettings();
        refreshFavicon();
        toast('图标已更新');
      })
      .catch(function (e) { toast(e.message); });
    this.value = '';
  });

  $('faviconResetBtn').addEventListener('click', function () {
    api('/api/settings/favicon', { method: 'DELETE' })
      .then(function () {
        loadSettings();
        refreshFavicon();
        toast('已恢复默认图标');
      })
      .catch(function (e) { toast(e.message); });
  });

  /* 后台列表每 10 秒静默刷新一次，用于展示云端转码状态；切到设置页或页面隐藏时不请求 */
  setInterval(function () {
    if (document.hidden) return;
    if ($('view-videos').classList.contains('none')) return;
    loadList(true);
  }, 10_000);

  document.addEventListener('DOMContentLoaded', boot);
})();
