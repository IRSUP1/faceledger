#!/usr/bin/env bash
# Face models for the phone app's on-device face engine (OpenCV Zoo):
#   YuNet  face detection    MIT licence         https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
#   SFace  face recognition  Apache 2.0 licence  https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface
# Downloaded at build time and checked against fixed SHA-256 sums: a changed or tampered file stops the build.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)/android/app/src/main/assets/faces"
mkdir -p "$DIR"
BASE=https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models
fetch() { # file  url-path  sha256
  local f="$DIR/$1"
  if [ -f "$f" ] && echo "$3  $f" | sha256sum -c --quiet - 2>/dev/null; then return; fi
  for try in 1 2 3 4; do
    curl -fsSL -o "$f.part" "$BASE/$2" && break
    echo "download failed (try $try), retrying"; sleep $((try * 5))
  done
  echo "$3  $f.part" | sha256sum -c --quiet - || { echo "checksum mismatch for $1"; rm -f "$f.part"; exit 1; }
  mv "$f.part" "$f"
}
fetch yunet.onnx face_detection_yunet/face_detection_yunet_2023mar.onnx 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
fetch sface_int8.onnx face_recognition_sface/face_recognition_sface_2021dec_int8.onnx 2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a
cat > "$DIR/LICENSES.txt" <<'TXT'
yunet.onnx: YuNet face detector, OpenCV Zoo, MIT License (c) Shiqi Yu.
sface_int8.onnx: SFace face recognizer (MobileFaceNet, SFace loss), OpenCV Zoo, Apache License 2.0.
TXT
echo "face models ready in $DIR"
