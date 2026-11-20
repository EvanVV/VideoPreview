# syntax=docker/dockerfile:1

# ---------- 依赖层 ----------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# 用 npm install 而不是 npm ci：可选依赖（aliyun-sdk-oss / cos-nodejs-sdk-v5 / aws-sdk）
# 在某些镜像源上拿不到时，install 会容忍跳过，而 ci 会直接失败。
RUN npm install --omit=dev --no-audit --no-fund

# ---------- 运行层 ----------
# 说明：为避免固定 uid/gid 与基础镜像内已存在的 1000 冲突（CentOS7 / Debian 上踩过），
# 这里不创建专用用户，容器内以 root 运行。服务只监听容器内部 8080，对外由 NPM 反代，
# 后台本身有登录鉴权；需要进一步降权可以后面再改。
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Asia/Shanghai

WORKDIR /app
RUN apk add --no-cache tini \
 && mkdir -p /data

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=8s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
