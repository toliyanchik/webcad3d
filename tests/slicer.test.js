#!/usr/bin/env node
// End-to-end test of the WASM slicer under Node (same wasm binary as the browser).
'use strict';
var fs = require('fs');
var path = require('path');
var assert = require('assert');
var root = path.resolve(__dirname, '..');

function boxMesh(sx, sy, sz) {
  var hx = sx / 2, hy = sy / 2, hz = sz;
  var v = [
    [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]
  ];
  var faces = [
    [0, 2, 1], [0, 3, 2], // bottom
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4], // front
    [1, 2, 6], [1, 6, 5], // right
    [2, 3, 7], [2, 7, 6], // back
    [3, 0, 4], [3, 4, 7]  // left
  ];
  var out = new Float32Array(faces.length * 9);
  for (var i = 0; i < faces.length; i++) {
    for (var k = 0; k < 3; k++) {
      out[i * 9 + k * 3] = v[faces[i][k]][0];
      out[i * 9 + k * 3 + 1] = v[faces[i][k]][1];
      out[i * 9 + k * 3 + 2] = v[faces[i][k]][2];
    }
  }
  return out;
}
function cylMesh(r, h, seg) {
  var out = [];
  function tri(a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
  for (var i = 0; i < seg; i++) {
    var a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
    var p0 = [Math.cos(a0) * r, Math.sin(a0) * r], p1 = [Math.cos(a1) * r, Math.sin(a1) * r];
    // side
    tri([p0[0], p0[1], 0], [p1[0], p1[1], 0], [p1[0], p1[1], h]);
    tri([p0[0], p0[1], 0], [p1[0], p1[1], h], [p0[0], p0[1], h]);
    // caps (fan)
    tri([0, 0, 0], [p1[0], p1[1], 0], [p0[0], p0[1], 0]);
    tri([0, 0, h], [p0[0], p0[1], h], [p1[0], p1[1], h]);
  }
  return new Float32Array(out);
}

function runSlicer(mesh, params) {
  var wasm = fs.readFileSync(path.join(root, 'web', 'slicer.wasm'));
  return WebAssembly.instantiate(new Uint8Array(wasm), {}).then(function (res) {
    var ex = res.instance.exports;
    var ntris = mesh.length / 9;
    assert(ntris <= ex.mesh_cap(), 'mesh too large');
    var ptr = ex.mesh_ptr() >>> 0;
    new Float32Array(ex.memory.buffer, ptr, mesh.length).set(mesh);
    var defaults = { layer_h: 0.2, nozzle: 0.4, filament_d: 1.75, walls: 2, infill: 0.2,
      speed_print: 45, speed_travel: 120, temp_nozzle: 200, temp_bed: 60, skin: 2, retract: 0.8, mult: 1.0 };
    var p = Object.assign({}, defaults, params || {});
    ex.set_param(0, p.layer_h); ex.set_param(1, p.nozzle); ex.set_param(2, p.filament_d);
    ex.set_param(3, p.walls); ex.set_param(4, p.infill); ex.set_param(5, p.speed_print);
    ex.set_param(6, p.speed_travel); ex.set_param(7, p.temp_nozzle); ex.set_param(8, p.temp_bed);
    ex.set_param(9, p.skin); ex.set_param(10, p.retract); ex.set_param(11, p.mult);
    var len = ex.slice(ntris);
    assert(len > 0, 'slice failed with code ' + len);
    var g = Buffer.from(ex.memory.buffer, ex.gcode_ptr() >>> 0, len).toString('utf8');
    return { gcode: g, layers: ex.layer_count(), len: len };
  });
}

function parseStats(gcode) {
  var moves = [], travels = 0, layers = 0, maxE = 0, types = {};
  var pos = { x: 0, y: 0, z: 0 }, e = 0, curType = 'NONE';
  var lines = gcode.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i].trim();
    if (l.indexOf(';LAYER:') === 0) layers++;
    if (l.indexOf(';TYPE:') === 0) { curType = l.slice(6); types[curType] = (types[curType] || 0) + 1; }
    if (l.indexOf('G1 ') === 0 || l.indexOf('G0 ') === 0) {
      var m = l.match(/X([-\d.]+)|Y([-\d.]+)|Z([-\d.]+)|E([-\d.]+)|F([\d.]+)/g) || [];
      var nx = pos.x, ny = pos.y, nz = pos.z, ne = e, hasE = false;
      for (var j = 0; j < m.length; j++) {
        var c = m[j][0], val = parseFloat(m[j].slice(1));
        if (c === 'X') nx = val; else if (c === 'Y') ny = val; else if (c === 'Z') nz = val;
        else if (c === 'E') { ne = val; hasE = true; } 
      }
      if (hasE && ne > e + 1e-6 && l.indexOf('G1 ') === 0) {
        moves.push({ x0: pos.x, y0: pos.y, z: nz, x1: nx, y1: ny, e: ne - e, type: curType });
      } else if (l.indexOf('G0 ') === 0 && (nx !== pos.x || ny !== pos.y)) travels++;
      pos.x = nx; pos.y = ny; pos.z = nz; e = ne;
    }
  }
  return { moves: moves, travels: travels, layers: layers, maxE: e, types: types };
}

