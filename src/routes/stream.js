/**
 * 本地存储驱动的视频输出：支持 HTTP Range（手机端拖进度条、断点续播都靠它）
 * 独立挂在根路径 /stream，播放页拿到的地址就是 http://域名/stream/<id>?t=<票据>
 */
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const store = require('../store');
const storage = require('../storage');
const auth = require('../auth');

const router = express.Router();

router.get('/stream/:id', async (req, res) => {
  const rec = store.get(req.params.id);
  if (!rec) return res.status(404).send('not found');
  if (!auth.verifyPlayToken(rec.id, req.query.t)) return res.status(403).send('link expired');
  if (rec.driver && rec.driver !== 'local') return res.status(404).send('not local file');

  const local = storage.get('local');
  let filePath;
  try {
    filePath = local.localPath(rec.key);
  } catch {
    return res.status(404).send('file missing');
  }
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return res.status(404).send('file missing');
  }

  const total = stat.size;
  const range = req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', rec.mime || 'video/mp4');
  res.setHeader('Cache-Control', 'private, max-age=0');

  if (!range) {
    res.setHeader('Content-Length', total);
    return fs.createReadStream(filePath).pipe(res);
  }

  const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
  if (!m) {
    res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    return null;
  }
  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start == null && end == null) {
    res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    return null;
  }
  if (start == null) {
    // bytes=-N ：最后 N 字节
    start = Math.max(0, total - end);
    end = total - 1;
  } else if (end == null || end >= total) {
    end = total - 1;
  }
  if (start > end || start >= total) {
    res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    return null;
  }

  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', end - start + 1);
  return fs.createReadStream(filePath, { start, end }).pipe(res);
});

module.exports = router;
