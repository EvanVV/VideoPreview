# video-qr-share

版本：`2.0.3`

一个轻量的视频扫码分享系统：后台上传视频后，自动生成指向自有域名的播放页和二维码；手机扫码后打开 H5 播放页，可按视频设置访问密码，支持 MP4/WebM 直链和 HLS 自适应码率。仓库同时包含微信小程序基础播放端源码。

## 功能概览

- 后台上传：标题、可选访问密码、上传进度条、格式与内容嗅探。
- 播放页：`/v/<视频ID>`，手机浏览器直接播放，不跳转对象存储原始地址。
- 二维码：每个视频生成 PNG 二维码，内容为自有域名播放页。
- 播放控制：H5 使用 hls.js；解析到多码率 master m3u8 时可在「自动 / 480P / 720P / 1080P」等档位间手动切换。
- 转码状态：后台列表轮询 VOD 状态，展示转码中、可播放或状态未知。
- 播放量：后台保存真实计数；播放页展示稳定的五位数展示计数。
- 存储后端：本地磁盘、S3 兼容对象存储、阿里云 OSS、腾讯云 COS、阿里云 VOD、腾讯云 VOD。
- 后台设置：存储连接测试、站点标题、favicon、登录安全参数；保存后即时生效。
- 访问控制：后台密码登录、登录失败锁定、单视频访问密码、签名播放票据。
- 小程序端：`wx-miniprogram/` 为微信基础播放端，复用后端播放接口。

> 说明：微信小程序原生 `video` 组件不暴露 HLS 码率档位，因此小程序端不能像 H5 那样手动切换清晰度；H5 才提供手动档位选择。

## 架构

```text
手机浏览器 / 微信小程序
        │
        ▼
https://your-domain/v/<id>          自建 H5 播放页
        │
        ├─ meta / unlock / seen     后端接口
        ├─ local 模式：/stream/<id>?t=<票据>，Node 输出 Range 流
        └─ 对象存储 / VOD：签名地址或 HLS 播放地址，流量走存储或 CDN
```

后台地址：`https://your-domain/`；未登录时跳转 `/login`。

## 环境要求

- Node.js `>=20`（本地开发）
- Docker 20.10+ 和 Docker Compose v2（容器部署）
- 反向代理：Nginx/Caddy/Nginx Proxy Manager 均可，生产环境建议 HTTPS

## 快速开始：Docker Compose

```bash
# 1. 解压源码包并进入目录
tar -xzf video-qr-share-2.0.3-src.tar.gz
cd video-qr-share

# 2. 复制配置模板
cp .env.example .env

# 3. 修改基础配置
#    PUBLIC_BASE_URL：站点对外 HTTPS 域名，末尾不带斜杠
#    ADMIN_PASSWORD：后台密码
#    DOCKER_BRIDGE：NPM / Nginx 所在 Docker bridge 网络名
vi .env

# 4. 准备数据目录（数据库、设置、favicon、本地视频都在 data/）
mkdir -p ./data

# 5. 构建并启动
docker compose up -d --build

# 6. 查看日志和健康状态
docker compose logs -f
curl http://127.0.0.1:8080/healthz
```

`docker-compose.yml` 默认不把容器端口映射到宿主机，而是接入 `.env` 中 `DOCKER_BRIDGE` 指定的外部网络，由 NPM/反向代理用容器名 `video-qr-share:8080` 转发。

如果直接用宿主机 Node 运行：

```bash
npm install
PORT=8080 ADMIN_PASSWORD=your-password PUBLIC_BASE_URL=https://video.example.com npm start
```

## 常用配置

配置项见 `.env.example`。后台「设置」页保存的存储参数会写入 `data/settings.json`，优先级高于对应环境变量。