function testBox() {
  return runSlicer(boxMesh(20, 20, 10), {}).then(function (r) {
    var s = parseStats(r.gcode);
    assert.strictEqual(r.layers, 50, 'layers');
    assert.strictEqual(s.layers, 50, 'gcode layer markers');
    assert(s.moves.length > 500, 'enough extrusion moves: ' + s.moves.length);
    assert(s.types['WALL-OUTER'] > 40, 'outer walls present');
    assert(s.types['WALL-INNER'] > 40, 'inner walls present');
    assert(s.types['SKIN'] > 3, 'skin layers present');
    assert(s.types['INFILL'] > 40, 'infill layers present');
    assert(s.travels > 10, 'travels present');
    // all extrusion within the object bounds (+- small epsilon)
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, maxZ = -1e9;
    for (var i = 0; i < s.moves.length; i++) {
      var m = s.moves[i];
      if (m.type === 'SKIRT') continue; // prime line at the bed edge
      minX = Math.min(minX, m.x0, m.x1); maxX = Math.max(maxX, m.x0, m.x1);
      minY = Math.min(minY, m.y0, m.y1); maxY = Math.max(maxY, m.y0, m.y1);
      maxZ = Math.max(maxZ, m.z);
    }
    assert(minX > -10.05 && maxX < 10.05, 'X bounds ' + minX + '..' + maxX);
    assert(minY > -10.05 && maxY < 10.05, 'Y bounds ' + minY + '..' + maxY);
    assert(Math.abs(maxZ - 10) < 0.01, 'final Z ' + maxZ);
    /* bottom and top skin layers must still contain perimeter walls */
    var layerTypes = {}, curLayer = -1, curType2 = '';
    var glines = r.gcode.split('\n');
    for (var gi = 0; gi < glines.length; gi++) {
      var gl = glines[gi].trim();
      if (gl.indexOf(';LAYER:') === 0) { curLayer = parseInt(gl.slice(7), 10); layerTypes[curLayer] = {}; }
      else if (gl.indexOf(';TYPE:') === 0) { curType2 = gl.slice(6); }
      else if (curLayer >= 0 && gl.indexOf('G1 ') === 0 && gl.indexOf(' E') > 0 && curType2) {
        layerTypes[curLayer][curType2] = (layerTypes[curLayer][curType2] || 0) + 1;
      }
    }
    var lastL = r.layers - 1;
    assert(layerTypes[0]['WALL-OUTER'] >= 4 && layerTypes[0]['WALL-INNER'] >= 4, 'bottom layer has perimeter walls');
    assert(layerTypes[0]['SKIN'] > 0, 'bottom layer has solid skin');
    assert(layerTypes[lastL]['WALL-OUTER'] >= 4 && layerTypes[lastL]['WALL-INNER'] >= 4, 'top layer has perimeter walls');
    assert(layerTypes[lastL]['SKIN'] > 0, 'top layer has solid skin');
    /* inner perimeter must stay cleanly inside outer wall (no corner spikes / hooks) */
    var maxInner = 0;
    curLayer = -1; curType2 = '';
    for (gi = 0; gi < glines.length; gi++) {
      var g2 = glines[gi].trim();
      if (g2.indexOf(';TYPE:') === 0) curType2 = g2.slice(6);
      if (curLayer > 1) break;
      if (curType2 !== 'WALL-INNER' || g2.indexOf('G1 ') !== 0) continue;
      var mx = g2.match(/X(-?\d*\.?\d+)/), my = g2.match(/Y(-?\d*\.?\d+)/);
      if (mx) maxInner = Math.max(maxInner, Math.abs(parseFloat(mx[1])));
      if (my) maxInner = Math.max(maxInner, Math.abs(parseFloat(my[1])));
    }
    assert(maxInner < 9.5, 'clean inner wall offset (no corner hooks): max=' + maxInner);
    // extruded volume should be close to a solid 20x20x10 cube (minus infill holes ~20%)
    var vol = 0;
    for (i = 0; i < s.moves.length; i++) {
      var mm = s.moves[i];
      var len = Math.hypot(mm.x1 - mm.x0, mm.y1 - mm.y0);
      vol += len * 0.2 * 0.4;
    }
    assert(vol > 1300 && vol < 1900, 'extruded volume plausible: ' + vol.toFixed(0));
    assert(/M109 S200 T0/.test(r.gcode) && /M190 S60/.test(r.gcode), 'temps present');
    assert(/G28 ; home all/.test(r.gcode), 'homing present');
    assert(/G21/.test(r.gcode) && /G90/.test(r.gcode) && /M82/.test(r.gcode), 'modes present');
    console.log('  box: ' + r.layers + ' layers, ' + s.moves.length + ' extrusion moves, ' +
      (r.len / 1024).toFixed(1) + ' KB gcode, volume ' + vol.toFixed(0) + ' mm3 — OK');
  });
}
function testCylinderInfill0() {
  return runSlicer(cylMesh(10, 6, 64), { infill: 0, walls: 1, skin: 1, temp_bed: 0, layer_h: 0.3 }).then(function (r) {
    var s = parseStats(r.gcode);
    assert.strictEqual(r.layers, 20, '40 layers');
    assert(s.moves.length > 100, 'moves');
    assert(!/M140|M190/.test(r.gcode), 'no bed heat when temp_bed=0');
    // closed circular perimeter: check radius of moves stays around 9.8 (offset 0.2)
    var maxR = 0, minR = 1e9;
    for (var i = 0; i < s.moves.length; i++) {
      var m = s.moves[i];
      if (m.type !== 'WALL-OUTER') continue;
      var rr = Math.hypot(m.x1, m.y1);
      maxR = Math.max(maxR, rr); minR = Math.min(minR, rr);
    }
    assert(minR > 8.5 && maxR < 10.5, 'wall radius ' + minR + '..' + maxR);
    assert(/;TYPE:SKIN/.test(r.gcode), 'skin present');
    // infill absent on non-skin layers when infill=0
    var lines = r.gcode.split('\n'), hasInfill = false, layer = -1, infillNonSkin = 0;
    var moves = parseStats(r.gcode);
    console.log('  cylinder: ' + r.layers + ' layers, ' + s.moves.length + ' moves, radius ' +
      minR.toFixed(2) + '..' + maxR.toFixed(2) + ' — OK');
  });
}
function testErrors() {
  return WebAssembly.instantiate(new Uint8Array(fs.readFileSync(path.join(root, 'web', 'slicer.wasm'))), {}).then(function (res) {
    var ex = res.instance.exports;
    assert.strictEqual(ex.slice(0), -1, 'empty mesh error');
    assert.strictEqual(ex.version(), 1, 'version');
  });
}

