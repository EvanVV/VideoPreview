const config = require('../config');

/**
 * 薄封装 wx.request：统一拼 BASE_URL、JSON 收发、错误结构。
 * 抛出的 Error 上带 status / processing，便于页面区分“转码中”和“真失败”。
 */
function request(path, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.BASE_URL.replace(/\/+$/, '') + path,
      method: options.method || 'GET',
      data: options.data || {},
      header: {
        'Content-Type': 'application/json',
        // 后端 CSRF 防护要求 POST 必须带这个自定义头（浏览器 AJAX 自带，小程序要手动补）
        'X-Requested-With': 'XMLHttpRequest'
      },
      success(res) {
        const body = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300 && body && body.ok) {
          return resolve(body);
        }
        const err = new Error((body && body.error) || ('HTTP ' + res.statusCode));
        err.status = res.statusCode;
        err.processing = !!(body && body.processing);
        reject(err);
      },
      fail() {
        reject(new Error('网络连接失败：检查 BASE_URL 与小程序合法域名配置'));
      }
    });
  });
}

module.exports = { request };