| 配置 | 说明 |
| --- | --- |
| `PUBLIC_BASE_URL` | 生成播放链接和二维码时使用的对外地址，例如 `https://video.example.com`；留空则按请求 Host 推导。生产环境建议显式填写。 |
| `ADMIN_PASSWORD` | 后台登录密码。留空会关闭后台密码保护，只建议本机调试。 |
| `SITE_TITLE` | 站点标题兜底值；后台可修改。 |
| `MAX_UPLOAD_MB` | 单文件上传上限，单位 MB。 |
| `SHARE_TTL_HOURS` | 播放票据 / 签名地址有效期，单位小时。 |
| `TRUST_PROXY` | 反向代理后填 `true`，用于正确识别 HTTPS 与真实 IP。 |
| `DATA_DIR` | 运行数据目录；容器内固定为 `/data`。 |
| `STORAGE_DRIVER` | `local` / `s3` / `oss` / `cos` / `vod-aliyun` / `vod-tencent`。 |
| `STORAGE_PREFIX` | 存储对象内的目录前缀。 |

### 本地磁盘

`STORAGE_DRIVER=local`，无需额外云密钥。视频保存到 `data/storage/<prefix>/`，播放时由后端输出 HTTP Range 流。适合内网、小规模测试；对外分享大量视频时建议使用对象存储或 VOD。

### S3 兼容存储

适用于 AWS S3、MinIO、Cloudflare R2 等 S3 接口：

- `S3_ENDPOINT`
- `S3_REGION`
- `S3_BUCKET`
- `S3_ACCESS_KEY_ID`
- `S3_SECRET_ACCESS_KEY`
- `S3_FORCE_PATH_STYLE`

### 阿里云 OSS

- `OSS_REGION`
- `OSS_BUCKET`
- `OSS_ACCESS_KEY_ID`
- `OSS_ACCESS_KEY_SECRET`
- `OSS_CDN_BASE`：绑定的自定义加速域名，可留空。

### 腾讯云 COS

- `COS_REGION`
- `COS_BUCKET`
- `COS_SECRET_ID`
- `COS_SECRET_KEY`
- `COS_CDN_BASE`：绑定的自定义加速域名，可留空。

### 阿里云 VOD

- `VOD_ALIYUN_REGION`
- `VOD_ALIYUN_TEMPLATE_GROUP_ID`
- `VOD_ALIYUN_ACCESS_KEY_ID`
- `VOD_ALIYUN_ACCESS_KEY_SECRET`

### 腾讯云 VOD

- `VOD_TENCENT_SUB_APP_ID`
- `VOD_TENCENT_REGION`
- `VOD_TENCENT_SECRET_ID`
- `VOD_TENCENT_SECRET_KEY`
- `VOD_TENCENT_PROCEDURE`：任务流模板名；配置后才会走转码和 HLS。
- `VOD_TENCENT_CDN_BASE`：自定义点播加速域名，例如 `https://vp.example.com`；留空使用腾讯默认 VOD 域名。

## 日常使用流程

1. 打开后台，输入 `ADMIN_PASSWORD` 登录。
2. 在上传页选择视频，填写标题；需要门禁时填写访问密码。
3. 上传完成后，列表会显示视频 ID、大小、创建时间、转码状态和二维码入口。
4. 后台复制播放链接或下载二维码；扫码进入 `/v/<id>`。
5. 如果视频设置了密码，播放前需要输入密码；首次播放后上报一次观看记录。
6. 在「设置」页切换存储驱动、填写云厂商参数，并先点「测试连接」再保存。

## 反向代理注意事项

- 放开上传体积限制，避免大视频被 413 拦截。
- 关闭上传请求缓冲，或保证代理超时时间足够长。
- 透传 `Range` / `If-Range`，保证本地磁盘模式可以拖动进度条。
- HTTPS 证书应覆盖后端域名；VOD/CDN 域名按小程序和浏览器白名单分别配置。

Nginx 示例见 `deploy/nginx.conf`；CentOS 7 + Docker + NPM 部署步骤见 `DEPLOY-CentOS7-NPM.md`。

## 微信小程序端

源码位于 `wx-miniprogram/`。

1. 用微信开发者工具导入 `wx-miniprogram/` 目录。
2. 编辑 `config.js`，把 `BASE_URL` 改成后端 HTTPS 域名，末尾不带斜杠。
3. 在 `project.config.json` 中把 `appid` 替换为自己的小程序 AppID，或在开发者工具中选择。
4. 小程序后台配置合法域名：
   - `request` 域名：后端内容仓库域名；
   - `downloadFile` 域名：VOD / OSS / COS / CDN 播放地址域名。
5. 播放页路径：`pages/play/play?id=<视频ID>`。

小程序复用后端接口：