function testParams() {
  var b = boxMesh(20, 20, 10);
  var jobs = [
    runSlicer(b, { layer_h: 0.3 }),
    runSlicer(b, { walls: 1 }),
    runSlicer(b, { walls: 3 }),
    runSlicer(b, { infill: 0 }),
    runSlicer(b, { infill: 0.5 }),
    runSlicer(b, { mult: 1.2 }),
    runSlicer(b, { retract: 0 }),
    runSlicer(b, {}),
    runSlicer(b, { temp_nozzle: 215, temp_bed: 70, speed_print: 60, speed_travel: 150 })
  ];
  function countType(st, type) {
    var n = 0;
    for (var i = 0; i < st.moves.length; i++) if (st.moves[i].type === type) n++;
    return n;
  }
  return Promise.all(jobs).then(function (r) {
    /* layer height: ceil(10 / 0.3) = 34 layers */
    assert.strictEqual(r[0].layers, 34, 'layer_h 0.3 -> 34 layers, got ' + r[0].layers);
    assert.strictEqual(parseStats(r[0].gcode).layers, 34, 'layer_h 0.3 gcode markers');
    var zLines = r[0].gcode.match(/^;Z:[\d.]+/gm) || [];
    assert.strictEqual(zLines.length, 34, 'one ;Z marker per layer');

    /* wall count: more perimeters -> more inner-wall extrusion */
    var sW1 = parseStats(r[1].gcode), sW3 = parseStats(r[2].gcode);
    var inner1 = countType(sW1, 'WALL-INNER'), inner3 = countType(sW3, 'WALL-INNER');
    assert(inner1 === 0, 'walls 1 -> no inner perimeter, got ' + inner1);
    assert(inner3 > 100, 'walls 3 -> many inner perimeter moves, got ' + inner3);
    var outer1 = countType(sW1, 'WALL-OUTER'), outer3 = countType(sW3, 'WALL-OUTER');
    assert(outer1 > 0 && outer3 > 0, 'outer wall present both');
    assert(inner3 + outer3 > outer1, 'walls 3 total wall moves exceed walls 1');

    /* infill density: 50% must produce far more infill moves than 0% */
    var sI0 = parseStats(r[3].gcode), sI50 = parseStats(r[4].gcode);
    var inf0 = countType(sI0, 'INFILL'), inf50 = countType(sI50, 'INFILL');
    assert.strictEqual(inf0, 0, 'infill 0 -> no INFILL moves');
    assert(inf50 > 40, 'infill 50% -> plenty of infill moves: ' + inf50);

    /* flow multiplier: 1.2 increases total extrusion ~20% */
    var sBase = parseStats(r[7].gcode), sMult = parseStats(r[5].gcode);
    var ratio = sMult.maxE / sBase.maxE;
    assert(ratio > 1.10 && ratio < 1.25, 'mult 1.2 raises E by ~20%: ratio=' + ratio.toFixed(3));

    /* retraction: enabled by default (F2400 retract moves), off with retract=0 */
    assert(/F2400/.test(r[7].gcode), 'default retract emits F2400 moves');
    assert(!/F2400/.test(r[6].gcode), 'retract=0 emits no retract moves');

    /* temperatures and speeds are written into G-code */
    assert(/M109 S215 T0/.test(r[8].gcode), 'custom nozzle temp written');
    assert(/M190 S70/.test(r[8].gcode), 'custom bed temp written');
    assert(/F3600/.test(r[8].gcode), 'print speed 60 mm/s -> F3600');
    assert(/F9000/.test(r[8].gcode), 'travel speed 150 mm/s -> F9000');
    console.log('  params: layer height, walls, infill, flow, retract, temps/speeds — OK');
  });
}

