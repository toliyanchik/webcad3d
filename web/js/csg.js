/*
 * WebCAD 3D — CSG boolean operations (BSP tree, classic csg.js algorithm),
 * implemented with ES5-compatible syntax. MIT License.
 *
 * API:
 *   CAD.csg.apply('union'|'subtract'|'intersect', meshA, matrixA, meshB, matrixB) -> mesh (world space)
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var M4 = CAD.M4;
  var EPS = 1e-5;
  var COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

  /* ---------- vec3 ---------- */
  function Vec(x, y, z) { this.x = x; this.y = y; this.z = z; }
  Vec.prototype.clone = function () { return new Vec(this.x, this.y, this.z); };
  Vec.prototype.add = function (b) { return new Vec(this.x + b.x, this.y + b.y, this.z + b.z); };
  Vec.prototype.sub = function (b) { return new Vec(this.x - b.x, this.y - b.y, this.z - b.z); };
  Vec.prototype.mul = function (s) { return new Vec(this.x * s, this.y * s, this.z * s); };
  Vec.prototype.dot = function (b) { return this.x * b.x + this.y * b.y + this.z * b.z; };
  Vec.prototype.lerp = function (b, t) { return this.add(b.sub(this).mul(t)); };
  Vec.prototype.neg = function () { return new Vec(-this.x, -this.y, -this.z); };
  Vec.prototype.cross = function (b) {
    return new Vec(this.y * b.z - this.z * b.y, this.z * b.x - this.x * b.z, this.x * b.y - this.y * b.x);
  };
  Vec.prototype.length = function () { return Math.sqrt(this.dot(this)); };
  Vec.prototype.normalize = function () {
    var l = this.length();
    return l < 1e-12 ? new Vec(0, 0, 1) : this.mul(1 / l);
  };

  /* ---------- vertex ---------- */
  function Vertex(pos, normal) { this.pos = pos; this.normal = normal; }
  Vertex.prototype.clone = function () { return new Vertex(this.pos.clone(), this.normal.clone()); };
  Vertex.prototype.flip = function () { this.normal = this.normal.neg(); };
  Vertex.prototype.interpolate = function (other, t) {
    return new Vertex(this.pos.lerp(other.pos, t), this.normal.lerp(other.normal, t));
  };

  /* ---------- plane ---------- */
  function Plane(normal, w) { this.normal = normal; this.w = w; }
  Plane.fromPoints = function (a, b, c) {
    var n = b.sub(a).cross(c.sub(a));
    var l = n.length();
    if (l < 1e-12) return new Plane(new Vec(0, 0, 1), 0);
    n = n.mul(1 / l);
    return new Plane(n, n.dot(a));
  };
  Plane.prototype.clone = function () { return new Plane(this.normal.clone(), this.w); };
  Plane.prototype.flip = function () { this.normal = this.normal.neg(); this.w = -this.w; };
  Plane.prototype.splitPolygon = function (polygon, coplanarFront, coplanarBack, front, back) {
    var polygonType = 0;
    var types = [];
    var i, n = polygon.vertices.length;
    for (i = 0; i < n; i++) {
      var t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      var type = (t < -EPS) ? BACK : (t > EPS) ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }
    switch (polygonType) {
      case COPLANAR:
        if (this.normal.dot(polygon.plane.normal) > 0) coplanarFront.push(polygon);
        else coplanarBack.push(polygon);
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING:
        var f = [], b = [];
        for (i = 0; i < n; i++) {
          var j = (i + 1) % n;
          var ti = types[i], tj = types[j];
          var vi = polygon.vertices[i], vj = polygon.vertices[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti === BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            var denom = this.normal.dot(vj.pos.sub(vi.pos));
            var tt = denom !== 0 ? (this.w - this.normal.dot(vi.pos)) / denom : 0;
            var v = vi.interpolate(vj, tt);
            f.push(v);
            b.push(v.clone());
          }
        }
        if (f.length >= 3) front.push(new Polygon(f));
        if (b.length >= 3) back.push(new Polygon(b));
        break;
    }
  };

  /* ---------- polygon ---------- */
  function planeFromPolygon(vertices) {
    var a = vertices[0].pos;
    for (var i = 2; i < vertices.length; i++) {
      var n = vertices[1].pos.sub(a).cross(vertices[i].pos.sub(a));
      var l = n.length();
      if (l > 1e-9) {
        n = n.mul(1 / l);
        return new Plane(n, n.dot(a));
      }
    }
    return new Plane(new Vec(0, 0, 1), 0);
  }
  function Polygon(vertices) {
    this.vertices = vertices;
    this.plane = planeFromPolygon(vertices);
  }
  Polygon.prototype.clone = function () {
    var vs = [];
    for (var i = 0; i < this.vertices.length; i++) vs.push(this.vertices[i].clone());
    return new Polygon(vs);
  };
  Polygon.prototype.flip = function () {
    this.vertices.reverse();
    for (var i = 0; i < this.vertices.length; i++) this.vertices[i].flip();
    this.plane.flip();
  };

  /* ---------- BSP node ---------- */
  function Node(polygons) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons && polygons.length) this.build(polygons);
  }
  Node.prototype.invert = function () {
    var i;
    for (i = 0; i < this.polygons.length; i++) this.polygons[i].flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    var tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  };
  Node.prototype.clipPolygons = function (polygons) {
    if (!this.plane) return polygons.slice();
    var front = [], back = [], i;
    for (i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  };
  Node.prototype.clipTo = function (bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  };
  Node.prototype.allPolygons = function () {
    var res = this.polygons.slice();
    if (this.front) res = res.concat(this.front.allPolygons());
    if (this.back) res = res.concat(this.back.allPolygons());
    return res;
  };
  Node.prototype.build = function (polygons) {
    if (!polygons.length) return;
    if (!this.plane) this.plane = polygons[0].plane.clone();
    var front = [], back = [], i;
    for (i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new Node();
      this.front.build(front);
    }
    if (back.length) {
      if (!this.back) this.back = new Node();
      this.back.build(back);
    }
  };

  /* ---------- mesh <-> polygons ---------- */
  function meshToPolygons(mesh, matrix) {
    var mat = matrix || M4.identity();
    var nm = M4.normalMatrix(mat);
    var polys = [];
    var n = mesh.count;
    for (var i = 0; i + 2 < n; i += 3) {
      var vs = [];
      var ok = true;
      for (var k = 0; k < 3; k++) {
        var idx = (i + k) * 3;
        var p = M4.transformPoint(mat, [mesh.pos[idx], mesh.pos[idx + 1], mesh.pos[idx + 2]]);
        var nx = mesh.norm[idx], ny = mesh.norm[idx + 1], nz = mesh.norm[idx + 2];
        var tn = [
          nm[0] * nx + nm[3] * ny + nm[6] * nz,
          nm[1] * nx + nm[4] * ny + nm[7] * nz,
          nm[2] * nx + nm[5] * ny + nm[8] * nz
        ];
        var tl = Math.sqrt(tn[0] * tn[0] + tn[1] * tn[1] + tn[2] * tn[2]);
        if (tl < 1e-12) { ok = false; break; }
        tn = [tn[0] / tl, tn[1] / tl, tn[2] / tl];
        vs.push(new Vertex(new Vec(p[0], p[1], p[2]), new Vec(tn[0], tn[1], tn[2])));
      }
      if (!ok) continue;
      /* skip degenerate triangles */
      var e1 = vs[1].pos.sub(vs[0].pos), e2 = vs[2].pos.sub(vs[0].pos);
      if (e1.cross(e2).length() < 1e-9) continue;
      polys.push(new Polygon(vs));
    }
    return polys;
  }

  function polygonsToMesh(polys) {
    var pos = [], norm = [];
    for (var i = 0; i < polys.length; i++) {
      var poly = polys[i];
      var vs = poly.vertices;
      if (vs.length < 3) continue;
      var pn = poly.plane.normal;
      for (var k = 2; k < vs.length; k++) {
        var tri = [vs[0], vs[k - 1], vs[k]];
        var a = tri[0].pos, b = tri[1].pos, c = tri[2].pos;
        var e1 = b.sub(a), e2 = c.sub(a);
        if (e1.cross(e2).length() < 1e-10) continue;
        for (var m = 0; m < 3; m++) {
          var v = tri[m];
          pos.push(v.pos.x, v.pos.y, v.pos.z);
          /* flat shading from plane normal for boolean results */
          norm.push(pn.x, pn.y, pn.z);
        }
      }
    }
    return CAD.mesh.makeMesh(new Float32Array(pos), new Float32Array(norm));
  }

  /* ---------- operations ---------- */
  function unionPolys(a, b) {
    var A = new Node(a), B = new Node(b);
    A.clipTo(B);
    B.clipTo(A);
    B.invert();
    B.clipTo(A);
    B.invert();
    A.build(B.allPolygons());
    return A.allPolygons();
  }
  function subtractPolys(a, b) {
    var A = new Node(a), B = new Node(b);
    A.invert();
    A.clipTo(B);
    B.clipTo(A);
    B.invert();
    B.clipTo(A);
    B.invert();
    A.build(B.allPolygons());
    A.invert();
    return A.allPolygons();
  }
  function intersectPolys(a, b) {
    var A = new Node(a), B = new Node(b);
    A.invert();
    B.clipTo(A);
    B.invert();
    A.clipTo(B);
    B.clipTo(A);
    A.build(B.allPolygons());
    A.invert();
    return A.allPolygons();
  }

  function apply(op, meshA, matrixA, meshB, matrixB) {
    var pa = meshToPolygons(meshA, matrixA);
    var pb = meshToPolygons(meshB, matrixB);
    var res;
    if (op === 'union') res = unionPolys(pa, pb);
    else if (op === 'subtract') res = subtractPolys(pa, pb);
    else if (op === 'intersect') res = intersectPolys(pa, pb);
    else throw new Error('Unknown boolean operation: ' + op);
    return polygonsToMesh(res);
  }

  CAD.csg = {
    apply: apply,
    meshToPolygons: meshToPolygons,
    polygonsToMesh: polygonsToMesh,
    unionPolys: unionPolys,
    subtractPolys: subtractPolys,
    intersectPolys: intersectPolys
  };
})(typeof window !== 'undefined' ? window : globalThis);
