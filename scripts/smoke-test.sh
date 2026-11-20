#!/usr/bin/env bash
# 冒烟测试 v2：登录 → 上传 → 取播放地址 → Range → 二维码 → 删除，外加安全与设置项
# 用法：BASE=http://127.0.0.1:8080 ADMIN_PASSWORD=xxx ./scripts/smoke-test.sh
set -uo pipefail
cd "$(dirname "$0")/.."

BASE="${BASE:-http://127.0.0.1:8080}"
PASS="${ADMIN_PASSWORD:-}"
COOKIE="$(mktemp)"
TMP_VIDEO="$(mktemp -u).mp4"
FAKE="$(mktemp -u).mp4"
FAILED=0

# 所有写操作都要带 CSRF 标记头
XH=(-H 'X-Requested-With: XMLHttpRequest')

pass() { echo "  ✅ $1"; }
fail() { echo "  ❌ $1"; FAILED=$((FAILED + 1)); }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);const v=$1;console.log(v===undefined?'':v)}catch(e){console.log('')}})"; }

echo "==> 目标：$BASE"

echo "==> 准备测试视频"
if [ -x "$(command -v ffmpeg)" ]; then
  ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=duration=6:size=640x360:rate=25 \
    -f lavfi -i sine=frequency=440:duration=6 -c:v libx264 -pix_fmt yuv420p -preset veryfast \
    -c:a aac -b:a 96k -shortest -y "$TMP_VIDEO"
  pass "ffmpeg 生成 6 秒测试视频"
else
  echo "  ! 没找到 ffmpeg，请手动把任意 mp4 路径写进 TEST_VIDEO 环境变量"
  TMP_VIDEO="${TEST_VIDEO:-}"
  [ -f "$TMP_VIDEO" ] && pass "使用已有文件 $TMP_VIDEO" || { fail "缺少测试视频"; exit 1; }
fi

echo "==> 1. 健康检查"
curl -sf "$BASE/healthz" > /dev/null && pass "GET /healthz" || fail "GET /healthz"

echo "==> 2. 未登录拦截"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/videos")
[ "$code" = "401" ] && pass "未登录访问列表被拦（401）" || echo "  · 未登录返回 $code（没设管理密码时 200 属正常）"

echo "==> 3. 登录页"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/login")
[ "$code" = "200" ] && pass "GET /login 返回登录页" || fail "登录页异常（$code）"

echo "==> 4. 重复密码把登录页留下，访问后台根路径应跳登录（302/200 视登录态）"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
case "$code" in 302|200) pass "GET / 返回 $code" ;; *) fail "根路径异常（$code）" ;; esac

echo "==> 5. CSRF：缺少 X-Requested-With 的写请求被拒"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/login" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PASS\"}")
[ "$code" = "403" ] && pass "无 CSRF 标记头被拦（403）" || fail "CSRF 校验未生效（$code）"

echo "==> 6. 登录"
code=$(curl -s -o /dev/null -w '%{http_code}' -c "$COOKIE" -X POST "$BASE/api/login" \
  -H 'Content-Type: application/json' "${XH[@]}" -d "{\"password\":\"$PASS\"}")
[ "$code" = "200" ] && pass "POST /api/login" || fail "登录失败（$code），检查 ADMIN_PASSWORD"

echo "==> 7. 错误密码被拒"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/login" -H 'Content-Type: application/json' \
  "${XH[@]}" -d '{"password":"definitely-wrong-password"}')
[ "$code" = "401" ] || [ "$code" = "429" ] && pass "错误密码被拒（$code）" || fail "错误密码居然过了（$code）"

echo "==> 8. 上传"
RESP=$(curl -s -b "$COOKIE" "${XH[@]}" -F "file=@$TMP_VIDEO" -F "title=冒烟测试视频" "$BASE/api/upload")
VID=$(echo "$RESP" | json "o.video.id")
[ -n "$VID" ] && pass "上传成功 id=$VID" || fail "上传失败：$RESP"

