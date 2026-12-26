#!/usr/bin/env node
// Tests for primitives, CSG booleans, STL round-trip (no browser required).
'use strict';
var path = require('path');
var assert = require('assert');
global.window = global;
['math', 'mesh', 'csg', 'stl'].forEach(function (f) { require(path.join(__dirname, '..', 'web', 'js', f + '.js')); });
var m = CAD.mesh, csg = CAD.csg, M4 = CAD.M4;

function volume(mesh) {
  var v = 0, p = mesh.pos;
  for (var i = 0; i + 2 < mesh.count; i += 3) {
    var b0 = i * 3;
    var ax = p[b0], ay = p[b0 + 1], az = p[b0 + 2];
    var bx = p[b0 + 3], by = p[b0 + 4], bz = p[b0 + 5];
    var cx = p[b0 + 6], cy = p[b0 + 7], cz = p[b0 + 8];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

var I = M4.identity();
var box = m.box(20, 20, 20);
var cyl = m.cylinder(5, 30, 48);
// move cylinder to start at z = -5
var cylM = M4.translate(0, 0, -5);

var uni = csg.apply('union', box, I, cyl, cylM);
var sub = csg.apply('subtract', box, I, cyl, cylM);
var inter = csg.apply('intersect', box, I, cyl, cylM);
var vBox = volume(box), vCyl = Math.abs(volume(cyl));
var vU = volume(uni), vS = volume(sub), vI = volume(inter);
assert(Math.abs(vBox - 8000) < 1, 'box volume ' + vBox);
assert(Math.abs(vCyl - Math.PI * 25 * 30) < 100, 'cyl volume ' + vCyl);
// cylinder intersects box: height 20 inside => pi*25*20
var inside = Math.PI * 25 * 20;
assert(Math.abs(vI - inside) < 60, 'intersect volume ' + vI + ' expected ~' + inside);
assert(Math.abs(vS - (vBox - inside)) < 60, 'subtract volume ' + vS);
assert(Math.abs(vU - (vBox + vCyl - inside)) < 100, 'union volume ' + vU);
assert(vS > 0 && vI > 0, 'positive volumes');
assert(sub.count / 3 > 100 && uni.count / 3 > 100, 'polygon counts sane');
console.log('  CSG: box=' + vBox.toFixed(0) + ' union=' + vU.toFixed(0) + ' subtract=' + vS.toFixed(0) +
  ' intersect=' + vI.toFixed(0) + ' (expected intersect ' + inside.toFixed(0) + ') — OK');

// nested booleans: box minus cylinder then minus another box
var box2 = m.box(8, 8, 30);
var res2 = csg.apply('subtract', sub, I, box2, M4.translate(0, 0, -5));
var v2 = volume(res2);
assert(v2 > 3000 && v2 < vS, 'nested subtract volume ' + v2);
console.log('  CSG nested subtract volume=' + v2.toFixed(0) + ' — OK');

// transform handling: box scaled + translated then subtracted
var small = m.box(4, 4, 4);
var res3 = csg.apply('subtract', box, I, small, M4.fromTRS([10, 10, 0], [0, 0, 0], [1, 1, 1]));
// box occupies [-10,10]x[-10,10]x[0,20]; small [8,12]x[8,12]x[0,4] -> inside part 2x2x4=16
assert(Math.abs(volume(res3) - (8000 - 16)) < 1, 'transformed subtract volume ' + volume(res3));
console.log('  CSG transformed subtract volume=' + volume(res3).toFixed(0) + ' — OK');

// STL binary round trip
var buf = CAD.io.exportBinarySTL([{ mesh: sub, matrix: I, name: 'part' }]);
assert(buf.byteLength === 84 + (sub.count / 3) * 50, 'binary STL size');
var back = CAD.io.importSTL(buf);
assert(back.count === sub.count, 'STL roundtrip count');
assert(Math.abs(volume(back) - vS) < 1, 'STL roundtrip volume ' + volume(back));
console.log('  STL binary round-trip: ' + back.count / 3 + ' triangles — OK');

// STL ascii round trip
var ascii = CAD.io.exportASCIISTL([{ mesh: box, matrix: I }]);
var enc = new TextEncoder().encode(ascii);
var backA = CAD.io.importSTL(enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength));
assert(backA.count === box.count, 'ASCII STL roundtrip count');
assert(Math.abs(volume(backA) - 8000) < 1, 'ASCII STL volume ' + volume(backA));
console.log('  STL ASCII round-trip — OK');

// OBJ export sanity
var obj = CAD.io.exportOBJ([{ mesh: box, matrix: I, name: 'cube' }]);
assert(/^v /m.test(obj) && /^f /m.test(obj) && /^o cube$/m.test(obj), 'OBJ output');
console.log('  OBJ export — OK');

// extrude + boolean integration (star minus circle hole)
var star = m.extrude(m.shapes.star(15, 7, 5), 6);
var hole = m.cylinder(4, 10, 32);
var resHole = csg.apply('subtract', star, I, hole, M4.translate(0, 0, -2));
assert(volume(resHole) > 200 && volume(resHole) < volume(star), 'star hole volume ' + volume(resHole));
console.log('  extrude + subtract: volume=' + volume(resHole).toFixed(1) + ' — OK');

// revolve shape
var prof = [[0, 0], [8, 0], [10, 5], [10, 15], [8, 20], [0, 20]];
var rev = m.revolve(prof, 48);
var revExpected = Math.PI * 5 / 3 * (64 + 80 + 100) * 2 + Math.PI * 100 * 10;
assert(Math.abs(volume(rev) - revExpected) < 100, 'revolve volume ' + volume(rev) + ' expected ' + revExpected);
console.log('  revolve: volume=' + volume(rev).toFixed(0) + ' — OK');

// normal matrix check
var mat = M4.fromTRS([1, 2, 3], [30, 40, 50], [2, 1, 0.5]);
var nm = M4.normalMatrix(mat);
// tangent T and normal N on unit sphere: transformed normal should stay perpendicular to transformed tangent
var pos = [0.3, 0.5, 0.81], nrm = [0.3, 0.5, 0.81], tan = [0.5, -0.3, 0]; // dot=0
var tp = [mat[0] * tan[0] + mat[4] * tan[1] + mat[8] * tan[2], mat[1] * tan[0] + mat[5] * tan[1] + mat[9] * tan[2], mat[2] * tan[0] + mat[6] * tan[1] + mat[10] * tan[2]];
var np = [nm[0] * nrm[0] + nm[3] * nrm[1] + nm[6] * nrm[2], nm[1] * nrm[0] + nm[4] * nrm[1] + nm[7] * nrm[2], nm[2] * nrm[0] + nm[5] * nrm[1] + nm[8] * nrm[2]];
var dp = tp[0] * np[0] + tp[1] * np[1] + tp[2] * np[2];
assert(Math.abs(dp) < 1e-4, 'normal matrix perpendicularity ' + dp);
console.log('  normal matrix — OK');

console.log('csg.test.js: ALL TESTS PASSED');
