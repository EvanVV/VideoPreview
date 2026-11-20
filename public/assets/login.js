/* 登录页逻辑 */
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function setMsg(text, ok) {
    var el = $('msg');
    el.textContent = text || '';
    el.className = 'msg' + (ok ? ' ok' : '');
  }

  function submit() {
    var pwd = $('pwd').value;
    if (!pwd) { setMsg('请输入密码'); return; }
    var btn = $('loginBtn');
    btn.disabled = true;
    setMsg('');

    fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ password: pwd })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) throw new Error((data && data.error) || ('登录失败 HTTP ' + res.status));
        location.replace('/');
      });
    }).catch(function (e) {
      btn.disabled = false;
      setMsg(e.message);
      $('pwd').select();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('loginBtn').addEventListener('click', submit);
    $('pwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    fetch('/api/me').then(function (r) { return r.json(); }).then(function (me) {
      var name = (me && me.siteTitle) || '李狗嫌的内容仓库';
      $('siteTitle').textContent = name;
      document.title = '登录 · ' + name;
      var link = document.querySelector("link[rel='icon']");
      if (link) link.href = '/favicon.ico?v=' + Date.now();
    }).catch(function () {});
  });
})();
