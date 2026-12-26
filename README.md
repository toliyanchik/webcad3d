# WebCAD 3D

[![Build](https://github.com/toliyanchik/webcad3d/actions/workflows/build.yml/badge.svg)](https://github.com/toliyanchik/webcad3d/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Браузерная 3D CAD-программа с собственным **WASM-слайсером** для 3D-печати.
Работает в обычном браузере, на GitHub Pages и в **Android WebView** (включая старые
версии — **WebView 67 / Chrome 67**), куда собирается автоматически через GitHub Actions.

- 🌐 Веб-версия: **https://toliyanchik.github.io/webcad3d/**
- 📦 APK для Android: раздел **Releases** — прямая ссылка на последнюю сборку: [WebCAD3D.apk](https://github.com/toliyanchik/webcad3d/releases/latest/download/WebCAD3D.apk)
- 📄 Лицензия: **MIT**

## Возможности

### CAD
- **Примитивы:** бокс, цилиндр, конус, сфера, тор.
- **Эскиз → выдавливание:** прямоугольник, круг, многоугольник, звезда (с настройкой размеров и высоты).
- **Тела вращения:** бочка, ваза, купол, катушка.
- **Булевы операции CSG:** объединение, вычитание (A − B), пересечение (BSP-алгоритм).
- **С нуля:** «＋ Новый пустой проект» (отменяется), примитивы (бокс, цилиндр, конус, сфера, тор), эскизы с выдавливанием (прямоугольник, круг, многоугольник, звезда), тела вращения (бочка, ваза, купол, катушка);
- **Копирование:** кнопка «⧉» в строке объекта или «Дублировать» в свойствах / Ctrl+D — копия со сдвигом, отменяется;
- **Булевы операции над 2+ объектами:** «Объединить» (A+B+C…), «Вычесть» (A−B−C…), «Пересечь»; выбор нескольких — Ctrl/Shift+клик или кнопка «☑ Выбор нескольких объектов» (с номерами A, B, C прямо в списке) — работает на телефоне без клавиатуры;
- **Свойства объектов:** позиция (X/Y/Z) и **размер в мм (Ш×Г×В)** — полями и **ползунками**, поворот (X/Y/Z), масштаб (X/Y/Z), имя,
  «Применить» (запекание трансформаций), «На стол» (сброс на Z=0 и центрирование), дублирование.
- **Перемещение мышью/пальцем:** кнопка «✥ Двигать» в нижней панели — тяните объект по столу (X/Y), шаг 1 мм (кнопка «Шаг 1 мм»).
- **Массивы:** линейный (шаг по X/Y/Z) и круговой (вокруг оси Z) — раздел «Массив и отражение».
- **Зеркальное отражение** выбранного по X/Y/Z (через центр объекта), объём и площадь сохраняются.
- **Сечение плоскостью** (X/Y/Z с ползунком) — отсекает часть модели, видно внутреннее устройство (стенки, каналы).
- **Измерение расстояния:** кнопка «Измерить» — кликните две точки на поверхности модели (или клавиша M), расстояние и Δ по осям.
- **Ортографическая проекция** — кнопка «Орто» в нижней панели (удобно для чертёжных видов).
- **Информация об объекте:** в «Свойствах» показываются габариты, объём (см³), масса PLA (г), площадь поверхности (см²), число треугольников.
- **Скачать 3D-модель:** кнопка «STL» в верхней панели или «Файл» → «Экспорт STL» / «Экспорт OBJ».
- **Выбор:** клик по объекту в 3D (ray-cast по треугольникам) или в списке; Ctrl/Shift + клик — добавить/убрать.
- **Отмена/повтор** (до 60 шагов), автосохранение сцены в `localStorage`.
- **Файлы:** импорт STL (бинарный и ASCII), экспорт STL (binary), OBJ, проект в JSON.
- **3D-вид:** WebGL 1 (без расширений), орбита/панорама/зум мышью и тачем,
  изометрический/сверху/спереди/справа, «Вписать», сетка 220×220 мм, оси, рёбра, заливка.

### Слайсер (WASM)
Написан на C без libc (`wasm/slicer.c`, ~700 строк), компилируется в **baseline WebAssembly (MVP)**
и встроен в приложение в base64 — поэтому работает даже с `file://` в Android WebView.

- Нарезка меша на слои (half-open правило, устойчиво к вершинам на плоскости).
- Сшивание сегментов в замкнутые контуры, внутренние отступы для периметров (miter-offset).
- Заполнение: линейный scanline-алгоритм с чётностью (even-odd) под 45°/−45°, чередование слоёв.
- Слои крышки/дна (skin), настраиваемое заполнение 0–100 %. Периметры (стенки) строятся на **каждом** слое, включая нижние и верхние skin-слои.
- G-code для Marlin: `G21/G90/M82`, `G28`, `M104/M109`, `M140/M190`, `G92 E0`, ретракции,
  ограничение потока по диаметру прутка, комментарии `;LAYER:` / `;TYPE:`.
- Расчёт длины/массы прутка и оценки времени печати.
- **Предпросмотр траекторий** в 3D с ползунком слоёв и анимацией «Проиграть»,
  цвета: стенки, крышка, заполнение.
- Модель автоматически центрируется на столе 220×220 мм и опускается на Z=0.

Ограничения слайсера: без поддержек (overhangs), один экструдер, стол 220×220 мм,
до 200 000 треугольников за нарезку, без определения верхних слоёв (крышка — заданное число первых и последних слоёв).

## Управление

| Действие | Мышь | Тач |
|---|---|---|
| Вращение | ЛКМ | один палец |
| Панорама | ПКМ / Shift+ЛКМ | два пальца |
| Масштаб | колесо | щипок |
| Выбор объекта | клик | тап |
| Добавить к выбору | Ctrl/Shift+клик | — |

Горячие клавиши: `Delete`/`Backspace` — удалить, `Ctrl+Z` / `Ctrl+Y` — отмена/повтор, `Esc` — снять выбор/закрыть.

## Совместимость с WebView 67 (Chrome 67)

| Область | Решение |
|---|---|
| JavaScript | только ES5-синтаксис (`var`, `function`), без `?.`, `??`, `??=`, optional chaining, `let/const`, шаблонных строк, `.flat()`, `Object.fromEntries` и т.п. |
| WASM | `clang --target=wasm32 -mcpu=mvp`; в CI проверяется `wasm-validate` с отключёнными post-MVP фичами (bulk-memory, sign-ext, sat-float-to-int, mutable-globals, multi-value, reference-types, SIMD) |
| Загрузка WASM | base64 в `js/slicer_wasm.js` → `WebAssembly.instantiate` (не требует `fetch` на `file://`) |
| Графика | Рендерер на **three.js r149** (в комплекте, `web/vendor/`): WebGL 2 если доступен (Android 8.1+), автоматический откат на WebGL 1; без расширения, работает с WebView 67 |
| CSS | без `gap` у flexbox, `inset`, `clamp()`, `aspect-ratio`, `:is()`, `env()`; CSS-переменные (Chrome 49+) |
| Скрипты | классические `<script>`, без ES-модулей и сборщиков |
| Скачивание файлов | в браузере — Blob + `<a download>`; в Android — JS-мост `window.AndroidCAD.saveFile()` (MediaStore на API 29+, папка приложения на старых) |
| Импорт файлов | `<input type="file">` + `WebChromeClient.onShowFileChooser` в Android |
| Android | `minSdk 21` (Android 5.0+), проверено под **Android 8.1 (API 27) / WebView 67**, `targetSdk 34`, без AndroidX, тема `Theme.Material`, `hardwareAccelerated=true`, кнопка «Назад» уходит в JS (`CAD.app.handleBack()`) |
| APK | собирается в GitHub Actions (JDK 17, Gradle 8.9, AGP 8.5.2), подписан v1+v2 постоянным ключом из Secrets (работает и на Android 8.1); `versionCode` растёт автоматически |

## Структура репозитория

```
web/                 статическое веб-приложение (GitHub Pages)
  index.html
  css/app.css
  js/math.js         vec3/mat4
  js/mesh.js         примитивы, extrude, revolve, рёбра, трансформации
  js/csg.js          булевы операции (BSP)
  js/stl.js          STL/OBJ импорт-экспорт
  js/renderer.js     WebGL 1 рендерер + ray-cast выбор
  js/slicer.js       обёртка над WASM + парсер G-code/превью
  js/slicer_wasm.js  сгенерированный base64 WASM
  js/app.js          UI, сцена, история, слайсер, файлы
  slicer.wasm        собранный WASM-слайсер
wasm/slicer.c        исходник слайсера (freestanding C)
tools/build-wasm.sh  сборка WASM + встраивание base64
tools/embed-wasm.js  генерация web/js/slicer_wasm.js
tools/check-wasm.js  проверка, что WASM остаётся MVP (WebView 67)
tools/make-icons.py  генерация иконок Android
tests/               node-тесты: slicer.test.js, csg.test.js, app.test.js (JSDOM)
android/             Android-проект (WebView-обёртка, assets берутся из web/)
.github/workflows/build.yml  CI: WASM → тесты → Pages → APK → Release
```

## Локальная сборка

Требуется: Node.js, clang с поддержкой `wasm32` (и `wasm-ld`), для APK — JDK 17 + Android SDK.

```bash
npm install                 # wabt (валидация), jsdom (тесты)
bash tools/build-wasm.sh    # собрать web/slicer.wasm и встроить base64
node tools/check-wasm.js    # проверить baseline WebAssembly
npm test                    # тесты слайсера, CSG и UI (JSDOM)
python3 tools/make-icons.py # (опционально) перегенерировать иконки

# Android APK (локально, при наличии Android SDK):
gradle -p android assembleRelease
```

Запуск веб-версии локально: открыть `web/index.html` или раздать каталог (`python3 -m http.server -d web`).

## CI/CD (GitHub Actions)

Workflow `.github/workflows/build.yml` на каждый push в `main` и PR:

1. **web** — ставит clang/lld, собирает `wasm/slicer.c` → `web/slicer.wasm` (MVP),
   валидирует фичи WASM, запускает тесты, публикует `web/` как артефакт.
2. **pages** — выкладывает `web/` на GitHub Pages (только `main`).
3. **android** — ставит JDK 17 и Android SDK 34, собирает `app-release.apk` через Gradle,
   загружает APK в артефакты и создаёт GitHub Release `v1.0.<run_number>` с `WebCAD3D.apk`.

   Подпись: постоянный ключ из GitHub Secrets (`ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASS`,
   `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS`); если секреты не заданы, используется debug-ключ.
   `versionCode = github.run_number`, `versionName = 1.0.<run_number>` — поэтому обновления
   ставятся поверх установленного приложения. (Сборки до v1.0.6 были подписаны разными
   debug-ключами — их нужно один раз удалить перед установкой новой версии.)

## Лицензия

[MIT](LICENSE) © 2026 toliyanchik

- **Интерфейс под телефон:** кнопки ↶/↷ в верхней панели, крупные сенсорные кнопки, панели-шторки, сворачиваемые разделы, адаптивный DPR.
