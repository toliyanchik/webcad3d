/*
 * WebCAD 3D — renderer built on three.js (r149 UMD, loaded from vendor/).
 * Same public API as the previous hand-written WebGL renderer, so app.js is
 * untouched: orbit/pan/zoom/fit/setView/ray/pick/render/resize/setPreview,
 * showGrid, showEdges, glVersion.
 * Works over WebGL 1 or WebGL 2 (three.js decides the GLSL dialect itself).
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};

  var UP = null; /* THREE.Vector3(0,0,1), created lazily after THREE loads */

  function Renderer(canvas) {
    if (typeof THREE === 'undefined') throw new Error('three.js не загружен');
    UP = UP || new THREE.Vector3(0, 0, 1);

    this.canvas = canvas;

    /* Probe WebGL 2 first, then WebGL 1 (also reported in the status bar). */
    var opts = { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: false };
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
    try { gl.canvas = canvas; } catch (eCtx) { /* read-only on some impls */ }

    this.renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      context: gl,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false
    });
    this.renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x13171d);

    this.fov = 40;
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.3, 10000);
    this.camera.up.set(0, 0, 1);
    this.perspCam = this.camera;
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
    this.orthoCam.up.set(0, 0, 1);
    this.isOrtho = false;

    this._clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this._clipPlanes = [];
    this._measure = null;

    /* lighting tuned to approximate the old custom shader */
    this.scene.add(new THREE.HemisphereLight(0xbfd0e8, 0x35404f, 0.55));
    var d1 = new THREE.DirectionalLight(0xffffff, 0.8);
    d1.position.set(0.45, 0.55, 0.85);
    this.scene.add(d1);
    var d2 = new THREE.DirectionalLight(0xffffff, 0.22);
    d2.position.set(-0.6, -0.45, 0.55);
    this.scene.add(d2);

    this.cam = { target: new THREE.Vector3(0, 0, 10), dist: 200, yaw: -Math.PI / 4, pitch: 0.52 };
    this.width = 1;
    this.height = 1;
    this.cssWidth = 1;
    this.cssHeight = 1;
    this.dpr = 1;
    this.showGrid = true;
    this.showEdges = true;

    this._gridGroup = new THREE.Group();
    this._workGridGroup = new THREE.Group();
    this._axesGroup = new THREE.Group();
    this._meshGroup = new THREE.Group();
    this._edgeGroup = new THREE.Group();
    this._measureGroup = new THREE.Group();
    this.workView = null;
    this.scene.add(this._gridGroup);
    this.scene.add(this._workGridGroup);
    this.scene.add(this._axesGroup);
    this.scene.add(this._meshGroup);
    this.scene.add(this._edgeGroup);
    this.scene.add(this._measureGroup);

    this._meshById = {};
    this._edgeById = {};
    this._previewLines = null;
    this._previewSrc = null;
    this._previewData = null;
    this._previewLayer = -1;
    this._previewShownLayer = -2;
    this._previewDirty = false;

    this._raycaster = new THREE.Raycaster();
    this._tmpV2 = new THREE.Vector2();
    this._tmpV3 = new THREE.Vector3();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();

    this._buildStatic();
  }

  /* ---------- static bed grid & axes ---------- */
  Renderer.prototype._buildStatic = function () {
    var half = 110, step = 10, i;
    var positions = [], colors = [];
    for (i = -half; i <= half; i += step) {
      var c = (i % 50 === 0) ? 0.30 : 0.19;
      /* line along X at y=i */
      positions.push(-half, i, 0, half, i, 0);
      colors.push(c, c, c, c, c, c);
      /* line along Y at x=i */
      positions.push(i, -half, 0, i, half, 0);
      colors.push(c, c, c, c, c, c);
    }
    /* bed outline */
    var bc = 0.42;
    var outline = [
      [-half, -half, 0, half, -half, 0],
      [half, -half, 0, half, half, 0],
      [half, half, 0, -half, half, 0],
      [-half, half, 0, -half, -half, 0]
    ];
    for (i = 0; i < outline.length; i++) {
      var o = outline[i];
      positions.push(o[0], o[1], o[2], o[3], o[4], o[5]);
      colors.push(bc, bc, bc, bc, bc, bc);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this._gridGroup.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true })));

    /* axes: X red, Y green, Z blue */
    var L = 40;
    var apos = [
      0, 0, 0.02, L, 0, 0.02,
      0, 0, 0.02, 0, L, 0.02,
      0, 0, 0.02, 0, 0, L
    ];
    var acol = [
      1.0, 0.35, 0.35, 1.0, 0.35, 0.35,
      0.4, 0.95, 0.45, 0.4, 0.95, 0.45,
      0.4, 0.65, 1.0, 0.4, 0.65, 1.0
    ];
    var ageo = new THREE.BufferGeometry();
    ageo.setAttribute('position', new THREE.Float32BufferAttribute(apos, 3));
    ageo.setAttribute('color', new THREE.Float32BufferAttribute(acol, 3));
    this._axesGroup.add(new THREE.LineSegments(ageo, new THREE.LineBasicMaterial({ vertexColors: true })));

    /* vertical work grids for 2D modelling views: XZ (front/back) and YZ (left/right) */
    function buildVerticalGrid(plane) {
      var pos = [], cols = [], u, v;
      var uHalf = 110, z0 = 0, z1 = 220, step2 = 10;
      for (u = -uHalf; u <= uHalf; u += step2) {
        var c1 = (u % 50 === 0) ? 0.30 : 0.19;
        if (plane === 'xz') pos.push(u, 0, z0, u, 0, z1);
        else pos.push(0, u, z0, 0, u, z1);
        cols.push(c1, c1, c1, c1, c1, c1);
      }
      for (v = z0; v <= z1; v += step2) {
        var c2 = (v % 50 === 0) ? 0.30 : 0.19;
        if (plane === 'xz') pos.push(-uHalf, 0, v, uHalf, 0, v);
        else pos.push(0, -uHalf, v, 0, uHalf, v);
        cols.push(c2, c2, c2, c2, c2, c2);
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      var line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
      line.visible = false;
      return line;
    }
    this._gridXZ = buildVerticalGrid('xz');
    this._gridYZ = buildVerticalGrid('yz');
    this._workGridGroup.add(this._gridXZ);
    this._workGridGroup.add(this._gridYZ);
  };

  /* Show the work grid plane matching a 2D view ('front','back' -> XZ, 'left','right' -> YZ).
     Top/bottom use the bed XY grid that is always built. */
  Renderer.prototype.setWorkView = function (view) {
    this.workView = view || null;
    var v = this.workView;
    if (this._gridXZ) this._gridXZ.visible = (v === 'front' || v === 'back');
    if (this._gridYZ) this._gridYZ.visible = (v === 'left' || v === 'right');
  };

  /* ---------- sizing ---------- */
  Renderer.prototype.resize = function () {
    var c = this.canvas;
    var w = Math.max(1, c.clientWidth | 0), h = Math.max(1, c.clientHeight | 0);
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    /* phone/tablet optimisation: cap the framebuffer at ~1.8 MP so huge
       high-DPI screens stay smooth on weak GPUs */
    var maxPx = 1800000;
    if (w * h * dpr * dpr > maxPx) dpr = Math.max(1, Math.sqrt(maxPx / (w * h)));
    if (this._lastW !== w || this._lastH !== h || this._lastDpr !== dpr) {
      this._lastW = w; this._lastH = h; this._lastDpr = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }
    this.width = Math.floor(w * dpr);
    this.height = Math.floor(h * dpr);
    this.dpr = dpr;
    this.cssWidth = w;
    this.cssHeight = h;
  };

  /* ---------- camera ---------- */
  Renderer.prototype._updateCamera = function () {
    var cam = this.cam;
    var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    var camera = this.camera;
    var aspect = Math.max(1, this.cssWidth) / Math.max(1, this.cssHeight || 1);
    camera.position.set(
      cam.target.x + cam.dist * cp * Math.cos(cam.yaw),
      cam.target.y + cam.dist * cp * Math.sin(cam.yaw),
      cam.target.z + cam.dist * sp
    );
    camera.up.set(0, 0, 1);
    camera.lookAt(cam.target);
    camera.near = Math.max(0.3, cam.dist / 200);
    camera.far = cam.dist * 30 + 2000;
    if (this.isOrtho) {
      var halfH = cam.dist * Math.tan(this.fov * Math.PI / 360);
      camera.left = -halfH * aspect;
      camera.right = halfH * aspect;
      camera.top = halfH;
      camera.bottom = -halfH;
    } else {
      camera.aspect = aspect;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };

  /* Perspective vs orthographic projection (ortho is useful for CAD drawings) */
  Renderer.prototype.setOrtho = function (on) {
    this.isOrtho = !!on;
    this.camera = this.isOrtho ? this.orthoCam : this.perspCam;
    this._updateCamera();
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
    this._updateCamera();
    var fwd = this._tmpA.subVectors(cam.target, this.camera.position).normalize();
    var right = this._tmpB.crossVectors(fwd, UP).normalize();
    var up = this._tmpC.crossVectors(right, fwd);
    var k = 2 * cam.dist * Math.tan(this.fov * Math.PI / 360) / Math.max(1, this.cssHeight || this.height);
    cam.target.x += -right.x * dx * k + up.x * dy * k;
    cam.target.y += -right.y * dx * k + up.y * dy * k;
    cam.target.z += -right.z * dx * k + up.z * dy * k;
  };

  Renderer.prototype.zoom = function (factor) {
    var cam = this.cam;
    cam.dist *= factor;
    if (cam.dist < 5) cam.dist = 5;
    if (cam.dist > 4000) cam.dist = 4000;
  };

  Renderer.prototype.fit = function (bbox) {
    var cam = this.cam;
    if (!bbox) bbox = [-20, -20, 0, 20, 20, 20];
    var cx = (bbox[0] + bbox[3]) / 2, cy = (bbox[1] + bbox[4]) / 2, cz = (bbox[2] + bbox[5]) / 2;
    var dx = bbox[3] - bbox[0], dy = bbox[4] - bbox[1], dz = bbox[5] - bbox[2];
    var radius = Math.sqrt(dx * dx + dy * dy + dz * dz) / 2;
    if (radius < 5) radius = 5;
    cam.target.set(cx, cy, cz);
    cam.dist = radius / Math.tan(this.fov * Math.PI / 360) * 1.25;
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
    else if (name === 'bottom') { cam.yaw = -Math.PI / 2; cam.pitch = -1.52; }
  };

  /* Project a world-space bbox [minx,miny,minz,maxx,maxy,maxz] to CSS pixels
     (for anchoring the floating object popup next to the object). */
  Renderer.prototype.projectBBox = function (bbox) {
    this.resize();
    this._updateCamera();
    this.scene.updateMatrixWorld(true);
    if (this.camera.matrixWorldInverse && this.camera.matrixWorldInverse.copy) {
      this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    }
    var minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9, any = false;
    var c, x, y, z, sx, sy;
    for (c = 0; c < 8; c++) {
      x = (c & 1) ? bbox[3] : bbox[0];
      y = (c & 2) ? bbox[4] : bbox[1];
      z = (c & 4) ? bbox[5] : bbox[2];
      this._tmpV3.set(x, y, z).project(this.camera);
      if (!isFinite(this._tmpV3.x) || !isFinite(this._tmpV3.y)) continue;
      sx = (this._tmpV3.x * 0.5 + 0.5) * (this.cssWidth || 1);
      sy = (-this._tmpV3.y * 0.5 + 0.5) * (this.cssHeight || 1);
      if (sx < minx) minx = sx; if (sx > maxx) maxx = sx;
      if (sy < miny) miny = sy; if (sy > maxy) maxy = sy;
      any = true;
    }
    if (!any) return null;
    return {
      x: minx, y: miny, w: maxx - minx, h: maxy - miny,
      cx: (minx + maxx) / 2, cy: (miny + maxy) / 2
    };
  };

  /* ray for a screen position (CSS pixels relative to canvas) */
  Renderer.prototype.ray = function (sx, sy) {
    this._updateCamera();
    var nx = (sx / (this.cssWidth || this.width)) * 2 - 1;
    var ny = 1 - (sy / (this.cssHeight || this.height)) * 2;
    if (this.isOrtho) {
      this._tmpV3.set(nx, ny, -1).unproject(this.camera);
      this._tmpA.set(nx, ny, 0).unproject(this.camera).sub(this._tmpV3).normalize();
      return {
        origin: [this._tmpV3.x, this._tmpV3.y, this._tmpV3.z],
        dir: [this._tmpA.x, this._tmpA.y, this._tmpA.z]
      };
    }
    this._tmpV3.set(nx, ny, 0.5).unproject(this.camera);
    this._tmpV3.sub(this.camera.position).normalize();
    return {
      origin: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      dir: [this._tmpV3.x, this._tmpV3.y, this._tmpV3.z]
    };
  };

  /* Returns id of the nearest object hit (objects: [{id, mesh, matrix, visible}]) */
  Renderer.prototype.pick = function (sx, sy, objects) {
    this.resize();
    this._updateCamera();
    this.scene.updateMatrixWorld(true);
    var nx = (sx / (this.cssWidth || 1)) * 2 - 1;
    var ny = 1 - (sy / (this.cssHeight || 1)) * 2;
    this._raycaster.setFromCamera(this._tmpV2.set(nx, ny), this.camera);
    var list = [], i, ob, m;
    for (i = 0; i < objects.length; i++) {
      ob = objects[i];
      if (!ob.visible) continue;
      m = this._meshById[ob.id];
      if (m) { m.userData.obId = ob.id; list.push(m); }
    }
    if (!list.length) return -1;
    var hits = this._raycaster.intersectObjects(list, false);
    return hits.length ? hits[0].object.userData.obId : -1;
  };

  /* world-space [x,y,z] of the nearest surface point under the cursor, or null */
  Renderer.prototype.pickPoint = function (sx, sy, objects) {
    this.resize();
    this._updateCamera();
    this.scene.updateMatrixWorld(true);
    var nx = (sx / (this.cssWidth || 1)) * 2 - 1;
    var ny = 1 - (sy / (this.cssHeight || 1)) * 2;
    this._raycaster.setFromCamera(this._tmpV2.set(nx, ny), this.camera);
    var list = [], i, ob, m;
    for (i = 0; i < objects.length; i++) {
      ob = objects[i];
      if (!ob.visible) continue;
      m = this._meshById[ob.id];
      if (m) list.push(m);
    }
    if (!list.length) return null;
    var hits = this._raycaster.intersectObjects(list, false);
    if (!hits.length) return null;
    var p = hits[0].point;
    return [p.x, p.y, p.z];
  };

  /* Section / clipping plane. axis 0=X,1=Y,2=Z; shows geometry on the negative side */
  Renderer.prototype.setSection = function (enabled, axis, value) {
    axis = axis | 0;
    if (axis === 0) this._clipPlane.normal.set(-1, 0, 0);
    else if (axis === 1) this._clipPlane.normal.set(0, -1, 0);
    else this._clipPlane.normal.set(0, 0, -1);
    this._clipPlane.constant = value;
    var wantLen = enabled ? 1 : 0;
    if (this._clipPlanes.length !== wantLen) {
      this._clipPlanes = enabled ? [this._clipPlane] : [];
      var id, mats = [];
      for (id in this._meshById) {
        if (Object.prototype.hasOwnProperty.call(this._meshById, id)) mats.push(this._meshById[id].material);
      }
      for (id in this._edgeById) {
        if (Object.prototype.hasOwnProperty.call(this._edgeById, id)) mats.push(this._edgeById[id].material);
      }
      for (var i = 0; i < mats.length; i++) {
        mats[i].clippingPlanes = this._clipPlanes;
        mats[i].needsUpdate = true;
      }
    }
  };

  /* Distance measurement overlay: points = [[x,y,z], ...] (0..2) or null */
  Renderer.prototype.setMeasure = function (points) {
    if (this._measure) {
      var old = this._measure;
      this._measureGroup.remove(old);
      old.traverse(function (ch) {
        if (ch.geometry) ch.geometry.dispose();
        if (ch.material) ch.material.dispose();
      });
      this._measure = null;
    }
    if (!points || !points.length) return;
    var group = new THREE.Group();
    var i;
    if (points.length >= 2) {
      var lp = [
        points[0][0], points[0][1], points[0][2],
        points[1][0], points[1][1], points[1][2]
      ];
      var lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
      group.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({
        color: 0xffd166, depthTest: false, transparent: true, opacity: 0.95
      })));
    }
    var pp = [];
    for (i = 0; i < points.length; i++) pp.push(points[i][0], points[i][1], points[i][2]);
    var pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
    group.add(new THREE.Points(pg, new THREE.PointsMaterial({
      color: 0xffd166, size: 8, sizeAttenuation: false, depthTest: false
    })));
    group.renderOrder = 999;
    this._measure = group;
    this._measureGroup.add(group);
  };

  /* ---------- scene sync (app objects -> three.js meshes) ---------- */
  Renderer.prototype._syncObjects = function (objects) {
    var alive = {}, i, id;
    for (i = 0; i < objects.length; i++) alive[objects[i].id] = true;
    for (id in this._meshById) {
      if (!Object.prototype.hasOwnProperty.call(this._meshById, id)) continue;
      if (!alive[id]) {
        var dead = this._meshById[id];
        this._meshGroup.remove(dead);
        dead.geometry.dispose();
        dead.material.dispose();
        delete this._meshById[id];
        var deadE = this._edgeById[id];
        if (deadE) {
          this._edgeGroup.remove(deadE);
          deadE.geometry.dispose();
          deadE.material.dispose();
          delete this._edgeById[id];
        }
      }
    }

    for (i = 0; i < objects.length; i++) {
      var ob = objects[i];
      id = ob.id;
      var mesh = this._meshById[id];
      if (!mesh) {
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(ob.mesh.pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(ob.mesh.norm, 3));
        mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
          color: 0xffffff,
          polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
          clippingPlanes: this._clipPlanes
        }));
        mesh.matrixAutoUpdate = false;
        mesh.userData.meshRef = ob.mesh;
        this._meshGroup.add(mesh);
        this._meshById[id] = mesh;
      } else if (mesh.userData.meshRef !== ob.mesh) {
        mesh.geometry.setAttribute('position', new THREE.BufferAttribute(ob.mesh.pos, 3));
        mesh.geometry.setAttribute('normal', new THREE.BufferAttribute(ob.mesh.norm, 3));
        mesh.userData.meshRef = ob.mesh;
      }
      mesh.visible = ob.visible;
      mesh.matrix.fromArray(ob.matrix);
      mesh.matrixWorldNeedsUpdate = true;
      var col = ob.color;
      if (ob.selected) {
        col = [
          Math.min(1, col[0] * 0.55 + 0.52),
          Math.min(1, col[1] * 0.55 + 0.40),
          Math.min(1, col[2] * 0.55 + 0.14)
        ];
      }
      mesh.material.color.setRGB(col[0], col[1], col[2]);

      /* sharp-edge overlay */
      var el = this._edgeById[id];
      if (this.showEdges) {
        var edges = CAD.mesh.computeEdges(ob.mesh);
        if (!el && edges.length > 0) {
          var eg = new THREE.BufferGeometry();
          eg.setAttribute('position', new THREE.BufferAttribute(edges, 3));
          el = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x0a0d12, clippingPlanes: this._clipPlanes }));
          el.matrixAutoUpdate = false;
          el.userData.meshRef = ob.mesh;
          this._edgeGroup.add(el);
          this._edgeById[id] = el;
        } else if (el && el.userData.meshRef !== ob.mesh) {
          el.geometry.setAttribute('position', new THREE.BufferAttribute(edges, 3));
          el.userData.meshRef = ob.mesh;
        }
        if (el) {
          el.visible = ob.visible && edges.length > 0;
          el.matrix.fromArray(ob.matrix);
          el.matrixWorldNeedsUpdate = true;
          if (ob.selected) el.material.color.setRGB(1.0, 0.78, 0.30);
          else el.material.color.setRGB(0.04, 0.05, 0.07);
        }
      } else if (el) {
        el.visible = false;
      }
    }
  };

  /* ---------- G-code toolpath preview ---------- */
  Renderer.prototype.setPreview = function (data, layerIndex) {
    if (data !== this._previewData || layerIndex !== this._previewLayer) {
      this._previewData = data;
      this._previewLayer = layerIndex;
      this._previewDirty = true;
    }
  };

  Renderer.prototype._updatePreview = function () {
    var data = this._previewData;
    if (!data) return;
    if (this._previewSrc !== data) {
      if (this._previewLines) {
        this.scene.remove(this._previewLines);
        this._previewLines.geometry.dispose();
        this._previewLines.material.dispose();
        this._previewLines = null;
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions.length), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(data.colors.length), 3));
      this._previewLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true }));
      this._previewLines.frustumCulled = false;
      this.scene.add(this._previewLines);
      this._previewSrc = data;
      this._previewShownLayer = -2;
    }
    var layer = this._previewLayer;
    if (layer < 0) layer = data.layers - 1;
    if (!this._previewDirty && this._previewShownLayer === layer) return;
    var end = data.layerOffsets[Math.min(layer + 1, data.layerOffsets.length - 1)];
    if (end === undefined || end > data.count) end = data.count;
    var g = this._previewLines.geometry;
    var pa = g.getAttribute('position').array;
    var ca = g.getAttribute('color').array;
    var n = end * 3, i;
    for (i = 0; i < n; i++) {
      pa[i] = data.positions[i];
      ca[i] = data.colors[i];
    }
    g.setDrawRange(0, end);
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('color').needsUpdate = true;
    this._previewShownLayer = layer;
    this._previewDirty = false;
  };

  /* ---------- main render ---------- */
  /* state: {objects:[...], preview: data|null, previewLayer} */
  Renderer.prototype.render = function (state) {
    this.resize();
    this._gridGroup.visible = this.showGrid;
    this._workGridGroup.visible = this.showGrid;
    this._axesGroup.visible = true;

    if (state.preview) {
      this._meshGroup.visible = false;
      this._edgeGroup.visible = false;
      this._updatePreview();
      if (this._previewLines) this._previewLines.visible = true;
    } else {
      if (this._previewLines) this._previewLines.visible = false;
      this._syncObjects(state.objects);
      this._meshGroup.visible = true;
      this._edgeGroup.visible = this.showEdges;
    }
    this._measureGroup.visible = !state.preview;

    this._updateCamera();
    this.renderer.render(this.scene, this.camera);
  };

  CAD.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
