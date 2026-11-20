const crypto = require('node:crypto');
const fs = require('node:fs');
const config = require('./config');

/** 持久化一个随机密钥（放在 data 目录，容器重建也不会失效） */
function loadSecret() {
  try {
    const s = fs.readFileSync(config.secretFile, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(config.secretFile, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');

/** 管理端登录票据 */
function issueSession(maxAgeMs = 12 * 3600 * 1000) {
  const exp = Date.now() + maxAgeMs;
  return `${exp}.${hmac(`sess|${exp}`)}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const want = hmac(`sess|${exp}`);
  return safeEqual(sig, want);
}

/** 播放票据：绑定视频 id + 过期时间 */
function issuePlayToken(id, ttlSeconds) {
  const exp = Date.now() + ttlSeconds * 1000;
  return `${exp}.${hmac(`play|${id}|${exp}`)}`;
}

function verifyPlayToken(id, token) {
  if (!token || !token.includes('.')) return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  return safeEqual(sig, hmac(`play|${id}|${exp}`));
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function checkPassword(input) {
  if (!config.adminPassword) return true; // 未配置密码 = 开发模式，任何人可进
  if (!input) return false;
  return safeEqual(input, config.adminPassword);
}

module.exports = { issueSession, verifySession, issuePlayToken, verifyPlayToken, checkPassword };
