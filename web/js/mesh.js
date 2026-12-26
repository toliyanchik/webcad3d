/*
 * WebCAD 3D — mesh primitives, extrude/revolve, transforms, edge extraction.
 * Mesh layout: { pos: Float32Array, norm: Float32Array, count: number, bbox: [6] }
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var M4 = CAD.M4;

  function Builder() { this.pos = []; this.norm = []; }
  Builder.prototype.vert = function (p, n) {
    this.pos.push(p[0], p[1], p[2]);
    this.norm.push(n[0], n[1], n[2]);
  };
  Builder.prototype.tri = function (a, b, c) {
    var n = CAD.V3.norm(CAD.V3.cross(CAD.V3.sub(b, a), CAD.V3.sub(c, a)));
    this.vert(a, n); this.vert(b, n); this.vert(c, n);
  };
  Builder.prototype.triN = function (a, b, c, na, nb, nc) {
    this.vert(a, na); this.vert(b, nb); this.vert(c, nc);
  };
  Builder.prototype.quad = function (a, b, c, d) {
    this.tri(a, b, c); this.tri(a, c, d);
  };
  Builder.prototype.mesh = function () {
    return makeMesh(new Float32Array(this.pos), new Float32Array(this.norm));
  };

  function computeBBox(pos) {
    var b = [1e30, 1e30, 1e30, -1e30, -1e30, -1e30];
    for (var i = 0; i < pos.length; i += 3) {
      for (var k = 0; k < 3; k++) {
        var v = pos[i + k];
        if (v < b[k]) b[k] = v;
        if (v > b[k + 3]) b[k + 3] = v;
      }
    }
    if (pos.length === 0) b = [0, 0, 0, 0, 0, 0];
    return b;
  }
  function makeMesh(pos, norm) {
    return { pos: pos, norm: norm, count: pos.length / 3, bbox: computeBBox(pos), edges: null };
  }
  function flipWinding(mesh) {
    var pos = mesh.pos, norm = mesh.norm;
    for (var i = 0; i + 2 < mesh.count; i += 3) {
      for (var k = 0; k < 3; k++) {
        var t = pos[(i + 1) * 3 + k]; pos[(i + 1) * 3 + k] = pos[(i + 2) * 3 + k]; pos[(i + 2) * 3 + k] = t;
        t = norm[(i + 1) * 3 + k]; norm[(i + 1) * 3 + k] = norm[(i + 2) * 3 + k]; norm[(i + 2) * 3 + k] = t;
      }
    }
    return mesh;
  }

  /* ---------------- primitives ---------------- */

  /* box(width X, depth Y, height Z), base on Z=0 */
  function box(w, d, h) {
    var x = w / 2, y = d / 2, z = h;
    var b = new Builder();
    var p = [
      [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0],
      [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]
    ];
    /* top +z */
    b.tri(p[4], p[5], p[6]); b.tri(p[4], p[6], p[7]);
    /* bottom -z */
    b.tri(p[0], p[3], p[2]); b.tri(p[0], p[2], p[1]);
    /* front -y */
    b.tri(p[0], p[1], p[5]); b.tri(p[0], p[5], p[4]);
    /* right +x */
    b.tri(p[1], p[2], p[6]); b.tri(p[1], p[6], p[5]);
    /* back +y */
    b.tri(p[2], p[3], p[7]); b.tri(p[2], p[7], p[6]);
    /* left -x */
    b.tri(p[3], p[0], p[4]); b.tri(p[3], p[4], p[7]);
    return b.mesh();
  }

  function circlePoints(r, seg) {
    var pts = [];
    for (var i = 0; i < seg; i++) {
      var a = i / seg * Math.PI * 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return pts;
  }

  function cylinder(r, h, seg) {
    seg = seg || 48;
    var b = new Builder();
    var i;
    for (i = 0; i < seg; i++) {
      var a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      var c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      var n0 = [c0, s0, 0], n1 = [c1, s1, 0];
      var p00 = [c0 * r, s0 * r, 0], p01 = [c0 * r, s0 * r, h];
      var p10 = [c1 * r, s1 * r, 0], p11 = [c1 * r, s1 * r, h];
      /* corners 0,0 -> 0,1 -> 1,1 -> 1,0 viewed from outside: CCW = (p00, p10, p11, p01) */
      b.triN(p00, p10, p11, n0, n1, n1);
      b.triN(p00, p11, p01, n0, n1, n0);
      /* caps */
      b.tri([0, 0, h], p01, p11);
      b.tri([0, 0, 0], p10, p00);
    }
    return b.mesh();
  }

  function cone(rBottom, rTop, h, seg) {
    seg = seg || 48;
    if (rTop < 1e-6) rTop = 0;
    if (rBottom < 1e-6) rBottom = 0;
    var b = new Builder();
    var dr = rBottom - rTop;
    var ny = h, nr = dr; /* normal (nr radial, ny z) before normalization */
    var nl = Math.sqrt(nr * nr + ny * ny) || 1;
    nr /= nl; ny /= nl;
    for (var i = 0; i < seg; i++) {
      var a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      var c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      var n0 = [c0 * nr, s0 * nr, ny], n1 = [c1 * nr, s1 * nr, ny];
      var p00 = [c0 * rBottom, s0 * rBottom, 0], p01 = [c0 * rTop, s0 * rTop, h];
      var p10 = [c1 * rBottom, s1 * rBottom, 0], p11 = [c1 * rTop, s1 * rTop, h];
      if (rBottom > 0 && rTop > 0) {
        b.triN(p00, p10, p11, n0, n1, n1);
        b.triN(p00, p11, p01, n0, n1, n0);
      } else if (rTop === 0) {
        b.triN(p00, p10, [0, 0, h], n0, n1, [0, 0, 1]);
      } else {
        b.triN(p00, [0, 0, 0], p11, n0, [0, 0, 1], n1);
      }
      if (rTop > 0) b.tri([0, 0, h], p01, p11);
      if (rBottom > 0) b.tri([0, 0, 0], p10, p00);
    }
    return b.mesh();
  }

  function sphere(r, seg, rings) {
    seg = seg || 40; rings = rings || 24;
    var b = new Builder();
    var i, j;
    var R = [];
    for (i = 0; i <= rings; i++) {
      var phi = i / rings * Math.PI; /* 0 = top pole */
      var z = r + Math.cos(phi) * r;
      var rr = Math.sin(phi) * r;
      var ring = [];
      for (j = 0; j <= seg; j++) {
        var th = j / seg * Math.PI * 2;
        var x = Math.cos(th) * rr, y = Math.sin(th) * rr;
        ring.push({ p: [x, y, z], n: CAD.V3.norm([x, y, z - r]) });
      }
      R.push(ring);
    }
    for (i = 0; i < rings; i++) {
      for (j = 0; j < seg; j++) {
        var A = R[i][j], B = R[i][j + 1], C = R[i + 1][j + 1], D = R[i + 1][j];
        if (i === 0) {
          b.triN(A.p, D.p, C.p, A.n, D.n, C.n);
        } else if (i === rings - 1) {
          b.triN(A.p, C.p, B.p, A.n, C.n, B.n);
        } else {
          b.triN(A.p, D.p, C.p, A.n, D.n, C.n);
          b.triN(A.p, C.p, B.p, A.n, C.n, B.n);
        }
      }
    }
    return b.mesh();
  }

  function torus(R, r, seg, rseg) {
    seg = seg || 48; rseg = rseg || 20;
    var b = new Builder();
    var i, j;
    var P = [];
    for (i = 0; i <= seg; i++) {
      var th = i / seg * Math.PI * 2;
      var ct = Math.cos(th), st = Math.sin(th);
      var row = [];
      for (j = 0; j <= rseg; j++) {
        var ph = j / rseg * Math.PI * 2;
        var cr = Math.cos(ph), sr = Math.sin(ph);
        var rad = R + cr * r;
        var x = ct * rad, y = st * rad, z = r + sr * r;
        row.push({ p: [x, y, z], n: CAD.V3.norm([ct * cr, st * cr, sr]) });
      }
      P.push(row);
    }
    for (i = 0; i < seg; i++) {
      for (j = 0; j < rseg; j++) {
        var A = P[i][j], B = P[i + 1][j], C = P[i + 1][j + 1], D = P[i][j + 1];
        b.triN(A.p, B.p, C.p, A.n, B.n, C.n);
        b.triN(A.p, C.p, D.p, A.n, C.n, D.n);
      }
    }
    return b.mesh();
  }

  /* ---------------- 2D polygon helpers ---------------- */

  function polyArea(pts) {
    var a = 0, j = pts.length - 1;
    for (var i = 0; i < pts.length; i++) {
      a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
      j = i;
    }
    return a;
  }
  function cleanPoly(pts) {
    var out = [], i;
    for (i = 0; i < pts.length; i++) {
      var p = pts[i], q = out.length ? out[out.length - 1] : null;
      if (q && Math.abs(p[0] - q[0]) < 1e-7 && Math.abs(p[1] - q[1]) < 1e-7) continue;
      out.push([p[0], p[1]]);
    }
    if (out.length > 2) {
      var f = out[0], l = out[out.length - 1];
      if (Math.abs(f[0] - l[0]) < 1e-7 && Math.abs(f[1] - l[1]) < 1e-7) out.pop();
    }
    /* drop collinear points */
    var res = [];
    var n = out.length;
    for (i = 0; i < n; i++) {
      var a = out[(i + n - 1) % n], b = out[i], c = out[(i + 1) % n];
      var cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      var dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
      if (Math.abs(cr) < 1e-9 && dot > 0) continue;
      res.push(b);
    }
    return res.length >= 3 ? res : out;
  }
  function pointInTri(p, a, b, c) {
    var d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
    var d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
    var d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
    var neg = (d1 < -1e-12) || (d2 < -1e-12) || (d3 < -1e-12);
    var pos = (d1 > 1e-12) || (d2 > 1e-12) || (d3 > 1e-12);
    return !(neg && pos);
  }
  function triangulate(pts) {
    var n = pts.length;
    var idx = [], tris = [], i, j;
    if (n < 3) return tris;
    var ccw = polyArea(pts) >= 0;
    for (i = 0; i < n; i++) idx.push(ccw ? i : n - 1 - i);
    var guard = 0;
    while (idx.length > 3 && guard++ < n * n + 100) {
      var earFound = false;
      var m = idx.length;
      for (i = 0; i < m; i++) {
        var i0 = idx[(i + m - 1) % m], i1 = idx[i], i2 = idx[(i + 1) % m];
        var a = pts[i0], b = pts[i1], c = pts[i2];
        var cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cr <= 1e-10) continue;
        var bad = false;
        for (j = 0; j < m; j++) {
          var k = idx[j];
          if (k === i0 || k === i1 || k === i2) continue;
          if (pointInTri(pts[k], a, b, c)) { bad = true; break; }
        }
        if (bad) continue;
        tris.push([i0, i1, i2]);
        idx.splice(i, 1);
        earFound = true;
        break;
      }
      if (!earFound) break;
    }
    if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
    return tris;
  }

  /* Extrude a 2D polygon (XY plane, z=0..h) */
  function extrude(points, h, opts) {
    opts = opts || {};
    var pts = cleanPoly(points);
    var n = pts.length;
    var b = new Builder();
    if (n < 3) return b.mesh();
    if (polyArea(pts) < 0) pts.reverse();
    var tris = triangulate(pts);
    var i;
    /* caps: triangulate returns CCW indices in XY => +z normals for top */
    for (i = 0; i < tris.length; i++) {
      var A = pts[tris[i][0]], B = pts[tris[i][1]], C = pts[tris[i][2]];
      /* top */
      b.tri([A[0], A[1], h], [B[0], B[1], h], [C[0], C[1], h]);
      /* bottom (reversed winding) */
      b.tri([A[0], A[1], 0], [C[0], C[1], 0], [B[0], B[1], 0]);
    }
    /* sides */
    for (i = 0; i < n; i++) {
      var p = pts[i], q = pts[(i + 1) % n];
      var dx = q[0] - p[0], dy = q[1] - p[1];
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-9) continue;
      var nx = dy / len, ny = -dx / len;
      var nrm = [nx, ny, 0];
      var p0 = [p[0], p[1], 0], p1 = [q[0], q[1], 0], p2 = [q[0], q[1], h], p3 = [p[0], p[1], h];
      b.triN(p0, p1, p2, nrm, nrm, nrm);
      b.triN(p0, p2, p3, nrm, nrm, nrm);
    }
    return b.mesh();
  }

  /* Revolve a profile [[r,z],...] around Z axis. Smooth shading. */
  function revolve(profile, seg, opts) {
    opts = opts || {};
    seg = seg || 48;
    var prof = [];
    var i, j;
    for (i = 0; i < profile.length; i++) {
      var r = Math.max(0, profile[i][0]), z = profile[i][1];
      if (prof.length && Math.abs(prof[prof.length - 1][0] - r) < 1e-6 && Math.abs(prof[prof.length - 1][1] - z) < 1e-6) continue;
      prof.push([r, z]);
    }
    var b = new Builder();
    if (prof.length < 2) return b.mesh();
    /* profile normals: tangent from neighbouring points, normal = (dz, -dr) in (radial, z) */
    var normals = [];
    for (i = 0; i < prof.length; i++) {
      var pa = prof[Math.max(0, i - 1)], pb = prof[Math.min(prof.length - 1, i + 1)];
      var dr = pb[0] - pa[0], dz = pb[1] - pa[1];
      var l = Math.sqrt(dr * dr + dz * dz) || 1;
      normals.push([dz / l, -dr / l]);
    }
    function ringPoint(k, j, zOff) {
      var a = j / seg * Math.PI * 2;
      var c = Math.cos(a), s = Math.sin(a);
      var r = prof[k][0];
      return { p: [c * r, s * r, prof[k][1] + (zOff || 0)], n: CAD.V3.norm([c * normals[k][0], s * normals[k][0], normals[k][1]]) };
    }
    for (i = 0; i + 1 < prof.length; i++) {
      var r0 = prof[i][0], r1 = prof[i + 1][0];
      if (r0 < 1e-7 && r1 < 1e-7) continue;
      for (j = 0; j < seg; j++) {
        var a = ringPoint(i, j), bq = ringPoint(i, j + 1);
        var c = ringPoint(i + 1, j + 1), d = ringPoint(i + 1, j);
        /* outward winding: A(i,j) D(i+1,j) C(i+1,j+1) B(i,j+1) */
        if (r0 < 1e-7) {
          b.triN(a.p, c.p, d.p, a.n, c.n, d.n);
        } else if (r1 < 1e-7) {
          b.triN(a.p, bq.p, d.p, a.n, bq.n, d.n);
        } else {
          b.triN(a.p, c.p, d.p, a.n, c.n, d.n);
          b.triN(a.p, bq.p, c.p, a.n, bq.n, c.n);
        }
      }
    }
    /* caps if radius > 0 at ends */
    if (prof[0][0] > 1e-6 && !opts.noCapBottom) {
      for (j = 0; j < seg; j++) {
        var a0 = j / seg * Math.PI * 2, a1 = (j + 1) / seg * Math.PI * 2;
        var pp = [prof[0][0] * Math.cos(a0), prof[0][0] * Math.sin(a0), prof[0][1]];
        var qq = [prof[0][0] * Math.cos(a1), prof[0][0] * Math.sin(a1), prof[0][1]];
        b.tri([0, 0, prof[0][1]], qq, pp);
      }
    }
    var last = prof[prof.length - 1];
    if (last[0] > 1e-6 && !opts.noCapTop) {
      for (j = 0; j < seg; j++) {
        var b0 = j / seg * Math.PI * 2, b1 = (j + 1) / seg * Math.PI * 2;
        var rr0 = [last[0] * Math.cos(b0), last[0] * Math.sin(b0), last[1]];
        var rr1 = [last[0] * Math.cos(b1), last[0] * Math.sin(b1), last[1]];
        b.tri([0, 0, last[1]], rr0, rr1);
      }
    }
    return b.mesh();
  }

  /* ---------------- shapes (2D) for sketcher ---------------- */
  var shapes = {
    rect: function (a, b) {
      var w = a / 2, d = (b || a) / 2;
      return [[-w, -d], [w, -d], [w, d], [-w, d]];
    },
    circle: function (r, a, seg) {
      return circlePoints(r, Math.max(8, seg || 48));
    },
    ngon: function (r, a, n) {
      n = Math.max(3, Math.round(n || 6));
      return circlePoints(r, n).map(function (p) { return p; });
    },
    star: function (r, inner, n) {
      n = Math.max(3, Math.round(n || 5));
      var pts = [];
      for (var i = 0; i < n * 2; i++) {
        var rr = i % 2 === 0 ? r : (inner || r * 0.45);
        var a = i / (n * 2) * Math.PI * 2 - Math.PI / 2;
        pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
      }
      return pts;
    }
  };

  /* ---------------- transforms & merging ---------------- */

  function transform(mesh, matrix) {
    var n = mesh.count;
    var pos = new Float32Array(n * 3), norm = new Float32Array(n * 3);
    var nm = M4.normalMatrix(matrix);
    for (var i = 0; i < n; i++) {
      var x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2];
      pos[i * 3] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
      pos[i * 3 + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
      pos[i * 3 + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
      var nx = mesh.norm[i * 3], ny = mesh.norm[i * 3 + 1], nz = mesh.norm[i * 3 + 2];
      var tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
      var ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
      var tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
      var l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      norm[i * 3] = tx / l; norm[i * 3 + 1] = ty / l; norm[i * 3 + 2] = tz / l;
    }
    return makeMesh(pos, norm);
  }

  /* items: [{mesh, matrix}] -> single mesh (concatenated) */
  function merge(items) {
    var total = 0, i;
    for (i = 0; i < items.length; i++) total += items[i].mesh.count;
    var pos = new Float32Array(total * 3), norm = new Float32Array(total * 3);
    var off = 0;
    for (i = 0; i < items.length; i++) {
      var m = items[i].matrix ? transform(items[i].mesh, items[i].matrix) : items[i].mesh;
      pos.set(m.pos, off * 3);
      norm.set(m.norm, off * 3);
      off += m.count;
    }
    return makeMesh(pos, norm);
  }

  /* Sharp/boundary edge extraction for wireframe overlay */
  function computeEdges(mesh) {
    if (mesh.edges) return mesh.edges;
    var pos = mesh.pos, norm = mesh.norm, n = mesh.count;
    var map = {};
    var out = [];
    var i, e;
    function q(v) { return Math.round(v * 1000); }
    for (i = 0; i + 2 < n; i += 3) {
      var nrm = [norm[i * 3], norm[i * 3 + 1], norm[i * 3 + 2]];
      for (e = 0; e < 3; e++) {
        var a = i + e, b = i + (e + 1) % 3;
        var ax = q(pos[a * 3]), ay = q(pos[a * 3 + 1]), az = q(pos[a * 3 + 2]);
        var bx = q(pos[b * 3]), by = q(pos[b * 3 + 1]), bz = q(pos[b * 3 + 2]);
        var key, firstA = true;
        if (ax < bx || (ax === bx && (ay < by || (ay === by && az <= bz)))) {
          key = ax + ',' + ay + ',' + az + '|' + bx + ',' + by + ',' + bz;
        } else {
          key = bx + ',' + by + ',' + bz + '|' + ax + ',' + ay + ',' + az;
          firstA = false;
        }
        var rec = map[key];
        if (!rec) {
          map[key] = { a: a, b: b, nx: nrm[0], ny: nrm[1], nz: nrm[2], count: 1, sharp: false };
        } else {
          rec.count++;
          if (!rec.sharp) {
            var d = rec.nx * nrm[0] + rec.ny * nrm[1] + rec.nz * nrm[2];
            if (d < 0.86) rec.sharp = true; /* ~30 degrees */
          }
        }
      }
    }
    for (var k in map) {
      if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
      var r = map[k];
      if (r.count === 1 || r.sharp) {
        out.push(pos[r.a * 3], pos[r.a * 3 + 1], pos[r.a * 3 + 2], pos[r.b * 3], pos[r.b * 3 + 1], pos[r.b * 3 + 2]);
      }
    }
    mesh.edges = new Float32Array(out);
    return mesh.edges;
  }

  /* signed volume (mm^3) of a closed mesh; positive for outward CCW winding */
  function volume(mesh) {
    var p = mesh.pos, n = mesh.count;
    var v = 0;
    for (var i = 0; i + 2 < n; i += 3) {
      var a = i * 3;
      var x1 = p[a], y1 = p[a + 1], z1 = p[a + 2];
      var x2 = p[a + 3], y2 = p[a + 4], z2 = p[a + 5];
      var x3 = p[a + 6], y3 = p[a + 7], z3 = p[a + 8];
      v += (x1 * (y2 * z3 - z2 * y3) - y1 * (x2 * z3 - z2 * x3) + z1 * (x2 * y3 - y2 * x3)) / 6;
    }
    return v;
  }

  /* surface area (mm^2); optional per-axis scale applied first */
  function surfaceArea(mesh, sx, sy, sz) {
    var p = mesh.pos, n = mesh.count;
    sx = (sx === undefined) ? 1 : sx;
    sy = (sy === undefined) ? 1 : sy;
    sz = (sz === undefined) ? 1 : sz;
    var area = 0;
    for (var i = 0; i + 2 < n; i += 3) {
      var a = i * 3;
      var ax = (p[a + 3] - p[a]) * sx, ay = (p[a + 4] - p[a + 1]) * sy, az = (p[a + 5] - p[a + 2]) * sz;
      var bx = (p[a + 6] - p[a]) * sx, by = (p[a + 7] - p[a + 1]) * sy, bz = (p[a + 8] - p[a + 2]) * sz;
      var cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      area += 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
    }
    return area;
  }

  function triangleCount(mesh) { return mesh.count / 3; }

  CAD.mesh = {
    box: box, cylinder: cylinder, cone: cone, sphere: sphere, torus: torus,
    extrude: extrude, revolve: revolve, shapes: shapes,
    transform: transform, merge: merge, computeEdges: computeEdges, computeBBox: computeBBox,
    makeMesh: makeMesh, triangulate: triangulate, polyArea: polyArea, cleanPoly: cleanPoly,
    triangleCount: triangleCount, flipWinding: flipWinding,
    volume: volume, surfaceArea: surfaceArea
  };
})(typeof window !== 'undefined' ? window : globalThis);
