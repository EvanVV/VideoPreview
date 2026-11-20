/**
 * 存储驱动管理器：根据后台设置实时构造驱动实例，设置一改马上生效（不需要重启容器）。
 * 每条视频记录里都会保存自己当初用的驱动名，所以切换驱动之后，老视频照样能播、能删。
 */
const settings = require('../settings');

const FACTORIES = {
  local: require('./local'),
  s3: require('./s3'),
  oss: require('./oss'),
  cos: require('./cos'),
  'vod-aliyun': require('./vod-aliyun'),
  'vod-tencent': require('./vod-tencent'),
};

const cache = new Map(); // name -> { rev, driver }

function get(name) {
  const st = settings.get();
  const driverName = name || st.storage.driver;
  const factory = FACTORIES[driverName];
  if (!factory) throw new Error(`未知的存储驱动：${driverName}`);

  const cached = cache.get(driverName);
  if (cached && cached.rev === settings.revision) return cached.driver;

  const cfg = { ...(st.storage[driverName] || {}), prefix: st.storage.prefix };
  const driver = factory(cfg);
  cache.set(driverName, { rev: settings.revision, driver });
  return driver;
}

/** 当前生效的驱动 */
function current() {
  return get(settings.get().storage.driver);
}

/** 记录里存了 driver 就用它，老记录（没有该字段）按 local 处理 */
function forRecord(rec) {
  return get(rec && rec.driver ? rec.driver : 'local');
}

module.exports = { get, current, forRecord, names: Object.keys(FACTORIES) };
