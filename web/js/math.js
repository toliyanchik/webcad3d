/*
 * WebCAD 3D — math utilities (vec3 + mat4). ES5-compatible for old WebViews.
 * Column-major mat4 (WebGL layout).
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};

  var V3 = {
    add: function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; },
    sub: function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; },
    scale: function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; },
    dot: function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
    cross: function (a, b) {
      return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    },
    len: function (a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); },
    norm: function (a) {
      var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
      if (l < 1e-12) return [0, 0, 1];
      return [a[0] / l, a[1] / l, a[2] / l];
    },
    dist: function (a, b) {
      var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  };
  CAD.V3 = V3;

  var M4 = {
    identity: function () {
      return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    },
    multiply: function (a, b) {
      var out = new Array(16), c, r;
      for (c = 0; c < 4; c++) {
        for (r = 0; r < 4; r++) {
          out[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] +
            a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
        }
      }
      return out;
    },
    translate: function (x, y, z) {
      return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
    },
    scaling: function (x, y, z) {
      return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
    },
    rotateX: function (deg) {
      var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
    },
    rotateY: function (deg) {
      var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    },
    rotateZ: function (deg) {
      var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    },
    /* T * Rx * Ry * Rz * S */
    fromTRS: function (pos, rotDeg, scl) {
      var m = M4.translate(pos[0], pos[1], pos[2]);
      m = M4.multiply(m, M4.rotateX(rotDeg[0]));
      m = M4.multiply(m, M4.rotateY(rotDeg[1]));
      m = M4.multiply(m, M4.rotateZ(rotDeg[2]));
      m = M4.multiply(m, M4.scaling(scl[0], scl[1], scl[2]));
      return m;
    },
    transformPoint: function (m, p) {
      var x = p[0], y = p[1], z = p[2];
      return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14]
      ];
    },
    transformDir: function (m, p) {
      var x = p[0], y = p[1], z = p[2];
      return [
        m[0] * x + m[4] * y + m[8] * z,
        m[1] * x + m[5] * y + m[9] * z,
        m[2] * x + m[6] * y + m[10] * z
      ];
    },
    perspective: function (fovy, aspect, near, far) {
      var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      return [
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, 2 * far * near * nf, 0
      ];
    },
    lookAt: function (eye, target, up) {
      var z = V3.norm(V3.sub(eye, target));
      var x = V3.norm(V3.cross(up, z));
      var y = V3.cross(z, x);
      return [
        x[0], y[0], z[0], 0,
        x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0,
        -V3.dot(x, eye), -V3.dot(y, eye), -V3.dot(z, eye), 1
      ];
    },
    invert: function (m) {
      var inv = new Array(16);
      inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
      inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
      inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
      inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
      inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
      inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
      inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
      inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
      inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
      inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
      inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
      inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
      inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
      inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
      inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
      inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
      var det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
      if (Math.abs(det) < 1e-14) return M4.identity();
      det = 1.0 / det;
      for (var i = 0; i < 16; i++) inv[i] *= det;
      return inv;
    },
    /* inverse-transpose of the upper-left 3x3, returned as 9 floats (column-major).
       Note: variable naming follows gl-matrix (aRC = column R, row C). */
    normalMatrix: function (m) {
      var a00 = m[0], a01 = m[1], a02 = m[2];
      var a10 = m[4], a11 = m[5], a12 = m[6];
      var a20 = m[8], a21 = m[9], a22 = m[10];
      var c00 = a11 * a22 - a12 * a21;
      var c10 = a12 * a20 - a10 * a22;
      var c20 = a10 * a21 - a11 * a20;
      var det = a00 * c00 + a01 * c10 + a02 * c20;
      if (Math.abs(det) < 1e-14) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
      det = 1 / det;
      return [
        c00 * det, c10 * det, c20 * det,
        (a02 * a21 - a01 * a22) * det, (a00 * a22 - a02 * a20) * det, (a01 * a20 - a00 * a21) * det,
        (a01 * a12 - a02 * a11) * det, (a02 * a10 - a00 * a12) * det, (a00 * a11 - a01 * a10) * det
      ];
    }
  };
  CAD.M4 = M4;
})(typeof window !== 'undefined' ? window : globalThis);
