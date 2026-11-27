#!/usr/bin/env python3
"""Test stand-in for the phone app's face engine (FaceEngine.java): the same models (YuNet + SFace
int8 from OpenCV Zoo), the same steps and the same answer format, served on 127.0.0.1:47321 (the one
local address the offline page may call). Used by test/phone-engine.js.

    python3 test/face-server.py <models dir>
"""
import base64, json, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
import cv2, numpy as np

M = sys.argv[1]
det = cv2.FaceDetectorYN.create(M + '/yunet.onnx', '', (640, 360), 0.6, 0.3, 50)
rec = cv2.FaceRecognizerSF.create(M + '/sface_int8.onnx', '')
SCALE = 0.5 / 1.128

def code(bgr, row):
    v = rec.feature(rec.alignCrop(bgr, row)).flatten()
    return [round(float(x), 6) for x in v / np.linalg.norm(v) * SCALE]

def faces(jpeg, width, score, roi, features=True):
    t0 = time.perf_counter()
    bgr = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    H, W = bgr.shape[:2]
    ox = oy = 0
    area = bgr
    if roi:
        ox, oy = max(0, min(W - 2, int(roi['x']))), max(0, min(H - 2, int(roi['y'])))
        area = bgr[oy:oy + max(2, int(roi['h'])), ox:ox + max(2, int(roi['w']))]
    s = min(1.0, width / area.shape[1])
    small = cv2.resize(area, (round(area.shape[1] * s), round(area.shape[0] * s)), interpolation=cv2.INTER_AREA) if s < 1 else area
    t1 = time.perf_counter()
    det.setInputSize((small.shape[1], small.shape[0])); det.setScoreThreshold(score)
    _, f = det.detect(small)
    t2 = time.perf_counter()
    out = []
    for row in (f if f is not None else []):
        row = row.copy()
        for k in range(14): row[k] = row[k] / s + (ox if k % 2 == 0 else oy)
        o = {'x': float(row[0]), 'y': float(row[1]), 'w': float(row[2]), 'h': float(row[3]), 'score': float(row[14]), 'lm': [float(x) for x in row[4:14]]}
        if features: o['d'] = code(bgr, row)
        out.append(o)
    t3 = time.perf_counter()
    return {'width': W, 'height': H, 'faces': out, 'decodeMs': round((t1 - t0) * 1000), 'detectMs': round((t2 - t1) * 1000), 'featureMs': round((t3 - t2) * 1000)}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Access-Control-Allow-Headers', 'content-type')
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()
    def do_POST(self):
        o = json.loads(self.rfile.read(int(self.headers['content-length'])))
        if self.path == '/codes':
            bgr = cv2.imdecode(np.frombuffer(base64.b64decode(o['jpeg']), np.uint8), cv2.IMREAD_COLOR)
            t0 = time.perf_counter()
            rows = [np.array([f['x'], f['y'], f['w'], f['h']] + list(f['lm']) + [1.0], dtype=np.float32) for f in o['faces']]
            r = {'codes': [code(bgr, row) for row in rows], 'featureMs': round((time.perf_counter() - t0) * 1000)}
        else:
            r = faces(base64.b64decode(o['jpeg']), o.get('width', 640), o.get('score', 0.6), o.get('roi'), o.get('features', True) is not False)
        b = json.dumps(r).encode()
        self.send_response(200); self.cors(); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b)

print('face engine stand-in on 127.0.0.1:47321', flush=True)
HTTPServer(('127.0.0.1', 47321), H).serve_forever()