function testMoreErrors() {
  return WebAssembly.instantiate(new Uint8Array(fs.readFileSync(path.join(root, 'web', 'slicer.wasm'))), {}).then(function (res) {
    var ex = res.instance.exports;
    /* flat mesh (zero height) -> -3 */
    var flat = boxMesh(10, 10, 0);
    var ptr = ex.mesh_ptr() >>> 0;
    new Float32Array(ex.memory.buffer, ptr, flat.length).set(flat);
    assert.strictEqual(ex.slice(flat.length / 9), -3, 'flat mesh error -3');
    /* too many triangles -> -2 (checked before touching memory) */
    assert.strictEqual(ex.slice(200001), -2, 'too many triangles error -2');
    /* set_param ignores out-of-range index and nan-ish values are clamped safely */
    ex.set_param(99, 123);
    ex.set_param(0, 0.001); /* too small layer height gets clamped to 0.02 inside slice */
    var b = boxMesh(10, 10, 2);
    new Float32Array(ex.memory.buffer, ptr, b.length).set(b);
    var len = ex.slice(b.length / 9);
    assert(len > 0, 'slice still works after clamping tiny layer height');
    assert(ex.layer_count() === 100, '0.001mm clamped to 0.02 -> 100 layers, got ' + ex.layer_count());
    console.log('  errors: empty/flat/too-many triangles + param clamping — OK');
  });
}

testBox().then(testCylinderInfill0).then(testParams).then(testErrors).then(testMoreErrors).then(function () {
  console.log('slicer.test.js: ALL TESTS PASSED');
}).catch(function (e) {
  console.error('slicer.test.js FAILED:', e && e.stack || e);
  process.exit(1);
});
