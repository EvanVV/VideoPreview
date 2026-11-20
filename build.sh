#!/usr/bin/env bash
# 构建镜像，可选导出 tar 方便拷到内网/离线服务器
set -euo pipefail
cd "$(dirname "$0")"

IMAGE="${IMAGE:-video-qr-share:2.0.3}"

echo "==> 构建镜像 $IMAGE"
docker build -t "$IMAGE" .

echo "==> 完成，本地镜像列表："
docker images "$IMAGE"

if [ "${EXPORT:-0}" = "1" ]; then
  OUT="${OUT:-video-qr-share-2.0.3.tar}"
  echo "==> 导出到 $OUT（离线部署时 scp 上去 docker load -i $OUT）"
  docker save -o "$OUT" "$IMAGE"
  ls -lh "$OUT"
fi
