/**
 * 本地磁盘驱动：视频落在 /data/storage 下，由 Node 自己做 Range 流式输出。
 * 零外部依赖、装完即用；代价是占服务器磁盘 + 走服务器带宽。
 */
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

module.exports = function create(cfg) {
  const baseDir = config.storageDir;
  const prefix = cfg.prefix || 'videos';

  function resolveKey(key) {
    const full = path.resolve(baseDir, key);
    if (!full.startsWith(path.resolve(baseDir) + path.sep)) {
      throw new Error('非法的存储路径');
    }
    return full;
  }

  return {
    name: 'local',

    async put(filePath, key) {
      const dest = resolveKey(key);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      try {
        await fs.promises.rename(filePath, dest);
      } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        await fs.promises.copyFile(filePath, dest);
        await fs.promises.unlink(filePath).catch(() => {});
      }
      const stat = await fs.promises.stat(dest);
      return { key, ref: null, size: stat.size };
    },

    async remove(rec) {
      await fs.promises.unlink(resolveKey(rec.key)).catch(() => {});
    },

    /** 本地不需要外链，由 /stream/:id 负责验票据 + Range 输出 */
    async playUrl() {
      return null;
    },

    async test() {
      await fs.promises.mkdir(path.join(baseDir, prefix), { recursive: true });
      return { ok: true, message: `文件目录可用：${path.join(baseDir, prefix)}` };
    },

    localPath: resolveKey,
  };
};
