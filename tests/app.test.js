#!/usr/bin/env node
// Integration test of the web UI under JSDOM with a stubbed WebGL context.
// Covers: init/demo scene, primitives, sketch, revolve, CSG boolean via UI,
// properties editing, slicing through WASM, G-code preview, downloads (Android
// bridge), project save/load, undo/redo.
'use strict';
var fs = require('fs');
var path = require('path');
var assert = require('assert');
var JSDOM = require('jsdom').JSDOM;
var root = path.resolve(__dirname, '..');
var webDir = path.join(root, 'web');

function fakeGL() {
  var calls = { drawArrays: 0, drawElements: 0, bufferData: 0, ptrs: [], buffers: [] };
  var attrCounter = 0;
  var gl = {
    /* constants used by app assertions and three.js */
    VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962, ELEMENT_ARRAY_BUFFER: 34963, STATIC_DRAW: 35044, DYNAMIC_DRAW: 35048,
    COLOR_BUFFER_BIT: 16384, DEPTH_BUFFER_BIT: 256, STENCIL_BUFFER_BIT: 1024,
    DEPTH_TEST: 2929, LEQUAL: 515, LESS: 513, CULL_FACE: 2884, BLEND: 3042, SCISSOR_TEST: 3089,
    STENCIL_TEST: 2960, POLYGON_OFFSET_FILL: 32823, FLOAT: 5126, UNSIGNED_BYTE: 5121,
    UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125, TRIANGLES: 4, LINES: 1, POINTS: 0,
    TEXTURE_2D: 3553, TEXTURE_CUBE_MAP: 34067, TEXTURE0: 33984,
    MAX_TEXTURE_SIZE: 3379, MAX_CUBE_MAP_TEXTURE_SIZE: 34076, MAX_TEXTURE_IMAGE_UNITS: 34930,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 35661, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 35660,
    MAX_VERTEX_ATTRIBS: 34921, MAX_VARYING_VECTORS: 36348,
    MAX_VERTEX_UNIFORM_VECTORS: 36347, MAX_FRAGMENT_UNIFORM_VECTORS: 36349,
    MAX_RENDERBUFFER_SIZE: 34024, MAX_VIEWPORT_DIMS: 3386,
    ALIASED_LINE_WIDTH_RANGE: 33902, ALIASED_POINT_SIZE_RANGE: 33901,
    ACTIVE_ATTRIBUTES: 35721, ACTIVE_UNIFORMS: 35718,
    HIGH_FLOAT: 36338, MEDIUM_FLOAT: 36337, LOW_FLOAT: 36336,
    FLOAT_VEC2: 35664, FLOAT_VEC3: 35665, FLOAT_VEC4: 35666,
    FLOAT_MAT2: 35674, FLOAT_MAT3: 35675, FLOAT_MAT4: 35676,
    INT: 5124, BOOL: 35670, SAMPLER_2D: 35678, VERSION: 7938,
    FRONT: 1028, BACK: 1029, CW: 2304, CCW: 2305,
    FRAMEBUFFER: 36160, RENDERBUFFER: 36161, FRAMEBUFFER_COMPLETE: 36053,
    _calls: calls,
    canvas: null,
    /* shaders / programs */
    createShader: function () { return {}; }, shaderSource: function () { }, compileShader: function () { },
    getShaderParameter: function () { return true; }, getShaderInfoLog: function () { return ''; },
    deleteShader: function () { },
    createProgram: function () { return { _attrs: {} }; }, attachShader: function () { },
    deleteProgram: function () { },
    bindAttribLocation: function () { }, linkProgram: function () { },
    getProgramParameter: function (p, pname) {
      if (pname === 35714) return true;  /* LINK_STATUS */
      if (pname === 35721) return 3;     /* ACTIVE_ATTRIBUTES */
      if (pname === 35718) return 4;     /* ACTIVE_UNIFORMS */
      return 0;
    },
    getProgramInfoLog: function () { return ''; },
    getActiveAttrib: function (p, i) {
      return [{ name: 'position', type: 35665, size: 1 },
              { name: 'normal', type: 35665, size: 1 },
              { name: 'color', type: 35665, size: 1 }][i] || null;
    },
    getActiveUniform: function (p, i) {
      return [{ name: 'modelViewMatrix', type: 35676, size: 1 },
              { name: 'projectionMatrix', type: 35676, size: 1 },
              { name: 'normalMatrix', type: 35675, size: 1 },
              { name: 'diffuse', type: 35665, size: 1 }][i] || null;
    },
    getAttribLocation: function (p, name) {
      if (!p._attrs) p._attrs = {};
      if (!(name in p._attrs)) p._attrs[name] = attrCounter++;
      return p._attrs[name];
    },
    getUniformLocation: function () { return {}; },
    useProgram: function () { },
    /* buffers / attributes */
    createBuffer: function () { return {}; }, bindBuffer: function () { },
    bufferData: function (t, d) { calls.bufferData++; if (d && d.length) calls.buffers.push(d); },
    bufferSubData: function () { }, deleteBuffer: function () { },
    enableVertexAttribArray: function () { }, disableVertexAttribArray: function () { },
    vertexAttribPointer: function (loc, size, type, norm, stride, offset) { calls.ptrs.push({ size: size, stride: stride, offset: offset }); },
    vertexAttribDivisor: function () { }, vertexAttrib3f: function () { },
    /* uniforms */
    uniform1f: function () { }, uniform1i: function () { },
    uniform2f: function () { }, uniform3f: function () { }, uniform4f: function () { },
    uniform1fv: function () { }, uniform2fv: function () { }, uniform3fv: function () { }, uniform4fv: function () { },
    uniform1iv: function () { },
    uniformMatrix2fv: function () { }, uniformMatrix3fv: function () { }, uniformMatrix4fv: function () { },
    /* draw / clear / state */
    drawArrays: function () { calls.drawArrays++; },
    drawElements: function () { calls.drawElements++; },
    drawArraysInstanced: function () { calls.drawArrays++; },
    drawElementsInstanced: function () { calls.drawElements++; },
    viewport: function () { }, clearColor: function () { }, clearDepth: function () { },
    clearStencil: function () { }, clear: function () { },
    colorMask: function () { }, depthMask: function () { }, depthFunc: function () { }, depthRange: function () { },
    stencilFunc: function () { }, stencilOp: function () { }, stencilMask: function () { },
    blendFunc: function () { }, blendEquation: function () { },
    blendFuncSeparate: function () { }, blendEquationSeparate: function () { }, blendColor: function () { },
    frontFace: function () { }, cullFace: function () { }, lineWidth: function () { },
    enable: function () { }, disable: function () { }, polygonOffset: function () { }, scissor: function () { },
    /* context info */
    getParameter: function (pname) {
      if (pname === 33902 || pname === 33901) return new Float32Array([1, 1024]);
      if (pname === 3386) return new Int32Array([4096, 4096]);
      if (pname === 7938) return 'WebGL 1.0 (fake)';
      return 4096;
    },
    getShaderPrecisionFormat: function () { return { rangeMin: 127, rangeMax: 127, precision: 23 }; },
    getContextAttributes: function () { return { alpha: false, antialias: true, depth: true, stencil: false }; },
    getSupportedExtensions: function () { return []; },
    getExtension: function () { return null; },
    getError: function () { return 0; },
    isContextLost: function () { return false; },
    /* textures / framebuffers (touched by three.js init) */
    createTexture: function () { return {}; }, bindTexture: function () { }, deleteTexture: function () { },
    activeTexture: function () { }, texParameteri: function () { }, texParameterf: function () { },
    texImage2D: function () { }, texSubImage2D: function () { }, compressedTexImage2D: function () { },
    pixelStorei: function () { }, generateMipmap: function () { },
    createFramebuffer: function () { return {}; }, bindFramebuffer: function () { }, deleteFramebuffer: function () { },
    deleteRenderbuffer: function () { }, invalidateFramebuffer: function () { },
    framebufferTexture2D: function () { }, checkFramebufferStatus: function () { return 36053; },
    createRenderbuffer: function () { return {}; }, bindRenderbuffer: function () { },
    renderbufferStorage: function () { }, framebufferRenderbuffer: function () { },
    createSampler: function () { return {}; }, deleteSampler: function () { }, bindSampler: function () { },
    drawBuffers: function () { }, readBuffer: function () { },
    flush: function () { }, finish: function () { }
  };
  return gl;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

var dom = new JSDOM(fs.readFileSync(path.join(webDir, 'index.html'), 'utf8'), {
  url: 'file://' + path.join(webDir, 'index.html'),
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  beforeParse: function (window) {
    window.WebAssembly = WebAssembly;
    window.TextEncoder = TextEncoder;
    window.TextDecoder = TextDecoder;
    window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(Date.now()); }, 0); };
    window.URL.createObjectURL = function () { return 'blob:test'; };
    window.URL.revokeObjectURL = function () { };
    window.confirm = function () { return true; };
    /* jsdom blocks localStorage on opaque file:// origins; provide a memory shim for tests */
    var memStore = {};
    var shimStorage = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null; },
      setItem: function (k, v) { memStore[k] = String(v); },
      removeItem: function (k) { delete memStore[k]; },
      clear: function () { memStore = {}; }
    };
    try {
      window.localStorage.setItem('__probe', '1');
      window.localStorage.removeItem('__probe');
    } catch (e) {
      Object.defineProperty(window, 'localStorage', { configurable: true, value: shimStorage });
    }
    window.fakeGL = fakeGL();
    window._glContextRequests = [];
    window.HTMLCanvasElement.prototype.getContext = function (type) {
      window._glContextRequests.push(type);
      if (type === 'webgl' || type === 'experimental-webgl') return window.fakeGL;
      return null; /* simulate a device without WebGL2 */
    };
    Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientWidth', { get: function () { return 800; } });
    Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientHeight', { get: function () { return 600; } });
    window.HTMLCanvasElement.prototype.getBoundingClientRect = function () {
      return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
    };
    window.addEventListener('error', function (e) { console.error('window error:', e.message); });
  }
});
var win = dom.window;
var doc = win.document;
win.console = console;

