/*
 * WebCAD 3D — application: scene management, UI, undo/redo, booleans,
 * STL/OBJ/project IO, slicer integration, G-code layer preview.
 * ES5-compatible (no arrow functions / let / template literals / optional chaining)
 * so it runs in Chrome/Android WebView 67.
 */
(function (global) {
  'use strict';
  var CAD = global.CAD = global.CAD || {};
  var M4 = CAD.M4, V3 = CAD.V3;

  var PALETTE = [
    [0.45, 0.62, 0.82], [0.47, 0.74, 0.55], [0.86, 0.62, 0.36],
    [0.66, 0.53, 0.86], [0.37, 0.76, 0.76], [0.84, 0.49, 0.56],
    [0.74, 0.72, 0.46], [0.55, 0.66, 0.75]
  ];
  var AUTOSAVE_KEY = 'webcad3d_autosave_v1';

  function $(id) { return document.getElementById(id); }
  function on(el, ev, fn, opt) { if (el) el.addEventListener(ev, fn, opt || false); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function readNum(id, def) {
    var el = $(id);
    if (!el) return def;
    var v = parseFloat(String(el.value).replace(',', '.'));
    return isFinite(v) ? v : def;
  }
  function formatTime(s) {
    s = Math.round(s);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (h > 0 ? h + ' ч ' : '') + m + ' мин ' + (ss < 10 ? '0' : '') + ss + ' с';
  }
  function fmtBytes(n) {
    if (n > 1048576) return (n / 1048576).toFixed(1) + ' МБ';
    return (n / 1024).toFixed(0) + ' КБ';
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var App = {
    objects: [], selected: [], nextId: 1,
    undoStack: [], redoStack: [],
    renderer: null, canvas: null,
    wasmReady: false, wasmError: null,
    previewData: null, previewLayer: 0, previewOn: false, previewPlaying: false, playTimer: null,
    gcode: null, sliceInfo: null,
    fileMode: null,
    moveMode: false,
    multiSelect: false,
    snapMove: true,
    ortho: false,
    view2d: null,
    viewName: 'iso',
    clickMode2d: 'place',
    newBoxMode: false,
    popupTab: 'size',
    holeD: 6,
    holeDepth: 0,
    measureMode: false,
    measurePts: [],
    sectionOn: false,
    _renderQueued: false,
    _pendingSnap: null,
    _toastTimer: null
  };
  CAD.app = App;

  /* ================= scene basics ================= */

  function updateMatrix(ob) {
    ob.matrix = M4.fromTRS(ob.pos, ob.rot, ob.scale);
    ob.ver = (ob.ver || 0) + 1;
  }

  function uniqueName(base) {
    var names = {}, i;
    for (i = 0; i < App.objects.length; i++) names[App.objects[i].name] = true;
    if (!names[base]) return base;
    var n = 2;
    while (names[base + ' ' + n]) n++;
    return base + ' ' + n;
  }

  function addObject(name, mesh, opts) {
    opts = opts || {};
    var idx = App.nextId++;
    var ob = {
      id: idx,
      name: opts.rawName ? name : uniqueName(name),
      mesh: mesh,
      pos: (opts.pos || [0, 0, 0]).slice(),
      rot: (opts.rot || [0, 0, 0]).slice(),
      scale: (opts.scale || [1, 1, 1]).slice(),
      color: (opts.color || PALETTE[idx % PALETTE.length]).slice(),
      visible: opts.visible !== false,
      selected: false
    };
    updateMatrix(ob);
    App.objects.push(ob);
    return ob;
  }

  function cloneObject(ob) {
    return {
      id: ob.id, name: ob.name, mesh: ob.mesh,
      pos: ob.pos.slice(), rot: ob.rot.slice(), scale: ob.scale.slice(),
      color: ob.color.slice(), visible: ob.visible, selected: ob.selected,
      matrix: ob.matrix.slice(), ver: ob.ver
    };
  }

  function captureState() {
    var objs = [], i;
    for (i = 0; i < App.objects.length; i++) objs.push(cloneObject(App.objects[i]));
    return { objects: objs, selected: App.selected.slice(), nextId: App.nextId };
  }

  function snapshot() {
    App.undoStack.push(captureState());
    if (App.undoStack.length > 60) App.undoStack.shift();
    App.redoStack = [];
    updateHistoryButtons();
  }
  function pushPendingSnapshot() {
    if (App._pendingSnap) {
      App.undoStack.push(App._pendingSnap);
      if (App.undoStack.length > 60) App.undoStack.shift();
      App.redoStack = [];
      App._pendingSnap = null;
      updateHistoryButtons();
    }
  }

  function restoreState(s) {
    var objs = [], i;
    for (i = 0; i < s.objects.length; i++) objs.push(cloneObject(s.objects[i]));
    App.objects = objs;
    App.selected = s.selected.slice();
    App.nextId = s.nextId;
    App.syncSelection();
    refreshUI();
    requestRender();
  }

  function updateHistoryButtons() {
    var u = $('btn-undo'), r = $('btn-redo');
    if (u) u.disabled = App.undoStack.length === 0;
    if (r) r.disabled = App.redoStack.length === 0;
  }

  App.undo = function () {
    if (!App.undoStack.length) return;
    App.redoStack.push(captureState());
    restoreState(App.undoStack.pop());
    invalidateSlice();
    autosave();
    updateHistoryButtons();
    setStatus('Отменено');
  };
  App.redo = function () {
    if (!App.redoStack.length) return;
    App.undoStack.push(captureState());
    restoreState(App.redoStack.pop());
    invalidateSlice();
    autosave();
    updateHistoryButtons();
    setStatus('Повторено');
  };

  /* ================= selection ================= */

  App.syncSelection = function () {
    var set = {}, i;
    for (i = 0; i < App.selected.length; i++) set[App.selected[i]] = true;
    for (i = 0; i < App.objects.length; i++) App.objects[i].selected = !!set[App.objects[i].id];
  };

  function getSelectedObjects() {
    var out = [], i, j;
    for (i = 0; i < App.selected.length; i++) {
      for (j = 0; j < App.objects.length; j++) {
        if (App.objects[j].id === App.selected[i]) { out.push(App.objects[j]); break; }
      }
    }
    return out;
  }

  App.selectOnly = function (id) {
    App.selected = (id === null || id === undefined) ? [] : [id];
    App.syncSelection();
    refreshObjectList();
    refreshProps();
    requestRender();
  };

  App.toggleSelect = function (id) {
    var i = App.selected.indexOf(id);
    if (i >= 0) App.selected.splice(i, 1); else App.selected.push(id);
    App.syncSelection();
    refreshObjectList();
    refreshProps();
    requestRender();
  };

  /* ================= status / toast ================= */

  function setStatus(msg) {
    var el = $('status-text');
    if (el) el.textContent = msg;
  }
  function toast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = '';
    if (App._toastTimer) clearTimeout(App._toastTimer);
    App._toastTimer = setTimeout(function () { el.className = 'hidden'; }, 2800);
  }

  /* ================= commit / slice invalidation ================= */

  function invalidateSlice() {
    if (!App.gcode && !App.previewData) return;
    stopPlay();
    App.gcode = null;
    App.previewData = null;
    App.previewOn = false;
    App.sliceInfo = null;
    var chk = $('chk-preview'); if (chk) chk.checked = false;
    var sl = $('prev-layer'); if (sl) { sl.value = 0; sl.max = 0; sl.disabled = true; }
    var pl = $('btn-play'); if (pl) pl.disabled = true;
    var dl = $('btn-download'); if (dl) dl.disabled = true;
    var res = $('slice-result'); if (res) { res.className = 'result'; res.innerHTML = 'Модель изменена — нарежьте G-code заново.'; }
    updatePreviewLabel();
    updatePlayButton();
    if (App.renderer) App.renderer.setPreview(null, 0);
  }

  function updateInfo() {
    var tris = 0, i;
    for (i = 0; i < App.objects.length; i++) if (App.objects[i].visible) tris += App.objects[i].mesh.count / 3;
    setStatus('Объектов: ' + App.objects.length + ' · треугольников: ' + tris +
      (App.renderer ? ' · WebGL ' + (App.renderer.glVersion || 1) : ''));
  }

  function afterSceneChange(refreshLists) {
    if (refreshLists !== false) refreshObjectList();
    refreshProps();
    updateInfo();
    autosave();
    requestRender();
  }

  function commit() {
    invalidateSlice();
    afterSceneChange(true);
    updateHistoryButtons();
  }

  /* ================= serialization ================= */

  function roundArr(arr, dec) {
    var m = Math.pow(10, dec), out = new Array(arr.length), i;
    for (i = 0; i < arr.length; i++) out[i] = Math.round(arr[i] * m) / m;
    return out;
  }

  function serializeObjects(list, decimals) {
    var objs = [], i;
    for (i = 0; i < list.length; i++) {
      var ob = list[i];
      objs.push({
        name: ob.name,
        pos: ob.pos, rot: ob.rot, scale: ob.scale,
        color: ob.color, visible: ob.visible,
        mesh: {
          pos: roundArr(ob.mesh.pos, decimals),
          norm: roundArr(ob.mesh.norm, Math.min(decimals, 3))
        }
      });
    }
    return objs;
  }

  function serializeProject(decimals) {
    return { v: 1, app: 'WebCAD 3D', objects: serializeObjects(App.objects, decimals) };
  }

  function applyProject(data) {
    if (!data || !data.objects) throw new Error('Некорректный формат проекта');
    var objs = [], i;
    for (i = 0; i < data.objects.length; i++) {
      var o = data.objects[i];
      if (!o.mesh || !o.mesh.pos || !o.mesh.norm) throw new Error('Повреждённая геометрия объекта');
      if (o.mesh.pos.length % 9 !== 0 || o.mesh.pos.length !== o.mesh.norm.length) {
        throw new Error('Некорректная сетка в проекте');
      }
      var mesh = CAD.mesh.makeMesh(new Float32Array(o.mesh.pos), new Float32Array(o.mesh.norm));
      var ob = {
        id: i + 1,
        name: o.name || ('Объект ' + (i + 1)),
        mesh: mesh,
        pos: (o.pos && o.pos.length === 3 ? o.pos : [0, 0, 0]).slice(),
        rot: (o.rot && o.rot.length === 3 ? o.rot : [0, 0, 0]).slice(),
        scale: (o.scale && o.scale.length === 3 ? o.scale : [1, 1, 1]).slice(),
        color: (o.color && o.color.length === 3 ? o.color : PALETTE[i % PALETTE.length]).slice(),
        visible: o.visible !== false,
        selected: false
      };
      updateMatrix(ob);
      objs.push(ob);
    }
    App.objects = objs;
    App.nextId = objs.length + 1;
    App.selected = [];
    App.undoStack = [];
    App.redoStack = [];
    App.syncSelection();
    invalidateSlice();
    updateHistoryButtons();
  }

  function autosave() {
    try {
      var tris = 0, i;
      for (i = 0; i < App.objects.length; i++) tris += App.objects[i].mesh.count / 3;
      if (tris > 40000) return; /* too big for localStorage */
      var s = JSON.stringify(serializeProject(3));
      if (s.length > 4000000) return;
      global.localStorage.setItem(AUTOSAVE_KEY, s);
    } catch (e) { /* storage unavailable / quota */ }
  }

  function loadStoredProject() {
    try {
      var raw = global.localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }

  /* ================= personal model library (localStorage) ================= */

  var LIB_KEY = 'webcad3d_library_v1';

  function libRead() {
    try {
      var raw = global.localStorage.getItem(LIB_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!arr || Object.prototype.toString.call(arr) !== '[object Array]') return [];
      var out = [], i;
      for (i = 0; i < arr.length; i++) {
        var m = arr[i];
        if (m && m.name && m.objects && m.objects.length) out.push(m);
      }
      return out;
    } catch (e) { return []; }
  }

  function libWrite(list) {
    try {
      global.localStorage.setItem(LIB_KEY, JSON.stringify(list));
      return true;
    } catch (e) {
      toast('Не удалось сохранить: нет места в хранилище браузера');
      return false;
    }
  }

  function refreshLibrary() {
    var listEl = $('lib-list');
    if (!listEl) return;
    var lib = libRead();
    listEl.innerHTML = '';
    var empty = $('lib-empty');
    if (empty) empty.className = lib.length ? 'hint hidden' : 'hint';
    for (var i = 0; i < lib.length; i++) {
      (function (m) {
        var row = document.createElement('div');
        row.className = 'lib-row';
        var btn = document.createElement('button');
        btn.className = 'lib-name';
        btn.textContent = m.name;
        btn.title = 'Добавить модель в сцену';
        var meta = document.createElement('span');
        meta.className = 'lib-meta';
        meta.textContent = (m.objects ? m.objects.length : 0) + ' тел';
        var del = document.createElement('button');
        del.className = 'obj-btn lib-del';
        del.textContent = '×';
        del.title = 'Удалить из библиотеки';
        on(btn, 'click', function () { insertLibraryModel(m.id); });
        on(del, 'click', function (e) {
          e.stopPropagation();
          removeLibraryModel(m.id);
        });
        row.appendChild(btn); row.appendChild(meta); row.appendChild(del);
        listEl.appendChild(row);
      })(lib[i]);
    }
  }

  function saveToLibrary() {
    var sel = getSelectedObjects();
    var items = sel.length ? sel : App.objects.filter(function (ob) { return ob.visible; });
    if (!items.length) { toast('Сцена пуста — сохранять нечего'); return; }
    var nameEl = $('lib-name');
    var name = (nameEl && nameEl.value ? nameEl.value : '').replace(/^\s+|\s+$/g, '');
    if (!name) name = items.length === 1 ? items[0].name : ('Модель ' + (libRead().length + 1));
    var entry = {
      id: 'm' + Date.now() + Math.floor(Math.random() * 10000),
      name: name,
      ts: Date.now(),
      objects: serializeObjects(items, 3)
    };
    var lib = libRead();
    var replaced = false, i;
    for (i = 0; i < lib.length; i++) {
      if (String(lib[i].name).toLowerCase() === name.toLowerCase()) {
        entry.id = lib[i].id;
        lib[i] = entry;
        replaced = true;
        break;
      }
    }
    if (!replaced) lib.unshift(entry);
    var raw = '';
    try { raw = JSON.stringify(lib); } catch (e) { raw = ''; }
    if (raw.length > 3000000) { toast('Слишком большая библиотека — удалите старые модели'); return; }
    if (!libWrite(lib)) return;
    if (nameEl) nameEl.value = '';
    refreshLibrary();
    toast((replaced ? 'Обновлено в библиотеке: ' : 'Сохранено в библиотеку: ') + name);
  }

  function insertLibraryModel(id) {
    var lib = libRead(), m = null, i;
    for (i = 0; i < lib.length; i++) if (lib[i].id === id) { m = lib[i]; break; }
    if (!m) { toast('Модель не найдена'); refreshLibrary(); return; }
    var built = [], minx = 1e30, miny = 1e30, minz = 1e30, maxx = -1e30, maxy = -1e30, maxz = -1e30;
    for (i = 0; i < m.objects.length; i++) {
      var o = m.objects[i];
      if (!o || !o.mesh || !o.mesh.pos || !o.mesh.norm ||
          o.mesh.pos.length !== o.mesh.norm.length || o.mesh.pos.length % 9 !== 0) continue;
      var mesh;
      try {
        mesh = CAD.mesh.makeMesh(new Float32Array(o.mesh.pos), new Float32Array(o.mesh.norm));
      } catch (e) { continue; }
      var pos = (o.pos && o.pos.length === 3 ? o.pos : [0, 0, 0]).slice();
      var rot = (o.rot && o.rot.length === 3 ? o.rot : [0, 0, 0]).slice();
      var scale = (o.scale && o.scale.length === 3 ? o.scale : [1, 1, 1]).slice();
      var mat = M4.fromTRS(pos, rot, scale);
      var b = mesh.bbox, c;
      for (c = 0; c < 8; c++) {
        var p = M4.transformPoint(mat, [
          (c & 1) ? b[3] : b[0], (c & 2) ? b[4] : b[1], (c & 4) ? b[5] : b[2]
        ]);
        if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
        if (p[2] < minz) minz = p[2]; if (p[2] > maxz) maxz = p[2];
      }
      built.push({ o: o, mesh: mesh, pos: pos, rot: rot, scale: scale });
    }
    if (!built.length) { toast('В записи библиотеки нет корректной геометрии'); return; }
    var sx = -(minx + maxx) / 2, sy = -(miny + maxy) / 2, sz = -minz;
    snapshot();
    var newIds = [];
    for (i = 0; i < built.length; i++) {
      var it = built[i];
      var ob = addObject(it.o.name || m.name, it.mesh, {
        pos: [it.pos[0] + sx, it.pos[1] + sy, it.pos[2] + sz],
        rot: it.rot, scale: it.scale,
        color: it.o.color && it.o.color.length === 3 ? it.o.color : undefined,
        visible: it.o.visible !== false
      });
      newIds.push(ob.id);
    }
    App.selected = newIds;
    App.syncSelection();
    commit();
    toast('Добавлено из библиотеки: ' + m.name + ' (' + newIds.length + ')');
  }

  function removeLibraryModel(id) {
    var lib = libRead(), out = [], removed = null, i;
    for (i = 0; i < lib.length; i++) {
      if (lib[i].id === id) removed = lib[i]; else out.push(lib[i]);
    }
    if (!removed) return;
    if (global.confirm && !global.confirm('Удалить «' + removed.name + '» из библиотеки?')) return;
    if (!libWrite(out)) return;
    refreshLibrary();
    toast('Удалено из библиотеки: ' + removed.name);
  }

  /* ================= file IO ================= */

  function utf8Encode(str) {
    if (typeof global.TextEncoder !== 'undefined') return new global.TextEncoder().encode(str);
    var esc = encodeURIComponent(str), out = [];
    for (var i = 0; i < esc.length; i++) {
      if (esc.charAt(i) === '%') { out.push(parseInt(esc.substr(i + 1, 2), 16)); i += 2; }
      else out.push(esc.charCodeAt(i));
    }
    return new Uint8Array(out);
  }
  function bytesToBase64(bytes) {
    var chunks = [], chunk = 0x8000, i;
    for (i = 0; i < bytes.length; i += chunk) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return global.btoa(chunks.join(''));
  }
  function toBase64(data) {
    if (typeof data === 'string') return bytesToBase64(utf8Encode(data));
    if (data instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(data));
    if (data && data.buffer) return bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return bytesToBase64(new Uint8Array(data));
  }

  function saveFile(name, data, mime) {
    if (global.AndroidCAD && typeof global.AndroidCAD.saveFile === 'function') {
      try {
        global.AndroidCAD.saveFile(name, toBase64(data));
      } catch (e) {
        toast('Ошибка сохранения: ' + e.message);
      }
      return;
    }
    try {
      var blob = new Blob([data], { type: mime || 'application/octet-stream' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        if (a.parentNode) a.parentNode.removeChild(a);
        URL.revokeObjectURL(url);
      }, 1500);
      toast('Сохранено: ' + name);
    } catch (e) {
      toast('Не удалось сохранить файл: ' + e.message);
    }
  }

  function visibleExportItems() {
    var items = [], i;
    for (i = 0; i < App.objects.length; i++) {
      var ob = App.objects[i];
      if (ob.visible && ob.mesh.count > 0) items.push({ mesh: ob.mesh, matrix: ob.matrix, name: ob.name });
    }
    return items;
  }

  function exportSTL() {
    var items = visibleExportItems();
    if (!items.length) { toast('Нет видимых объектов для экспорта'); return; }
    var buf;
    try { buf = CAD.io.exportBinarySTL(items); }
    catch (e) { toast('Ошибка экспорта STL: ' + e.message); return; }
    saveFile('webcad-model.stl', buf, 'model/stl');
    setStatus('Экспорт STL: ' + fmtBytes(buf.byteLength));
  }
  function exportOBJ() {
    var items = visibleExportItems();
    if (!items.length) { toast('Нет видимых объектов для экспорта'); return; }
    var text = CAD.io.exportOBJ(items);
    saveFile('webcad-model.obj', text, 'text/plain');
    setStatus('Экспорт OBJ: ' + fmtBytes(text.length));
  }

  function importSTLBuffer(buffer, filename) {
    var mesh;
    try { mesh = CAD.io.importSTL(buffer); }
    catch (e) { toast('Ошибка импорта STL: ' + (e && e.message ? e.message : e)); return; }
    if (!mesh || !mesh.count) { toast('STL не содержит треугольников'); return; }
    var b = mesh.bbox;
    var dx = -((b[0] + b[3]) / 2), dy = -((b[1] + b[4]) / 2), dz = -b[2];
    mesh = CAD.mesh.transform(mesh, M4.translate(dx, dy, dz));
    snapshot();
    var base = String(filename || 'STL').replace(/\.[^.]+$/, '').slice(0, 28) || 'Импорт';
    var ob = addObject(base, mesh);
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    fitView();
    toast('Импортировано: ' + (mesh.count / 3) + ' треугольников');
    if (mesh.count / 3 > 200000) toast('Модель > 200 000 треугольников — слайсер может её не принять');
  }

  function readFile(file, mode) {
    var reader = new FileReader();
    reader.onload = function () {
      var res = reader.result;
      if (mode === 'stl') {
        importSTLBuffer(res, file.name);
      } else if (mode === 'project') {
        try {
          var text;
          if (typeof global.TextDecoder !== 'undefined') text = new global.TextDecoder('utf-8').decode(new Uint8Array(res));
          else {
            var arr = new Uint8Array(res), s = '';
            for (var i = 0; i < arr.length; i += 8192) s += String.fromCharCode.apply(null, arr.subarray(i, i + 8192));
            text = s;
          }
          loadProject(JSON.parse(text));
        } catch (e) {
          toast('Ошибка загрузки проекта: ' + (e && e.message ? e.message : e));
        }
      }
    };
    reader.onerror = function () { toast('Не удалось прочитать файл'); };
    reader.readAsArrayBuffer(file);
  }

  function pickFile(accept, mode) {
    var inp = $('file-input');
    App.fileMode = mode;
    inp.value = '';
    inp.accept = accept;
    inp.click();
  }

  function loadProject(data) {
    snapshot();
    applyProject(data);
    fitView();
    autosave();
    refreshUI();
    toast('Проект загружен');
    setStatus('Проект загружен: объектов ' + App.objects.length);
  }

  App.saveProject = function () {
    var data = serializeProject(4);
    saveFile('webcad-project.json', JSON.stringify(data), 'application/json');
  };

  /* ================= geometry operations ================= */

  function computeWorldBBox() {
    var b = [1e30, 1e30, 1e30, -1e30, -1e30, -1e30];
    var any = false, i, c;
    for (i = 0; i < App.objects.length; i++) {
      var ob = App.objects[i];
      if (!ob.visible || !ob.mesh.count) continue;
      any = true;
      var lb = ob.mesh.bbox;
      for (c = 0; c < 8; c++) {
        var p = M4.transformPoint(ob.matrix, [
          (c & 1) ? lb[3] : lb[0],
          (c & 2) ? lb[4] : lb[1],
          (c & 4) ? lb[5] : lb[2]
        ]);
        for (var k = 0; k < 3; k++) {
          if (p[k] < b[k]) b[k] = p[k];
          if (p[k] > b[k + 3]) b[k + 3] = p[k];
        }
      }
    }
    return any ? b : null;
  }

  function fitView() {
    if (!App.renderer) return;
    var b = computeWorldBBox();
    App.renderer.fit(b || [-20, -20, 0, 20, 20, 20]);
    requestRender();
  }

  function createPrimitive(type) {
    var mesh, name;
    if (type === 'box') { mesh = CAD.mesh.box(30, 30, 20); name = 'Бокс'; }
    else if (type === 'cylinder') { mesh = CAD.mesh.cylinder(10, 20, 48); name = 'Цилиндр'; }
    else if (type === 'cone') { mesh = CAD.mesh.cone(10, 3, 20, 48); name = 'Конус'; }
    else if (type === 'sphere') { mesh = CAD.mesh.sphere(10, 40, 24); name = 'Сфера'; }
    else if (type === 'torus') { mesh = CAD.mesh.torus(12, 4, 48, 20); name = 'Тор'; }
    else return;
    var wasEmpty = App.objects.length === 0;
    snapshot();
    var ob = addObject(name, mesh);
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    if (wasEmpty || !isMobile()) fitView();
    setStatus('Создано: ' + ob.name);
  }

  function createSketch() {
    var shape = $('sk-shape').value;
    var a = clamp(readNum('sk-a', 30), 0.2, 500);
    var b = clamp(readNum('sk-b', 20), 0.2, 500);
    var h = clamp(readNum('sk-h', 10), 0.2, 500);
    var n = Math.round(clamp(readNum('sk-n', 6), 3, 96));
    var poly;
    if (shape === 'rect') poly = CAD.mesh.shapes.rect(a, b);
    else if (shape === 'circle') poly = CAD.mesh.shapes.circle(a / 2, Math.max(16, Math.min(96, Math.round(a * 2))));
    else if (shape === 'ngon') poly = CAD.mesh.shapes.ngon(a / 2, 0, n);
    else poly = CAD.mesh.shapes.star(a / 2, b / 2, n);
    var mesh = CAD.mesh.extrude(poly, h);
    if (!mesh.count) { toast('Не удалось построить эскиз'); return; }
    var wasEmpty = App.objects.length === 0;
    snapshot();
    var ob = addObject('Эскиз', mesh);
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    if (wasEmpty || !isMobile()) fitView();
    setStatus('Создано: ' + ob.name);
  }

  function createRevolve() {
    var prof = $('rv-profile').value;
    var r = clamp(readNum('rv-r', 12), 0.5, 400);
    var h = clamp(readNum('rv-h', 30), 1, 600);
    var p, name;
    if (prof === 'barrel') {
      p = [[0, 0], [r * 0.8, 0], [r, h * 0.28], [r, h * 0.72], [r * 0.8, h], [0, h]];
      name = 'Бочка';
    } else if (prof === 'vase') {
      p = [[0, 0], [r * 0.55, 0], [r * 0.8, h * 0.12], [r * 0.5, h * 0.42], [r * 0.95, h * 0.7], [r * 0.85, h * 0.9], [r * 0.55, h], [0, h]];
      name = 'Ваза';
    } else if (prof === 'dome') {
      p = [[0, 0], [r, 0], [r, h * 0.45], [r * 0.95, h * 0.6], [r * 0.8, h * 0.76], [r * 0.55, h * 0.9], [r * 0.25, h * 0.98], [0, h]];
      name = 'Купол';
    } else {
      p = [[0, 0], [r * 0.45, 0], [r * 0.45, h * 0.12], [r, h * 0.2], [r, h * 0.8], [r * 0.45, h * 0.88], [r * 0.45, h], [0, h]];
      name = 'Катушка';
    }
    var mesh = CAD.mesh.revolve(p, 48, { noCapBottom: true, noCapTop: true });
    if (!mesh.count) { toast('Не удалось построить тело вращения'); return; }
    var wasEmpty = App.objects.length === 0;
    snapshot();
    var ob = addObject(name, mesh);
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    if (wasEmpty || !isMobile()) fitView();
    setStatus('Создано: ' + ob.name);
  }

  var BOOL_NAMES = { union: 'Объединение', subtract: 'Вычитание', intersect: 'Пересечение' };

  function doBoolean(op) {
    var sel = getSelectedObjects();
    if (sel.length < 2) {
      toast('Выберите минимум два объекта: A (цель) и B (инструмент). На телефоне включите «Выбор нескольких».');
      return;
    }
    var A = sel[0];
    var curMesh = A.mesh, curMat = A.matrix;
    setStatus('Булева операция: ' + BOOL_NAMES[op] + ' (' + sel.length + ' объекта)…');
    var k, B, res;
    try {
      for (k = 1; k < sel.length; k++) {
        B = sel[k];
        res = CAD.csg.apply(op, curMesh, curMat, B.mesh, B.matrix);
        if (!res.count) {
          toast('Результат пуст — объекты не пересекаются');
          updateInfo();
          return;
        }
        curMesh = res;
        curMat = M4.identity();
      }
    } catch (e) {
      console.error(e);
      toast('Ошибка булевой операции: ' + (e && e.message ? e.message : e));
      updateInfo();
      return;
    }
    snapshot();
    A.mesh = curMesh;
    A.pos = [0, 0, 0];
    A.rot = [0, 0, 0];
    A.scale = [1, 1, 1];
    updateMatrix(A);
    var removeSet = {}, i;
    for (i = 1; i < sel.length; i++) removeSet[sel[i].id] = true;
    var newObjs = [];
    for (i = 0; i < App.objects.length; i++) if (!removeSet[App.objects[i].id]) newObjs.push(App.objects[i]);
    App.objects = newObjs;
    A.name = uniqueName(BOOL_NAMES[op]);
    App.selected = [A.id];
    App.syncSelection();
    commit();
    toast(BOOL_NAMES[op] + ' (' + sel.length + ' объектов): ' + (curMesh.count / 3) + ' треугольников');
  }

  function bakeSelected() {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    for (var i = 0; i < sel.length; i++) {
      var ob = sel[i];
      if (ob.pos[0] === 0 && ob.pos[1] === 0 && ob.pos[2] === 0 &&
          ob.rot[0] === 0 && ob.rot[1] === 0 && ob.rot[2] === 0 &&
          ob.scale[0] === 1 && ob.scale[1] === 1 && ob.scale[2] === 1) continue;
      ob.mesh = CAD.mesh.transform(ob.mesh, ob.matrix);
      ob.pos = [0, 0, 0];
      ob.rot = [0, 0, 0];
      ob.scale = [1, 1, 1];
      updateMatrix(ob);
    }
    commit();
    toast('Преобразования применены к геометрии');
  }

  function dropToBed() {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    for (var i = 0; i < sel.length; i++) {
      var ob = sel[i];
      var lb = ob.mesh.bbox;
      var minx = 1e30, miny = 1e30, minz = 1e30, maxx = -1e30, maxy = -1e30;
      for (var c = 0; c < 8; c++) {
        var p = M4.transformPoint(ob.matrix, [
          (c & 1) ? lb[3] : lb[0],
          (c & 2) ? lb[4] : lb[1],
          (c & 4) ? lb[5] : lb[2]
        ]);
        if (p[0] < minx) minx = p[0];
        if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1];
        if (p[1] > maxy) maxy = p[1];
        if (p[2] < minz) minz = p[2];
      }
      ob.pos[0] += -((minx + maxx) / 2);
      ob.pos[1] += -((miny + maxy) / 2);
      ob.pos[2] += -minz;
      updateMatrix(ob);
    }
    commit();
    toast('Опущено на стол и центрировано');
  }

  function addCopy(src) {
    return addObject(src.name + ' копия', src.mesh, {
      pos: [src.pos[0] + 12, src.pos[1] + 12, src.pos[2]],
      rot: src.rot, scale: src.scale, color: src.color, visible: true
    });
  }

  function duplicateSelected() {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    var newIds = [], i;
    for (i = 0; i < sel.length; i++) newIds.push(addCopy(sel[i]).id);
    App.selected = newIds;
    App.syncSelection();
    commit();
    toast('Создано копий: ' + newIds.length);
  }

  function duplicateOne(ob) {
    snapshot();
    var copy = addCopy(ob);
    App.selected = [copy.id];
    App.syncSelection();
    commit();
    toast('Копия: ' + copy.name);
  }

  /* linear / radial (around Z through bed center) array of copies */
  function doArray(kind) {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    var n = Math.round(clamp(readNum('arr-n', 3), 2, 50));
    var dx = readNum('arr-dx', 25), dy = readNum('arr-dy', 0), dz = readNum('arr-dz', 0);
    snapshot();
    var newIds = [], i, k;
    for (i = 0; i < sel.length; i++) {
      var src = sel[i];
      for (k = 1; k < n; k++) {
        var pos, rot = src.rot.slice();
        if (kind === 'radial') {
          var ang = 360 * k / n;
          var rad = ang * Math.PI / 180;
          var ca = Math.cos(rad), sa = Math.sin(rad);
          pos = [
            src.pos[0] * ca - src.pos[1] * sa,
            src.pos[0] * sa + src.pos[1] * ca,
            src.pos[2]
          ];
          rot[2] = src.rot[2] + ang;
        } else {
          pos = [src.pos[0] + dx * k, src.pos[1] + dy * k, src.pos[2] + dz * k];
        }
        var copy = addObject(src.name, src.mesh, {
          pos: pos, rot: rot, scale: src.scale, color: src.color, visible: true
        });
        newIds.push(copy.id);
      }
    }
    App.selected = newIds;
    App.syncSelection();
    commit();
    toast((kind === 'radial' ? 'Круговой массив' : 'Линейный массив') + ': добавлено копий ' + newIds.length);
  }

  /* mirror the selected meshes in place about their own center along axis 0/1/2 */
  function mirrorSelected(axis) {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    var i, k;
    for (i = 0; i < sel.length; i++) {
      var ob = sel[i];
      var b = ob.mesh.bbox;
      var c = (b[axis] + b[axis + 3]) / 2;
      var p = ob.mesh.pos.slice(), n = ob.mesh.norm.slice();
      for (k = axis; k < p.length; k += 3) {
        p[k] = 2 * c - p[k];
        n[k] = -n[k];
      }
      var nm = CAD.mesh.makeMesh(p, n);
      CAD.mesh.flipWinding(nm);
      ob.mesh = nm;
      updateMatrix(ob);
    }
    commit();
    toast('Отражено по оси ' + 'XYZ'.charAt(axis));
  }

  /* quick CAD operations on the selected object(s) */

  function objectWorldBBox(ob) {
    var b = ob.mesh.bbox;
    var minx = 1e30, miny = 1e30, minz = 1e30, maxx = -1e30, maxy = -1e30, maxz = -1e30;
    for (var c = 0; c < 8; c++) {
      var p = M4.transformPoint(ob.matrix, [
        (c & 1) ? b[3] : b[0], (c & 2) ? b[4] : b[1], (c & 4) ? b[5] : b[2]
      ]);
      if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
      if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
      if (p[2] < minz) minz = p[2]; if (p[2] > maxz) maxz = p[2];
    }
    return [minx, miny, minz, maxx, maxy, maxz];
  }

  /* cut a cylindrical hole through/into the middle of the selected body from the top */
  function drillHole() {
    var sel = getSelectedObjects();
    if (sel.length !== 1) { toast('Выберите одно тело для отверстия'); return; }
    var A = sel[0];
    var d = clamp(readNum('hole-d', App.holeD), 0.4, 200);
    var depth = readNum('hole-depth', App.holeDepth);
    if (!(depth > 0)) depth = 0;
    App.holeD = d; App.holeDepth = depth;
    syncHoleUI();
    var wb = objectWorldBBox(A);
    var h = wb[5] - wb[2];
    var through = depth <= 0 || depth >= h - 0.01;
    var cutBottom = through ? wb[2] - 1 : wb[5] - depth;
    var cutH = through ? h + 2 : depth + 1;
    var cutter = CAD.mesh.cylinder(d / 2, cutH, 48);
    var cutMat = M4.translate((wb[0] + wb[3]) / 2, (wb[1] + wb[4]) / 2, cutBottom);
    setStatus('Отверстие Ø' + d + ' мм…');
    var res;
    try {
      res = CAD.csg.apply('subtract', A.mesh, A.matrix, cutter, cutMat);
    } catch (e) {
      console.error(e);
      toast('Ошибка отверстия: ' + (e && e.message ? e.message : e));
      updateInfo();
      return;
    }
    if (!res.count) { toast('Отверстие не пересекает тело'); updateInfo(); return; }
    snapshot();
    A.mesh = res;
    A.pos = [0, 0, 0];
    A.rot = [0, 0, 0];
    A.scale = [1, 1, 1];
    updateMatrix(A);
    commit();
    toast('Отверстие Ø' + d + ' мм ' + (through ? 'насквозь' : 'глубиной ' + depth + ' мм') +
      ': ' + (res.count / 3) + ' треугольников');
  }

  function rotateSelected90(axis) {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    for (var i = 0; i < sel.length; i++) {
      var v = sel[i].rot[axis] + 90;
      sel[i].rot[axis] = ((v % 360) + 360) % 360;
      updateMatrix(sel[i]);
    }
    commit();
    toast('Поворот на 90° по оси ' + 'XYZ'.charAt(axis));
  }

  function centerOnBed() {
    var sel = getSelectedObjects();
    if (!sel.length) { toast('Ничего не выбрано'); return; }
    snapshot();
    for (var i = 0; i < sel.length; i++) {
      sel[i].pos[0] = 0;
      sel[i].pos[1] = 0;
      updateMatrix(sel[i]);
    }
    commit();
    toast('Выбранное в центре стола');
  }

  /* concatenate selected meshes into one object (world transforms baked) */
  function mergeSelected() {
    var sel = getSelectedObjects();
    if (sel.length < 2) { toast('Выберите минимум два объекта (на телефоне включите «Выбор нескольких»)'); return; }
    var items = [], i;
    for (i = 0; i < sel.length; i++) items.push({ mesh: sel[i].mesh, matrix: sel[i].matrix });
    var merged = CAD.mesh.merge(items);
    snapshot();
    var removeSet = {};
    for (i = 0; i < sel.length; i++) removeSet[sel[i].id] = true;
    var rest = [];
    for (i = 0; i < App.objects.length; i++) if (!removeSet[App.objects[i].id]) rest.push(App.objects[i]);
    App.objects = rest;
    var ob = addObject('Объединено', merged);
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    toast('Слито в один объект: ' + sel.length + ' тел, ' + (merged.count / 3) + ' треугольников');
  }

  function selectAllObjects() {
    if (!App.objects.length) { toast('Сцена пуста'); return; }
    var ids = [], i;
    for (i = 0; i < App.objects.length; i++) if (App.objects[i].visible) ids.push(App.objects[i].id);
    if (!ids.length) { toast('Все объекты скрыты'); return; }
    App.multiSelect = true;
    App.selected = ids;
    App.syncSelection();
    refreshObjectList();
    refreshProps();
    requestRender();
    toast('Выбрано объектов: ' + ids.length);
  }

  function newProject() {
    App.multiSelect = false;
    if (!App.objects.length) { updateBoolHint(); toast('Сцена уже пуста'); return; }
    if (global.confirm && !global.confirm('Начать с пустой сцены? Текущую сцену можно вернуть кнопкой ↶.')) return;
    snapshot();
    App.objects = [];
    App.selected = [];
    App.nextId = 1;
    App.syncSelection();
    commit();
    fitView();
    toast('Новый пустой проект — добавляйте тела');
  }

  function deleteSelected() {
    var sel = getSelectedObjects();
    if (!sel.length) return;
    snapshot();
    var ids = {}, i;
    for (i = 0; i < sel.length; i++) ids[sel[i].id] = true;
    var rest = [];
    for (i = 0; i < App.objects.length; i++) if (!ids[App.objects[i].id]) rest.push(App.objects[i]);
    App.objects = rest;
    App.selected = [];
    App.syncSelection();
    commit();
    toast('Удалено объектов: ' + sel.length);
  }

  function clearScene() {
    if (!App.objects.length) return;
    if (global.confirm && !global.confirm('Очистить сцену? Это действие можно отменить.')) return;
    snapshot();
    App.objects = [];
    App.selected = [];
    App.syncSelection();
    commit();
    toast('Сцена очищена');
  }

  /* ================= properties UI ================= */

  function refreshObjectList() {
    var list = $('object-list');
    if (!list) return;
    list.innerHTML = '';
    var empty = $('object-empty');
    if (empty) empty.className = App.objects.length ? 'hint hidden' : 'hint';
    for (var i = 0; i < App.objects.length; i++) {
      (function (ob) {
        var row = document.createElement('div');
        row.className = 'obj-row' + (App.selected.indexOf(ob.id) >= 0 ? ' sel' : '');
        var sw = document.createElement('span');
        sw.className = 'obj-swatch';
        sw.style.background = 'rgb(' + Math.round(ob.color[0] * 255) + ',' + Math.round(ob.color[1] * 255) + ',' + Math.round(ob.color[2] * 255) + ')';
        if (App.multiSelect || App.selected.length > 1) {
          var ord = document.createElement('span');
          var oi = App.selected.indexOf(ob.id);
          ord.className = 'obj-order' + (oi >= 0 ? '' : ' off');
          ord.textContent = oi >= 0 ? String(oi + 1) : '+';
          ord.title = oi >= 0 ? 'Порядок в булевой операции' : 'Добавить к выбору';
          row.appendChild(ord);
        }
        var nm = document.createElement('span');
        nm.className = 'obj-name';
        nm.textContent = ob.name;
        var eye = document.createElement('button');
        eye.className = 'obj-btn' + (ob.visible ? '' : ' off');
        eye.textContent = ob.visible ? '●' : '○';
        eye.title = 'Показать / скрыть';
        var dup = document.createElement('button');
        dup.className = 'obj-btn obj-dup';
        dup.textContent = '⧉';
        dup.title = 'Дублировать';
        var del = document.createElement('button');
        del.className = 'obj-btn';
        del.textContent = '×';
        del.title = 'Удалить';
        row.appendChild(sw); row.appendChild(nm); row.appendChild(eye); row.appendChild(dup); row.appendChild(del);
        on(row, 'click', function (e) {
          if (e.target === eye || e.target === del || e.target === dup) return;
          if (App.multiSelect || e.ctrlKey || e.metaKey || e.shiftKey) App.toggleSelect(ob.id);
          else App.selectOnly(ob.id);
        });
        on(eye, 'click', function (e) {
          e.stopPropagation();
          snapshot();
          ob.visible = !ob.visible;
          commit();
        });
        on(dup, 'click', function (e) {
          e.stopPropagation();
          duplicateOne(ob);
        });
        on(del, 'click', function (e) {
          e.stopPropagation();
          snapshot();
          var rest = [], j;
          for (j = 0; j < App.objects.length; j++) if (App.objects[j].id !== ob.id) rest.push(App.objects[j]);
          App.objects = rest;
          App.selected = App.selected.filter(function (id) { return id !== ob.id; });
          App.syncSelection();
          commit();
        });
        list.appendChild(row);
      })(App.objects[i]);
    }
    updateBoolHint();
  }

  function updateBoolHint() {
    var hint = $('bool-hint');
    var multiBtn = $('btn-multi');
    if (multiBtn) multiBtn.className = 'btn small full' + (App.multiSelect ? ' active' : '');
    if (document.body) document.body.classList.toggle('multi-select', !!App.multiSelect);
    if (!hint) return;
    var sel = getSelectedObjects();
    if (!sel.length) {
      hint.innerHTML = 'Выберите минимум два объекта: A — цель, B — инструмент.';
      return;
    }
    var parts = [], i;
    for (i = 0; i < sel.length; i++) {
      var label = i === 0 ? 'A' : (i === 1 ? 'B' : String.fromCharCode(65 + i));
      parts.push('<b>' + label + '</b> ' + escapeHtml(sel[i].name));
    }
    hint.innerHTML = 'Выбрано: ' + parts.join(' · ') +
      (sel.length < 2 ? ' — добавьте ещё объект (Ctrl/Shift+клик или «Выбор нескольких»).' : '');
  }

  function setMultiSelect(v) {
    App.multiSelect = !!v;
    refreshObjectList();
    requestRender();
    toast(App.multiSelect ? 'Выбор нескольких: отмечайте объекты в списке или на сцене' : 'Обычный выбор: один объект');
  }

  function refreshProps() {
    var sel = getSelectedObjects();
    var empty = $('props-empty'), inner = $('props-inner');
    if (sel.length !== 1) {
      inner.className = 'hidden';
      empty.className = 'hint';
      empty.textContent = sel.length > 1 ? ('Выбрано объектов: ' + sel.length + '. Для свойств выберите один.') : 'Ничего не выбрано.';
      var popH = $('obj-popup');
      if (popH) popH.className = 'obj-popup hidden';
      return;
    }
    var ob = sel[0];
    empty.className = 'hint hidden';
    inner.className = '';
    $('pr-name').value = ob.name;
    $('pr-x').value = +ob.pos[0].toFixed(3);
    $('pr-y').value = +ob.pos[1].toFixed(3);
    $('pr-z').value = +ob.pos[2].toFixed(3);
    setPosSlider('pr-x-r', ob.pos[0], -220, 220);
    setPosSlider('pr-y-r', ob.pos[1], -220, 220);
    setPosSlider('pr-z-r', ob.pos[2], -50, 220);
    $('pr-rx').value = +ob.rot[0].toFixed(2);
    $('pr-ry').value = +ob.rot[1].toFixed(2);
    $('pr-rz').value = +ob.rot[2].toFixed(2);
    $('pr-sx').value = +ob.scale[0].toFixed(3);
    $('pr-sy').value = +ob.scale[1].toFixed(3);
    $('pr-sz').value = +ob.scale[2].toFixed(3);
    var bs = baseSize(ob);
    for (var ai = 0; ai < 3; ai++) {
      var sz = bs[ai] * ob.scale[ai];
      var nEl = $(SIZE_IDS[ai]);
      if (nEl) nEl.value = +sz.toFixed(2);
      setSizeSlider(SIZE_SLIDER_IDS[ai], sz);
    }
    updatePropsInfo(ob, bs);
    updatePopupContent();
  }

  /* dimensions / volume / mass / area / triangles shown in Properties */
  function updatePropsInfo(ob, bs) {
    var el = $('props-info');
    if (!el) return;
    var s0 = Math.abs(ob.scale[0]), s1 = Math.abs(ob.scale[1]), s2 = Math.abs(ob.scale[2]);
    var w = bs[0] * s0, d = bs[1] * s1, h = bs[2] * s2;
    var vol = 0, area = 0;
    try {
      vol = Math.abs(CAD.mesh.volume(ob.mesh)) * s0 * s1 * s2;
      area = CAD.mesh.surfaceArea(ob.mesh, s0, s1, s2);
    } catch (e) { /* ignore */ }
    var mass = vol * 0.00124; /* PLA 1.24 g/cm3, volume in mm3 -> cm3 = /1000 */
    el.innerHTML = 'Габариты: <b>' + w.toFixed(1) + ' × ' + d.toFixed(1) + ' × ' + h.toFixed(1) + '</b> мм<br>' +
      'Объём: <b>' + (vol / 1000).toFixed(2) + '</b> см³ · масса PLA: <b>' + mass.toFixed(1) + '</b> г<br>' +
      'Площадь: <b>' + (area / 100).toFixed(1) + '</b> см² · треугольников: <b>' + Math.round(ob.mesh.count / 3) + '</b>';
  }

  var POS_IDS = ['pr-x', 'pr-y', 'pr-z'];
  var POS_SLIDER_IDS = ['pr-x-r', 'pr-y-r', 'pr-z-r'];

  function setPosSlider(slId, v, defMin, defMax) {
    var sl = $(slId);
    if (!sl) return;
    sl.min = String(Math.min(defMin, Math.floor(v)));
    sl.max = String(Math.max(defMax, Math.ceil(v)));
    sl.step = '0.5';
    sl.value = String(v);
  }

  /* untransformed mesh size along local axes (mm) */
  function baseSize(ob) {
    var b = ob.mesh.bbox || [0, 0, 0, 1, 1, 1];
    return [
      Math.max(1e-4, b[3] - b[0]),
      Math.max(1e-4, b[4] - b[1]),
      Math.max(1e-4, b[5] - b[2])
    ];
  }

  var SIZE_IDS = ['pr-w', 'pr-d', 'pr-h'];
  var SIZE_SLIDER_IDS = ['pr-w-r', 'pr-d-r', 'pr-h-r'];
  var SCALE_IDS = ['pr-sx', 'pr-sy', 'pr-sz'];

  function setSizeSlider(slId, size) {
    var sl = $(slId);
    if (!sl) return;
    var mx = Math.max(100, Math.ceil(size * 2));
    sl.min = '0.5';
    sl.max = String(mx);
    sl.step = mx > 200 ? '1' : '0.5';
    sl.value = String(size);
  }

  /* edit size in mm -> scale = size / base size (per local axis) */
  function bindPropSize(axis) {
    var numEl = $(SIZE_IDS[axis]);
    var slEl = $(SIZE_SLIDER_IDS[axis]);
    function applyVal(ob, v, fromSlider) {
      if (!(v > 0.01)) return false;
      var bs = baseSize(ob);
      ob.scale[axis] = Math.max(1e-4, v / bs[axis]);
      var sc = $(SCALE_IDS[axis]);
      if (sc) sc.value = +ob.scale[axis].toFixed(3);
      var size = bs[axis] * ob.scale[axis];
      if (fromSlider) {
        var nEl = $(SIZE_IDS[axis]);
        if (nEl) nEl.value = +size.toFixed(2);
      } else {
        setSizeSlider(SIZE_SLIDER_IDS[axis], size);
      }
      return true;
    }
    function prepSnap() {
      if (getSelectedObjects().length === 1) App._pendingSnap = captureState();
    }
    function live(v, fromSlider) {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      if (applyVal(sel[0], v, fromSlider)) {
        updateMatrix(sel[0]);
        requestRender();
      }
    }
    function finish(v, fromSlider) {
      var sel = getSelectedObjects();
      if (sel.length !== 1) { App._pendingSnap = null; return; }
      if (isFinite(v)) applyVal(sel[0], v, fromSlider);
      updateMatrix(sel[0]);
      pushPendingSnapshot();
      invalidateSlice();
      afterSceneChange(true);
    }
    if (numEl) {
      on(numEl, 'focus', prepSnap);
      on(numEl, 'input', function () {
        var v = parseFloat(String(numEl.value).replace(',', '.'));
        if (isFinite(v)) live(v, false);
      });
      on(numEl, 'change', function () {
        var v = parseFloat(String(numEl.value).replace(',', '.'));
        finish(v, false);
      });
    }
    if (slEl) {
      on(slEl, 'focus', prepSnap);
      on(slEl, 'pointerdown', prepSnap);
      on(slEl, 'touchstart', prepSnap);
      on(slEl, 'input', function () {
        var v = parseFloat(String(slEl.value).replace(',', '.'));
        if (isFinite(v)) live(v, true);
      });
      on(slEl, 'change', function () {
        var v = parseFloat(String(slEl.value).replace(',', '.'));
        finish(v, true);
      });
    }
  }

  function bindPropNumber(id, apply, sliderId, defMin, defMax) {
    var el = $(id);
    on(el, 'focus', function () {
      if (getSelectedObjects().length === 1) App._pendingSnap = captureState();
    });
    on(el, 'input', function () {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      var v = parseFloat(String(el.value).replace(',', '.'));
      if (!isFinite(v)) return;
      apply(sel[0], v);
      updateMatrix(sel[0]);
      if (sliderId) setPosSlider(sliderId, v, defMin, defMax);
      requestRender();
    });
    on(el, 'change', function () {
      var sel = getSelectedObjects();
      if (sel.length !== 1) { App._pendingSnap = null; return; }
      var v = parseFloat(String(el.value).replace(',', '.'));
      if (isFinite(v)) apply(sel[0], v);
      updateMatrix(sel[0]);
      pushPendingSnapshot();
      invalidateSlice();
      afterSceneChange(true);
    });
  }

  /* position sliders (mm) synced with the numeric fields */
  function bindPropSlider(axis, defMin, defMax) {
    var sl = $(POS_SLIDER_IDS[axis]);
    var num = $(POS_IDS[axis]);
    if (!sl) return;
    function prepSnap() {
      if (getSelectedObjects().length === 1) App._pendingSnap = captureState();
    }
    on(sl, 'focus', prepSnap);
    on(sl, 'pointerdown', prepSnap);
    on(sl, 'touchstart', prepSnap);
    on(sl, 'input', function () {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      var v = parseFloat(String(sl.value).replace(',', '.'));
      if (!isFinite(v)) return;
      sel[0].pos[axis] = v;
      updateMatrix(sel[0]);
      if (num) num.value = +v.toFixed(3);
      requestRender();
    });
    on(sl, 'change', function () {
      var sel = getSelectedObjects();
      if (sel.length !== 1) { App._pendingSnap = null; return; }
      var v = parseFloat(String(sl.value).replace(',', '.'));
      if (isFinite(v)) sel[0].pos[axis] = v;
      updateMatrix(sel[0]);
      pushPendingSnapshot();
      invalidateSlice();
      afterSceneChange(true);
    });
  }

  /* ================= 2D modelling views + click-to-place/resize ================= */

  var VIEW_2D = { top: 1, bottom: 1, front: 1, back: 1, left: 1, right: 1 };

  function viewTitle(name) {
    return { top: 'Сверху', bottom: 'Снизу', front: 'Спереди', back: 'Сзади',
      left: 'Слева', right: 'Справа', iso: 'Изо' }[name] || name;
  }

  function setClickMode2d(mode) {
    App.clickMode2d = (mode === 'resize') ? 'resize' : 'place';
    if (App.newBoxMode) {
      App.newBoxMode = false;
      var np = $('btn-place-prim');
      if (np) np.className = 'btn small full';
    }
    var bm = $('btn-click-move'), bs = $('btn-click-size');
    if (bm) bm.className = 'btn small' + (App.clickMode2d === 'place' ? ' active' : '');
    if (bs) bs.className = 'btn small' + (App.clickMode2d === 'resize' ? ' active' : '');
    toast(App.clickMode2d === 'place' ? 'Клик по сетке/модели переносит выбранное тело' :
      'Клик по сетке/модели задаёт размер выбранного тела');
    requestRender();
  }

  function setView2d(name) {
    if (!App.renderer) return;
    App.viewName = name || 'iso';
    App.view2d = VIEW_2D[name] ? name : null;
    App.renderer.setView(name);
    App.ortho = !!App.view2d;
    App.renderer.setOrtho(App.ortho);
    App.renderer.setWorkView(App.view2d);
    var btns = document.querySelectorAll('[data-view]');
    for (var i = 0; i < btns.length; i++) {
      var v = btns[i].getAttribute('data-view');
      btns[i].className = 'btn small' + (v === App.viewName ? ' active' : '');
    }
    var ob = $('btn-ortho');
    if (ob) ob.className = 'btn small' + (App.ortho ? ' active' : '');
    if (App.view2d) toast('2D-вид: ' + viewTitle(name) + ' — кликайте по сетке или модели');
    requestRender();
  }

  function singleSelectedObject() {
    var sel = getSelectedObjects();
    return sel.length === 1 ? sel[0] : null;
  }

  function snapVal(v) { return App.snapMove ? Math.round(v) : v; }

  function fmtShort(v) {
    return (Math.abs(v - Math.round(v)) < 0.05) ? String(Math.round(v)) : v.toFixed(1);
  }

  /* Intersection of the view ray with the active 2D work plane:
     top/bottom -> XY at selected object's centre Z (or Z=0);
     front/back -> XZ at selected centre Y (or Y=0);
     left/right -> YZ at selected centre X (or X=0). */
  function workPlanePoint(sx, sy) {
    if (!App.view2d || !App.renderer) return null;
    var r = App.renderer.ray(sx, sy);
    if (!r || !r.origin || !r.dir) return null;
    var o = r.origin, d = r.dir, ob = singleSelectedObject();
    var wb = ob ? objectWorldBBox(ob) : null;
    var view = App.view2d, axis, planeVal, t;
    if (view === 'top' || view === 'bottom') { axis = 2; planeVal = wb ? (wb[2] + wb[5]) / 2 : 0; }
    else if (view === 'front' || view === 'back') { axis = 1; planeVal = wb ? (wb[1] + wb[4]) / 2 : 0; }
    else { axis = 0; planeVal = wb ? (wb[0] + wb[3]) / 2 : 0; }
    if (Math.abs(d[axis]) < 1e-6) return null;
    t = (planeVal - o[axis]) / d[axis];
    if (!isFinite(t)) return null;
    return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  }

  function pickAndPoint(sx, sy) {
    var id = App.renderer.pick(sx, sy, App.objects);
    if (id === undefined) id = -1;
    var pt = null, surface = false;
    if (id >= 0 && App.renderer.pickPoint) {
      var sp = App.renderer.pickPoint(sx, sy, App.objects);
      if (sp) { pt = sp; surface = true; }
    }
    if (!pt) pt = workPlanePoint(sx, sy);
    return { id: id, pt: pt, surface: surface };
  }

  function addBoxAtPos(pos) {
    snapshot();
    var ob = addObject('Бокс', CAD.mesh.box(30, 30, 20), { pos: pos });
    App.selected = [ob.id];
    App.syncSelection();
    commit();
    toast('Бокс: X ' + fmtShort(pos[0]) + ' · Y ' + fmtShort(pos[1]) + ' · Z ' + fmtShort(pos[2]) + ' мм');
    return ob;
  }

  function placeBoxAt(sx, sy) {
    var hit = pickAndPoint(sx, sy);
    if (!hit.pt) { toast('Кликните по сетке или поверхности'); return null; }
    var pt = hit.pt, pos;
    if (App.view2d === 'front' || App.view2d === 'back') {
      pos = [snapVal(pt[0]), 0, Math.max(0, snapVal(pt[2]))];
    } else if (App.view2d === 'left' || App.view2d === 'right') {
      pos = [0, snapVal(pt[1]), Math.max(0, snapVal(pt[2]))];
    } else {
      pos = [snapVal(pt[0]), snapVal(pt[1]), hit.id >= 0 ? Math.max(0, snapVal(pt[2])) : 0];
    }
    return addBoxAtPos(pos);
  }

  function moveSelectedToPoint(ob, pt, onSurface) {
    var wb = objectWorldBBox(ob);
    var cx = (wb[0] + wb[3]) / 2, cy = (wb[1] + wb[4]) / 2, minZ = wb[2];
    var v = App.view2d;
    var nx = snapVal(pt[0]), ny = snapVal(pt[1]), nz = snapVal(pt[2]);
    snapshot();
    if (v === 'top' || v === 'bottom') {
      ob.pos[0] += nx - cx;
      ob.pos[1] += ny - cy;
      if (v === 'top' && onSurface) {
        var topZ = App.snapMove ? Math.round(pt[2]) : pt[2];
        ob.pos[2] += topZ - minZ;
      }
    } else if (v === 'front' || v === 'back') {
      ob.pos[0] += nx - cx;
      ob.pos[2] += nz - minZ;
    } else {
      ob.pos[1] += ny - cy;
      ob.pos[2] += nz - minZ;
    }
    if (ob.pos[2] < 0) ob.pos[2] = 0;
    updateMatrix(ob);
    commit();
    setStatus('Перемещено: X ' + ob.pos[0].toFixed(1) + ' · Y ' + ob.pos[1].toFixed(1) + ' · Z ' + ob.pos[2].toFixed(1) + ' мм');
  }

  function resizeSelectedToPoint(ob, pt) {
    var v = App.view2d;
    if (!v) return false;
    var base = baseSize(ob);
    var wb = objectWorldBBox(ob);
    var cx = (wb[0] + wb[3]) / 2, cy = (wb[1] + wb[4]) / 2, minZ = wb[2];
    var nx = snapVal(pt[0]), ny = snapVal(pt[1]), nz = snapVal(pt[2]);
    var sizes = [null, null, null];
    if (v === 'top' || v === 'bottom') {
      sizes[0] = clamp(2 * Math.abs(nx - cx), 1, 500);
      sizes[1] = clamp(2 * Math.abs(ny - cy), 1, 500);
    } else if (v === 'front' || v === 'back') {
      sizes[0] = clamp(2 * Math.abs(nx - cx), 1, 500);
      sizes[2] = clamp(Math.abs(nz - minZ), 1, 500);
    } else {
      sizes[1] = clamp(2 * Math.abs(ny - cy), 1, 500);
      sizes[2] = clamp(Math.abs(nz - minZ), 1, 500);
    }
    snapshot();
    var k, w, wb2;
    for (k = 0; k < 3; k++) {
      if (sizes[k] !== null) ob.scale[k] = Math.max(1e-4, sizes[k] / base[k]);
    }
    updateMatrix(ob);
    wb2 = objectWorldBBox(ob);
    if (v === 'top' || v === 'bottom') {
      ob.pos[0] += cx - (wb2[0] + wb2[3]) / 2;
      ob.pos[1] += cy - (wb2[1] + wb2[4]) / 2;
    } else if (v === 'front' || v === 'back') {
      ob.pos[0] += cx - (wb2[0] + wb2[3]) / 2;
      ob.pos[2] += minZ - wb2[2];
    } else {
      ob.pos[1] += cy - (wb2[1] + wb2[4]) / 2;
      ob.pos[2] += minZ - wb2[2];
    }
    if (ob.pos[2] < 0) ob.pos[2] = 0;
    updateMatrix(ob);
    commit();
    var bs = baseSize(ob);
    toast('Размер: X ' + fmtShort(bs[0] * Math.abs(ob.scale[0])) +
      ' · Y ' + fmtShort(bs[1] * Math.abs(ob.scale[1])) +
      ' · Z ' + fmtShort(bs[2] * Math.abs(ob.scale[2])) + ' мм');
    return true;
  }

  function handle2dPlace(sx, sy) {
    var hit = pickAndPoint(sx, sy);
    var sel = singleSelectedObject();
    if (App.selected.length > 1) { normalPick(sx, sy, false); return; }
    if (!sel) {
      if (hit.id >= 0) { App.selectOnly(hit.id); return; }
      if (hit.pt) { placeBoxAt(sx, sy); return; }
      App.selectOnly(null);
      return;
    }
    if (!hit.pt) return;
    if (hit.id === sel.id) return; /* clicking the selected body keeps it selected */
    moveSelectedToPoint(sel, hit.pt, hit.surface);
  }

  function handle2dResize(sx, sy) {
    var hit = pickAndPoint(sx, sy);
    var sel = singleSelectedObject();
    if (!sel) {
      if (hit.id >= 0) App.selectOnly(hit.id);
      else toast('Сначала выберите тело в списке или нажмите на него');
      return;
    }
    if (!hit.pt) { toast('Кликните по сетке или поверхности'); return; }
    resizeSelectedToPoint(sel, hit.pt);
  }

  function normalPick(sx, sy, additive) {
    var id = App.renderer.pick(sx, sy, App.objects);
    if (id < 0 || id === undefined) {
      if (!additive && !App.multiSelect) App.selectOnly(null);
    } else if (additive || App.multiSelect) {
      App.toggleSelect(id);
    } else {
      App.selectOnly(id);
    }
  }

  function processCanvasClick(sx, sy, additive) {
    if (App.measureMode) { measureAt(sx, sy); return; }
    if (App.view2d && !additive && !App.multiSelect) {
      if (App.newBoxMode) { placeBoxAt(sx, sy); return; }
      if (App.clickMode2d === 'resize') { handle2dResize(sx, sy); return; }
      handle2dPlace(sx, sy);
      return;
    }
    normalPick(sx, sy, additive);
  }
  App.clickViewport = processCanvasClick;
  App.setView2d = setView2d;

  /* ================= floating object popup (sliders near the object) ================= */

  var POP_SIZE_IDS = ['pop-w', 'pop-d', 'pop-h'];
  var POP_SIZE_LABELS = ['pop-w-v', 'pop-d-v', 'pop-h-v'];
  var POP_POS_IDS = ['pop-x', 'pop-y', 'pop-z'];
  var POP_POS_LABELS = ['pop-x-v', 'pop-y-v', 'pop-z-v'];
  var POP_ROT_IDS = ['pop-rx', 'pop-ry', 'pop-rz'];
  var POP_ROT_LABELS = ['pop-rx-v', 'pop-ry-v', 'pop-rz-v'];

  function normDeg(v) {
    v = v % 360;
    if (v < 0) v += 360;
    return Math.round(v);
  }

  function syncHoleUI() {
    var hd = $('hole-d'), hdl = $('hole-d-v'), phd = $('pop-hole-d'), phdl = $('pop-hole-d-v');
    var ht = $('hole-depth'), htl = $('hole-depth-v'), pht = $('pop-hole-depth'), phtl = $('pop-hole-depth-v');
    if (hd) hd.value = String(App.holeD);
    if (phd) phd.value = String(App.holeD);
    if (hdl) hdl.textContent = fmtShort(App.holeD);
    if (phdl) phdl.textContent = fmtShort(App.holeD);
    if (ht) ht.value = String(App.holeDepth);
    if (pht) pht.value = String(App.holeDepth);
    if (htl) htl.textContent = fmtShort(App.holeDepth);
    if (phtl) phtl.textContent = fmtShort(App.holeDepth);
  }

  function bindHolePair(ids, prop) {
    for (var i = 0; i < ids.length; i++) {
      (function (el) {
        if (!el) return;
        function apply() {
          var v = parseFloat(String(el.value).replace(',', '.'));
          if (!isFinite(v)) return;
          App[prop] = v;
          syncHoleUI();
        }
        on(el, 'input', apply);
        on(el, 'change', apply);
      })($(ids[i]));
    }
  }

  function setPopupSlider(id, v, defMin, defMax, step) {
    var sl = $(id);
    if (!sl) return;
    sl.min = String(Math.min(defMin, Math.floor(v)));
    sl.max = String(Math.max(defMax, Math.ceil(v)));
    sl.step = step || '0.5';
    sl.value = String(v);
  }

  function syncPropsFromObject(ob) {
    if (!ob) return;
    var bs = baseSize(ob);
    var px = $('pr-x'), py = $('pr-y'), pz = $('pr-z');
    if (px) px.value = +ob.pos[0].toFixed(3);
    if (py) py.value = +ob.pos[1].toFixed(3);
    if (pz) pz.value = +ob.pos[2].toFixed(3);
    setPosSlider('pr-x-r', ob.pos[0], -220, 220);
    setPosSlider('pr-y-r', ob.pos[1], -220, 220);
    setPosSlider('pr-z-r', ob.pos[2], -50, 220);
    for (var ai = 0; ai < 3; ai++) {
      var sz = bs[ai] * ob.scale[ai];
      var nEl = $(SIZE_IDS[ai]);
      if (nEl) nEl.value = +sz.toFixed(2);
      setSizeSlider(SIZE_SLIDER_IDS[ai], sz);
      var sc = $(SCALE_IDS[ai]);
      if (sc) sc.value = +ob.scale[ai].toFixed(3);
    }
    if ($('pr-rx')) $('pr-rx').value = +ob.rot[0].toFixed(2);
    if ($('pr-ry')) $('pr-ry').value = +ob.rot[1].toFixed(2);
    if ($('pr-rz')) $('pr-rz').value = +ob.rot[2].toFixed(2);
    updatePropsInfo(ob, bs);
  }

  function setPopupTab(tab) {
    App.popupTab = tab || 'size';
    var i, tabs = document.querySelectorAll('#obj-popup [data-pop-tab]');
    for (i = 0; i < tabs.length; i++) {
      var t = tabs[i].getAttribute('data-pop-tab');
      tabs[i].className = 'pop-tab' + (t === App.popupTab ? ' active' : '');
    }
    var panes = document.querySelectorAll('#obj-popup [data-pop-pane]');
    for (i = 0; i < panes.length; i++) {
      var p = panes[i].getAttribute('data-pop-pane');
      panes[i].className = 'pop-pane' + (p === App.popupTab ? '' : ' hidden');
    }
    updatePopupPosition();
  }

  function updatePopupContent() {
    var pop = $('obj-popup');
    if (!pop) return;
    var sel = getSelectedObjects();
    if (sel.length !== 1 || App.previewOn || App.measureMode) {
      pop.className = 'obj-popup hidden';
      return;
    }
    var ob = sel[0];
    pop.className = 'obj-popup';
    var title = $('pop-title');
    if (title) title.textContent = ob.name;
    var bs = baseSize(ob), i, sz, rv;
    for (i = 0; i < 3; i++) {
      sz = bs[i] * Math.abs(ob.scale[i]);
      var mx = Math.max(100, Math.ceil(sz * 2));
      setPopupSlider(POP_SIZE_IDS[i], sz, 0.5, mx, mx > 200 ? 1 : 0.5);
      var lab = $(POP_SIZE_LABELS[i]);
      if (lab) lab.textContent = fmtShort(sz) + ' мм';
    }
    for (i = 0; i < 3; i++) {
      setPopupSlider(POP_POS_IDS[i], ob.pos[i], i < 2 ? -220 : -50, 220, 0.5);
      var plab = $(POP_POS_LABELS[i]);
      if (plab) plab.textContent = fmtShort(ob.pos[i]) + ' мм';
    }
    for (i = 0; i < 3; i++) {
      rv = normDeg(ob.rot[i]);
      setPopupSlider(POP_ROT_IDS[i], rv, 0, 360, 5);
      var rlab = $(POP_ROT_LABELS[i]);
      if (rlab) rlab.textContent = rv + '°';
    }
    syncHoleUI();
    setPopupTab(App.popupTab || 'size');
  }

  function updatePopupPosition() {
    var pop = $('obj-popup');
    if (!pop) return;
    var sel = getSelectedObjects();
    if (sel.length !== 1 || App.previewOn || App.measureMode || !App.renderer) {
      if (pop.className.indexOf('hidden') < 0) pop.className = 'obj-popup hidden';
      return;
    }
    if (isMobile() && (document.body.classList.contains('left-open') || document.body.classList.contains('right-open'))) {
      pop.className = 'obj-popup hidden';
      return;
    }
    if (pop.className.indexOf('hidden') >= 0) pop.className = 'obj-popup';
    var ob = sel[0];
    var bbox = objectWorldBBox(ob);
    var sb = App.renderer.projectBBox ? App.renderer.projectBBox(bbox) : null;
    var rect = App.canvas ? App.canvas.getBoundingClientRect() : { left: 0, top: 0, width: 800, height: 600 };
    var vw = global.innerWidth || 1024, vh = global.innerHeight || 768;
    var pw = pop.offsetWidth || 232, ph = pop.offsetHeight || 260;
    var left, top;
    if (sb) {
      left = rect.left + sb.x + sb.w + 10;
      if (left + pw > vw - 6) left = rect.left + sb.x - pw - 10;
      top = rect.top + sb.y;
    } else {
      left = vw - pw - 10;
      top = 64;
    }
    if (left < 6) left = 6;
    if (left + pw > vw - 6) left = Math.max(6, vw - pw - 6);
    if (top < 54) top = 54;
    if (top + ph > vh - 30) top = Math.max(54, vh - ph - 30);
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function popupPrepSnap() {
    if (getSelectedObjects().length === 1 && !App._pendingSnap) App._pendingSnap = captureState();
  }

  function popupFinish() {
    var sel = getSelectedObjects();
    if (sel.length !== 1) { App._pendingSnap = null; return; }
    updateMatrix(sel[0]);
    pushPendingSnapshot();
    invalidateSlice();
    afterSceneChange(true);
  }

  function bindPopupSize(axis) {
    var sl = $(POP_SIZE_IDS[axis]);
    if (!sl) return;
    function live() {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      var v = parseFloat(String(sl.value).replace(',', '.'));
      if (!(v > 0.01)) return;
      popupPrepSnap();
      var bs = baseSize(sel[0]);
      sel[0].scale[axis] = Math.max(1e-4, v / bs[axis]);
      updateMatrix(sel[0]);
      var lab = $(POP_SIZE_LABELS[axis]);
      if (lab) lab.textContent = fmtShort(v) + ' мм';
      syncPropsFromObject(sel[0]);
      requestRender();
    }
    on(sl, 'focus', popupPrepSnap);
    on(sl, 'pointerdown', popupPrepSnap);
    on(sl, 'touchstart', popupPrepSnap);
    on(sl, 'input', live);
    on(sl, 'change', function () { live(); popupFinish(); });
  }

  function bindPopupPos(axis) {
    var sl = $(POP_POS_IDS[axis]);
    if (!sl) return;
    function live() {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      var v = parseFloat(String(sl.value).replace(',', '.'));
      if (!isFinite(v)) return;
      popupPrepSnap();
      sel[0].pos[axis] = v;
      updateMatrix(sel[0]);
      var lab = $(POP_POS_LABELS[axis]);
      if (lab) lab.textContent = fmtShort(v) + ' мм';
      syncPropsFromObject(sel[0]);
      requestRender();
    }
    on(sl, 'focus', popupPrepSnap);
    on(sl, 'pointerdown', popupPrepSnap);
    on(sl, 'touchstart', popupPrepSnap);
    on(sl, 'input', live);
    on(sl, 'change', function () { live(); popupFinish(); });
  }

  function bindPopupRot(axis) {
    var sl = $(POP_ROT_IDS[axis]);
    if (!sl) return;
    function live() {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      var v = parseFloat(String(sl.value).replace(',', '.'));
      if (!isFinite(v)) return;
      popupPrepSnap();
      sel[0].rot[axis] = v;
      updateMatrix(sel[0]);
      var lab = $(POP_ROT_LABELS[axis]);
      if (lab) lab.textContent = Math.round(v) + '°';
      syncPropsFromObject(sel[0]);
      requestRender();
    }
    on(sl, 'focus', popupPrepSnap);
    on(sl, 'pointerdown', popupPrepSnap);
    on(sl, 'touchstart', popupPrepSnap);
    on(sl, 'input', live);
    on(sl, 'change', function () { live(); popupFinish(); });
  }

  /* ================= section / measure ================= */

  function applySection() {
    var chk = $('chk-section');
    var on = !!(chk && chk.checked);
    var axis = parseInt($('sec-axis') ? $('sec-axis').value : '0', 10) || 0;
    var val = readNum('sec-pos', 0);
    App.sectionOn = on;
    if (App.renderer) App.renderer.setSection(on, axis, val);
    requestRender();
  }

  function showMeasureResult() {
    var el = $('measure-info');
    if (!el) return;
    if (App.measurePts.length < 2) {
      el.textContent = 'Измерение: кликните первую точку на поверхности модели';
      return;
    }
    var a = App.measurePts[0], b = App.measurePts[1];
    var d = V3.dist(a, b);
    el.textContent = 'Расстояние: ' + d.toFixed(2) + ' мм  (ΔX ' + Math.abs(b[0] - a[0]).toFixed(2) +
      ' · ΔY ' + Math.abs(b[1] - a[1]).toFixed(2) + ' · ΔZ ' + Math.abs(b[2] - a[2]).toFixed(2) + ')';
  }

  function setMeasureMode(v) {
    App.measureMode = !!v;
    App.measurePts = [];
    var btn = $('btn-measure');
    if (btn) btn.className = 'btn small' + (App.measureMode ? ' active' : '');
    var el = $('measure-info');
    if (App.renderer) App.renderer.setMeasure(null);
    if (App.measureMode) {
      if (el) { el.className = 'measure-info'; showMeasureResult(); }
      toast('Измерение: кликните две точки на поверхности модели');
    } else if (el) {
      el.className = 'measure-info hidden';
    }
    requestRender();
  }

  function measureAt(sx, sy) {
    var pt = null;
    if (App.renderer && App.renderer.pickPoint) pt = App.renderer.pickPoint(sx, sy, App.objects);
    if (!pt) {
      /* fall back to the bed plane Z=0 */
      var r = App.renderer.ray(sx, sy);
      if (r && r.origin && r.dir && Math.abs(r.dir[2]) > 1e-6) {
        var t = (0 - r.origin[2]) / r.dir[2];
        pt = [r.origin[0] + r.dir[0] * t, r.origin[1] + r.dir[1] * t, 0];
      }
    }
    if (!pt) return;
    if (App.measurePts.length >= 2) App.measurePts = [];
    App.measurePts.push(pt);
    App.renderer.setMeasure(App.measurePts);
    showMeasureResult();
    requestRender();
  }

  /* ================= UI bindings ================= */

  function isMobile() { return (global.innerWidth || 9999) <= 900; }

  function closeDrawers() {
    document.body.classList.remove('left-open');
    document.body.classList.remove('right-open');
  }

  function bindUI() {
    var i, els;
    /* topbar */
    on($('btn-toggle-left'), 'click', function () {
      if (isMobile()) {
        var open = document.body.classList.contains('left-open');
        document.body.classList.remove('right-open');
        if (open) document.body.classList.remove('left-open'); else document.body.classList.add('left-open');
      } else {
        document.body.classList.toggle('hide-left');
      }
      setTimeout(requestRender, 230);
    });
    on($('btn-toggle-right'), 'click', function () {
      if (isMobile()) {
        var open = document.body.classList.contains('right-open');
        document.body.classList.remove('left-open');
        if (open) document.body.classList.remove('right-open'); else document.body.classList.add('right-open');
      } else {
        document.body.classList.toggle('hide-right');
      }
      setTimeout(requestRender, 230);
    });
    on($('btn-undo'), 'click', App.undo);
    on($('btn-redo'), 'click', App.redo);

    /* help modal */
    on($('btn-help'), 'click', function () { $('help-modal').className = 'modal'; });
    on($('btn-help-close'), 'click', function () { $('help-modal').className = 'modal hidden'; });
    on($('help-modal'), 'click', function (e) {
      if (e.target === $('help-modal')) $('help-modal').className = 'modal hidden';
    });

    /* primitives */
    els = document.querySelectorAll('[data-prim]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { createPrimitive(this.getAttribute('data-prim')); });
    }
    on($('btn-new'), 'click', newProject);
    on($('btn-sketch'), 'click', createSketch);
    on($('btn-revolve'), 'click', createRevolve);

    /* personal model library */
    on($('btn-lib-save'), 'click', saveToLibrary);
    on($('lib-name'), 'keydown', function (e) {
      if (e.key === 'Enter' || e.keyCode === 13) { saveToLibrary(); if (e.preventDefault) e.preventDefault(); }
    });

    /* quick operations */
    on($('btn-hole'), 'click', drillHole);
    on($('btn-center'), 'click', centerOnBed);
    on($('btn-merge'), 'click', mergeSelected);
    els = document.querySelectorAll('[data-rot90]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { rotateSelected90(parseInt(this.getAttribute('data-rot90'), 10) || 0); });
    }
    on($('btn-select-all'), 'click', selectAllObjects);

    /* 2D modelling click tools */
    on($('btn-click-move'), 'click', function () { setClickMode2d('place'); });
    on($('btn-click-size'), 'click', function () { setClickMode2d('resize'); });
    on($('btn-place-prim'), 'click', function () {
      App.newBoxMode = !App.newBoxMode;
      this.className = 'btn small full' + (App.newBoxMode ? ' active' : '');
      if (App.newBoxMode && !App.view2d) setView2d('top');
      if (App.newBoxMode) toast('Кликните по сетке или поверхности — в этом месте появится бокс');
      else toast('Режим «ставить бокс» выключен');
      requestRender();
    });

    /* floating object popup */
    els = document.querySelectorAll('#obj-popup [data-pop-tab]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { setPopupTab(this.getAttribute('data-pop-tab') || 'size'); });
    }
    on($('pop-close'), 'click', function () { App.selectOnly(null); });
    els = document.querySelectorAll('#obj-popup [data-pop-rot]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { rotateSelected90(parseInt(this.getAttribute('data-pop-rot'), 10) || 0); });
    }
    on($('pop-dup'), 'click', duplicateSelected);
    on($('pop-del'), 'click', deleteSelected);
    on($('pop-center'), 'click', centerOnBed);
    on($('pop-bed'), 'click', dropToBed);
    on($('pop-drill'), 'click', drillHole);
    bindPopupSize(0);
    bindPopupSize(1);
    bindPopupSize(2);
    bindPopupPos(0);
    bindPopupPos(1);
    bindPopupPos(2);
    bindPopupRot(0);
    bindPopupRot(1);
    bindPopupRot(2);
    bindHolePair(['hole-d', 'pop-hole-d'], 'holeD');
    bindHolePair(['hole-depth', 'pop-hole-depth'], 'holeDepth');
    syncHoleUI();

    /* booleans */
    els = document.querySelectorAll('[data-bool]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { doBoolean(this.getAttribute('data-bool')); });
    }
    on($('btn-multi'), 'click', function () { setMultiSelect(!App.multiSelect); });

    /* collapsible sections (phone-friendly) */
    els = document.querySelectorAll('#panel-left > .sect > h3');
    for (i = 0; i < els.length; i++) {
      (function (h) {
        on(h, 'click', function () {
          h.parentNode.classList.toggle('collapsed');
          setTimeout(requestRender, 60);
        });
      })(els[i]);
    }
    if (isMobile()) {
      var collapsed = ['sect-sketch', 'sect-revolve', 'sect-file'];
      for (i = 0; i < collapsed.length; i++) {
        var secs = document.querySelectorAll('.' + collapsed[i]);
        for (var si = 0; si < secs.length; si++) secs[si].classList.add('collapsed');
      }
    }

    /* properties */
    bindPropNumber('pr-x', function (ob, v) { ob.pos[0] = v; }, 'pr-x-r', -220, 220);
    bindPropNumber('pr-y', function (ob, v) { ob.pos[1] = v; }, 'pr-y-r', -220, 220);
    bindPropNumber('pr-z', function (ob, v) { ob.pos[2] = v; }, 'pr-z-r', -50, 220);
    bindPropSlider(0, -220, 220);
    bindPropSlider(1, -220, 220);
    bindPropSlider(2, -50, 220);
    bindPropNumber('pr-rx', function (ob, v) { ob.rot[0] = v; });
    bindPropNumber('pr-ry', function (ob, v) { ob.rot[1] = v; });
    bindPropNumber('pr-rz', function (ob, v) { ob.rot[2] = v; });
    bindPropNumber('pr-sx', function (ob, v) { ob.scale[0] = Math.abs(v) < 1e-4 ? 1e-4 : v; });
    bindPropNumber('pr-sy', function (ob, v) { ob.scale[1] = Math.abs(v) < 1e-4 ? 1e-4 : v; });
    bindPropNumber('pr-sz', function (ob, v) { ob.scale[2] = Math.abs(v) < 1e-4 ? 1e-4 : v; });
    bindPropSize(0);
    bindPropSize(1);
    bindPropSize(2);
    on($('pr-name'), 'focus', function () {
      if (getSelectedObjects().length === 1) App._pendingSnap = captureState();
    });
    on($('pr-name'), 'input', function () {
      var sel = getSelectedObjects();
      if (sel.length !== 1) return;
      sel[0].name = this.value || 'Без имени';
      refreshObjectList();
      requestRender();
    });
    on($('pr-name'), 'change', function () {
      pushPendingSnapshot();
      invalidateSlice();
      afterSceneChange(true);
    });

    on($('btn-bake'), 'click', bakeSelected);
    on($('btn-bed'), 'click', dropToBed);
    on($('btn-dup'), 'click', duplicateSelected);
    on($('btn-del'), 'click', deleteSelected);

    /* file section */
    on($('btn-import'), 'click', function () { pickFile('.stl,model/stl', 'stl'); });
    on($('btn-open-proj'), 'click', function () { pickFile('.json,application/json', 'project'); });
    on($('btn-export-stl'), 'click', exportSTL);
    on($('btn-export-obj'), 'click', exportOBJ);
    on($('btn-quick-stl'), 'click', exportSTL);
    on($('btn-save-proj'), 'click', App.saveProject);
    on($('btn-clear'), 'click', clearScene);
    on($('file-input'), 'change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      readFile(f, App.fileMode || 'stl');
    });

    /* view bar */
    els = document.querySelectorAll('[data-view]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { setView2d(this.getAttribute('data-view')); });
    }
    on($('btn-snap'), 'click', function () {
      App.snapMove = !App.snapMove;
      this.className = 'btn small' + (App.snapMove ? ' active' : '');
      toast(App.snapMove ? 'Перемещение с шагом 1 мм' : 'Свободное перемещение');
      requestRender();
    });
    on($('btn-ortho'), 'click', function () {
      App.ortho = !App.ortho;
      App.renderer.setOrtho(App.ortho);
      this.className = 'btn small' + (App.ortho ? ' active' : '');
      toast(App.ortho ? 'Ортографическая проекция' : 'Перспективная проекция');
      requestRender();
    });
    on($('btn-measure'), 'click', function () { setMeasureMode(!App.measureMode); });
    on($('chk-section'), 'change', applySection);
    on($('sec-axis'), 'change', applySection);
    on($('sec-pos'), 'input', applySection);
    on($('sec-pos'), 'change', applySection);

    /* array & mirror */
    on($('btn-arr-linear'), 'click', function () { doArray('linear'); });
    on($('btn-arr-radial'), 'click', function () { doArray('radial'); });
    els = document.querySelectorAll('[data-mirror]');
    for (i = 0; i < els.length; i++) {
      on(els[i], 'click', function () { mirrorSelected(parseInt(this.getAttribute('data-mirror'), 10) || 0); });
    }

    on($('btn-move'), 'click', function () {
      App.moveMode = !App.moveMode;
      this.className = 'btn small' + (App.moveMode ? ' active' : '');
      if (App.canvas) App.canvas.style.cursor = App.moveMode ? 'move' : '';
      if (App.moveMode) toast('Режим перемещения: тяните объект по столу (X/Y)');
      requestRender();
    });
    on($('btn-fit'), 'click', fitView);
    on($('btn-grid'), 'click', function () {
      App.renderer.showGrid = !App.renderer.showGrid;
      this.className = 'btn small' + (App.renderer.showGrid ? ' active' : '');
      requestRender();
    });
    on($('btn-edges'), 'click', function () {
      App.renderer.showEdges = !App.renderer.showEdges;
      this.className = 'btn small' + (App.renderer.showEdges ? ' active' : '');
      requestRender();
    });

    /* slicer */
    on($('btn-slice'), 'click', doSlice);
    on($('chk-preview'), 'change', function () {
      App.previewOn = this.checked && !!App.previewData;
      if (this.checked && !App.previewData) {
        this.checked = false;
        toast('Сначала нарежьте G-code');
        return;
      }
      if (App.previewData) App.renderer.setPreview(App.previewData, App.previewLayer);
      requestRender();
    });
    on($('prev-layer'), 'input', function () {
      if (!App.previewData) return;
      App.previewLayer = parseInt(this.value, 10) || 0;
      App.renderer.setPreview(App.previewData, App.previewLayer);
      updatePreviewLabel();
      requestRender();
    });
    on($('prev-layer'), 'change', function () {
      if (!App.previewData) return;
      App.previewLayer = parseInt(this.value, 10) || 0;
      updatePreviewLabel();
    });
    on($('btn-play'), 'click', togglePlay);
    on($('btn-download'), 'click', function () {
      if (!App.gcode) { toast('Нет G-code — сначала нарежьте модель'); return; }
      var d = new Date();
      var stamp = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '_' +
        ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
      saveFile('webcad_' + stamp + '.gcode', App.gcode, 'text/plain');
      setStatus('G-code сохранён (' + fmtBytes(App.gcode.length) + ')');
    });

    updateHistoryButtons();
  }

  /* ================= slicing ================= */

  function setSlicerStatus(msg, cls) {
    var el = $('slicer-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'status-line' + (cls ? ' ' + cls : '');
  }

  function readSliceParams() {
    return {
      layerHeight: clamp(readNum('sl-layer', 0.2), 0.05, 0.8),
      walls: Math.round(clamp(readNum('sl-walls', 2), 0, 10)),
      infill: clamp(readNum('sl-infill', 20), 0, 100) / 100,
      nozzle: clamp(readNum('sl-nozzle', 0.4), 0.15, 1.2),
      filament: parseFloat($('sl-filament').value) || 1.75,
      skin: Math.round(clamp(readNum('sl-skin', 2), 0, 10)),
      printSpeed: clamp(readNum('sl-speed', 45), 5, 300),
      travelSpeed: clamp(readNum('sl-travel', 120), 10, 500),
      nozzleTemp: clamp(readNum('sl-tnoz', 200), 0, 350),
      bedTemp: clamp(readNum('sl-tbed', 60), 0, 150),
      retract: clamp(readNum('sl-retract', 0.8), 0, 10),
      flow: 1.0
    };
  }

  /* Build world-space triangle list, centered on the 220x220 bed at Z=0 */
  function collectSlicerTriangles() {
    var b = computeWorldBBox();
    if (!b) throw new Error('Нет видимых объектов для нарезки');
    var cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2;
    var sx = 110 - cx, sy = 110 - cy, sz = -b[2];
    var total = 0, i, j;
    var worldMeshes = [];
    for (i = 0; i < App.objects.length; i++) {
      var ob = App.objects[i];
      if (!ob.visible || !ob.mesh.count) continue;
      var wm = CAD.mesh.transform(ob.mesh, ob.matrix);
      total += wm.count;
      worldMeshes.push(wm);
    }
    if (!total) throw new Error('Нет видимых объектов для нарезки');
    var tris = new Float32Array(total * 3);
    var off = 0;
    for (i = 0; i < worldMeshes.length; i++) {
      var p = worldMeshes[i].pos;
      for (j = 0; j < p.length; j += 3) {
        tris[off++] = p[j] + sx;
        tris[off++] = p[j + 1] + sy;
        tris[off++] = p[j + 2] + sz;
      }
    }
    return { tris: tris, ntris: total / 3, bbox: b };
  }

  function updatePreviewLabel() {
    var lbl = $('prev-layer-label');
    if (!lbl) return;
    if (!App.previewData) { lbl.textContent = 'Слой'; return; }
    lbl.textContent = 'Слой ' + (App.previewLayer + 1) + ' / ' + App.previewData.layers;
  }
  function updatePlayButton() {
    var btn = $('btn-play');
    if (btn) btn.textContent = App.previewPlaying ? '■ Стоп' : '▶ Проиграть';
  }

  function stopPlay() {
    if (App.playTimer) { clearInterval(App.playTimer); App.playTimer = null; }
    App.previewPlaying = false;
    updatePlayButton();
  }

  function togglePlay() {
    if (!App.previewData) { toast('Сначала нарежьте G-code'); return; }
    if (App.previewPlaying) { stopPlay(); return; }
    App.previewPlaying = true;
    updatePlayButton();
    if (!App.previewOn) {
      App.previewOn = true;
      $('chk-preview').checked = true;
    }
    if (App.previewLayer >= App.previewData.layers - 1) App.previewLayer = 0;
    App.renderer.setPreview(App.previewData, App.previewLayer);
    App.playTimer = setInterval(function () {
      if (!App.previewData) { stopPlay(); return; }
      if (App.previewLayer >= App.previewData.layers - 1) { stopPlay(); return; }
      App.previewLayer++;
      var sl = $('prev-layer');
      if (sl) sl.value = App.previewLayer;
      updatePreviewLabel();
      App.renderer.setPreview(App.previewData, App.previewLayer);
      requestRender();
    }, 200);
    updatePreviewLabel();
    requestRender();
  }

  function showSliceResult(layers, data, ms, bytes) {
    var el = $('slice-result');
    el.className = 'result';
    el.innerHTML = '<b>' + layers + '</b> слоёв\n' +
      'Пруток: <b>' + (data.filament_mm / 1000).toFixed(2) + '</b> м ≈ <b>' + data.grams.toFixed(1) + '</b> г\n' +
      'Время печати: ~<b>' + formatTime(data.seconds) + '</b>\n' +
      'G-code: <b>' + fmtBytes(bytes) + '</b>, расчёт ' + ms + ' мс';
  }

  function doSlice() {
    if (!App.wasmReady) {
      toast(App.wasmError ? ('WASM слайсер недоступен: ' + App.wasmError) : 'WASM слайсер ещё загружается…');
      return;
    }
    if (!App.objects.length) { toast('Сцена пуста — добавьте объекты'); return; }
    if (App.previewPlaying) stopPlay();
    var btn = $('btn-slice');
    btn.disabled = true;
    setStatus('Нарезка G-code…');
    setTimeout(function () {
      var t0 = Date.now();
      try {
        var col = collectSlicerTriangles();
        var p = readSliceParams();
        var res = CAD.slicer.slice(col.tris, p);
        var data = CAD.slicer.parseGcode(res.gcode);
        var r = p.filament / 2;
        data.grams = data.filament_mm * Math.PI * r * r * 0.00124;
        var ms = Date.now() - t0;
        App.gcode = res.gcode;
        App.previewData = data;
        App.previewOn = true;
        App.previewLayer = Math.max(0, data.layers - 1);
        App.sliceInfo = { layers: res.layers, data: data, ms: ms };
        $('chk-preview').checked = true;
        var sl = $('prev-layer');
        sl.max = Math.max(0, data.layers - 1);
        sl.value = App.previewLayer;
        sl.disabled = false;
        $('btn-play').disabled = false;
        $('btn-download').disabled = false;
        App.renderer.setPreview(data, App.previewLayer);
        updatePreviewLabel();
        showSliceResult(res.layers, data, ms, res.gcode.length);
        setStatus('Нарезано: ' + res.layers + ' слоёв · ' + fmtBytes(res.gcode.length) + ' G-code · ' + ms + ' мс');
      } catch (err) {
        console.error(err);
        toast('Ошибка нарезки: ' + (err && err.message ? err.message : err));
        setStatus('Ошибка нарезки');
      }
      btn.disabled = false;
      requestRender();
    }, 40);
  }

  /* ================= canvas input ================= */

  function bindCanvas() {
    var canvas = App.canvas;
    var ptr = { down: false, button: 0, x: 0, y: 0, startX: 0, startY: 0, moved: false, mode: 'orbit', drag: null };
    var touch = { active: false, multi: false, moved: false, x: 0, y: 0, startX: 0, startY: 0, t0: 0, pinch: false, dist: 0, cx: 0, cy: 0, drag: null };

    function handlePick(clientX, clientY, additive) {
      var rect = canvas.getBoundingClientRect();
      processCanvasClick(clientX - rect.left, clientY - rect.top, additive);
    }

    /* --- drag-to-move (XY plane through the object origin) --- */
    function canvasPt(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    }
    function rayToPlane(sx, sy, planeZ) {
      var r = App.renderer.ray(sx, sy);
      if (!r || !r.origin || !r.dir || Math.abs(r.dir[2]) < 1e-6) return null;
      var o = r.origin, d = r.dir;
      var t = (planeZ - o[2]) / d[2];
      if (!isFinite(t)) return null;
      return [o[0] + d[0] * t, o[1] + d[1] * t];
    }
    function findObject(id) {
      var i;
      for (i = 0; i < App.objects.length; i++) if (App.objects[i].id === id) return App.objects[i];
      return null;
    }
    function beginDrag(clientX, clientY) {
      if (!App.moveMode) return null;
      var p = canvasPt(clientX, clientY);
      var id = App.renderer.pick(p.x, p.y, App.objects);
      if (id < 0 || id === undefined) return null;
      var ob = findObject(id);
      if (!ob) return null;
      if (App.selected.indexOf(id) < 0) App.selectOnly(id);
      var w = rayToPlane(p.x, p.y, ob.pos[2]);
      if (!w) return null;
      App._pendingSnap = captureState();
      return { ob: ob, planeZ: ob.pos[2], startW: w, startPos: [ob.pos[0], ob.pos[1]], moved: false };
    }
    function updateDrag(drag, clientX, clientY) {
      var p = canvasPt(clientX, clientY);
      var w = rayToPlane(p.x, p.y, drag.planeZ);
      if (!w) return;
      var dx = w[0] - drag.startW[0], dy = w[1] - drag.startW[1];
      if (App.snapMove) { dx = Math.round(dx); dy = Math.round(dy); }
      if (Math.abs(dx) + Math.abs(dy) < 1e-6) return;
      drag.moved = true;
      drag.ob.pos[0] = drag.startPos[0] + dx;
      drag.ob.pos[1] = drag.startPos[1] + dy;
      updateMatrix(drag.ob);
      var ix = $('pr-x'), iy = $('pr-y');
      if (ix) ix.value = +drag.ob.pos[0].toFixed(3);
      if (iy) iy.value = +drag.ob.pos[1].toFixed(3);
      setPosSlider('pr-x-r', drag.ob.pos[0], -220, 220);
      setPosSlider('pr-y-r', drag.ob.pos[1], -220, 220);
      requestRender();
    }
    function endDrag(drag) {
      if (!drag) return;
      if (drag.moved) {
        pushPendingSnapshot();
        invalidateSlice();
        afterSceneChange(true);
        setStatus('Перемещено: X ' + drag.ob.pos[0].toFixed(1) + ' · Y ' + drag.ob.pos[1].toFixed(1) + ' мм');
      } else {
        App._pendingSnap = null;
      }
    }

    on(canvas, 'mousedown', function (e) {
      ptr.down = true;
      ptr.button = e.button;
      ptr.mode = (e.button === 0 && !e.shiftKey) ? 'orbit' : 'pan';
      ptr.x = e.clientX; ptr.y = e.clientY;
      ptr.startX = e.clientX; ptr.startY = e.clientY;
      ptr.moved = false;
      ptr.drag = null;
      if (e.button === 0 && !e.shiftKey && App.moveMode) {
        var d = beginDrag(e.clientX, e.clientY);
        if (d) { ptr.mode = 'drag'; ptr.drag = d; }
      }
      e.preventDefault();
    });
    on(global, 'mousemove', function (e) {
      if (!ptr.down) return;
      var dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
      ptr.x = e.clientX; ptr.y = e.clientY;
      if (Math.abs(e.clientX - ptr.startX) + Math.abs(e.clientY - ptr.startY) > 4) ptr.moved = true;
      if (ptr.mode === 'drag' && ptr.drag) {
        updateDrag(ptr.drag, e.clientX, e.clientY);
        return;
      }
      if (ptr.moved) {
        if (ptr.mode === 'orbit') App.renderer.orbit(dx, dy);
        else App.renderer.pan(dx, dy);
        requestRender();
      }
    });
    on(global, 'mouseup', function (e) {
      if (!ptr.down) return;
      ptr.down = false;
      if (ptr.mode === 'drag') {
        var drag = ptr.drag;
        ptr.drag = null;
        ptr.mode = 'orbit';
        endDrag(drag);
        return;
      }
      if (!ptr.moved && ptr.button === 0) {
        handlePick(e.clientX, e.clientY, e.ctrlKey || e.metaKey || e.shiftKey);
      }
    });
    on(canvas, 'contextmenu', function (e) { e.preventDefault(); });
    on(canvas, 'wheel', function (e) {
      e.preventDefault();
      var d = e.deltaY || e.wheelDelta || 0;
      if (d === 0) return;
      App.renderer.zoom(d > 0 ? 1.12 : 1 / 1.12);
      requestRender();
    }, { passive: false });

    function tdist(t) {
      var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }
    on(canvas, 'touchstart', function (e) {
      e.preventDefault();
      if (e.touches.length === 1) {
        touch.active = true; touch.multi = false; touch.moved = false; touch.pinch = false;
        touch.drag = null;
        touch.x = e.touches[0].clientX; touch.y = e.touches[0].clientY;
        touch.startX = touch.x; touch.startY = touch.y;
        touch.t0 = Date.now();
        if (App.moveMode) {
          var td = beginDrag(touch.x, touch.y);
          if (td) touch.drag = td;
        }
      } else if (e.touches.length >= 2) {
        if (touch.drag) { endDrag(touch.drag); touch.drag = null; }
        touch.active = false; touch.multi = true; touch.moved = true;
        touch.pinch = true;
        touch.dist = tdist(e.touches);
        touch.cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        touch.cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      }
    }, { passive: false });
    on(canvas, 'touchmove', function (e) {
      e.preventDefault();
      if (e.touches.length >= 2) {
        var d = tdist(e.touches);
        var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        var cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (!touch.pinch) {
          touch.pinch = true; touch.dist = d; touch.cx = cx; touch.cy = cy;
          touch.multi = true;
          return;
        }
        if (touch.dist > 1 && d > 1) App.renderer.zoom(touch.dist / d);
        App.renderer.pan(cx - touch.cx, cy - touch.cy);
        touch.dist = d; touch.cx = cx; touch.cy = cy;
        requestRender();
      } else if (e.touches.length === 1 && touch.active) {
        var x = e.touches[0].clientX, y = e.touches[0].clientY;
        var dx = x - touch.x, dy = y - touch.y;
        touch.x = x; touch.y = y;
        if (Math.abs(x - touch.startX) + Math.abs(y - touch.startY) > 6) touch.moved = true;
        if (touch.drag) {
          touch.moved = true;
          updateDrag(touch.drag, x, y);
          return;
        }
        if (touch.moved) {
          App.renderer.orbit(dx, dy);
          requestRender();
        }
      }
    }, { passive: false });
    on(canvas, 'touchend', function (e) {
      e.preventDefault();
      if (e.touches.length === 0) {
        if (touch.drag) {
          var tdrag = touch.drag;
          touch.drag = null;
          touch.active = false; touch.multi = false; touch.pinch = false;
          endDrag(tdrag);
          return;
        }
        if (touch.active && !touch.multi && !touch.moved && (Date.now() - touch.t0) < 450) {
          var t = e.changedTouches && e.changedTouches[0];
          if (t) handlePick(t.clientX, t.clientY, false);
        }
        touch.active = false; touch.multi = false; touch.pinch = false;
      } else if (e.touches.length === 1) {
        touch.active = true; touch.multi = false; touch.pinch = false; touch.moved = true;
        touch.x = e.touches[0].clientX; touch.y = e.touches[0].clientY;
        touch.startX = touch.x; touch.startY = touch.y;
      }
    }, { passive: false });
    on(canvas, 'touchcancel', function () {
      if (touch.drag) { endDrag(touch.drag); touch.drag = null; }
      touch.active = false; touch.multi = false; touch.pinch = false;
    });
  }

  /* ================= keyboard / Android back ================= */

  function onKey(e) {
    var tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (e.key === 'Escape' || e.keyCode === 27) e.target.blur();
      return;
    }
    var key = e.key || '', code = e.keyCode || 0;
    if (key === 'Delete' || key === 'Backspace' || code === 46 || code === 8) {
      deleteSelected();
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'Z' || code === 90)) {
      if (e.shiftKey) App.redo(); else App.undo();
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && (key === 'y' || key === 'Y' || code === 89)) {
      App.redo();
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && (key === 'd' || key === 'D' || code === 68)) {
      duplicateSelected();
      e.preventDefault();
    } else if (key === 'g' || key === 'G' || code === 71) {
      $('btn-move').click();
      e.preventDefault();
    } else if (key === 'm' || key === 'M' || code === 77) {
      setMeasureMode(!App.measureMode);
      e.preventDefault();
    } else if (key === 'Escape' || code === 27) {
      $('help-modal').className = 'modal hidden';
      closeDrawers();
      if (App.measureMode) { setMeasureMode(false); return; }
      App.selectOnly(null);
    }
  }

  App.handleBack = function () {
    if ($('help-modal').className.indexOf('hidden') < 0) {
      $('help-modal').className = 'modal hidden';
      return true;
    }
    if (App.measureMode) {
      setMeasureMode(false);
      return true;
    }
    if (document.body.classList.contains('left-open') || document.body.classList.contains('right-open')) {
      closeDrawers();
      return true;
    }
    if (App.previewOn) {
      App.previewOn = false;
      $('chk-preview').checked = false;
      requestRender();
      return true;
    }
    return false;
  };

  /* ================= render ================= */

  function requestRender() {
    if (App._renderQueued) return;
    App._renderQueued = true;
    global.requestAnimationFrame(function () {
      App._renderQueued = false;
      if (!App.renderer) return;
      try {
        App.renderer.render({
          objects: App.objects,
          preview: (App.previewOn && App.previewData) ? App.previewData : null,
          previewLayer: App.previewLayer
        });
      } catch (e) {
        console.error(e);
      }
      try { updatePopupPosition(); } catch (e2) { /* ignore popup errors */ }
    });
  }
  App.requestRender = requestRender;
  App.toast = toast;
  App.library = {
    list: libRead,
    save: saveToLibrary,
    insert: insertLibraryModel,
    remove: removeLibraryModel,
    refresh: refreshLibrary
  };

  function refreshUI() {
    refreshObjectList();
    refreshProps();
    updateInfo();
    updateHistoryButtons();
    updatePreviewLabel();
    updatePlayButton();
  }

  /* ================= init ================= */

  function loadInitialScene() {
    var stored = loadStoredProject();
    if (stored && stored.objects && stored.objects.length) {
      try {
        applyProject(stored);
        return;
      } catch (e) {
        console.warn('Не удалось загрузить автосохранение:', e);
      }
    }
    /* demo scene: plate with a cylinder piercing through it (ready for Subtract) */
    var box = CAD.mesh.box(40, 30, 16);
    addObject('Основание', box);
    var cyl = CAD.mesh.cylinder(6, 24, 40);
    addObject('Цилиндр', cyl, { pos: [10, 5, 0] });
    App.selected = [];
    App.syncSelection();
  }

  function showFatal(msg) {
    var el = document.createElement('div');
    el.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;z-index:999;background:#0f131a;color:#dfe6f0;padding:24px;font-family:sans-serif;';
    el.innerHTML = '<h2 style="color:#ff9f43">WebCAD 3D</h2><p>Не удалось запустить 3D-движок:</p><p style="color:#f08b8b">' +
      String(msg).replace(/</g, '&lt;') + '</p><p>Требуется поддержка WebGL (Android WebView 67+).</p>';
    document.body.appendChild(el);
  }

  function init() {
    App.canvas = $('viewport');
    try {
      App.renderer = new CAD.Renderer(App.canvas);
    } catch (e) {
      showFatal(e && e.message ? e.message : e);
      return;
    }
    bindUI();
    bindCanvas();
    loadInitialScene();
    refreshLibrary();
    refreshUI();
    fitView();
    requestRender();

    CAD.slicer.load().then(function () {
      App.wasmReady = true;
      setSlicerStatus('WASM слайсер готов (baseline MVP · WebView 67+)', 'ok');
    }, function (err) {
      App.wasmError = err && err.message ? err.message : String(err);
      setSlicerStatus('WASM недоступен: ' + App.wasmError, 'err');
    });

    on(global, 'resize', function () { requestRender(); });
    on(global, 'orientationchange', function () { setTimeout(requestRender, 350); });
    on(document, 'keydown', onKey);

    var lastErr = null;
    global.onerror = function (msg, src, line, col) {
      var text = String(msg) + ' @ ' + (line || 0) + ':' + (col || 0);
      if (text !== lastErr) {
        lastErr = text;
        toast('Ошибка: ' + msg);
      }
      return false;
    };
    if (global.AndroidCAD && typeof global.AndroidCAD.setReady === 'function') {
      try { global.AndroidCAD.setReady(); } catch (e) { /* ignore */ }
    }
    App.ready = true;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
