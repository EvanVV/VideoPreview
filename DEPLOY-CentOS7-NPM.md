# 部署指南：CentOS 7 + Docker 23 + NPM（Nginx Proxy Manager）反代

这套配置对应你的实际环境：x86 腾讯云轻量、CentOS 7、Docker 23.0.1、Compose 2.16.0，
宿主机 80/443 已被 NPM 占用，所有服务在同一个 bridge 网络里，**业务容器不映射宿主机端口**。

> 这是已经跑通过的 Node.js 完整版（登录页、后台配置、上传、二维码、播放、Range、VOD/对象存储驱动都在），
> 不是之前聊天里那套没写完的 Flask 骨架。

---

## 一、先确认两件事

```bash
# 1. Docker / Compose 版本（你已经是 23.0.1 / 2.16.0，确认即可）
docker -v
docker compose version

# 2. 找到 NPM 所在的 bridge 网络名
docker network ls
# NPM 容器实际接入的网络：把 npm 容器名替换进去
docker inspect $(docker ps -q --filter name=npm) --format \
  '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}'
```

记下这个网络名（通常是 `npm_default`、`nginx-proxy-manager_default` 之类），后面填进 `.env` 的 `DOCKER_BRIDGE`。

## 二、上传并解压源码包

把 `video-qr-share-2.0.3-src.tar.gz` 传到服务器，例如 `/opt/video-share`：

```bash
mkdir -p /opt/video-share && cd /opt/video-share
tar -xzf /root/video-qr-share-2.0.3-src.tar.gz --strip-components=1
# 目录里应该能看到：Dockerfile  docker-compose.yml  package.json  src/  public/  .env.example
ls -1
```

## 三、配置 `.env`

```bash
cp .env.example .env
vi .env
```

必须改这几项：

| 变量 | 填什么 |
| --- | --- |
| `DOCKER_BRIDGE` | 第一步查到的 NPM 网络名 |
| `PUBLIC_BASE_URL` | 你的域名，`https://video.你的域名.com`（末尾不要斜杠） |
| `ADMIN_PASSWORD` | 后台登录密码，别用默认值 |
| `STORAGE_DRIVER` | 先用 `local` 跑通；之后在后台「设置」页再切对象存储 / VOD |

其余项保持默认即可。`TRUST_PROXY=true` 已经是对的（在 NPM 后面）。

## 四、构建并启动

```bash
cd /opt/video-share
mkdir -p data          # 持久化目录；容器内以 root 运行，不需要再 chown
docker compose up -d --build
```

看日志确认起来：

```bash
docker compose logs -f --tail=100
# 看到 "▶ 视频二维码分发台 已启动  http://0.0.0.0:8080" 即可
```

本机健康检查（容器内部）：

```bash
docker exec video-qr-share wget -qO- http://127.0.0.1:8080/healthz
# 返回 {"ok":true,...} 就正常
```

确认容器已经接到 NPM 那个网络：

```bash
docker inspect video-qr-share --format \
  '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}'
# 列表里要包含你填的 DOCKER_BRIDGE 网络名
```

## 五、在 NPM 里加反代（Proxy Host）

NPM 界面 → **Proxy Hosts → Add Proxy Host**：

- **Domain Names**：`video.你的域名.com`
- **Scheme**：`http`
- **Forward Hostname / IP**：`video-qr-share`（写容器名，不要写 127.0.0.1）
- **Forward Port**：`8080`
- **Forward Hostname 后面**：`Cache Assets` 按需；`Block Common Exploits` 勾上
- **Websockets Support**：这个项目用不到，不用开
- **SSL**：在 SSL 标签里申请 / 绑定证书，`Force SSL` 勾上

保存后访问 `https://video.你的域名.com/login`，用 `.env` 里的 `ADMIN_PASSWORD` 登录。

## 六、首次使用

1. 登录后台 →「视频」上传一个小视频，确认列表出现卡片、二维码能扫出播放页
2. 「设置」页再选存储驱动（OSS / COS / S3 / 腾讯 VOD / 阿里云 VOD），填参数 →「测试连接」→ 保存
3. 先用本地磁盘跑通，再切对象存储或点播，出问题好定位

---

## 七、常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| `network xxx not found` | `.env` 里 `DOCKER_BRIDGE` 填错；用第一步命令重新查网络名 |
| 构建卡在拉基础镜像 / 超时 | CentOS7 默认 docker.io 慢，配国内镜像加速器（`/etc/docker/daemon.json` 的 `registry-mirrors`）后 `systemctl restart docker` 再 build |
| NPM 访问返回 502 | 容器没接到同一网络，或 Forward Port 写错；先 `docker exec video-qr-share wget -qO- http://127.0.0.1:8080/healthz` 确认容器内正常 |
| 输完密码又被弹回登录页（没报密码错） | 多半是 Cookie 没被浏览器保存。新版已按请求协议自动判断 Secure；若你跑的是旧包：先在浏览器 DevTools → Application → Cookies 看 `sid` 是否存在，再看 Network 里登录响应的 Set-Cookie 是否带 `Secure` 而你当前是 HTTP 访问；要么在 NPM 里绑好 SSL 走 HTTPS，要么重建到新版包 |
| 提示「密码不正确」 | 容器里实际生效的密码和你输入的不一致：`docker compose exec video-qr-share printenv ADMIN_PASSWORD` 核对；`.env` 改完要 `docker compose up -d` 重建容器才会加载新环境变量 |
| 大视频上传到一半失败 | NPM 代理默认请求体偏小；NPM 该 Proxy Host 的 Advanced 里加大 `client_max_body_size`，或先在后台把 `MAX_UPLOAD_MB` 调小分段验证 |
| 二维码 / 分享链接里是 `http://` 或 IP | `PUBLIC_BASE_URL` 没填成 `https://域名`；改完 `.env` 后 `docker compose restart` |
| 手机打开视频黑屏 | 优先 H.264 + AAC 编码；H.265 在微信里常被静音/黑屏，详见 README「手机端兼容坑」 |

## 八、运维命令

```bash
docker compose logs -f          # 看日志
docker compose restart          # 改完 .env 重启
docker compose up -d --build     # 代码更新后重建（./data 不丢）
docker compose down             # 停容器（数据在 ./data）
docker compose exec video-qr-share sh
```

备份只需要 `/opt/video-share/data` 整个目录。
