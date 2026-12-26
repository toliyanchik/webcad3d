/*
 * WebCAD 3D — slicer glue: loads the embedded WASM module, passes the mesh and
 * parameters, parses the resulting G-code into preview segments + statistics.
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var BED_CENTER = 110; /* WASM outputs coordinates on a 220x220 bed starting at 0 */

  var exports_ = null;
  var loadPromise = null;

  function decodeBase64(b64) {
    var bin = global.atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function decodeUtf8(bytes) {
    if (typeof global.TextDecoder !== 'undefined') {
      return new global.TextDecoder('utf-8').decode(bytes);
    }
    var s = '';
    for (var i = 0; i < bytes.length; i += 8192) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return s;
  }

  function load() {
    if (loadPromise) return loadPromise;
    loadPromise = new Promise(function (resolve, reject) {
      if (typeof global.WebAssembly === 'undefined') {
        reject(new Error('WebAssembly не поддерживается этим WebView'));
        return;
      }
      if (!global.WEBCAD_WASM_BASE64) {
        reject(new Error('WASM-модуль не встроен (запустите tools/build-wasm.sh)'));
        return;
      }
      var bytes;
      try {
        bytes = decodeBase64(global.WEBCAD_WASM_BASE64);
      } catch (e) {
        reject(new Error('Не удалось декодировать WASM: ' + e.message));
        return;
      }
      global.WebAssembly.instantiate(bytes, {}).then(function (res) {
        var inst = res.instance || res;
        exports_ = inst.exports;
        resolve(exports_);
      }, function (err) {
        reject(new Error('Ошибка загрузки WASM: ' + (err && err.message ? err.message : err)));
      });
    });
    return loadPromise;
  }

  function isReady() { return !!exports_; }

  /* p: {layerHeight, nozzle, filament, walls, infill (0..1), printSpeed, travelSpeed,
         nozzleTemp, bedTemp, skin, retract, flow} */
  function slice(tris, p) {
    if (!exports_) throw new Error('WASM слайсер ещё не загружен');
    var n = tris.length / 9;
    var cap = exports_.mesh_cap();
    if (n > cap) {
      throw new Error('Слишком много треугольников: ' + n + ' (максимум ' + cap +
        '). Упростите модель: меньше сегментов, меньше объектов.');
    }
    if (n < 1) throw new Error('Нет геометрии для нарезки');
    var ptr = exports_.mesh_ptr() >>> 0;
    new Float32Array(exports_.memory.buffer, ptr, tris.length).set(tris);
    exports_.set_param(0, p.layerHeight);
    exports_.set_param(1, p.nozzle);
    exports_.set_param(2, p.filament);
    exports_.set_param(3, p.walls);
    exports_.set_param(4, p.infill);
    exports_.set_param(5, p.printSpeed);
    exports_.set_param(6, p.travelSpeed);
    exports_.set_param(7, p.nozzleTemp);
    exports_.set_param(8, p.bedTemp);
    exports_.set_param(9, p.skin);
    exports_.set_param(10, p.retract);
    exports_.set_param(11, p.flow || 1.0);
    var len = exports_.slice(n);
    if (len === -1) throw new Error('Пустой меш');
    if (len === -2) throw new Error('Слишком много треугольников');
    if (len === -3) throw new Error('Модель имеет нулевую высоту');
    if (len === -4) throw new Error('Переполнение буфера G-code: модель слишком большая');
    if (len < 0) throw new Error('Ошибка слайсера (код ' + len + ')');
    var bytes = new Uint8Array(exports_.memory.buffer, exports_.gcode_ptr() >>> 0, len);
    return { gcode: decodeUtf8(bytes), layers: exports_.layer_count() };
  }

  var TYPE_COLORS = {
    'WALL-OUTER': [1.0, 0.56, 0.16],
    'WALL-INNER': [1.0, 0.80, 0.28],
    'SKIN': [0.36, 0.86, 0.96],
    'INFILL': [0.36, 0.62, 1.0],
    'SKIRT': [0.85, 0.85, 0.85],
    'NONE': [0.6, 0.6, 0.6]
  };

  /* Parse G-code -> preview line segments + print statistics */
  function parseGcode(gcode) {
    var lines = gcode.split('\n');
    var cap = 8192;
    var positions = new Float32Array(cap * 3);
    var colors = new Float32Array(cap * 3);
    var vcount = 0;
    var layerOffsets = [0];
    var layersSeen = 0;
    var x = 0, y = 0, z = 0, e = 0, feed = 1800;
    var type = 'NONE';
    var filament = 0, seconds = 0;
    var finished = false;
    var recentE = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === ';') {
        if (line.indexOf(';TYPE:') === 0) {
          type = line.slice(6).trim();
          if (type === 'END') finished = true;
        } else if (line.indexOf(';LAYER:') === 0) {
          if (layersSeen > 0) layerOffsets.push(vcount);
          layersSeen++;
        }
        continue;
      }
      if (finished) continue;
      var cmd = line.slice(0, 2);
      if (cmd !== 'G0' && cmd !== 'G1') continue;
      var m = line.match(/([XYZEF])(-?\d*\.?\d+)/g);
      if (!m) continue;
      var nx = x, ny = y, nz = z, ne = e, nf = feed;
      for (var j = 0; j < m.length; j++) {
        var k = m[j].charAt(0), val = parseFloat(m[j].slice(1));
        if (k === 'X') nx = val;
        else if (k === 'Y') ny = val;
        else if (k === 'Z') nz = val;
        else if (k === 'E') ne = val;
        else if (k === 'F') nf = val;
      }
      var dx = nx - x, dy = ny - y, dz = nz - z;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var dE = ne - e;
      if (cmd === 'G1' && dE > 1e-7 && dist > 1e-5) {
        /* extrusion move */
        filament += dE;
        seconds += dist / (nf / 60);
        if (type !== 'SKIRT') {
          if (vcount + 2 > cap) {
            var nc = cap * 2;
            var np = new Float32Array(nc * 3), ncl = new Float32Array(nc * 3);
            np.set(positions.subarray(0, vcount * 3));
            ncl.set(colors.subarray(0, vcount * 3));
            positions = np; colors = ncl; cap = nc;
          }
          var col = TYPE_COLORS[type] || TYPE_COLORS.NONE;
          positions[vcount * 3] = x - BED_CENTER; positions[vcount * 3 + 1] = y - BED_CENTER; positions[vcount * 3 + 2] = z;
          positions[vcount * 3 + 3] = nx - BED_CENTER; positions[vcount * 3 + 4] = ny - BED_CENTER; positions[vcount * 3 + 5] = nz;
          colors[vcount * 3] = col[0]; colors[vcount * 3 + 1] = col[1]; colors[vcount * 3 + 2] = col[2];
          colors[vcount * 3 + 3] = col[0]; colors[vcount * 3 + 4] = col[1]; colors[vcount * 3 + 5] = col[2];
          vcount += 2;
        }
      } else if (cmd === 'G0' && dist > 1e-5) {
        seconds += dist / (nf / 60);
      } else if (cmd === 'G1' && Math.abs(dz) > 1e-5 && dist < 1e-5 && dE < -1e-6) {
        /* retract: ignore */
      } else if (cmd === 'G1' && Math.abs(dz) > 1e-5) {
        seconds += Math.abs(dz) / (nf / 60);
      }
      x = nx; y = ny; z = nz; e = ne; feed = nf;
    }
    if (layersSeen === 0) layerOffsets.push(vcount);
    else layerOffsets.push(vcount);
    var filamentDia = 1.75; /* grams computed with the selected diameter in app */
    var volume = filament * Math.PI * (filamentDia / 2) * (filamentDia / 2);
    var data = {
      id: (parseGcode._id = (parseGcode._id || 0) + 1),
      positions: positions.subarray(0, vcount * 3),
      colors: colors.subarray(0, vcount * 3),
      count: vcount,
      layerOffsets: layerOffsets,
      layers: layerOffsets.length - 1,
      filament_mm: filament,
      grams: volume * 0.00124,
      seconds: seconds
    };
    return data;
  }

  CAD.slicer = {
    load: load,
    isReady: isReady,
    slice: slice,
    parseGcode: parseGcode,
    BED_CENTER: BED_CENTER,
    TYPE_COLORS: TYPE_COLORS
  };
})(typeof window !== 'undefined' ? window : globalThis);
