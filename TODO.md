# 待办清单（2026-11-20 记录）

## 1. 微信小程序码（替代普通 URL 二维码）

- 目标：上传视频后生成微信小程序码，微信扫码直接拉起小程序进入播放页，而不是打开 H5 链接。
- 接口：微信 `getwxacodeunlimit`（服务端调用，AppSecret 不能暴露给前端）。
- 参数：
  - `scene`：存 `id=<视频ID>`，不超过 32 字符；
  - `page`：播放页路径，例如 `pages/play/play`（不带前导 `/`）；
  - `env_version`：`develop` / `trial` / `release`；未发布时 `check_path: false`。
- 后端要求：
  - 配置项：AppID、AppSecret、页面路径、环境版本；
  - `access_token` 缓存（有效期约 2 小时），不要每次生成都刷新；
  - 小程序码图片缓存到 `data/wxacode/<id>.png`，视频 ID 不变就不重复调微信；
  - 未配置 AppID/AppSecret 时，降级回现有普通 URL 二维码，保持兼容；
  - 后台可同时展示「小程序码」和「普通链接二维码」双码。
- 前置条件：用户提供 AppID、AppSecret，确认小程序播放页路径。

## 已完成

### 播放页手动清晰度切换

- H5 侧使用 hls.js 解析 master m3u8 的多码率档位，播放器右上角提供「自动 / 480P / 720P / 1080P」选择。
- 选择手动档位后通过 `hls.currentLevel` 锁定；切回「自动」时恢复 ABR 自适应。
- iOS/Safari 原生 HLS 不暴露码率档位，选择器自动隐藏；小程序 `video` 组件同样不支持手动切档。

### 后台转码状态轮询

- 后台视频列表每 10 秒静默刷新一次；页面隐藏或切到设置页时不请求。
- 后端列表返回 `status`：`processing`（转码中）、`ready`（可播放）、`unknown`（状态未知）。
- 腾讯云/阿里云 VOD 驱动提供 `status()` 查询；本地磁盘、OSS/COS/S3 默认视为 `ready`。
- 状态结果在后端缓存 10 秒，避免列表轮询频繁击打云厂商接口；播放地址取成功后会清除该条缓存。
