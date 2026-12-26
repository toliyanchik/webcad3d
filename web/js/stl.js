/*
 * WebCAD 3D — STL / OBJ import-export.
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var V3 = CAD.V3;

  function worldMesh(item) {
    return item.matrix ? CAD.mesh.transform(item.mesh, item.matrix) : item.mesh;
  }

  function exportBinarySTL(items) {
    var meshes = [], total = 0, i, j;
    for (i = 0; i < items.length; i++) {
      var m = worldMesh(items[i]);
      meshes.push(m);
      total += m.count / 3;
    }
    var buf = new ArrayBuffer(84 + total * 50);
    var dv = new DataView(buf);
    var header = 'WebCAD 3D binary STL';
    for (i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
    dv.setUint32(80, total, true);
    var off = 84;
    for (i = 0; i < meshes.length; i++) {
      var mesh = meshes[i];
      var pos = mesh.pos;
      for (j = 0; j + 2 < mesh.count; j += 3) {
        var ax = pos[j * 3], ay = pos[j * 3 + 1], az = pos[j * 3 + 2];
        var bx = pos[j * 3 + 3], by = pos[j * 3 + 4], bz = pos[j * 3 + 5];
        var cx = pos[j * 3 + 6], cy = pos[j * 3 + 7], cz = pos[j * 3 + 8];
        var nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        var ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        var nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        var l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (l < 1e-12) { nx = 0; ny = 0; nz = 1; l = 1; }
        dv.setFloat32(off, nx / l, true); off += 4;
        dv.setFloat32(off, ny / l, true); off += 4;
        dv.setFloat32(off, nz / l, true); off += 4;
        dv.setFloat32(off, ax, true); off += 4; dv.setFloat32(off, ay, true); off += 4; dv.setFloat32(off, az, true); off += 4;
        dv.setFloat32(off, bx, true); off += 4; dv.setFloat32(off, by, true); off += 4; dv.setFloat32(off, bz, true); off += 4;
        dv.setFloat32(off, cx, true); off += 4; dv.setFloat32(off, cy, true); off += 4; dv.setFloat32(off, cz, true); off += 4;
        dv.setUint16(off, 0, true); off += 2;
      }
    }
    return buf;
  }

  function fmt(v) {
    var s = v.toFixed(4);
    return s.replace(/\.?0+$/, '') || '0';
  }

  function exportASCIISTL(items) {
    var out = ['solid webcad'];
    for (var i = 0; i < items.length; i++) {
      var mesh = worldMesh(items[i]);
      var pos = mesh.pos;
      for (var j = 0; j + 2 < mesh.count; j += 3) {
        var ax = pos[j * 3], ay = pos[j * 3 + 1], az = pos[j * 3 + 2];
        var bx = pos[j * 3 + 3], by = pos[j * 3 + 4], bz = pos[j * 3 + 5];
        var cx = pos[j * 3 + 6], cy = pos[j * 3 + 7], cz = pos[j * 3 + 8];
        var nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        var ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        var nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        out.push('  facet normal ' + fmt(nx / l) + ' ' + fmt(ny / l) + ' ' + fmt(nz / l));
        out.push('    outer loop');
        out.push('      vertex ' + fmt(ax) + ' ' + fmt(ay) + ' ' + fmt(az));
        out.push('      vertex ' + fmt(bx) + ' ' + fmt(by) + ' ' + fmt(bz));
        out.push('      vertex ' + fmt(cx) + ' ' + fmt(cy) + ' ' + fmt(cz));
        out.push('    endloop');
        out.push('  endfacet');
      }
    }
    out.push('endsolid webcad');
    return out.join('\n');
  }

  function exportOBJ(items) {
    var out = ['# WebCAD 3D OBJ export'];
    var base = 1;
    for (var i = 0; i < items.length; i++) {
      var mesh = worldMesh(items[i]);
      var pos = mesh.pos;
      out.push('o ' + (items[i].name || ('object_' + (i + 1))).replace(/\s+/g, '_'));
      for (var j = 0; j + 2 < mesh.count; j += 3) {
        var nx = mesh.norm[j * 3], ny = mesh.norm[j * 3 + 1], nz = mesh.norm[j * 3 + 2];
        out.push('v ' + fmt(pos[j * 3]) + ' ' + fmt(pos[j * 3 + 1]) + ' ' + fmt(pos[j * 3 + 2]));
        out.push('v ' + fmt(pos[j * 3 + 3]) + ' ' + fmt(pos[j * 3 + 4]) + ' ' + fmt(pos[j * 3 + 5]));
        out.push('v ' + fmt(pos[j * 3 + 6]) + ' ' + fmt(pos[j * 3 + 7]) + ' ' + fmt(pos[j * 3 + 8]));
        out.push('vn ' + fmt(nx) + ' ' + fmt(ny) + ' ' + fmt(nz));
        out.push('f ' + base + '//' + base + ' ' + (base + 1) + '//' + base + ' ' + (base + 2) + '//' + base);
        base += 3;
      }
    }
    return out.join('\n') + '\n';
  }

  function parseASCIISTL(text) {
    var pos = [], norm = [];
    var re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    var m, verts = [];
    while ((m = re.exec(text))) {
      verts.push([parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
    }
    var tris = Math.floor(verts.length / 3);
    var outPos = new Float32Array(tris * 9), outNorm = new Float32Array(tris * 9);
    for (var i = 0; i < tris; i++) {
      var a = verts[i * 3], b = verts[i * 3 + 1], c = verts[i * 3 + 2];
      var n = V3.norm(V3.cross(V3.sub(b, a), V3.sub(c, a)));
      for (var k = 0; k < 3; k++) {
        var v = verts[i * 3 + k];
        outPos[i * 9 + k * 3] = v[0]; outPos[i * 9 + k * 3 + 1] = v[1]; outPos[i * 9 + k * 3 + 2] = v[2];
        outNorm[i * 9 + k * 3] = n[0]; outNorm[i * 9 + k * 3 + 1] = n[1]; outNorm[i * 9 + k * 3 + 2] = n[2];
      }
    }
    return CAD.mesh.makeMesh(outPos, outNorm);
  }

  function importSTL(buffer) {
    var dv = new DataView(buffer);
    var ascii = false;
    var head = '';
    var nHead = Math.min(512, buffer.byteLength);
    for (var i = 0; i < nHead; i++) head += String.fromCharCode(dv.getUint8(i));
    var count = 0;
    var binary = false;
    if (buffer.byteLength >= 84) {
      count = dv.getUint32(80, true);
      if (84 + count * 50 === buffer.byteLength) binary = true;
    }
    if (/^\s*solid/i.test(head) && /facet\s+normal/i.test(head)) {
      binary = false; ascii = true;
    }
    if (binary && !ascii) {
      if (count > 2000000) throw new Error('STL слишком большой');
      var pos = new Float32Array(count * 9), norm = new Float32Array(count * 9);
      var off = 84;
      for (i = 0; i < count; i++) {
        var nx = dv.getFloat32(off, true), ny = dv.getFloat32(off + 4, true), nz = dv.getFloat32(off + 8, true);
        off += 12;
        var v = [];
        for (var k = 0; k < 3; k++) {
          v.push([dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true)]);
          off += 12;
        }
        off += 2;
        var n = [nx, ny, nz];
        var l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (l < 1e-9) n = V3.norm(V3.cross(V3.sub(v[1], v[0]), V3.sub(v[2], v[0])));
        else n = [nx / l, ny / l, nz / l];
        for (k = 0; k < 3; k++) {
          pos[i * 9 + k * 3] = v[k][0]; pos[i * 9 + k * 3 + 1] = v[k][1]; pos[i * 9 + k * 3 + 2] = v[k][2];
          norm[i * 9 + k * 3] = n[0]; norm[i * 9 + k * 3 + 1] = n[1]; norm[i * 9 + k * 3 + 2] = n[2];
        }
      }
      return CAD.mesh.makeMesh(pos, norm);
    }
    /* ASCII fallback */
    var text;
    if (typeof TextDecoder !== 'undefined') {
      text = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
    } else {
      var arr = new Uint8Array(buffer);
      var s = '';
      for (i = 0; i < arr.length; i += 4096) {
        s += String.fromCharCode.apply(null, arr.subarray(i, i + 4096));
      }
      text = s;
    }
    if (!/vertex/.test(text)) throw new Error('Не удалось распознать STL-файл');
    return parseASCIISTL(text);
  }

  CAD.io = {
    exportBinarySTL: exportBinarySTL,
    exportASCIISTL: exportASCIISTL,
    exportOBJ: exportOBJ,
    importSTL: importSTL
  };
})(typeof window !== 'undefined' ? window : globalThis);