echo "==> 9. 伪装成 .mp4 的非视频文件被拒（防当网盘用）"
head -c 4096 /dev/urandom > "$FAKE"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE" "${XH[@]}" -F "file=@$FAKE;type=video/mp4" "$BASE/api/upload")
[ "$code" = "400" ] && pass "文件头嗅探拦下伪视频（400）" || fail "伪视频没拦住（$code）"

echo "==> 10. 列表"
COUNT=$(curl -s -b "$COOKIE" "$BASE/api/videos" | json "o.videos.length")
[ "${COUNT:-0}" -ge 1 ] && pass "列表返回 $COUNT 条" || fail "列表为空"

echo "==> 11. 手机端 meta"
curl -s "$BASE/api/play/$VID/meta" | json "o.title" | grep -q "冒烟" && pass "GET /api/play/:id/meta" || fail "meta 接口异常"

echo "==> 12. 取播放地址"
URL=$(curl -s -X POST "$BASE/api/play/$VID/unlock" -H 'Content-Type: application/json' "${XH[@]}" -d '{}' | json "o.url")
[ -n "$URL" ] && pass "拿到播放地址" || fail "unlock 失败"

echo "==> 13. Range 请求（关键：手机端拖进度条）"
CODE=$(curl -s -o /tmp/_smoke_range.bin -w '%{http_code}' -H 'Range: bytes=0-999' "$URL")
if [ "$CODE" = "206" ]; then
  SIZE=$(stat -c%s /tmp/_smoke_range.bin 2>/dev/null || stat -f%z /tmp/_smoke_range.bin)
  [ "$SIZE" = "1000" ] && pass "206 分片正确（1000 字节）" || fail "206 但长度是 $SIZE"
elif [ "$CODE" = "302" ] || [ "$CODE" = "200" ]; then
  pass "对象存储直链（由存储/CDN 侧处理 Range）"
else
  fail "Range 返回 $CODE"
fi

echo "==> 14. 伪票据拦截"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/stream/$VID?t=1.bad")
[ "$CODE" = "403" ] || [ "$CODE" = "302" ] && pass "伪造票据被拒（$CODE）" || fail "票据校验异常（$CODE）"

echo "==> 15. 二维码"
CODE=$(curl -s -o /tmp/_smoke_qr.png -w '%{http_code}' "$BASE/api/qr/$VID.png")
if [ "$CODE" = "200" ] && file /tmp/_smoke_qr.png | grep -qi png; then
  pass "二维码 PNG 正常"
else
  fail "二维码异常（$CODE）"
fi

echo "==> 16. 播放页"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/v/$VID")
[ "$CODE" = "200" ] && pass "GET /v/:id 返回 200" || fail "播放页 $CODE"

echo "==> 17. 设置接口（读/写/校验）"
SET=$(curl -s -b "$COOKIE" "$BASE/api/settings")
echo "$SET" | grep -q '"driver"' && pass "GET /api/settings 正常" || fail "设置读取异常"
echo "$SET" | grep -qi 'secret' && echo "  ! 注意：设置响应里出现了含 secret 字样的字段，确认是 has_ 打码形式"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE" -X PUT "$BASE/api/settings" \
  -H 'Content-Type: application/json' "${XH[@]}" -d '{"storage":{"prefix":"!!bad prefix!!"}}')
[ "$code" = "400" ] && pass "非法前缀被校验拦下（400）" || fail "非法配置没拦住（$code）"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE" -X POST "$BASE/api/settings/test" \
  -H 'Content-Type: application/json' "${XH[@]}" -d '{"driver":"local"}')
[ "$code" = "200" ] && pass "本地磁盘连接测试通过" || fail "本地磁盘测试失败（$code）"

echo "==> 18. 删除"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE" -X DELETE "${XH[@]}" "$BASE/api/videos/$VID")
[ "$CODE" = "200" ] && pass "删除成功" || fail "删除失败（$CODE）"

rm -f "$COOKIE" "$TMP_VIDEO" "$FAKE" /tmp/_smoke_range.bin /tmp/_smoke_qr.png

echo
if [ "$FAILED" -eq 0 ]; then
  echo "全部通过 ✅"
else
  echo "有 $FAILED 项失败 ❌"
  exit 1
fi
