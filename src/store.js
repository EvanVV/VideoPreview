/**
 * 极简持久化：单个 JSON 文件 + 原子写入。
 * 这个量级（几十到几百条视频记录）完全够用，也方便你直接 cat 查看/备份。
 * 想换 SQLite 时只要替换本文件的 4 个导出函数即可。
 */
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const db = { videos: [] };

function load() {
  try {
    const raw = fs.readFileSync(config.dbFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.videos)) db.videos = parsed.videos;
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[store] 读取 db.json 失败，按空库启动:', e.message);
  }
}

function save() {
  const tmp = `${config.dbFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, config.dbFile);
}

function list() {
  return db.videos.slice().sort((a, b) => b.createdAt - a.createdAt);
}

function get(id) {
  return db.videos.find((v) => v.id === id) || null;
}

function insert(record) {
  db.videos.unshift(record);
  save();
  return record;
}

function remove(id) {
  const idx = db.videos.findIndex((v) => v.id === id);
  if (idx < 0) return null;
  const [rec] = db.videos.splice(idx, 1);
  save();
  return rec;
}

function touch(id) {
  const rec = get(id);
  if (!rec) return null;
  rec.views = (rec.views || 0) + 1;
  rec.lastViewAt = Date.now();
  save();
  return rec;
}

module.exports = { load, list, get, insert, remove, touch, dbFile: path.resolve(config.dbFile) };
