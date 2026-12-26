#!/usr/bin/env node
// Validates that web/slicer.wasm only uses baseline WebAssembly (MVP) features,
// so it runs in Chrome/WebView 67 and other old engines.
'use strict';
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var root = path.resolve(__dirname, '..');
var wasmPath = path.join(root, 'web', 'slicer.wasm');
var buf = fs.readFileSync(wasmPath);

// 1) quick structural check: target_features custom section must not request post-MVP features
var p = 8;
while (p + 1 < buf.length) {
  var id = buf[p++];
  var size = 0, shift = 0, v;
  do { v = buf[p++]; size |= (v & 127) << shift; shift += 7; } while (v & 128);
  if (id === 0) {
    var q = p, name = '';
    while (buf[q] !== 0) { name += String.fromCharCode(buf[q]); q++; }
    if (name === 'target_features') {
      console.error('FAIL: wasm has target_features section (post-MVP features requested)');
      process.exit(1);
    }
  }
  p += size;
}

// 2) strict validation with all post-MVP features disabled
var validator = path.join(root, 'node_modules', 'wabt', 'bin', 'wasm-validate');
if (!fs.existsSync(validator)) {
  console.error('wabt is not installed (run: npm install). Skipping strict MVP validation.');
  process.exit(0);
}
var r = cp.spawnSync(process.execPath, [validator,
  '--disable-mutable-globals', '--disable-saturating-float-to-int',
  '--disable-sign-extension', '--disable-simd', '--disable-multi-value',
  '--disable-bulk-memory', '--disable-reference-types', wasmPath], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error('FAIL: wasm uses features unavailable in WebView 67:');
  console.error(r.stderr || r.stdout);
  process.exit(1);
}
console.log('OK: slicer.wasm is baseline WebAssembly (MVP), WebView 67 compatible (' + buf.length + ' bytes)');