- `GET /api/play/:id/meta`：标题、大小、是否加密、展示播放量。
- `POST /api/play/:id/unlock`：校验密码并返回播放地址；未加密视频传空密码。
- `POST /api/play/:id/seen`：首次播放上报。

POST 请求已由 `wx-miniprogram/utils/request.js` 自动带上后端 CSRF 要求的 `X-Requested-With: XMLHttpRequest` 头。

## 主要接口

### 健康检查与页面

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/healthz` | 健康检查。 |
| GET | `/` | 后台首页；未登录跳转 `/login`。 |
| GET | `/login` | 登录页。 |
| GET | `/v/:id` | H5 播放页。 |
| GET | `/favicon.ico` `/favicon.svg` `/favicon.png` | favicon。 |

### 后台接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/login` | 后台登录。 |
| POST | `/api/logout` | 退出登录。 |
| GET | `/api/me` | 当前登录状态、站点标题、上传上限等。 |
| GET | `/api/settings` | 读取后台设置。 |
| PUT | `/api/settings` | 保存后台设置。 |
| POST | `/api/settings/favicon` | 上传自定义 favicon。 |
| DELETE | `/api/settings/favicon` | 删除自定义 favicon。 |
| POST | `/api/settings/test` | 测试当前或临时存储配置。 |
| GET | `/api/videos` | 后台视频列表，含转码状态。 |
| POST | `/api/upload` | 上传视频。 |
| DELETE | `/api/videos/:id` | 删除视频记录并尝试删除存储文件。 |
| GET | `/api/qr/:id.png` | 生成播放页二维码。 |

### 播放接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/play/:id/meta` | 播放页元信息。 |
| POST | `/api/play/:id/unlock` | 密码校验后返回播放地址和类型。 |
| POST | `/api/play/:id/seen` | 上报一次观看记录。 |
| GET | `/stream/:id?t=` | 本地磁盘模式签名流，支持 Range。 |

写接口要求携带 `X-Requested-With: XMLHttpRequest`；GET/HEAD/OPTIONS 放行。浏览器同源校验由后端 CSRF 中间件处理。

## 目录结构

```text
.
├── src/
│   ├── server.js              # Express 入口、页面路由、静态资源
│   ├── config.js               # 环境变量与基础配置
│   ├── store.js                # 本地 JSON 数据库
│   ├── settings.js             # 后台设置与存储配置
│   ├── auth.js                 # 会话与播放票据
│   ├── security.js             # CSRF、限流、登录锁定、内容嗅探
│   ├── routes/
│   │   ├── api.js              # 后台与播放接口
│   │   └── stream.js           # 本地磁盘 Range 流
│   └── storage/                # 各存储驱动
├── public/
│   ├── console.html            # 后台页面
│   ├── play.html               # H5 播放页
│   ├── login.html              # 登录页
│   └── assets/                 # 前端脚本与样式
├── wx-miniprogram/             # 微信小程序基础播放端
├── deploy/nginx.conf           # Nginx 反向代理示例
├── scripts/smoke-test.sh       # 本地冒烟测试
├── Dockerfile
├── docker-compose.yml
├── build.sh
├── .env.example
├── DEPLOY-CentOS7-NPM.md
└── TODO.md
```

## 测试

```bash
# 先启动本地服务，再运行冒烟测试
BASE=http://127.0.0.1:8080 ADMIN_PASSWORD=your-password ./scripts/smoke-test.sh
```

## 安全注意事项

- `.env`、`data/`、私钥、证书和日志不提交到仓库。
- 生产环境必须设置强 `ADMIN_PASSWORD`，并通过 HTTPS 暴露后台。
- 云厂商密钥只保存在服务端环境变量或后台 `data/settings.json` 中，不要写入小程序或前端脚本。
- 本地磁盘模式的播放票据有时效；不要把未授权的原始文件直接公开成永久链接。
- 后台 `ADMIN_PASSWORD` 留空时没有登录保护，仅限本机调试。

## 待办事项

见 `TODO.md`。当前未完成的主要项目是后端生成微信小程序码：需要配置小程序 AppID、AppSecret 和播放页路径；未配置时继续降级为普通 URL 二维码。

## 许可

本仓库为私有部署项目；未附加开源许可证前，默认保留全部权利。