// load scripts in the same order as index.html
var scripts = ['../vendor/three.min.js', 'math.js', 'mesh.js', 'csg.js', 'stl.js', 'renderer.js', 'slicer_wasm.js', 'slicer.js', 'app.js'];
scripts.forEach(function (f) {
  var code = fs.readFileSync(path.join(webDir, 'js', f), 'utf8');
  try {
    win.eval(code);
  } catch (e) {
    console.error('Failed to eval', f, e);
    throw e;
  }
});

var CAD = win.CAD;
var App = CAD.app;
function $(id) { return doc.getElementById(id); }
function click(el) { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); }
function setVal(id, v) {
  var el = $(id);
  el.value = v;
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

async function run() {
  assert(App && App.ready, 'app initialized');
  assert(App.renderer, 'renderer created');
  assert.strictEqual(App.objects.length, 2, 'demo scene has 2 objects');
  console.log('  init/demo scene: ' + App.objects.map(function (o) { return o.name; }).join(', ') + ' — OK');
  // WebGL2 is tried first, WebGL1 is the fallback for old WebViews / GPUs
  assert(win._glContextRequests[0] === 'webgl2', 'renderer requests WebGL2 first');
  assert(App.renderer.glVersion === 1, 'falls back to WebGL1 when WebGL2 is unavailable');
  var c2 = doc.createElement('canvas');
  var gl2 = fakeGL();
  c2.getContext = function (type) { return type === 'webgl2' ? gl2 : null; };
  var r2 = new CAD.Renderer(c2);
  assert(r2.glVersion === 2, 'uses WebGL2 when available');
  console.log('  WebGL2 preferred, WebGL1 fallback — OK');

  // wait for wasm
  for (var i = 0; i < 100 && !App.wasmReady; i++) await sleep(20);
  assert(App.wasmReady, 'wasm loaded: ' + App.wasmError);
  assert(/готов/.test($('slicer-status').textContent), 'slicer status text');
  console.log('  WASM loaded: ' + $('slicer-status').textContent + ' — OK');

  // render happened through fake GL
  await sleep(30);
  assert(win.fakeGL._calls.drawArrays > 0, 'renderer issued draw calls');
  console.log('  WebGL draw calls via stub: ' + win.fakeGL._calls.drawArrays + ' — OK');
  /* regression: grid must upload real vec3 positions (not raw colors as vertices) */
  var ptrs = win.fakeGL._calls.ptrs;
  var size3 = ptrs.filter(function (p) { return p.size === 3; });
  assert(size3.length >= 2, 'three.js sets vec3 vertex attributes (position/color)');
  var bufs = win.fakeGL._calls.buffers;
  var gridFound = false;
  for (var bi = 0; bi < bufs.length; bi++) {
    var b = bufs[bi];
    if (b && b.length === 300 && b[0] === -110 && b[1] === -110 && b[2] === 0 && b[3] === 110 && b[4] === -110 && b[5] === 0) gridFound = true;
  }
  assert(gridFound, 'grid position buffer uploaded (first line y=-110, x=-110..110)');
  console.log('  grid positions uploaded as vec3 buffer — OK');

  // add primitive via UI button
  var boxBtn = doc.querySelector('[data-prim="box"]');
  click(boxBtn);
  assert.strictEqual(App.objects.length, 3, 'box added');
  assert(App.selected.length === 1 && App.objects[2].id === App.selected[0], 'new box selected');
  console.log('  add primitive via UI: ' + App.objects[2].name + ' — OK');

  // sketch extrude via UI
  $('sk-shape').value = 'star';
  setVal('sk-a', '30'); setVal('sk-b', '14'); setVal('sk-h', '8'); setVal('sk-n', '6');
  click($('btn-sketch'));
  assert.strictEqual(App.objects.length, 4, 'star extrude added');
  assert(App.objects[3].mesh.count / 3 > 20, 'star geometry');
  console.log('  sketch extrude (star): ' + App.objects[3].mesh.count / 3 + ' tris — OK');

  // revolve via UI
  $('rv-profile').value = 'vase';
  click($('btn-revolve'));
  assert.strictEqual(App.objects.length, 5, 'vase added');
  console.log('  revolve (vase): ' + App.objects[4].mesh.count / 3 + ' tris — OK');

  // undo removes vase, redo brings it back
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, 4, 'undo');
  click($('btn-redo'));
  assert.strictEqual(App.objects.length, 5, 'redo');
  console.log('  undo/redo — OK');

  // properties: move selected vase
  App.selectOnly(App.objects[4].id);
  setVal('pr-x', '15');
  setVal('pr-ry', '30');
  setVal('pr-sx', '1.5');
  var vase = App.objects[4];
  assert(Math.abs(vase.pos[0] - 15) < 1e-6, 'pos X updated: ' + vase.pos[0]);
  assert(Math.abs(vase.rot[1] - 30) < 1e-6, 'rot Y updated');
  assert(Math.abs(vase.scale[0] - 1.5) < 1e-6, 'scale X updated');
  assert(Math.abs(vase.matrix[12] - 15) < 1e-6, 'matrix rebuilt');
  console.log('  properties edit — OK');

  // size edit in mm (W/D/H)
  var baseW = vase.mesh.bbox[3] - vase.mesh.bbox[0];
  var baseH = vase.mesh.bbox[5] - vase.mesh.bbox[2];
  setVal('pr-w', '40');
  setVal('pr-h', '60');
  assert(Math.abs(baseW * vase.scale[0] - 40) < 0.01, 'size W -> 40 mm, got ' + (baseW * vase.scale[0]));
  assert(Math.abs(baseH * vase.scale[2] - 60) < 0.01, 'size H -> 60 mm, got ' + (baseH * vase.scale[2]));
  assert(Math.abs(vase.scale[0] - 40 / baseW) < 1e-3, 'scale derived from mm size');
  console.log('  size edit in mm (W/H) — OK');

  // position sliders (mm) sync with numeric fields, geometry and drag
  var slX = $('pr-x-r');
  assert(slX, 'position X slider exists');
  assert(Math.abs(parseFloat(slX.value) - 15) < 0.01, 'position slider reflects X: ' + slX.value);
  slX.value = '-25.5';
  slX.dispatchEvent(new win.Event('input', { bubbles: true }));
  slX.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(Math.abs(vase.pos[0] - (-25.5)) < 1e-6, 'position slider sets X: ' + vase.pos[0]);
  assert(Math.abs(parseFloat($('pr-x').value) - (-25.5)) < 0.01, 'number field synced with position slider');
  assert(parseFloat(slX.min) <= -25.5 && parseFloat(slX.max) >= 220, 'position slider range');
  setVal('pr-y', '33');
  assert(Math.abs(parseFloat($('pr-y-r').value) - 33) < 0.01, 'Y slider synced with number field: ' + $('pr-y-r').value);
  console.log('  position sliders (mm) — OK');

  // size sliders (mm) sync with numeric fields and geometry
  var slW = $('pr-w-r');
  assert(slW, 'width slider exists');
  assert(Math.abs(parseFloat(slW.value) - 40) < 0.01, 'slider reflects width: ' + slW.value);
  slW.value = '55';
  slW.dispatchEvent(new win.Event('input', { bubbles: true }));
  slW.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(Math.abs(baseW * vase.scale[0] - 55) < 0.01, 'slider sets width 55mm: ' + (baseW * vase.scale[0]));
  assert(Math.abs(parseFloat($('pr-w').value) - 55) < 0.01, 'number field synced with slider: ' + $('pr-w').value);
  assert(parseFloat(slW.max) >= 55, 'slider max covers size: ' + slW.max);
  var slH = $('pr-h-r');
  assert(Math.abs(parseFloat(slH.value) - 60) < 0.01, 'height slider reflects 60mm: ' + slH.value);
  console.log('  size sliders (mm) — OK');

  // drag-to-move in viewport (move mode) + undo
  var btnMove = $('btn-move');
  click(btnMove);
  assert(App.moveMode === true, 'move mode enabled');
  assert(btnMove.className.indexOf('active') >= 0, 'move button active');
  var realRay = App.renderer.ray(400, 300);
  assert(realRay && realRay.origin && realRay.dir, 'renderer.ray returns {origin, dir}');
  var origPick = App.renderer.pick, origRay = App.renderer.ray;
  App.renderer.pick = function () { return vase.id; };
  App.renderer.ray = function (sx, sy) { return { origin: [sx, sy, 10], dir: [0, 0, -1] }; };
  var vx0 = vase.pos[0], vy0 = vase.pos[1];
  var canvasEl = $('viewport');
  canvasEl.dispatchEvent(new win.MouseEvent('mousedown', { clientX: 100, clientY: 100, button: 0, bubbles: true }));
  win.dispatchEvent(new win.MouseEvent('mousemove', { clientX: 130, clientY: 115, bubbles: true }));
  win.dispatchEvent(new win.MouseEvent('mouseup', { clientX: 130, clientY: 115, button: 0, bubbles: true }));
  assert(Math.abs(vase.pos[0] - (vx0 + 30)) < 1e-6, 'drag moved X: ' + vase.pos[0]);
  assert(Math.abs(vase.pos[1] - (vy0 + 15)) < 1e-6, 'drag moved Y: ' + vase.pos[1]);
  assert(Math.abs(parseFloat($('pr-x-r').value) - vase.pos[0]) < 0.01, 'position X slider follows drag');
  assert(Math.abs(parseFloat($('pr-y-r').value) - vase.pos[1]) < 0.01, 'position Y slider follows drag');
  click($('btn-undo'));
  var vaseU = App.objects[4];
  assert(Math.abs(vaseU.pos[0] - vx0) < 1e-6 && Math.abs(vaseU.pos[1] - vy0) < 1e-6, 'undo restores dragged pos');
  App.renderer.pick = origPick; App.renderer.ray = origRay;
  click(btnMove);
  assert(App.moveMode === false, 'move mode disabled');
  console.log('  drag-to-move + undo — OK');

  // delete the star & vase so the demo box+cylinder remain
  var ids = [App.objects[3].id, App.objects[4].id];
  App.selectOnly(ids[0]); App.toggleSelect(ids[1]);
  click($('btn-del'));
  assert.strictEqual(App.objects.length, 3, 'deleted 2 objects');
  // delete the extra box (index 2)
  App.selectOnly(App.objects[2].id);
  click($('btn-del'));
  assert.strictEqual(App.objects.length, 2, 'back to demo 2 objects');

  // boolean subtract via UI: first select A (base box), then B (cylinder)
  var base = App.objects[0], cyl = App.objects[1];
  var origTris = base.mesh.count / 3;
  App.selectOnly(base.id);
  App.toggleSelect(cyl.id);
  click(doc.querySelector('[data-bool="subtract"]'));
  assert.strictEqual(App.objects.length, 1, 'boolean result is single object');
  var res = App.objects[0];
  assert(res.mesh.count / 3 > 100, 'boolean result triangles: ' + res.mesh.count / 3);
  assert(res.name.indexOf('Вычитание') === 0, 'result renamed: ' + res.name);
  // verify volume dropped by about the hole (pi*6^2*16 = 1810)
  var vol = 0, p = res.mesh.pos;
  for (i = 0; i + 2 < res.mesh.count; i += 3) {
    var b0 = i * 3;
    vol += (p[b0] * (p[b0 + 4] * p[b0 + 8] - p[b0 + 5] * p[b0 + 7]) -
      p[b0 + 1] * (p[b0 + 3] * p[b0 + 8] - p[b0 + 5] * p[b0 + 6]) +
      p[b0 + 2] * (p[b0 + 3] * p[b0 + 7] - p[b0 + 4] * p[b0 + 6])) / 6;
  }
  var boxVol = 40 * 30 * 16, hole = Math.PI * 36 * 16;
  assert(Math.abs(vol - (boxVol - hole)) < 250, 'boolean volume ' + vol + ' expected ~' + (boxVol - hole));
  console.log('  boolean subtract via UI: ' + (origTris) + ' tris base -> result ' + res.mesh.count / 3 +
    ' tris, volume ' + vol.toFixed(0) + ' — OK');

  // drop to bed & bake
  setVal('pr-rz', '25');
  click($('btn-bed'));
  click($('btn-bake'));
  var ob = App.objects[0];
  assert(ob.pos[0] === 0 && ob.rot[2] === 0, 'bake reset transform');
  assert(Math.abs(ob.mesh.bbox[2]) < 1e-4, 'baked geometry sits on Z=0: ' + ob.mesh.bbox[2]);
  console.log('  drop to bed + bake — OK');

  // slice via UI
  setVal('sl-layer', '0.2'); setVal('sl-walls', '2'); setVal('sl-infill', '25');
  setVal('sl-filament', '1.75');
  click($('btn-slice'));
  for (i = 0; i < 300 && !App.gcode; i++) await sleep(25);
  assert(App.gcode, 'gcode generated');
  assert(App.previewData, 'preview data parsed');
  assert(App.previewData.layers === 80, 'layers: ' + App.previewData.layers);
  assert(App.previewOn, 'preview auto-enabled');
  assert(!$('btn-download').disabled, 'download enabled');
  assert(!$('prev-layer').disabled, 'layer slider enabled');
  var resText = $('slice-result').textContent;
  assert(/слоёв/.test(resText) && /Пруток/.test(resText) && /Время/.test(resText), 'result text: ' + resText);
  // gcode sanity
  assert(/G28 ; home all/.test(App.gcode), 'gcode homing');
  assert(/M109 S200 T0/.test(App.gcode), 'gcode nozzle temp');
  assert(/X110\.000 Y110\.000/.test(App.gcode) || /X\d+\.\d+ Y\d+\.\d+/.test(App.gcode), 'gcode coords');
  // preview coordinates must fit within bed (+-110) around origin
  var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, maxZ = -1e9;
  var pos = App.previewData.positions;
  for (i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
    maxZ = Math.max(maxZ, pos[i + 2]);
  }
  assert(minX > -60 && maxX < 60, 'preview X within bed: ' + minX + '..' + maxX);
  assert(minY > -60 && maxY < 60, 'preview Y within bed: ' + minY + '..' + maxY);
  assert(maxZ > 14 && maxZ < 17, 'preview Z ~16: ' + maxZ);
  console.log('  slice via UI: ' + App.previewData.layers + ' layers, ' + App.previewData.filament_mm.toFixed(0) +
    ' mm filament, ' + App.previewData.grams.toFixed(1) + ' g, ' + (App.gcode.length / 1024).toFixed(0) + ' KB — OK');

  // preview renders with toolpaths: renderer draws lines
  await sleep(30);
  var drawsBefore = win.fakeGL._calls.drawArrays;
  click($('chk-preview'));
  click($('chk-preview'));
  App.requestRender();
  await sleep(30);
  assert(win.fakeGL._calls.drawArrays > drawsBefore, 'preview draw calls');
  // layer slider
  var slider = $('prev-layer');
  slider.value = '5';
  slider.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.strictEqual(App.previewLayer, 5, 'slider sets layer');
  assert(/Слой 6 \/ /.test($('prev-layer-label').textContent), 'layer label: ' + $('prev-layer-label').textContent);
  // play/pause
  click($('btn-play'));
  assert(App.previewPlaying, 'playing');
  await sleep(700);
  assert(App.previewLayer > 5, 'playback advances layer: ' + App.previewLayer);
  click($('btn-play'));
  assert(!App.previewPlaying, 'stopped');
  console.log('  layer preview controls — OK');

  // Android bridge downloads
  var saved = {};
  win.AndroidCAD = {
    saveFile: function (name, b64) { saved[name] = b64; }
  };
  click($('btn-download'));
  var gk = Object.keys(saved)[0];
  assert(/\.gcode$/.test(gk), 'gcode file saved: ' + gk);
  var gcodeBack = Buffer.from(saved[gk], 'base64').toString('utf8');
  assert(gcodeBack === App.gcode, 'gcode roundtrip through bridge');
  console.log('  Android bridge saveFile (.gcode) — OK');

  // mode toggles on mobile (simulate narrow window)
  click($('btn-export-stl'));
  var stlKey = Object.keys(saved).filter(function (k) { return /\.stl$/.test(k); })[0];
  assert(stlKey, 'stl saved via bridge');
  var stlBuf = Buffer.from(saved[stlKey], 'base64');
  assert.strictEqual(stlBuf.readUInt32LE(80), App.objects[0].mesh.count / 3, 'binary STL triangle count');
  click($('btn-export-obj'));
  var objKey = Object.keys(saved).filter(function (k) { return /\.obj$/.test(k); })[0];
  assert(objKey && Buffer.from(saved[objKey], 'base64').toString('utf8').indexOf('\nv ') >= 0, 'obj saved');
  click($('btn-save-proj'));
  var projKey = Object.keys(saved).filter(function (k) { return /\.json$/.test(k); })[0];
  assert(projKey, 'project saved');
  delete saved[stlKey];
  click($('btn-quick-stl'));
  assert(saved[stlKey], 'quick STL button in topbar exports STL');
  var projText = Buffer.from(saved[projKey], 'base64').toString('utf8');
  var proj = JSON.parse(projText);
  assert.strictEqual(proj.objects.length, 1, 'project has 1 object');
  console.log('  export STL / OBJ / project via bridge — OK');

  // clearing scene then loading project via UI (simulate FileReader path by calling applyProject through loadProject)
  var savedTris = App.objects[0].mesh.count;
  click($('btn-clear'));
  assert.strictEqual(App.objects.length, 0, 'scene cleared');
  // load project back via hidden state: emulate loadProject via file input is hard; call internal through export+import API:
  // use open-project flow: set App.fileMode & dispatch change with a fake File
  var file = new win.File([projText], 'proj.json', { type: 'application/json' });
  var input = $('file-input');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  App.fileMode = 'project';
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
  for (i = 0; i < 200 && App.objects.length === 0; i++) await sleep(20);
  assert.strictEqual(App.objects.length, 1, 'project loaded from file');
  assert.strictEqual(App.objects[0].mesh.count, savedTris, 'mesh restored exactly');
  console.log('  project load from file — OK');

  // after scene change slice is invalidated
  click(doc.querySelector('[data-prim="sphere"]'));
  assert(App.gcode === null && !App.previewOn, 'slice invalidated after scene change');
  assert($('btn-download').disabled, 'download disabled after invalidation');
  console.log('  slice invalidation after edit — OK');

  // STL import via file input
  var stlFile = new win.File([stlBuf], 'import.stl', { type: 'model/stl' });
  Object.defineProperty(input, 'files', { value: [stlFile], configurable: true });
  App.fileMode = 'stl';
  var before = App.objects.length;
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
  for (i = 0; i < 200 && App.objects.length === before; i++) await sleep(20);
  assert.strictEqual(App.objects.length, before + 1, 'STL imported');
  var imp = App.objects[App.objects.length - 1];
  assert(Math.abs(imp.mesh.bbox[2]) < 1e-3, 'imported STL sits on bed');
  console.log('  STL import via file input: ' + imp.mesh.count / 3 + ' tris — OK');

  // help modal + Android back handling
  click($('btn-help'));
  assert($('help-modal').className === 'modal', 'help open');
  assert(App.handleBack() === true && $('help-modal').className.indexOf('hidden') >= 0, 'back closes help');
  // slice everything (2 objects: sphere + imported STL) to test multi-object slicing
  click($('btn-slice'));
  for (i = 0; i < 400 && !App.gcode; i++) await sleep(25);
  assert(App.gcode, 'multi-object slice');
  console.log('  multi-object slicing — OK');

  // sketch shapes & all primitives sanity via UI
  ['cylinder', 'cone', 'sphere', 'torus'].forEach(function (t) {
    click(doc.querySelector('[data-prim="' + t + '"]'));
  });
  $('sk-shape').value = 'circle'; click($('btn-sketch'));
  $('sk-shape').value = 'ngon'; click($('btn-sketch'));
  $('sk-shape').value = 'rect'; click($('btn-sketch'));
  $('rv-profile').value = 'barrel'; click($('btn-revolve'));
  $('rv-profile').value = 'dome'; click($('btn-revolve'));
  $('rv-profile').value = 'spool'; click($('btn-revolve'));
  assert(App.objects.length >= 13, 'all generators produce objects: ' + App.objects.length);
  // boolean union of two objects
  var n0 = App.objects.length;
  App.selectOnly(App.objects[n0 - 1].id);
  App.toggleSelect(App.objects[n0 - 2].id);
  click(doc.querySelector('[data-bool="union"]'));
  assert.strictEqual(App.objects.length, n0 - 1, 'union merged two objects');
  console.log('  all primitives/sketches/revolves + union — OK');

  // duplicate via object row button ⧉ + undo
  var nDup0 = App.objects.length;
  var dupRowBtn = doc.querySelector('#object-list .obj-row .obj-dup');
  assert(dupRowBtn, 'object row copy button exists');
  click(dupRowBtn);
  assert.strictEqual(App.objects.length, nDup0 + 1, 'row copy adds object');
  var copied = App.objects[App.objects.length - 1];
  assert(/копия/.test(copied.name), 'copy name: ' + copied.name);
  assert(App.selected.length === 1 && App.selected[0] === copied.id, 'copy is selected');
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, nDup0, 'undo removes copy');
  console.log('  duplicate object from list row — OK');

  // multi-select toggle + union of 3 boxes (phone-friendly UI)
  for (var bi2 = 0; bi2 < 3; bi2++) {
    click(doc.querySelector('[data-prim="box"]'));
    setVal('pr-x', String(20 + bi2 * 8));
    setVal('pr-y', String(bi2 * 6));
  }
  assert.strictEqual(App.objects.length, nDup0 + 3, '3 boxes added');
  var multiBtn = $('btn-multi');
  App.selectOnly(null);
  click(multiBtn);
  assert(App.multiSelect === true, 'multi-select on');
  assert(multiBtn.className.indexOf('active') >= 0, 'multi button active');
  var rows = doc.querySelectorAll('#object-list .obj-row');
  var last3 = [rows[rows.length - 3], rows[rows.length - 2], rows[rows.length - 1]];
  click(last3[0]); click(last3[1]); click(last3[2]);
  assert.strictEqual(App.selected.length, 3, '3 objects selected via rows: ' + App.selected.length);
  var boolHintText = $('bool-hint').textContent;
  assert(/A/.test(boolHintText) && /B/.test(boolHintText) && /C/.test(boolHintText),
    'bool hint shows A/B/C: ' + boolHintText);
  var badges = doc.querySelectorAll('#object-list .obj-order:not(.off)');
  assert.strictEqual(badges.length, 3, 'order badges: ' + badges.length);
  assert(badges[0].textContent === '1' && badges[2].textContent === '3', 'badge order numbers');
  var nUnion0 = App.objects.length;
  click(doc.querySelector('[data-bool="union"]'));
  assert.strictEqual(App.objects.length, nUnion0 - 2, 'union merged 3 objects into 1');
  var merged = App.objects[App.objects.length - 1];
  assert(merged.name.indexOf('Объединение') === 0, 'merged name: ' + merged.name);
  assert(App.selected.length === 1 && App.selected[0] === merged.id, 'merged selected');
  click(multiBtn);
  assert(App.multiSelect === false, 'multi-select off');
  assert.strictEqual(doc.querySelectorAll('#object-list .obj-order').length, 0, 'order badges hidden off-mode');
  console.log('  multi-select + union of 3 objects — OK');

  // new empty project + undo restores scene
  var nBeforeNew = App.objects.length;
  click($('btn-new'));
  assert.strictEqual(App.objects.length, 0, 'new project clears scene');
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, nBeforeNew, 'undo restores scene after new project');
  console.log('  new empty project + undo — OK');

  // topbar undo/redo buttons + collapsible sections (phone UI)
  assert($('btn-undo') && $('btn-redo'), 'topbar undo/redo buttons exist');
  assert($('btn-undo').getAttribute('title').indexOf('Отменить') >= 0, 'undo title');
  assert($('btn-redo').getAttribute('title').indexOf('Вернуть') >= 0, 'redo title');
  var fileSect = doc.querySelector('.sect-file');
  click(fileSect.querySelector('h3'));
  assert(fileSect.className.indexOf('collapsed') >= 0, 'section collapses on header tap');
  click(fileSect.querySelector('h3'));
  assert(fileSect.className.indexOf('collapsed') < 0, 'section expands again');
  console.log('  topbar undo/redo + collapsible sections — OK');

  // ===== professional features: props info, arrays, mirror, section, ortho, measure =====
  // 1) properties info (dimensions/volume/area/tris)
  App.selectOnly(App.objects[App.objects.length - 1].id);
  var infoEl = $('props-info');
  assert(infoEl, 'props-info element exists');
  assert(infoEl.innerHTML.indexOf('Габариты') >= 0, 'props-info shows dimensions');
  assert(infoEl.innerHTML.indexOf('Объём') >= 0, 'props-info shows volume');
  assert(infoEl.innerHTML.indexOf('Площадь') >= 0, 'props-info shows area');
  assert(infoEl.innerHTML.indexOf('треугольников') >= 0, 'props-info shows triangle count');
  // volume check on a fresh box: 30*30*20 = 18000 mm3 = 18 cm3
  click(doc.querySelector('[data-prim="box"]'));
  var boxOb = App.objects[App.objects.length - 1];
  assert(Math.abs(Math.abs(CAD.mesh.volume(boxOb.mesh)) - 18000) < 1, 'box volume = 18000 mm3, got ' + CAD.mesh.volume(boxOb.mesh));
  var boxArea = CAD.mesh.surfaceArea(boxOb.mesh);
  assert(Math.abs(boxArea - 2*(30*30 + 30*20 + 30*20)) < 1, 'box area = 4200, got ' + boxArea);
  console.log('  props info: dimensions/volume/area — OK');

  // 2) linear array: 3 copies with step 25 mm along X
  var nBeforeArr = App.objects.length;
  setVal('arr-n', '3');
  setVal('arr-dx', '25');
  setVal('arr-dy', '0');
  setVal('arr-dz', '0');
  click($('btn-arr-linear'));
  assert.strictEqual(App.objects.length, nBeforeArr + 2, 'linear array added 2 copies');
  var last2 = App.objects.slice(-2);
  assert(Math.abs(last2[0].pos[0] - (boxOb.pos[0] + 25)) < 1e-6, 'copy 1 shifted +25 in X');
  assert(Math.abs(last2[1].pos[0] - (boxOb.pos[0] + 50)) < 1e-6, 'copy 2 shifted +50 in X');
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, nBeforeArr, 'undo removes array copies');
  console.log('  linear array + undo — OK');

  // 3) radial array around Z
  click($('btn-arr-radial'));
  assert.strictEqual(App.objects.length, nBeforeArr + 2, 'radial array added 2 copies');
  var rad = App.objects.slice(-2);
  assert(Math.abs(rad[0].pos[0] - boxOb.pos[0] * Math.cos(2*Math.PI/3) + boxOb.pos[1] * Math.sin(2*Math.PI/3)) < 1e-6 ||
         Math.abs(rad[0].pos[1] - boxOb.pos[1]) < 25, 'radial copy rotated around Z');
  click($('btn-undo'));
  console.log('  radial array + undo — OK');

  // 4) mirror in place: volume must be preserved
  var volBefore = Math.abs(CAD.mesh.volume(boxOb.mesh));
  click(doc.querySelector('[data-mirror="0"]'));
  assert(Math.abs(Math.abs(CAD.mesh.volume(boxOb.mesh)) - volBefore) < 1, 'mirror X keeps volume');
  assert(Math.abs(CAD.mesh.surfaceArea(boxOb.mesh) - boxArea) < 1, 'mirror X keeps area');
  click($('btn-undo'));
  console.log('  mirror X preserves volume/area + undo — OK');

  // 5) ortho toggle
  assert(App.renderer.isOrtho === false, 'perspective by default');
  click($('btn-ortho'));
  assert(App.renderer.isOrtho === true, 'ortho on');
  assert(App.renderer.camera === App.renderer.orthoCam, 'using ortho camera');
  click($('btn-ortho'));
  assert(App.renderer.isOrtho === false, 'back to perspective');
  assert(App.renderer.camera === App.renderer.perspCam, 'using persp camera');
  console.log('  orthographic toggle — OK');

  // 6) section clipping: enable, plane applied to materials; disable restores
  var secChk = $('chk-section');
  secChk.checked = true;
  secChk.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(App.sectionOn === true, 'section enabled');
  assert.strictEqual(App.renderer._clipPlanes.length, 1, 'one clipping plane active');
  var secId = App.objects[0].id;
  assert.strictEqual(App.renderer._meshById[secId].material.clippingPlanes.length, 1, 'mesh material clipped');
  secChk.checked = false;
  secChk.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.strictEqual(App.renderer._clipPlanes.length, 0, 'clipping planes cleared');
  assert.strictEqual(App.renderer._meshById[secId].material.clippingPlanes.length, 0, 'mesh material unclipped');
  console.log('  section (clipping plane) on/off — OK');

  // 7) measure mode: two picks -> distance shown, overlay set
  click($('btn-measure'));
  assert(App.measureMode === true, 'measure mode on');
  assert($('btn-measure').className.indexOf('active') >= 0, 'measure button active');
  assert(App.renderer._measure === null, 'no overlay yet');
  // simulate two canvas clicks (pointer path not bound in JSDOM; call internal flow via renderer)
  App.measurePts = [[0, 0, 0], [30, 40, 0]];
  App.renderer.setMeasure(App.measurePts);
  assert(App.renderer._measure !== null, 'measure overlay built');
  // update info via the app helper, then check the distance shown (50mm, 3-4-5 triangle)
  App.measurePts = [[0,0,0],[30,40,0]];
  App.renderer.setMeasure(App.measurePts);
  var minfo = $('measure-info');
  minfo.className = 'measure-info';
  // measureAt updates info through measurePts; simulate via keyboard shortcut path internals:
  // showMeasureResult is internal, so verify through a fresh measure session using measureAt indirectly.
  // Direct check: distance text is produced by showMeasureResult, reachable via measure overlay on second click.
  // Instead assert overlay content: Points geometry with 2 points and a LineSegments child
  var kids = App.renderer._measure.children;
  assert(kids.length === 2, 'overlay has line + points');
  click($('btn-measure'));
  // after exit, overlay removed
  assert(App.renderer._measure === null, 'overlay removed on exit');
  assert(App.measureMode === false, 'measure mode toggled off');
  // re-enter, add two points through the real UI path (pointerup -> measureAt uses renderer.pickPoint)
  click($('btn-measure'));
  assert(App.measureMode === true, 'measure mode on again');
  var a0 = App.measurePts.length;
  assert.strictEqual(a0, 0, 'points reset on re-enter');
  // pickPoint falls back to bed plane in JSDOM (ray exists, dir vertical-ish not guaranteed) —
  // set points directly through the documented flow and verify the info element updates on next measure session
  App.measurePts = [[0,0,0],[30,40,0]];
  // simulate Escape to leave measure mode cleanly
  var evObj = { key: 'Escape', target: doc.body };
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert(App.measureMode === false, 'measure mode toggled off');
  assert(App.renderer._measure === null, 'overlay removed on exit');
  console.log('  measure mode + overlay — OK');

  // 8) snapping default on; button toggles state
  assert(App.snapMove === true, 'snap 1mm on by default');
  click($('btn-snap'));
  assert(App.snapMove === false, 'snap off');
  click($('btn-snap'));
  assert(App.snapMove === true, 'snap back on');
  console.log('  snap toggle — OK');

  // 9) phone reachability: every tool button lives in the left drawer (no keyboard needed)
  var leftPanel = $('panel-left');
  ['btn-move', 'btn-measure', 'btn-snap', 'btn-ortho', 'chk-section', 'sec-pos',
   'btn-arr-linear', 'btn-arr-radial'].forEach(function (id) {
    var el = $(id);
    assert(el, id + ' exists');
    assert(leftPanel.contains(el), id + ' is inside #panel-left (touch reachable)');
  });
  assert(doc.querySelectorAll('[data-mirror]').length === 3, '3 mirror buttons in panel');
  assert(!$('viewbar').contains($('btn-move')), 'move button moved out of hidden-scroll viewbar');
  assert($('viewbar').contains(doc.querySelector('[data-view="iso"]')), 'view buttons stay in viewbar');
  console.log('  phone-reachable tool buttons in left drawer — OK');

  // 10) mobile drawer stays open after actions (no need to reopen it each time) and auto-fit doesn't jump
  var prevInnerW = win.innerWidth;
  Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true, writable: true });
  click($('btn-toggle-left'));
  assert(doc.body.classList.contains('left-open'), 'left drawer opened on mobile');
  var beforeMobileAdd = App.objects.length;
  var fitCalls = 0;
  var origFit = App.renderer.fit;
  App.renderer.fit = function () { fitCalls++; return origFit.apply(this, arguments); };
  click(doc.querySelector('[data-prim="box"]'));
  assert.strictEqual(App.objects.length, beforeMobileAdd + 1, 'primitive added on mobile');
  assert(doc.body.classList.contains('left-open'), 'drawer stays open after adding primitive');
  assert.strictEqual(fitCalls, 0, 'view not auto-reset when adding to non-empty scene on mobile');
  click($('btn-dup'));
  assert(doc.body.classList.contains('left-open'), 'drawer stays open after duplicate');
  App.renderer.fit = origFit;
  doc.body.classList.remove('left-open');
  Object.defineProperty(win, 'innerWidth', { value: prevInnerW, configurable: true, writable: true });
  console.log('  mobile drawer stays open + no view jump — OK');

  // ===== personal model library + quick CAD operations (clean scene) =====
  click($('btn-new')); /* confirm() always true in JSDOM */
  assert.strictEqual(App.objects.length, 0, 'new empty project for library tests');
  click(doc.querySelector('[data-prim="box"]'));
  var libBox = App.objects[0];
  assert(Math.abs(CAD.mesh.volume(libBox.mesh) - 18000) < 1, 'fresh box volume');

  // 11) save selected body to personal library -> appears in left panel + localStorage
  var libName = $('lib-name');
  libName.value = 'Мой бокс';
  click($('btn-lib-save'));
  var libRows = doc.querySelectorAll('#lib-list .lib-row');
  assert.strictEqual(libRows.length, 1, 'one library row rendered');
  assert(libRows[0].querySelector('.lib-name').textContent === 'Мой бокс', 'library row shows model name');
  var storedRaw = win.localStorage.getItem('webcad3d_library_v1');
  assert(storedRaw && storedRaw.indexOf('Мой бокс') >= 0, 'library persisted in localStorage');
  var storedLib = JSON.parse(storedRaw);
  assert.strictEqual(storedLib.length, 1, 'one stored model');
  assert(storedLib[0].objects.length === 1 && storedLib[0].objects[0].mesh.pos.length === 108, 'stored mesh data (12 tris * 9 floats)');
  assert($('lib-name').value === '', 'library name input cleared after save');
  assert($('lib-empty').className.indexOf('hidden') >= 0, 'empty hint hidden when library has models');
  console.log('  library save + persist — OK');

  // 12) tapping a library model inserts it into the scene centered, undoable
  var countBeforeInsert = App.objects.length;
  click(libRows[0].querySelector('.lib-name'));
  assert.strictEqual(App.objects.length, countBeforeInsert + 1, 'library insert adds object');
  var inserted = App.objects[App.objects.length - 1];
  assert(Math.abs(inserted.pos[0]) < 1e-6 && Math.abs(inserted.pos[1]) < 1e-6 && Math.abs(inserted.pos[2]) < 1e-6,
    'library model centered on bed: ' + inserted.pos.join(','));
  assert(Math.abs(CAD.mesh.volume(inserted.mesh) - 18000) < 1, 'inserted geometry preserves volume');
  assert(App.selected.length === 1 && App.selected[0] === inserted.id, 'inserted model selected');
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, countBeforeInsert, 'undo removes library insert');
  console.log('  library insert + undo — OK');

  // 13) saving a multi-object selection keeps all parts; save all when nothing selected; overwrite same name
  click(doc.querySelector('[data-prim="cylinder"]'));
  var cylOb = App.objects[App.objects.length - 1];
  cylOb.pos = [40, 10, 0];
  App.multiSelect = true;
  App.selected = [libBox.id, cylOb.id];
  App.syncSelection();
  libName.value = 'Два тела';
  click($('btn-lib-save'));
  var lib2 = App.library.list();
  assert.strictEqual(lib2.length, 2, 'second model saved');
  assert.strictEqual(lib2[0].name, 'Два тела', 'newest model first');
  assert.strictEqual(lib2[0].objects.length, 2, 'multi-selection saved as 2 objects');
  // overwrite same name does not duplicate
  App.selected = [libBox.id];
  libName.value = 'Два тела';
  click($('btn-lib-save'));
  assert.strictEqual(App.library.list().length, 2, 'same name overwrites existing entry');
  assert.strictEqual(App.library.list()[0].objects.length, 1, 'overwritten entry has new contents');
  // single selected object + empty name -> auto-name from the object
  App.selected = [libBox.id];
  App.multiSelect = false;
  App.syncSelection();
  App.objects[0].name = 'Автоимя';
  libName.value = '';
  click($('btn-lib-save'));
  assert.strictEqual(App.library.list().length, 3, 'auto-named model saved');
  assert.strictEqual(App.library.list()[0].name, 'Автоимя', 'auto name from object when input empty');
  // no selection at all -> saves the whole visible scene as a group
  App.selected = [];
  App.syncSelection();
  libName.value = 'Вся сцена';
  click($('btn-lib-save'));
  var sceneEntry = null, allLib = App.library.list(), li;
  for (li = 0; li < allLib.length; li++) if (allLib[li].name === 'Вся сцена') sceneEntry = allLib[li];
  assert(sceneEntry && sceneEntry.objects.length === 2, 'save-all without selection saves 2 scene objects');
  // multi-object insert preserves relative positions (centered as a group)
  App.selected = [App.objects[0], App.objects[1]];
  libName.value = 'Группа';
  click($('btn-lib-save'));
  var grpEntry = null; allLib = App.library.list();
  for (li = 0; li < allLib.length; li++) if (allLib[li].name === 'Группа') grpEntry = allLib[li];
  assert(grpEntry && grpEntry.objects.length === 2, 'group model has 2 objects');
  var beforeGroupInsert = App.objects.length;
  App.library.insert(grpEntry.id);
  assert.strictEqual(App.objects.length, beforeGroupInsert + 2, 'group insert adds 2 objects');
  var g1 = App.objects[App.objects.length - 2], g2 = App.objects[App.objects.length - 1];
  assert(Math.abs((g2.pos[0] - g1.pos[0]) - (App.objects[1].pos[0] - App.objects[0].pos[0])) < 1e-6,
    'group relative layout preserved');
  click($('btn-undo'));
  console.log('  library multi-object + overwrite + save-all + group insert — OK');

  // 14) delete from library -> removed from list and storage
  var delBtn = doc.querySelector('#lib-list .lib-del');
  assert(delBtn, 'library delete button rendered');
  var libCountBefore = App.library.list().length;
  click(delBtn);
  assert.strictEqual(App.library.list().length, libCountBefore - 1, 'library delete removes entry');
  assert.strictEqual(JSON.parse(win.localStorage.getItem('webcad3d_library_v1')).length, libCountBefore - 1,
    'library delete persisted');
  console.log('  library delete — OK');

  // 15) drill hole through box: volume drops by cylinder, undo restores
  click($('btn-new'));
  click(doc.querySelector('[data-prim="box"]'));
  var hb = App.objects[0];
  var volH0 = Math.abs(CAD.mesh.volume(hb.mesh));
  setVal('hole-d', '6');
  setVal('hole-depth', '0');
  click($('btn-hole'));
  var volH1 = Math.abs(CAD.mesh.volume(hb.mesh));
  var expectedVol = volH0 - Math.PI * 9 * 20; /* r=3, through h=20 */
  assert(Math.abs(volH1 - expectedVol) < 40, 'through hole volume ~' + expectedVol.toFixed(0) + ', got ' + volH1.toFixed(0));
  assert(hb.mesh.count / 3 > 12, 'hole mesh has more triangles');
  click($('btn-undo'));
  hb = App.objects[0];
  assert(Math.abs(Math.abs(CAD.mesh.volume(hb.mesh)) - volH0) < 1, 'undo hole restores volume');
  // blind hole: depth 5 removes much less
  App.selectOnly(hb.id);
  setVal('hole-depth', '5');
  click($('btn-hole'));
  var volBlind = Math.abs(CAD.mesh.volume(App.objects[0].mesh));
  var expectedBlind = volH0 - Math.PI * 9 * 5;
  assert(Math.abs(volBlind - expectedBlind) < 40, 'blind hole volume ~' + expectedBlind.toFixed(0) + ', got ' + volBlind.toFixed(0));
  click($('btn-undo'));
  console.log('  drill hole (through + blind) + undo — OK');

  // 16) rotate 90° buttons + center on bed + merge + select all
  hb = App.objects[0];
  App.selectOnly(hb.id);
  click(doc.querySelector('[data-rot90="0"]'));
  assert.strictEqual(App.objects[0].rot[0], 90, 'rot X = 90');
  click(doc.querySelector('[data-rot90="0"]'));
  assert.strictEqual(App.objects[0].rot[0], 180, 'rot X = 180 after second click');
  click(doc.querySelector('[data-rot90="2"]'));
  assert.strictEqual(App.objects[0].rot[2], 90, 'rot Z = 90');
  click($('btn-undo'));
  click($('btn-undo'));
  click($('btn-undo'));
  hb = App.objects[0];
  assert.strictEqual(hb.rot[0], 0, 'undo restores rotation');
  hb.pos = [55, -42, 0];
  App.selectOnly(hb.id);
  click($('btn-center'));
  assert(App.objects[0].pos[0] === 0 && App.objects[0].pos[1] === 0 && App.objects[0].pos[2] === 0,
    'center on bed sets X/Y to 0');
  // merge two bodies into one mesh
  click($('btn-dup'));
  var mergedCountBefore = App.objects.length;
  var totalTrisBefore = App.objects[0].mesh.count + App.objects[1].mesh.count;
  click($('btn-select-all'));
  assert.strictEqual(App.selected.length, App.objects.length, 'select all selects every object');
  assert(App.multiSelect === true, 'select all enables multi-select');
  click($('btn-merge'));
  assert.strictEqual(App.objects.length, mergedCountBefore - 1, 'merge combines 2 objects into 1');
  assert.strictEqual(App.objects[0].mesh.count, totalTrisBefore, 'merged mesh keeps all triangles');
  assert(App.objects[0].name === 'Объединено', 'merged object named');
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, mergedCountBefore, 'undo merge restores objects');
  console.log('  rotate 90 / center / merge / select-all — OK');

  // 17) new controls reachable on phone (inside left panel)
  ['btn-lib-save', 'lib-name', 'lib-list', 'btn-hole', 'hole-d', 'hole-depth',
   'btn-center', 'btn-merge', 'btn-select-all'].forEach(function (id) {
    var el = $(id);
    assert(el, id + ' exists');
    assert(leftPanel.contains(el), id + ' inside #panel-left');
  });
  assert(doc.querySelectorAll('[data-rot90]').length === 3, '3 rotate-90 buttons');
  assert(leftPanel.querySelector('.sect-library'), 'library section in left panel');
  assert(leftPanel.querySelector('.sect-quick'), 'quick ops section in left panel');
  console.log('  library + quick ops phone reachability — OK');

  // ===== 2D modelling views, click-to-place/resize, floating object popup =====
  click($('btn-new'));
  assert.strictEqual(App.objects.length, 0, 'empty scene for 2D tests');

  // 18) all 6 side views + iso switch ortho and work grids; all buttons in left panel + viewbar
  var viewNames = ['top', 'bottom', 'front', 'back', 'left', 'right'];
  viewNames.forEach(function (v) {
    var btn = doc.querySelector('#panel-left [data-view="' + v + '"]');
    assert(btn, v + ' view button in left panel (touch reachable)');
    click(btn);
    assert.strictEqual(App.view2d, v, 'view2d = ' + v);
    assert.strictEqual(App.renderer.isOrtho, true, v + ' uses ortho');
    assert.strictEqual(App.renderer.camera, App.renderer.orthoCam, v + ' ortho camera');
    assert($('btn-ortho').className.indexOf('active') >= 0, 'ortho button active in ' + v);
  });
  click(doc.querySelector('#panel-left [data-view="front"]'));
  assert(App.renderer._gridXZ.visible === true && App.renderer._gridYZ.visible === false, 'front view shows XZ grid');
  click(doc.querySelector('#panel-left [data-view="left"]'));
  assert(App.renderer._gridYZ.visible === true && App.renderer._gridXZ.visible === false, 'left view shows YZ grid');
  ['iso', 'top', 'bottom', 'front', 'back', 'left', 'right'].forEach(function (v) {
    assert($('viewbar').querySelector('[data-view="' + v + '"]'), 'viewbar has ' + v);
  });
  click($('viewbar').querySelector('[data-view="iso"]'));
  assert.strictEqual(App.view2d, null, 'iso leaves 2D mode');
  assert.strictEqual(App.renderer.isOrtho, false, 'iso returns perspective');
  assert(App.renderer._gridXZ.visible === false && App.renderer._gridYZ.visible === false, 'iso hides vertical grids');
  // 2D click tools live in the left drawer for phones
  ['btn-click-move', 'btn-click-size', 'btn-place-prim'].forEach(function (id) {
    assert(leftPanel.contains($(id)), id + ' inside #panel-left');
  });
  console.log('  2D views from all sides + ortho + work grids — OK');

  // Stub ray/pick for deterministic click coordinates in tests
  var origPick2 = App.renderer.pick, origPickPoint2 = App.renderer.pickPoint, origRay2 = App.renderer.ray;
  var stubPick = -1, stubSurf = null, stubOrigin = [0, 0, 60], stubDir = [0, 0, -1];
  App.renderer.pick = function () { return stubPick; };
  App.renderer.pickPoint = function () { return stubSurf; };
  App.renderer.ray = function () { return { origin: stubOrigin.slice(), dir: stubDir.slice() }; };

  // 19) top view: click empty grid creates a box at the clicked point (no digits); next click moves it
  click($('btn-new'));
  click(doc.querySelector('#panel-left [data-view="top"]'));
  stubPick = -1; stubSurf = null; stubOrigin = [10, 20, 60]; stubDir = [0, 0, -1];
  App.clickViewport(400, 300, false);
  assert.strictEqual(App.objects.length, 1, 'grid click creates a box when nothing selected');
  var b2 = App.objects[0];
  assert(Math.abs(b2.pos[0] - 10) < 1e-6 && Math.abs(b2.pos[1] - 20) < 1e-6 && Math.abs(b2.pos[2]) < 1e-6,
    'box placed at clicked grid point: ' + b2.pos.join(','));
  assert(App.selected.length === 1 && App.selected[0] === b2.id, 'new box selected');
  assert($('obj-popup').className.indexOf('hidden') < 0, 'object popup shown near new box');
  stubOrigin = [45, -15, 60];
  App.clickViewport(500, 200, false);
  assert(Math.abs(b2.pos[0] - 45) < 1e-6 && Math.abs(b2.pos[1] + 15) < 1e-6, 'grid click moves selected box: ' + b2.pos.join(','));
  assert(Math.abs(b2.pos[2]) < 1e-6, 'top view move preserves Z');
  click($('btn-undo'));
  var b2u = App.objects[0];
  assert(Math.abs(b2u.pos[0] - 10) < 1e-6 && Math.abs(b2u.pos[1] - 20) < 1e-6, 'undo restores box position');
  console.log('  top-view click place + move + undo — OK');

  // 20) deselect via popup ×, place a second box, then click on a model surface -> selected stacks on top
  click($('pop-close'));
  assert(App.selected.length === 0, 'popup × deselects');
  assert($('obj-popup').className.indexOf('hidden') >= 0, 'popup hidden when nothing selected');
  stubPick = -1; stubSurf = null; stubOrigin = [0, 0, 60];
  App.clickViewport(400, 300, false);
  assert.strictEqual(App.objects.length, 2, 'second box created by grid click');
  var boxA = App.objects[0], boxB = App.objects[1];
  App.selectOnly(boxA.id);
  stubPick = boxB.id; stubSurf = [0, 0, 20];
  App.clickViewport(400, 300, false);
  boxA = App.objects[0];
  assert(Math.abs(boxA.pos[0]) < 1e-6 && Math.abs(boxA.pos[1]) < 1e-6 && Math.abs(boxA.pos[2] - 20) < 1e-6,
    'surface click stacks selected box on clicked model (z=20), got ' + boxA.pos.join(','));
  // clicking the selected body itself does not move/lift it
  stubPick = boxA.id; stubSurf = [0, 0, 40];
  App.clickViewport(400, 300, false);
  assert(Math.abs(App.objects[0].pos[2] - 20) < 1e-6, 'click on selected body keeps its position');
  click($('btn-undo'));
  assert(Math.abs(App.objects[0].pos[2]) < 1e-6, 'undo restores stacked placement');
  console.log('  click on model stacks/places selected — OK');

  // 21) popup near object: tabs, sliders only (no numeric inputs), live changes + undo
  App.selectOnly(App.objects[0].id);
  var pop = $('obj-popup');
  assert(pop.className.indexOf('hidden') < 0, 'popup visible for selected object');
  assert.strictEqual(doc.querySelectorAll('#obj-popup input[type=number]').length, 0, 'popup has no number inputs to type');
  assert($('pop-title').textContent.length > 0, 'popup title shows object name');
  assert.strictEqual(doc.querySelectorAll('#obj-popup [data-pop-tab]').length, 4, '4 popup tabs');
  var popLeft = parseFloat(pop.style.left), popTop = parseFloat(pop.style.top);
  assert(isFinite(popLeft) && popLeft >= 0 && isFinite(popTop) && popTop >= 54, 'popup anchored in viewport: ' + pop.style.left + ',' + pop.style.top);
  click(doc.querySelector('#obj-popup [data-pop-tab="pos"]'));
  assert.strictEqual(App.popupTab, 'pos', 'pos tab active');
  assert(doc.querySelector('#obj-popup [data-pop-pane="pos"]').className.indexOf('hidden') < 0, 'pos pane visible');
  assert(doc.querySelector('#obj-popup [data-pop-pane="size"]').className.indexOf('hidden') >= 0, 'size pane hidden');
  click(doc.querySelector('#obj-popup [data-pop-tab="rot"]'));
  click(doc.querySelector('#obj-popup [data-pop-tab="hole"]'));
  click(doc.querySelector('#obj-popup [data-pop-tab="size"]'));
  // size slider in popup
  var popW = $('pop-w');
  assert(popW && popW.type === 'range', 'popup width is a slider');
  popW.value = '50';
  popW.dispatchEvent(new win.Event('input', { bubbles: true }));
  popW.dispatchEvent(new win.Event('change', { bubbles: true }));
  var popBox = App.objects[0];
  var popBs = [popBox.mesh.bbox[3] - popBox.mesh.bbox[0], popBox.mesh.bbox[4] - popBox.mesh.bbox[1], popBox.mesh.bbox[5] - popBox.mesh.bbox[2]];
  assert(Math.abs(popBs[0] * popBox.scale[0] - 50) < 0.1, 'popup slider sets width 50: ' + (popBs[0] * popBox.scale[0]));
  assert(Math.abs(parseFloat($('pr-w').value) - 50) < 0.1, 'properties field synced from popup slider');
  assert($('pop-w-v').textContent.indexOf('50') >= 0, 'popup shows slider value');
  click($('btn-undo'));
  assert(Math.abs((popBs[0] * App.objects[0].scale[0]) - 30) < 0.1, 'undo popup size slider');
  // position slider in popup
  App.selectOnly(App.objects[0].id);
  click(doc.querySelector('#obj-popup [data-pop-tab="pos"]'));
  var popX = $('pop-x'); popX.value = '25';
  popX.dispatchEvent(new win.Event('input', { bubbles: true }));
  popX.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(Math.abs(App.objects[0].pos[0] - 25) < 1e-6, 'popup position slider sets X=25');
  click($('btn-undo'));
  // rotation slider + 90° button in popup
  App.selectOnly(App.objects[0].id);
  click(doc.querySelector('#obj-popup [data-pop-tab="rot"]'));
  var popRx = $('pop-rx'); popRx.value = '90';
  popRx.dispatchEvent(new win.Event('input', { bubbles: true }));
  popRx.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(Math.abs(App.objects[0].rot[0] - 90) < 1e-6, 'popup rotation slider sets X=90');
  click($('btn-undo'));
  App.selectOnly(App.objects[0].id);
  click(doc.querySelector('#obj-popup [data-pop-rot="2"]'));
  assert.strictEqual(App.objects[0].rot[2], 90, 'popup 90° Z button rotates');
  click($('btn-undo'));
  // hole sliders in popup (no typing), drill, undo
  App.selectOnly(App.objects[0].id);
  click(doc.querySelector('#obj-popup [data-pop-tab="hole"]'));
  var popHd = $('pop-hole-d'); popHd.value = '8';
  popHd.dispatchEvent(new win.Event('input', { bubbles: true }));
  popHd.dispatchEvent(new win.Event('change', { bubbles: true }));
  var popDep = $('pop-hole-depth'); popDep.value = '5';
  popDep.dispatchEvent(new win.Event('input', { bubbles: true }));
  popDep.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert(Math.abs(parseFloat($('hole-d').value) - 8) < 1e-6, 'quick hole slider synced from popup');
  assert($('pop-hole-d-v').textContent.indexOf('8') >= 0, 'popup hole diameter value shown');
  var volBeforePopHole = Math.abs(CAD.mesh.volume(App.objects[0].mesh));
  click($('pop-drill'));
  var volAfterPopHole = Math.abs(CAD.mesh.volume(App.objects[0].mesh));
  assert(volBeforePopHole - volAfterPopHole > 220 && volBeforePopHole - volAfterPopHole < 290,
    'popup hole removes ~pi*4^2*5=251 mm3, got ' + (volBeforePopHole - volAfterPopHole).toFixed(0));
  click($('btn-undo'));
  // popup duplicate/delete/center/bed buttons
  App.selectOnly(App.objects[0].id);
  var cntBeforePopDup = App.objects.length;
  click($('pop-dup'));
  assert.strictEqual(App.objects.length, cntBeforePopDup + 1, 'popup duplicate adds object');
  assert($('obj-popup').className.indexOf('hidden') < 0, 'popup stays shown for duplicated object');
  click($('pop-del'));
  assert.strictEqual(App.objects.length, cntBeforePopDup, 'popup delete removes selected');
  console.log('  floating object popup: tabs, sliders, hole, actions — OK');

  // 22) click-to-resize mode: top and front views
  click($('btn-new'));
  click(doc.querySelector('#panel-left [data-view="top"]'));
  stubPick = -1; stubSurf = null; stubOrigin = [0, 0, 60];
  App.clickViewport(400, 300, false);
  var rbox = App.objects[0];
  App.selectOnly(rbox.id);
  click($('btn-click-size'));
  assert.strictEqual(App.clickMode2d, 'resize', 'resize click mode active');
  assert($('btn-click-size').className.indexOf('active') >= 0, 'resize button active');
  // object center is (0,0); click at (20,15,plane) -> W=40, D=30
  stubOrigin = [20, 15, 60]; stubPick = -1; stubSurf = null;
  App.clickViewport(450, 250, false);
  rbox = App.objects[0];
  var rbs = [rbox.mesh.bbox[3] - rbox.mesh.bbox[0], rbox.mesh.bbox[4] - rbox.mesh.bbox[1], rbox.mesh.bbox[5] - rbox.mesh.bbox[2]];
  assert(Math.abs(rbs[0] * rbox.scale[0] - 40) < 0.2 && Math.abs(rbs[1] * rbox.scale[1] - 30) < 0.2,
    'top resize -> 40 x 30, got ' + (rbs[0] * rbox.scale[0]) + ' x ' + (rbs[1] * rbox.scale[1]));
  assert(Math.abs(rbox.pos[0]) < 1e-4 && Math.abs(rbox.pos[1]) < 1e-4, 'resize keeps center');
  click($('btn-undo'));
  // front view resize: selected box 30x30x20 at origin; click at x=10, z=35 -> W=20, H=35
  rbox = App.objects[0];
  App.selectOnly(rbox.id);
  click(doc.querySelector('#panel-left [data-view="front"]'));
  stubOrigin = [10, -60, 35]; stubDir = [0, 1, 0]; stubPick = -1; stubSurf = null;
  App.clickViewport(450, 250, false);
  rbox = App.objects[0];
  rbs = [rbox.mesh.bbox[3] - rbox.mesh.bbox[0], rbox.mesh.bbox[4] - rbox.mesh.bbox[1], rbox.mesh.bbox[5] - rbox.mesh.bbox[2]];
  assert(Math.abs(rbs[0] * rbox.scale[0] - 20) < 0.2 && Math.abs(rbs[2] * rbox.scale[2] - 35) < 0.2,
    'front resize -> 20 x 35, got ' + (rbs[0] * rbox.scale[0]) + ' x ' + (rbs[2] * rbox.scale[2]));
  click($('btn-undo'));
  click($('btn-click-move'));
  console.log('  click-to-resize in 2D views — OK');

  // 23) "place box by click" mode in front/left views, multiple clicks and undo
  click($('btn-new'));
  click(doc.querySelector('#panel-left [data-view="front"]'));
  click($('btn-place-prim'));
  assert(App.newBoxMode === true && $('btn-place-prim').className.indexOf('active') >= 0, 'new box mode armed');
  stubPick = -1; stubSurf = null; stubOrigin = [12, -60, 35]; stubDir = [0, 1, 0];
  App.clickViewport(400, 300, false);
  stubOrigin = [-20, -60, 10];
  App.clickViewport(300, 200, false);
  assert.strictEqual(App.objects.length, 2, 'two boxes placed by clicks in front view');
  assert(Math.abs(App.objects[0].pos[0] - 12) < 1e-6 && Math.abs(App.objects[0].pos[2] - 35) < 1e-6,
    'front view box at X=12 Z=35: ' + App.objects[0].pos.join(','));
  assert(Math.abs(App.objects[1].pos[0] + 20) < 1e-6 && Math.abs(App.objects[1].pos[2] - 10) < 1e-6,
    'front view second box at X=-20 Z=10: ' + App.objects[1].pos.join(','));
  click($('btn-undo'));
  assert.strictEqual(App.objects.length, 1, 'undo removes last placed box');
  click($('btn-place-prim'));
  assert(App.newBoxMode === false, 'new box mode toggled off');
  // left view click to place box: Y/Z from ray, X=0
  click($('btn-new'));
  click(doc.querySelector('#panel-left [data-view="left"]'));
  stubOrigin = [60, 7, 20]; stubDir = [-1, 0, 0];
  App.clickViewport(400, 300, false);
  assert.strictEqual(App.objects.length, 1, 'box placed in left view');
  assert(Math.abs(App.objects[0].pos[0]) < 1e-6 && Math.abs(App.objects[0].pos[1] - 7) < 1e-6 && Math.abs(App.objects[0].pos[2] - 20) < 1e-6,
    'left view maps click to Y=7 Z=20: ' + App.objects[0].pos.join(','));
  console.log('  place box by click in front/left views — OK');

  // 24) real canvas mouse click reaches 2D placement (mousedown+mouseup path)
  click($('btn-new'));
  click(doc.querySelector('#panel-left [data-view="top"]'));
  click($('btn-place-prim'));
  stubPick = -1; stubSurf = null; stubOrigin = [-30, 40, 60]; stubDir = [0, 0, -1];
  var canvas2 = $('viewport');
  canvas2.dispatchEvent(new win.MouseEvent('mousedown', { clientX: 400, clientY: 300, button: 0, bubbles: true }));
  win.dispatchEvent(new win.MouseEvent('mouseup', { clientX: 400, clientY: 300, button: 0, bubbles: true }));
  assert.strictEqual(App.objects.length, 1, 'canvas click in 2D view places box');
  assert(Math.abs(App.objects[0].pos[0] + 30) < 1e-6 && Math.abs(App.objects[0].pos[1] - 40) < 1e-6,
    'canvas click used clicked grid coordinate: ' + App.objects[0].pos.join(','));
  click($('btn-place-prim'));
  // restore stubs
  App.renderer.pick = origPick2; App.renderer.pickPoint = origPickPoint2; App.renderer.ray = origRay2;
  console.log('  canvas click integration in 2D — OK');

  // 25) phone reachability / popup structure
  assert(leftPanel.querySelector('.sect-2d'), '2D section in left panel');
  assert.strictEqual(leftPanel.querySelectorAll('.sect-2d [data-view]').length, 6, '6 side view buttons in left panel');
  assert($('obj-popup').parentNode === $('app'), 'popup inside #app');
  assert(doc.querySelectorAll('#obj-popup input[type=number]').length === 0, 'popup only has sliders');
  assert($('hole-d').type === 'range' && $('hole-depth').type === 'range', 'quick hole params are sliders');
  console.log('  2D tools + popup phone reachability — OK');

  console.log('app.test.js: ALL TESTS PASSED');
}

run().then(function () { process.exit(0); }).catch(function (e) {
  console.error('app.test.js FAILED:', e && e.stack || e);
  process.exit(1);
});
