/*
 * WebCAD 3D — WebGL 1 renderer (no extensions required, works in WebView 67).
 * Draws: bed grid/axes, shaded meshes with edge overlay, G-code toolpath preview.
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var M4 = CAD.M4, V3 = CAD.V3;

  var MESH_VS = [
    'attribute vec3 aPos;',
    'attribute vec3 aNorm;',
    'uniform mat4 uModel;',
    'uniform mat4 uVP;',
    'uniform mat3 uNormMat;',
    'varying vec3 vN;',
    'void main() {',
    '  vec4 wp = uModel * vec4(aPos, 1.0);',
    '  vN = uNormMat * aNorm;',
    '  gl_Position = uVP * wp;',
    '}'
  ].join('\n');

  var MESH_FS = [
    'precision mediump float;',
    'varying vec3 vN;',
    'uniform vec3 uColor;',
    'uniform float uUnlit;',
    'void main() {',
    '  vec3 N = normalize(vN);',
    '  if (!gl_FrontFacing) N = -N;',
    '  vec3 L1 = normalize(vec3(0.45, 0.55, 0.85));',
    '  vec3 L2 = normalize(vec3(-0.6, -0.45, 0.55));',
    '  float d1 = max(dot(N, L1), 0.0);',
    '  float d2 = max(dot(N, L2), 0.0);',
    '  float hemi = 0.32 + 0.20 * (N.z * 0.5 + 0.5);',
    '  vec3 col = uColor * (hemi + 0.68 * d1 + 0.22 * d2);',
    '  gl_FragColor = vec4(mix(col, uColor, uUnlit), 1.0);',
    '}'
  ].join('\n');

  var LINE_VS = [
    'attribute vec3 aPos;',
    'attribute vec3 aColor;',
    'uniform mat4 uVP;',
    'varying vec3 vC;',
    'void main() {',
    '  vC = aColor;',
    '  gl_Position = uVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var LINE_FS = [
    'precision mediump float;',
    'varying vec3 vC;',
    'void main() {',
    '  gl_FragColor = vec4(vC, 1.0);',
    '}'
  ].join('\n');

  function compile(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('Shader compile error: ' + log);
    }
    return sh;
  }
  function makeProgram(gl, vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('Program link error: ' + gl.getProgramInfoLog(p));
    }
    return p;
  }

  function Renderer(canvas) {
    this.canvas = canvas;
    var opts = { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: false };
    /* Prefer WebGL 2 (faster, modern drivers), fall back to WebGL 1 for old
       Android WebView / GPUs. Shaders are GLSL ES 1.00, valid in both contexts. */
    var gl = null;
    this.glVersion = 0;
    try {
      gl = canvas.getContext('webgl2', opts);
      if (gl) this.glVersion = 2;
    } catch (e2) { gl = null; }
    if (!gl) {
      gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
      if (gl) this.glVersion = 1;
    }
    if (!gl) throw new Error('WebGL недоступен в этом WebView');
    this.gl = gl;
    this.meshProg = makeProgram(gl, MESH_VS, MESH_FS);
    this.lineProg = makeProgram(gl, LINE_VS, LINE_FS);
    this.mLoc = {
      aPos: gl.getAttribLocation(this.meshProg, 'aPos'),
      aNorm: gl.getAttribLocation(this.meshProg, 'aNorm'),
      uModel: gl.getUniformLocation(this.meshProg, 'uModel'),
      uVP: gl.getUniformLocation(this.meshProg, 'uVP'),
      uNormMat: gl.getUniformLocation(this.meshProg, 'uNormMat'),
      uColor: gl.getUniformLocation(this.meshProg, 'uColor'),
      uUnlit: gl.getUniformLocation(this.meshProg, 'uUnlit')
    };
    this.lLoc = {
      aPos: gl.getAttribLocation(this.lineProg, 'aPos'),
      aColor: gl.getAttribLocation(this.lineProg, 'aColor'),
      uVP: gl.getUniformLocation(this.lineProg, 'uVP')
    };
    this.cam = { target: [0, 0, 10], dist: 200, yaw: -Math.PI / 4, pitch: 0.52, fov: 40 * Math.PI / 180 };
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.gridBuf = null;
    this.gridCount = 0;
    this.axisBuf = null;
    this.axisCount = 0;
    this.previewRef = null;
    this.previewLayer = -1;
    this.previewPos = null;
    this.previewCol = null;
    this.previewCount = 0;
    this.showGrid = true;
    this.showEdges = true;
    this._buildStatic();
  }

  Renderer.prototype._buildStatic = function () {
    var gl = this.gl;
    var g = [], a = [], i;
    var half = 110, step = 10;
    for (i = -half; i <= half; i += step) {
      var major = (i % 50 === 0);
      var c = major ? 0.30 : 0.19;
      /* lines along X at y=i */
      g.push(-half, i, 0, c, c, c, half, i, 0, c, c, c);
      /* lines along Y at x=i */
      g.push(i, -half, 0, c, c, c, i, half, 0, c, c, c);
    }
    /* bed outline */
    var bc = 0.42;
    g.push(-half, -half, 0, bc, bc, bc, half, -half, 0, bc, bc, bc);
    g.push(half, -half, 0, bc, bc, bc, half, half, 0, bc, bc, bc);
    g.push(half, half, 0, bc, bc, bc, -half, half, 0, bc, bc, bc);
    g.push(-half, half, 0, bc, bc, bc, -half, -half, 0, bc, bc, bc);
    this.gridBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW);
    this.gridCount = g.length / 6;

    var L = 40;
    /* X red, Y green, Z blue (centered at origin) */
    a.push(0, 0, 0.02, 1.0, 0.35, 0.35, L, 0, 0.02, 1.0, 0.35, 0.35);
    a.push(0, 0, 0.02, 0.4, 0.95, 0.45, 0, L, 0.02, 0.4, 0.95, 0.45);
    a.push(0, 0, 0.02, 0.4, 0.65, 1.0, 0, 0, L, 0.4, 0.65, 1.0);
    this.axisBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.axisBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW);
    this.axisCount = a.length / 6;
  };

  Renderer.prototype.resize = function () {
    var c = this.canvas;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    var w = Math.max(1, c.clientWidth | 0), h = Math.max(1, c.clientHeight | 0);
    /* phone/tablet optimisation: cap the framebuffer at ~1.8 MP so huge
       high-DPI screens stay smooth on weak GPUs */
    var maxPx = 1800000;
    if (w * h * dpr * dpr > maxPx) dpr = Math.max(1, Math.sqrt(maxPx / (w * h)));
    var pw = Math.floor(w * dpr), ph = Math.floor(h * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw; c.height = ph;
    }
    this.width = pw; this.height = ph; this.dpr = dpr;
    this.cssWidth = w; this.cssHeight = h;
  };

  /* ---------- camera ---------- */
  Renderer.prototype.computeView = function () {
    var cam = this.cam;
    var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    var eye = [
      cam.target[0] + cam.dist * cp * Math.cos(cam.yaw),
      cam.target[1] + cam.dist * cp * Math.sin(cam.yaw),
      cam.target[2] + cam.dist * sp
    ];
    var near = Math.max(0.3, cam.dist / 200);
    var far = cam.dist * 30 + 2000;
    var aspect = this.width / Math.max(1, this.height);
    var view = M4.lookAt(eye, cam.target, [0, 0, 1]);
    var proj = M4.perspective(cam.fov, aspect, near, far);
    return { eye: eye, view: view, proj: proj, vp: M4.multiply(proj, view), vpInv: M4.invert(M4.multiply(proj, view)) };
  };

  Renderer.prototype.orbit = function (dx, dy) {
    var cam = this.cam;
    cam.yaw -= dx * 0.008;
    cam.pitch += dy * 0.008;
    var lim = 1.52;
    if (cam.pitch > lim) cam.pitch = lim;
    if (cam.pitch < -lim) cam.pitch = -lim;
  };
  Renderer.prototype.pan = function (dx, dy) {
    var cam = this.cam;
    var c = this.computeView();
    var fwd = V3.norm(V3.sub(cam.target, c.eye));
    var right = V3.norm(V3.cross(fwd, [0, 0, 1]));
    var up = V3.cross(right, fwd);
    var k = 2 * cam.dist * Math.tan(cam.fov / 2) / Math.max(1, this.cssHeight || this.height);
    for (var i = 0; i < 3; i++) {
      cam.target[i] += -right[i] * dx * k + up[i] * dy * k;
    }
  };
  Renderer.prototype.zoom = function (factor) {
    var cam = this.cam;
    cam.dist *= factor;
    if (cam.dist < 5) cam.dist = 5;
    if (cam.dist > 4000) cam.dist = 4000;
  };
  Renderer.prototype.fit = function (bbox) {
    var cam = this.cam;
    if (!bbox) { bbox = [-20, -20, 0, 20, 20, 20]; }
    var cx = (bbox[0] + bbox[3]) / 2, cy = (bbox[1] + bbox[4]) / 2, cz = (bbox[2] + bbox[5]) / 2;
    var dx = bbox[3] - bbox[0], dy = bbox[4] - bbox[1], dz = bbox[5] - bbox[2];
    var radius = Math.sqrt(dx * dx + dy * dy + dz * dz) / 2;
    if (radius < 5) radius = 5;
    cam.target = [cx, cy, cz];
    cam.dist = radius / Math.tan(cam.fov / 2) * 1.25;
    if (cam.dist < 25) cam.dist = 25;
  };
  Renderer.prototype.setView = function (name) {
    var cam = this.cam;
    if (name === 'iso') { cam.yaw = -Math.PI / 4; cam.pitch = 0.62; }
    else if (name === 'front') { cam.yaw = -Math.PI / 2; cam.pitch = 0; }
    else if (name === 'top') { cam.yaw = -Math.PI / 2; cam.pitch = 1.52; }
    else if (name === 'right') { cam.yaw = 0; cam.pitch = 0; }
    else if (name === 'back') { cam.yaw = Math.PI / 2; cam.pitch = 0; }
    else if (name === 'left') { cam.yaw = Math.PI; cam.pitch = 0; }
  };

  /* ray for screen position (CSS pixels relative to canvas) */
  Renderer.prototype.ray = function (sx, sy) {
    var c = this.computeView();
    var nx = (sx / (this.cssWidth || this.width)) * 2 - 1;
    var ny = 1 - (sy / (this.cssHeight || this.height)) * 2;
    var p0 = [nx, ny, -1], p1 = [nx, ny, 1];
    function unproj(v) {
      var x = c.vpInv[0] * v[0] + c.vpInv[4] * v[1] + c.vpInv[8] * v[2] + c.vpInv[12];
      var y = c.vpInv[1] * v[0] + c.vpInv[5] * v[1] + c.vpInv[9] * v[2] + c.vpInv[13];
      var z = c.vpInv[2] * v[0] + c.vpInv[6] * v[1] + c.vpInv[10] * v[2] + c.vpInv[14];
      var w = c.vpInv[3] * v[0] + c.vpInv[7] * v[1] + c.vpInv[11] * v[2] + c.vpInv[15];
      return [x / w, y / w, z / w];
    }
    var a = unproj(p0), b = unproj(p1);
    return { origin: a, dir: V3.norm(V3.sub(b, a)) };
  };

  function rayAABB(o, d, b) {
    var tmin = 0, tmax = 1e30;
    for (var i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-12) {
        if (o[i] < b[i] || o[i] > b[i + 3]) return false;
      } else {
        var t1 = (b[i] - o[i]) / d[i], t2 = (b[i + 3] - o[i]) / d[i];
        if (t1 > t2) { var t = t1; t1 = t2; t2 = t; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return false;
      }
    }
    return true;
  }
  function rayTri(o, d, a, b, c) {
    var e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    var e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    var px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    var det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-9 && det < 1e-9) return -1;
    var inv = 1 / det;
    var tx = o[0] - a[0], ty = o[1] - a[1], tz = o[2] - a[2];
    var u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    var qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    var v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) return -1;
    var t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    return t > 0 ? t : -1;
  }

  /* Returns id of the nearest object hit (objects: [{id, mesh, matrix}]) */
  Renderer.prototype.pick = function (sx, sy, objects) {
    var ray = this.ray(sx, sy);
    var best = -1, bestT = 1e30;
    for (var i = 0; i < objects.length; i++) {
      var ob = objects[i];
      if (!ob.visible) continue;
      var inv = M4.invert(ob.matrix);
      var o = M4.transformPoint(inv, ray.origin);
      var d = M4.transformDir(inv, ray.dir);
      var dl = V3.len(d);
      if (dl < 1e-12) continue;
      d = [d[0] / dl, d[1] / dl, d[2] / dl];
      var b = ob.mesh.bbox;
      if (!rayAABB(o, d, [b[0] - 0.01, b[1] - 0.01, b[2] - 0.01, b[3] + 0.01, b[4] + 0.01, b[5] + 0.01])) continue;
      var pos = ob.mesh.pos, cnt = ob.mesh.count;
      for (var t = 0; t + 2 < cnt; t += 3) {
        var i0 = t * 3, i1 = (t + 1) * 3, i2 = (t + 2) * 3;
        var hit = rayTri(o, d,
          [pos[i0], pos[i0 + 1], pos[i0 + 2]],
          [pos[i1], pos[i1 + 1], pos[i1 + 2]],
          [pos[i2], pos[i2 + 1], pos[i2 + 2]]);
        if (hit > 0 && hit < bestT) { bestT = hit; best = ob.id; }
      }
    }
    return best;
  };

  /* ---------- GPU buffers ---------- */
  Renderer.prototype._meshGpu = function (mesh) {
    var gl = this.gl;
    if (!mesh._gpu) {
      var g = { pos: gl.createBuffer(), norm: gl.createBuffer(), edge: null, edgeCount: 0 };
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pos);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.norm);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.norm, gl.STATIC_DRAW);
      mesh._gpu = g;
    }
    if (this.showEdges && !mesh._gpu.edge) {
      var edges = CAD.mesh.computeEdges(mesh);
      if (edges.length > 0) {
        mesh._gpu.edge = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh._gpu.edge);
        gl.bufferData(gl.ARRAY_BUFFER, edges, gl.STATIC_DRAW);
        mesh._gpu.edgeCount = edges.length / 3;
      }
    }
    return mesh._gpu;
  };

  Renderer.prototype.setPreview = function (data, layerIndex) {
    if (data !== this.previewRef || layerIndex !== this.previewLayer) {
      this.previewRef = data;
      this.previewLayer = layerIndex;
      this._previewDirty = true;
    }
  };

  Renderer.prototype._updatePreviewBuffers = function () {
    var gl = this.gl, data = this.previewRef;
    if (!data || !this._previewDirty) return;
    var layer = this.previewLayer;
    if (layer < 0) layer = data.layers - 1;
    var end = data.layerOffsets[Math.min(layer + 1, data.layerOffsets.length - 1)];
    if (end === undefined) end = data.count;
    if (end > data.count) end = data.count;
    if (!this.previewPos) {
      this.previewPos = gl.createBuffer();
      this.previewCol = gl.createBuffer();
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.previewPos);
    gl.bufferData(gl.ARRAY_BUFFER, data.positions.subarray(0, end * 3), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.previewCol);
    gl.bufferData(gl.ARRAY_BUFFER, data.colors.subarray(0, end * 3), gl.DYNAMIC_DRAW);
    this.previewCount = end;
    this._previewDirty = false;
  };

  /* ---------- draw helpers ---------- */
  /* colorBuf === buf for interleaved [pos3, col3] vertex data (stride 24, color offset 12). */
  Renderer.prototype._drawLines = function (buf, count, vp, color, colorBuf, stride, colorOffset) {
    var gl = this.gl, l = this.lLoc;
    stride = stride || 0;
    colorOffset = colorOffset || 0;
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(l.uVP, false, new Float32Array(vp));
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(l.aPos);
    gl.vertexAttribPointer(l.aPos, 3, gl.FLOAT, false, stride, 0);
    if (colorBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuf);
      gl.enableVertexAttribArray(l.aColor);
      gl.vertexAttribPointer(l.aColor, 3, gl.FLOAT, false, stride, colorOffset);
      gl.drawArrays(gl.LINES, 0, count);
      gl.disableVertexAttribArray(l.aColor);
    } else {
      gl.disableVertexAttribArray(l.aColor);
      gl.vertexAttrib3f(l.aColor, color[0], color[1], color[2]);
      gl.drawArrays(gl.LINES, 0, count);
    }
  };

  /* state: {objects:[{id,mesh,matrix,color,selected,visible}], preview: data|null, previewLayer} */
  Renderer.prototype.render = function (state) {
    var gl = this.gl;
    this.resize();
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0.075, 0.09, 0.115, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    var cv = this.computeView();
    var vpF = new Float32Array(cv.vp);

    /* grid & axes: interleaved [x,y,z,r,g,b] vertex data */
    if (this.showGrid) {
      this._drawLines(this.gridBuf, this.gridCount, cv.vp, null, this.gridBuf, 24, 12);
    }
    this._drawLines(this.axisBuf, this.axisCount, cv.vp, null, this.axisBuf, 24, 12);

    var preview = state.preview;
    if (preview) {
      this._updatePreviewBuffers();
      if (this.previewCount > 0) {
        this._drawLines(this.previewPos, this.previewCount, cv.vp, [1, 1, 1], this.previewCol);
      }
      return;
    }

    /* meshes */
    var m = this.mLoc;
    gl.useProgram(this.meshProg);
    gl.uniformMatrix4fv(m.uVP, false, vpF);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.0, 1.0);
    var i;
    for (i = 0; i < state.objects.length; i++) {
      var ob = state.objects[i];
      if (!ob.visible) continue;
      var gpu = this._meshGpu(ob.mesh);
      gl.uniformMatrix4fv(m.uModel, false, new Float32Array(ob.matrix));
      gl.uniformMatrix3fv(m.uNormMat, false, new Float32Array(M4.normalMatrix(ob.matrix)));
      var col = ob.color;
      if (ob.selected) col = [Math.min(1, col[0] * 0.55 + 0.52), Math.min(1, col[1] * 0.55 + 0.40), Math.min(1, col[2] * 0.55 + 0.14)];
      gl.uniform3f(m.uColor, col[0], col[1], col[2]);
      gl.uniform1f(m.uUnlit, 0.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.pos);
      gl.enableVertexAttribArray(m.aPos);
      gl.vertexAttribPointer(m.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.norm);
      gl.enableVertexAttribArray(m.aNorm);
      gl.vertexAttribPointer(m.aNorm, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, ob.mesh.count);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    /* edges */
    if (this.showEdges) {
      for (i = 0; i < state.objects.length; i++) {
        var ob2 = state.objects[i];
        if (!ob2.visible) continue;
        var g2 = this._meshGpu(ob2.mesh);
        if (!g2.edge || g2.edgeCount === 0) continue;
        this._drawEdgesWorld(ob2, vpF, ob2.selected ? [1.0, 0.78, 0.30] : [0.04, 0.05, 0.07]);
      }
    }
  };

  Renderer.prototype._drawEdgesWorld = function (ob, vp, color) {
    var gl = this.gl;
    var cache = ob.__edgeCache;
    if (!cache || cache.ver !== ob.ver) {
      if (cache && cache.buf) gl.deleteBuffer(cache.buf);
      var e = ob.mesh.edges;
      var n = e.length / 3;
      var w = new Float32Array(n * 3);
      var mat = ob.matrix;
      for (var i = 0; i < n; i++) {
        var x = e[i * 3], y = e[i * 3 + 1], z = e[i * 3 + 2];
        w[i * 3] = mat[0] * x + mat[4] * y + mat[8] * z + mat[12];
        w[i * 3 + 1] = mat[1] * x + mat[5] * y + mat[9] * z + mat[13];
        w[i * 3 + 2] = mat[2] * x + mat[6] * y + mat[10] * z + mat[14];
      }
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, w, gl.DYNAMIC_DRAW);
      cache = { buf: buf, count: n, ver: ob.ver };
      ob.__edgeCache = cache;
    }
    this._drawLines(cache.buf, cache.count, vp, color, null);
  };

  CAD.Renderer = Renderer;
  CAD.rayAABB = rayAABB;
})(typeof window !== 'undefined' ? window : globalThis);
