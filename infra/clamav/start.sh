#!/bin/sh
# ClamAV-ийн хэмжээний хязгаарыг файлын хязгаартай (MAX_UPLOAD_BYTES) тааруулаад
# албан ёсны entrypoint-ийг (/init) ажиллуулна.
set -eu

: "${MAX_UPLOAD_BYTES:?MAX_UPLOAD_BYTES is required}"
conf=/etc/clamav/clamd.conf

# Задласан архивын нийт хэмжээ файлаас том байж болох тул 4 дахин их зай өгнө.
# ClamAV-ийн дээд хязгаар нь 4 ГБ-аас бага.
max_scan=$((MAX_UPLOAD_BYTES * 4))
if [ "$max_scan" -gt 4000000000 ]; then max_scan=4000000000; fi

for option in StreamMaxLength MaxFileSize MaxScanSize AlertExceedsMax AlertEncrypted; do
  sed -i "/^#*[[:space:]]*${option}[[:space:]]/d" "$conf"
done

cat >> "$conf" <<CONF
# Тохиргоо infra/clamav/start.sh-ээс
StreamMaxLength ${MAX_UPLOAD_BYTES}
MaxFileSize ${MAX_UPLOAD_BYTES}
MaxScanSize ${max_scan}
# Хязгаараас хэтэрсэн файлыг чимээгүй өнгөрөөхгүй, "Heuristics.Limits.Exceeded" гэж мэдэгдэнэ.
# Worker үүнийг вирус биш, scan_failed гэж тооцно (4-р алхам).
AlertExceedsMax yes
# Нууц үгтэй архивын доторхыг шалгах боломжгүй: "Heuristics.Encrypted.*" гэж мэдэгдүүлнэ.
# Worker үүнийг invalid_file (татгалзсан) гэж тооцно (4-р алхам, V7).
AlertEncrypted yes
CONF

exec /init "$@"
