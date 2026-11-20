# 小程序播放端（wx-miniprogram）

对接内容仓库后端，只做基础播放：参数进入 → 取视频信息 → 密码门禁（如有）→ 拉取播放地址 → 播放 MP4 / HLS；转码中自动重试，首次播放上报观看数。

## 目录结构

```text
wx-miniprogram/
├── app.js / app.json / app.wxss
├── config.js              # 后端地址配置
├── project.config.json    # 开发者工具项目配置（AppID 在这里替换）
├── sitemap.json
├── utils/request.js        # wx.request 薄封装
└── pages/play/            # 唯一播放页
```

## 首次接入

1. **填后端地址**：编辑 `config.js`，把 `BASE_URL` 改成内容仓库的 HTTPS 域名（末尾不带斜杠），例如 `https://video.example.com`。
2. **填 AppID**：打开 `project.config.json`，把 `appid` 从 `touristappid` 换成小程序 AppID；也可以在开发者工具导入时选择。
3. **导入开发者工具**：导入本目录 `wx-miniprogram`。开发阶段可在「详情 → 本地设置」勾选不校验合法域名、TLS 版本和 HTTPS 证书，方便本地调试。
4. **真机 / 正式版域名白名单**（小程序后台「开发管理 → 开发设置 → 服务器域名」）：
   - `request` 合法域名：后端内容仓库域名；
   - `downloadFile` 合法域名：VOD / OSS / COS / CDN 播放地址所在域名。

## 进入方式

- 页面参数：`pages/play/play?id=<视频ID>`
- 小程序码 `scene`：`id=<视频ID>`（scene 长度上限 32 字符，当前视频 ID 为 10 位）。

后端接口直接复用 H5：

- `GET /api/play/:id/meta`：标题、大小、是否加密、展示观看数；
- `POST /api/play/:id/unlock`：校验密码并返回播放地址；未加密视频传空密码；
- `POST /api/play/:id/seen`：首次播放上报。

> 调试提示：开发者工具「自定义编译模式」的启动参数直接填 `id=<视频ID>`，不要写成 `scene=id=...`；嵌套等号会把 ID 截断，导致请求落到 `/api/play/id/meta` 而 404。真实小程序码扫码走 `scene`，代码已兼容。
>
> POST 请求已在 `utils/request.js` 自动带上后端 CSRF 要求的 `X-Requested-With: XMLHttpRequest` 头。

## 现状与限制

- 已实现：基础播放、密码门禁、转码中自动重试、观看数上报、错误 / 重试页。
- H5 播放页支持手动清晰度选择；微信小程序原生 `video` 组件不暴露 HLS 码率档位，因此小程序端只按带宽自适应播放，不提供手动切档。
- 待后续：后端生成微信小程序码（需要 AppID + AppSecret，并确认播放页路径）。

## 备注

- 微信小程序原生 `video` 组件支持 HLS（m3u8）；如果后端返回自适应 master m3u8，可直接播放，档位由播放器按带宽自动切换。
- 视频编码建议 H.264；部分 AV1 / HEVC 编码在微信内可能无法解码，以真机表现为准。
