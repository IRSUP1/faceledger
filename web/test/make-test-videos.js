#!/usr/bin/env node
// Makes the test camera videos used by the end-to-end tests from the face-api
// library's own demo photo (nothing is downloaded):
//   node test/make-test-videos.js <out-dir>
// -> face_a.mp4 / face_b.mp4 (two different people, slight movement) and face_a.y4m (fake webcam)
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const out = path.resolve(process.argv[2] || path.join(__dirname, 'videos'));
fs.mkdirSync(out, { recursive: true });
const ffmpeg = require(require.resolve('ffmpeg-static', { paths: [path.join(__dirname, '..', '..', 'desktop'), path.join(__dirname, '..', '..', 'bridge')] }));
const img = path.join(path.dirname(require.resolve('@vladmandic/face-api/package.json')), 'demo', 'sample6.jpg');
const run = (args) => execFileSync(ffmpeg, ['-y', '-loglevel', 'error', ...args]);
run(['-loop', '1', '-i', img, '-t', '12', '-r', '10', '-vf', "crop=600:600:'470+25*sin(t*1.3)':'110+15*cos(t)',scale=600:600,pad=1280:720:340:60:color=0x333333,format=yuv420p", path.join(out, 'face_a.mp4')]);
run(['-loop', '1', '-i', img, '-t', '12', '-r', '10', '-vf', "crop=600:600:'1290+20*sin(t)':130,scale=600:600,pad=1280:720:340:60:color=0x333333,format=yuv420p", path.join(out, 'face_b.mp4')]);
run(['-i', path.join(out, 'face_a.mp4'), '-t', '6', '-vf', 'scale=640:360', '-pix_fmt', 'yuv420p', path.join(out, 'face_a.y4m')]);
// a single-face still, used to test enrolling a customer from a photo file (a different face than face_a.mp4)
run(['-i', img, '-vf', 'crop=600:600:1250:120,scale=400:400', path.join(out, 'face_a.png')]);
console.log('test videos in', out);
