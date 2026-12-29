/*
 * WebCAD 3D — WASM slicer
 * Freestanding C (no libc), compiled for wasm32 MVP target (WebView 67 compatible).
 *
 * Pipeline: triangle mesh (mm) -> per-layer segment slicing -> loop chaining ->
 *           perimeter insets -> even-odd scanline infill/skin -> Marlin G-code.
 *
 * MIT License, see LICENSE.
 */
typedef unsigned char u8;
typedef unsigned int u32;
typedef int i32;
typedef float f32;

#define MAX_TRI 200000
#define MAX_SEG 200000
#define MAX_PTS 400000
#define MAX_LOOPS 20000
#define MAX_INF 200000
#define MAX_GCODE (6 * 1024 * 1024)
#define HASH_SIZE (1 << 19)

/* mesh input (written directly by JS) */
static f32 g_verts[MAX_TRI * 9];
/* per-layer slice segments */
static f32 g_seg[MAX_SEG * 4];
static u8 g_used[MAX_SEG];
/* chained loops (original slice outline) */
static f32 g_pts[MAX_PTS * 2];
static u32 g_lstart[MAX_LOOPS];
static u32 g_llen[MAX_LOOPS];
static i32 g_npts;
static i32 g_nloops;
/* offset loops (perimeters / infill region) */
static f32 g_opts[MAX_PTS * 2];
static u32 g_ostart[MAX_LOOPS];
static u32 g_olen[MAX_LOOPS];
static i32 g_onpts;
static i32 g_onloops;
/* scanline / rotated buffers */
static f32 g_rot[MAX_PTS * 2];
static f32 g_xs[MAX_PTS];
static f32 g_inf[MAX_INF * 4];
static i32 g_ninf;
/* gcode */
static char g_gcode[MAX_GCODE];
static i32 g_len;
/* hash table for loop chaining */
static u32 g_hhead[HASH_SIZE];
static u32 g_hnxt[MAX_SEG * 2];
static i32 g_hqx[MAX_SEG * 2];
static i32 g_hqy[MAX_SEG * 2];

/* parameters */
static f32 p_layer_h = 0.2f;
static f32 p_nozzle = 0.4f;
static f32 p_filament_d = 1.75f;
static f32 p_infill = 0.2f;
static f32 p_speed_print = 45.0f;
static f32 p_speed_travel = 120.0f;
static f32 p_temp_nozzle = 200.0f;
static f32 p_temp_bed = 60.0f;
static f32 p_retract = 0.8f;
static i32 p_walls = 2;
static i32 p_skin = 2;

static i32 g_layers;
static f32 g_minz, g_maxz;

/* ---------- tiny libc ---------- */
void *memset(void *dst, int c, unsigned long n) {
    u8 *d = (u8 *)dst;
    while (n--) *d++ = (u8)c;
    return dst;
}
void *memcpy(void *dst, const void *src, unsigned long n) {
    u8 *d = (u8 *)dst;
    const u8 *s = (const u8 *)src;
    while (n--) *d++ = *s++;
    return dst;
}
void *memmove(void *dst, const void *src, unsigned long n) {
    u8 *d = (u8 *)dst;
    const u8 *s = (const u8 *)src;
    if (d < s) { while (n--) *d++ = *s++; }
    else { d += n; s += n; while (n--) *--d = *--s; }
    return dst;
}

/* ---------- math ---------- */
static inline f32 fsqrt(f32 x) { return __builtin_sqrtf(x); }
static inline f32 fabsf_(f32 x) { return x < 0 ? -x : x; }
static inline f32 fmin_(f32 a, f32 b) { return a < b ? a : b; }
static inline f32 fmax_(f32 a, f32 b) { return a > b ? a : b; }
static inline i32 quant(f32 v) { return (i32)(v * 1000.0f + (v >= 0 ? 0.5f : -0.5f)); }
static inline u32 hash_key(i32 qx, i32 qy) {
    u32 h = ((u32)qx * 73856093u) ^ ((u32)qy * 19349663u);
    h ^= h >> 13;
    return h & (HASH_SIZE - 1);
}

/* ---------- gcode output ---------- */
static void put(char c) { if (g_len < MAX_GCODE - 1) g_gcode[g_len++] = c; }
static void puts_(const char *s) { while (*s) put(*s++); }
static void put_uint(u32 v) {
    char b[12];
    i32 n = 0;
    if (v == 0) { put('0'); return; }
    while (v) { b[n++] = (char)('0' + (v % 10u)); v /= 10u; }
    while (n--) put(b[n]);
}
static u32 pow10u(i32 e) {
    u32 r = 1;
    while (e-- > 0) r *= 10u;
    return r;
}
static void put_fixed(f32 v, i32 dec) {
    if (v != v) { put('0'); return; }
    if (v < 0) { put('-'); v = -v; }
    if (v > 400000.0f) v = 400000.0f;
    u32 scale = pow10u(dec);
    u32 scaled = (u32)(v * (f32)scale + 0.5f);
    put_uint(scaled / scale);
    if (dec > 0) {
        put('.');
        u32 frac = scaled % scale;
        i32 i;
        for (i = dec - 1; i >= 0; i--) {
            u32 p = pow10u(i);
            put((char)('0' + (frac / p) % 10u));
        }
    }
}
static void emit_axis(char axis, f32 v, i32 dec) {
    put(axis);
    put_fixed(v, dec);
}
static void emit_g1_xy_e(f32 x, f32 y, f32 e, f32 feed) {
    puts_("G1 ");
    emit_axis('X', x, 3);
    put(' ');
    emit_axis('Y', y, 3);
    put(' ');
    emit_axis('E', e, 4);
    if (feed > 0) {
        puts_(" F");
        put_uint((u32)(feed * 60.0f + 0.5f));
    }
    put('\n');
}

/* ---------- state for extrusion ---------- */
static f32 g_cur_x, g_cur_y, g_cur_z, g_cur_e;
static i32 g_retracted;
static f32 g_efactor; /* mm of filament per mm^3 */
static f32 g_layer_h;
static f32 g_wall_w;
static f32 g_mult; /* extra extrusion multiplier */

static void retract_now(void) {
    if (g_retracted || p_retract <= 0.0001f) return;
    g_cur_e -= p_retract;
    puts_("G1 ");
    emit_axis('E', g_cur_e, 4);
    puts_(" F2400\n");
    g_retracted = 1;
}
static void unretract_now(void) {
    if (!g_retracted || p_retract <= 0.0001f) { g_retracted = 0; return; }
    g_cur_e += p_retract;
    puts_("G1 ");
    emit_axis('E', g_cur_e, 4);
    puts_(" F2400\n");
    g_retracted = 0;
}
static void travel_to(f32 x, f32 y) {
    f32 dx = x - g_cur_x, dy = y - g_cur_y;
    if (fabsf_(dx) < 0.0005f && fabsf_(dy) < 0.0005f) return;
    retract_now();
    puts_("G0 ");
    emit_axis('X', x, 3);
    put(' ');
    emit_axis('Y', y, 3);
    puts_(" F");
    put_uint((u32)(p_speed_travel * 60.0f + 0.5f));
    put('\n');
    unretract_now();
    g_cur_x = x;
    g_cur_y = y;
}
static void extrude_to(f32 x, f32 y, f32 width) {
    f32 dx = x - g_cur_x, dy = y - g_cur_y;
    f32 dist = fsqrt(dx * dx + dy * dy);
    if (dist < 0.0005f) return;
    g_cur_e += dist * g_layer_h * width * g_efactor * g_mult;
    emit_g1_xy_e(x, y, g_cur_e, p_speed_print);
    g_cur_x = x;
    g_cur_y = y;
}
static void set_z(f32 z) {
    if (fabsf_(z - g_cur_z) < 0.0005f) return;
    puts_("G0 ");
    emit_axis('Z', z, 3);
    puts_(" F600\n");
    g_cur_z = z;
}

/* ---------- loop chaining ---------- */
static inline void push_pt(i32 *np, f32 x, f32 y) {
    if (*np < MAX_PTS) {
        g_pts[*np * 2] = x;
        g_pts[*np * 2 + 1] = y;
        (*np)++;
    }
}
static i32 find_unused_end(i32 ns, i32 qx, i32 qy) {
    i32 dqx, dqy;
    for (dqy = -1; dqy <= 1; dqy++) {
        for (dqx = -1; dqx <= 1; dqx++) {
            u32 h = hash_key(qx + dqx, qy + dqy);
            u32 e = g_hhead[h];
            i32 guard = 0;
            while (e != 0xFFFFFFFFu && guard++ < 4096) {
                i32 s = (i32)(e >> 1);
                if (!g_used[s]) {
                    i32 ex = g_hqx[e] - qx, ey = g_hqy[e] - qy;
                    if (ex >= -1 && ex <= 1 && ey >= -1 && ey <= 1) return (i32)e;
                }
                e = g_hnxt[e];
            }
        }
    }
    return -1;
}
static f32 loop_area2(i32 start, i32 n) {
    f32 a = 0;
    i32 i, j = n - 1;
    for (i = 0; i < n; i++) {
        f32 xi = g_pts[(start + i) * 2], yi = g_pts[(start + i) * 2 + 1];
        f32 xj = g_pts[(start + j) * 2], yj = g_pts[(start + j) * 2 + 1];
        a += xj * yi - xi * yj;
        j = i;
    }
    return a;
}
static void build_loops(i32 ns) {
    i32 i, s;
    g_nloops = 0;
    g_npts = 0;
    if (ns <= 0) return;
    for (i = 0; i < HASH_SIZE; i++) g_hhead[i] = 0xFFFFFFFFu;
    for (s = 0; s < ns; s++) {
        g_used[s] = 0;
        for (i = 0; i < 2; i++) {
            u32 idx = (u32)(s * 2 + i);
            f32 x = g_seg[s * 4 + i * 2], y = g_seg[s * 4 + i * 2 + 1];
            i32 qx = quant(x), qy = quant(y);
            u32 h = hash_key(qx, qy);
            g_hqx[idx] = qx;
            g_hqy[idx] = qy;
            g_hnxt[idx] = g_hhead[h];
            g_hhead[h] = idx;
        }
    }
    for (s = 0; s < ns; s++) {
        i32 start, n, closed;
        f32 ex, ey;
        i32 sqx, sqy;
        if (g_used[s]) continue;
        g_used[s] = 1;
        start = g_npts;
        push_pt(&g_npts, g_seg[s * 4], g_seg[s * 4 + 1]);
        ex = g_seg[s * 4 + 2];
        ey = g_seg[s * 4 + 3];
        push_pt(&g_npts, ex, ey);
        sqx = quant(g_seg[s * 4]);
        sqy = quant(g_seg[s * 4 + 1]);
        closed = 0;
        while (!closed) {
            i32 e = find_unused_end(ns, quant(ex), quant(ey));
            i32 t;
            if (e < 0) break;
            t = e >> 1;
            g_used[t] = 1;
            if ((e & 1) == 0) {
                ex = g_seg[t * 4 + 2];
                ey = g_seg[t * 4 + 3];
            } else {
                ex = g_seg[t * 4];
                ey = g_seg[t * 4 + 1];
            }
            if (g_npts >= MAX_PTS) break;
            push_pt(&g_npts, ex, ey);
            if (quant(ex) == sqx && quant(ey) == sqy) closed = 1;
        }
        n = g_npts - start;
        /* drop duplicated closing point */
        if (n >= 2) {
            f32 fx = g_pts[start * 2], fy = g_pts[start * 2 + 1];
            f32 lx = g_pts[(g_npts - 1) * 2], ly = g_pts[(g_npts - 1) * 2 + 1];
            i32 dx = quant(lx) - quant(fx), dy = quant(ly) - quant(fy);
            if (dx >= -2 && dx <= 2 && dy >= -2 && dy <= 2) {
                g_npts--;
                n--;
            }
        }
        /* clean loop: drop duplicate / collinear points (they create
           corner hooks in inward offsets and waste moves) */
        {
            i32 w = 0, r, changed;
            for (r = 0; r < n; r++) {
                f32 x = g_pts[(start + r) * 2], y = g_pts[(start + r) * 2 + 1];
                if (w > 0) {
                    f32 px = g_pts[(start + w - 1) * 2], py = g_pts[(start + w - 1) * 2 + 1];
                    f32 dx = x - px, dy = y - py;
                    if (dx * dx + dy * dy < 1e-8f) continue;
                }
                g_pts[(start + w) * 2] = x;
                g_pts[(start + w) * 2 + 1] = y;
                w++;
            }
            while (w > 1) {
                f32 fx = g_pts[start * 2], fy = g_pts[start * 2 + 1];
                f32 lx = g_pts[(start + w - 1) * 2], ly = g_pts[(start + w - 1) * 2 + 1];
                f32 dx = lx - fx, dy = ly - fy;
                if (dx * dx + dy * dy < 1e-8f) w--;
                else break;
            }
            n = w;
            changed = 1;
            while (changed && n > 3) {
                changed = 0;
                r = 0;
                while (r < n) {
                    i32 ip = (r == 0) ? n - 1 : r - 1;
                    i32 in = (r + 1 == n) ? 0 : r + 1;
                    f32 ax = g_pts[(start + ip) * 2], ay = g_pts[(start + ip) * 2 + 1];
                    f32 bx = g_pts[(start + r) * 2], by = g_pts[(start + r) * 2 + 1];
                    f32 cx = g_pts[(start + in) * 2], cy = g_pts[(start + in) * 2 + 1];
                    f32 e1x = bx - ax, e1y = by - ay;
                    f32 e2x = cx - bx, e2y = cy - by;
                    f32 cr = e1x * e2y - e1y * e2x;
                    f32 dot = e1x * e2x + e1y * e2y;
                    f32 l1 = fsqrt(e1x * e1x + e1y * e1y);
                    f32 l2 = fsqrt(e2x * e2x + e2y * e2y);
                    if (l1 < 1e-7f || l2 < 1e-7f || (fabsf_(cr) < 0.001f * l1 * l2 && dot > 0)) {
                        i32 k;
                        for (k = r; k < n - 1; k++) {
                            g_pts[(start + k) * 2] = g_pts[(start + k + 1) * 2];
                            g_pts[(start + k) * 2 + 1] = g_pts[(start + k + 1) * 2 + 1];
                        }
                        n--;
                        g_npts--;
                        changed = 1;
                        if (r >= n) r = 0;
                        continue;
                    }
                    r++;
                }
            }
        }
        if (n >= 3 && g_nloops < MAX_LOOPS) {
            f32 a = loop_area2(start, n);
            if (fabsf_(a) > 0.00002f) {
                g_lstart[g_nloops] = (u32)start;
                g_llen[g_nloops] = (u32)n;
                g_nloops++;
                continue;
            }
        }
        /* reject degenerate loop */
        g_npts = start;
    }
}

/* ---------- polygon offset (inward by d) ---------- */
static void offset_loops(f32 d) {
    i32 li;
    g_onloops = 0;
    g_onpts = 0;
    for (li = 0; li < g_nloops; li++) {
        u32 start = g_lstart[li];
        i32 n = (i32)g_llen[li];
        i32 i;
        f32 area = loop_area2((i32)start, n);
        f32 sign = area >= 0 ? 1.0f : -1.0f;
        i32 newStart;
        f32 newArea;
        if (n < 3) continue;
        if (d == 0) {
            /* copy */
            if (g_onpts + n > MAX_PTS || g_onloops >= MAX_LOOPS) break;
            newStart = g_onpts;
            for (i = 0; i < n; i++) {
                g_opts[g_onpts * 2] = g_pts[(start + i) * 2];
                g_opts[g_onpts * 2 + 1] = g_pts[(start + i) * 2 + 1];
                g_onpts++;
            }
        } else {
            if (g_onpts + n > MAX_PTS || g_onloops >= MAX_LOOPS) break;
            newStart = g_onpts;
            for (i = 0; i < n; i++) {
                i32 ip = (i == 0) ? n - 1 : i - 1;
                i32 in = (i == n - 1) ? 0 : i + 1;
                f32 px = g_pts[(start + ip) * 2], py = g_pts[(start + ip) * 2 + 1];
                f32 cx = g_pts[(start + i) * 2], cy = g_pts[(start + i) * 2 + 1];
                f32 nx = g_pts[(start + in) * 2], ny = g_pts[(start + in) * 2 + 1];
                f32 e1x = cx - px, e1y = cy - py;
                f32 e2x = nx - cx, e2y = ny - cy;
                f32 l1 = fsqrt(e1x * e1x + e1y * e1y);
                f32 l2 = fsqrt(e2x * e2x + e2y * e2y);
                f32 n1x, n1y, n2x, n2y, bx, by, bl, cosh, sc, ox, oy;
                if (l1 < 1e-7f || l2 < 1e-7f) {
                    ox = cx; oy = cy;
                } else {
                    e1x /= l1; e1y /= l1;
                    e2x /= l2; e2y /= l2;
                    /* inward normal: left of edge for CCW (area>0) */
                    n1x = -e1y * sign; n1y = e1x * sign;
                    n2x = -e2y * sign; n2y = e2x * sign;
                    bx = n1x + n2x;
                    by = n1y + n2y;
                    bl = fsqrt(bx * bx + by * by);
                    if (bl < 1e-6f) {
                        ox = cx + n1x * d;
                        oy = cy + n1y * d;
                    } else {
                        bx /= bl; by /= bl;
                        cosh = bx * n1x + by * n1y;
                        if (cosh < 0.5f) cosh = 0.5f;
                        sc = d / cosh;
                        if (sc > d * 2.5f) sc = d * 2.5f;
                        ox = cx + bx * sc;
                        oy = cy + by * sc;
                    }
                }
                g_opts[g_onpts * 2] = ox;
                g_opts[g_onpts * 2 + 1] = oy;
                g_onpts++;
            }
        }
        newArea = 0;
        {
            i32 j = n - 1;
            for (i = 0; i < n; i++) {
                f32 xi = g_opts[(newStart + i) * 2], yi = g_opts[(newStart + i) * 2 + 1];
                f32 xj = g_opts[(newStart + j) * 2], yj = g_opts[(newStart + j) * 2 + 1];
                newArea += xj * yi - xi * yj;
                j = i;
            }
        }
        /* drop loops that collapsed or inverted */
        if (fabsf_(newArea) < 0.00002f || (newArea > 0) != (area > 0)) {
            g_onpts = newStart;
            continue;
        }
        g_ostart[g_onloops] = (u32)newStart;
        g_olen[g_onloops] = (u32)n;
        g_onloops++;
    }
}

/* emit a closed loop as perimeter */
static void emit_loop(u32 start, i32 n, f32 width) {
    i32 i;
    f32 sx = g_opts[start * 2], sy = g_opts[start * 2 + 1];
    travel_to(sx, sy);
    for (i = 1; i <= n; i++) {
        i32 k = (i == n) ? 0 : i;
        extrude_to(g_opts[(start + k) * 2], g_opts[(start + k) * 2 + 1], width);
    }
}

/* ---------- scanline infill / skin ---------- */
static void shell_sort(f32 *a, i32 n) {
    i32 gap, i, j;
    for (gap = n / 2; gap > 0; gap /= 2) {
        for (i = gap; i < n; i++) {
            f32 tmp = a[i];
            j = i;
            while (j >= gap && a[j - gap] > tmp) {
                a[j] = a[j - gap];
                j -= gap;
            }
            a[j] = tmp;
        }
    }
}
static void generate_infill(f32 spacing, f32 angle_c, f32 angle_s) {
    i32 i, li, npts;
    f32 ymin = 1e30f, ymax = -1e30f;
    f32 y, inv;
    g_ninf = 0;
    if (g_onloops <= 0) return;
    /* rotate points by -angle into g_rot */
    npts = 0;
    for (li = 0; li < g_onloops; li++) {
        u32 start = g_ostart[li];
        i32 n = (i32)g_olen[li];
        i32 k;
        for (k = 0; k < n; k++) {
            f32 x = g_opts[(start + k) * 2], yy = g_opts[(start + k) * 2 + 1];
            f32 rx = x * angle_c + yy * angle_s;
            f32 ry = -x * angle_s + yy * angle_c;
            if (npts < MAX_PTS) {
                g_rot[npts * 2] = rx;
                g_rot[npts * 2 + 1] = ry;
                npts++;
            }
            if (ry < ymin) ymin = ry;
            if (ry > ymax) ymax = ry;
        }
    }
    if (ymax - ymin < 1e-4f) return;
    /* line offset so both edges are reasonably filled */
    y = ymin + spacing * 0.5f;
    for (; y < ymax; y += spacing) {
        i32 nxs = 0;
        i32 p = 0;
        i32 k;
        for (li = 0; li < g_onloops; li++) {
            u32 start = g_ostart[li];
            i32 n = (i32)g_olen[li];
            i32 j = n - 1;
            for (k = 0; k < n; k++) {
                f32 x1 = g_rot[(start + k) * 2], y1 = g_rot[(start + k) * 2 + 1];
                f32 x2 = g_rot[(start + j) * 2], y2 = g_rot[(start + j) * 2 + 1];
                if ((y1 <= y) != (y2 <= y)) {
                    f32 x = x1 + (y - y1) * (x2 - x1) / (y2 - y1);
                    if (nxs < MAX_PTS) g_xs[nxs++] = x;
                }
                j = k;
            }
        }
        if (nxs < 2) continue;
        shell_sort(g_xs, nxs);
        for (p = 0; p + 1 < nxs; p += 2) {
            f32 xa = g_xs[p], xb = g_xs[p + 1];
            f32 ax, ay, bx, by;
            if (xb - xa < 0.02f) continue;
            /* inverse rotate */
            ax = xa * angle_c - y * angle_s;
            ay = xa * angle_s + y * angle_c;
            bx = xb * angle_c - y * angle_s;
            by = xb * angle_s + y * angle_c;
            if (g_ninf < MAX_INF) {
                g_inf[g_ninf * 4] = ax;
                g_inf[g_ninf * 4 + 1] = ay;
                g_inf[g_ninf * 4 + 2] = bx;
                g_inf[g_ninf * 4 + 3] = by;
                g_ninf++;
            }
        }
    }
    (void)inv;
}

/* ---------- exports ---------- */
__attribute__((export_name("mesh_ptr")))
u32 mesh_ptr(void) { return (u32)(unsigned long)g_verts; }
__attribute__((export_name("mesh_cap")))
i32 mesh_cap(void) { return MAX_TRI; }
__attribute__((export_name("gcode_ptr")))
u32 gcode_ptr(void) { return (u32)(unsigned long)g_gcode; }
__attribute__((export_name("gcode_len")))
i32 gcode_len(void) { return g_len; }
__attribute__((export_name("layer_count")))
i32 layer_count(void) { return g_layers; }

__attribute__((export_name("set_param")))
void set_param(i32 idx, f32 v) {
    switch (idx) {
        case 0: p_layer_h = v; break;
        case 1: p_nozzle = v; break;
        case 2: p_filament_d = v; break;
        case 3: p_walls = (i32)(v + 0.5f); break;
        case 4: p_infill = v; break;
        case 5: p_speed_print = v; break;
        case 6: p_speed_travel = v; break;
        case 7: p_temp_nozzle = v; break;
        case 8: p_temp_bed = v; break;
        case 9: p_skin = (i32)(v + 0.5f); break;
        case 10: p_retract = v; break;
        case 11: g_mult = v; break;
        default: break;
    }
}
__attribute__((export_name("version")))
i32 version(void) { return 1; }

/* ---------- main slice entry ---------- */
__attribute__((export_name("slice")))
i32 slice(i32 ntris) {
    i32 t, k, li, i;
    i32 nlayers;
    f32 height;
    if (ntris <= 0) { g_layers = 0; g_len = 0; return -1; }
    if (ntris > MAX_TRI) { g_layers = 0; g_len = 0; return -2; }
    if (p_layer_h < 0.02f) p_layer_h = 0.02f;
    if (p_nozzle < 0.05f) p_nozzle = 0.05f;
    if (p_filament_d < 0.5f) p_filament_d = 0.5f;
    if (p_walls < 0) p_walls = 0;
    if (p_walls > 32) p_walls = 32;
    if (p_skin < 0) p_skin = 0;
    if (p_skin > 100) p_skin = 100;
    if (p_infill < 0.0f) p_infill = 0.0f;
    if (p_infill > 1.0f) p_infill = 1.0f;
    if (p_speed_print < 1.0f) p_speed_print = 1.0f;
    if (p_speed_travel < 1.0f) p_speed_travel = 1.0f;
    if (g_mult <= 0.0f) g_mult = 1.0f;

    /* bounds */
    g_minz = 1e30f;
    g_maxz = -1e30f;
    for (t = 0; t < ntris; t++) {
        for (i = 0; i < 3; i++) {
            f32 z = g_verts[t * 9 + i * 3 + 2];
            if (z < g_minz) g_minz = z;
            if (z > g_maxz) g_maxz = z;
        }
    }
    if (g_maxz - g_minz < 1e-4f) { g_layers = 0; g_len = 0; return -3; }
    height = g_maxz - g_minz;
    nlayers = (i32)(height / p_layer_h);
    if ((f32)nlayers * p_layer_h < height - 1e-4f) nlayers++;
    if (nlayers < 1) nlayers = 1;
    if (nlayers > 200000) nlayers = 200000;

    g_layer_h = p_layer_h;
    g_wall_w = p_nozzle;
    {
        f32 fr = p_filament_d * 0.5f;
        f32 area = 3.14159265f * fr * fr;
        g_efactor = 1.0f / area;
    }
    if (g_mult <= 0.0f) g_mult = 1.0f;

    /* header */
    g_len = 0;
    g_layers = nlayers;
    puts_("; generated by WebCAD 3D WASM slicer\n");
    puts_("; layer_height="); put_fixed(p_layer_h, 2);
    puts_(" nozzle="); put_fixed(p_nozzle, 2);
    puts_(" walls="); put_uint((u32)p_walls);
    puts_(" infill="); put_fixed(p_infill * 100.0f, 0);
    puts_("%\n");
    puts_("G21 ; millimeters\nG90 ; absolute positioning\nM82 ; absolute extrusion\n");
    puts_("M107 ; fan off\n");
    if (p_temp_bed > 0.5f) {
        puts_("M140 S"); put_fixed(p_temp_bed, 0); puts_("\n");
    }
    if (p_temp_nozzle > 0.5f) {
        puts_("M104 S"); put_fixed(p_temp_nozzle, 0); puts_(" T0\n");
    }
    puts_("G28 ; home all\n");
    if (p_temp_bed > 0.5f) {
        puts_("M190 S"); put_fixed(p_temp_bed, 0); puts_("\n");
    }
    if (p_temp_nozzle > 0.5f) {
        puts_("M109 S"); put_fixed(p_temp_nozzle, 0); puts_(" T0\n");
    }
    puts_("G92 E0\n");
    puts_("G1 Z5 F600\n");
    g_cur_x = 0; g_cur_y = 0; g_cur_z = 5.0f; g_cur_e = 0; g_retracted = 0;

    for (k = 0; k < nlayers; k++) {
        f32 zsample = g_minz + ((f32)k + 0.5f) * p_layer_h;
        f32 zprint = g_minz + (f32)(k + 1) * p_layer_h;
        i32 ns = 0;
        i32 skin = (k < p_skin) || (k >= nlayers - p_skin);
        f32 spacing;
        f32 c45 = 0.70710678f;

        /* 1. intersect triangles with plane z = zsample */
        for (t = 0; t < ntris && ns < MAX_SEG; t++) {
            f32 *v = &g_verts[t * 9];
            i32 mask = 0;
            i32 e;
            f32 ix0 = 0, iy0 = 0, ix1 = 0, iy1 = 0;
            i32 cross = 0;
            if (v[2] <= zsample) mask |= 1;
            if (v[5] <= zsample) mask |= 2;
            if (v[8] <= zsample) mask |= 4;
            if (mask == 0 || mask == 7) continue;
            for (e = 0; e < 3; e++) {
                i32 a = e, b = (e + 1) % 3;
                f32 az = v[a * 3 + 2], bz = v[b * 3 + 2];
                if ((az <= zsample) != (bz <= zsample)) {
                    f32 dz = bz - az;
                    f32 tt = (zsample - az) / dz;
                    f32 x = v[a * 3] + tt * (v[b * 3] - v[a * 3]);
                    f32 y = v[a * 3 + 1] + tt * (v[b * 3 + 1] - v[a * 3 + 1]);
                    if (cross == 0) { ix0 = x; iy0 = y; cross = 1; }
                    else if (cross == 1) { ix1 = x; iy1 = y; cross = 2; }
                }
            }
            if (cross == 2) {
                f32 dx = ix1 - ix0, dy = iy1 - iy0;
                if (dx * dx + dy * dy > 1e-12f) {
                    g_seg[ns * 4] = ix0;
                    g_seg[ns * 4 + 1] = iy0;
                    g_seg[ns * 4 + 2] = ix1;
                    g_seg[ns * 4 + 3] = iy1;
                    ns++;
                }
            }
        }

        build_loops(ns);

        puts_(";LAYER_CHANGE\n;Z:"); put_fixed(zprint, 3);
        puts_("\n;LAYER:"); put_uint((u32)k); put('\n');
        if (k == 0) {
            /* prime line before first layer */
            puts_(";TYPE:SKIRT\n");
            g_cur_z = zprint;
            puts_("G0 Z"); put_fixed(zprint, 3); puts_(" F600\n");
            puts_("G0 X5 Y5 F");
            put_uint((u32)(p_speed_travel * 60.0f + 0.5f)); puts_("\n");
            g_cur_x = 5; g_cur_y = 5;
            g_cur_e += 12.0f * p_nozzle * p_layer_h * g_efactor;
            emit_g1_xy_e(25.0f, 5.0f, g_cur_e, 10.0f);
            g_cur_x = 25; g_cur_y = 5;
            retract_now();
        } else {
            set_z(zprint);
        }

        if (g_nloops > 0) {
            /* 2. perimeters */
            for (i = 0; i < p_walls; i++) {
                f32 d = ((f32)i + 0.5f) * p_nozzle;
                offset_loops(d);
                if (g_onloops <= 0) break;
                puts_(i == 0 ? ";TYPE:WALL-OUTER\n" : ";TYPE:WALL-INNER\n");
                for (li = 0; li < g_onloops; li++) {
                    emit_loop(g_ostart[li], (i32)g_olen[li], p_nozzle);
                }
            }
            /* 3. infill / skin region */
            offset_loops((f32)p_walls * p_nozzle);
            if (g_onloops <= 0 && p_walls > 0) {
                /* too thin for walls: try filling up to 60% of wall inset */
                offset_loops((f32)p_walls * p_nozzle * 0.6f);
            }
            if (g_onloops > 0) {
                if (skin) {
                    if (p_infill > 0.0f || p_skin > 0) {
                        puts_(";TYPE:SKIN\n");
                        spacing = p_nozzle * 0.98f;
                        if (k % 2 == 0) generate_infill(spacing, c45, c45);
                        else generate_infill(spacing, c45, -c45);
                    }
                } else if (p_infill > 0.0f) {
                    puts_(";TYPE:INFILL\n");
                    spacing = p_nozzle / p_infill;
                    if (k % 2 == 0) generate_infill(spacing, c45, c45);
                    else generate_infill(spacing, c45, -c45);
                } else {
                    g_ninf = 0;
                }
                for (i = 0; i < g_ninf; i++) {
                    f32 x1 = g_inf[i * 4], y1 = g_inf[i * 4 + 1];
                    f32 x2 = g_inf[i * 4 + 2], y2 = g_inf[i * 4 + 3];
                    travel_to(x1, y1);
                    extrude_to(x2, y2, p_nozzle);
                }
            }
        }
    }

    /* footer */
    retract_now();
    puts_(";TYPE:END\n");
    puts_("M104 S0 T0 ; nozzle off\n");
    if (p_temp_bed > 0.5f) puts_("M140 S0 ; bed off\n");
    puts_("M107 ; fan off\n");
    puts_("G91 ; relative\nG1 Z10 F600 ; lift\nG90 ; absolute\n");
    puts_("G28 X0 Y0 ; home XY\n");
    puts_("M84 ; steppers off\n");
    puts_(";END\n");
    g_gcode[g_len] = 0;
    if (g_len >= MAX_GCODE - 1) return -4;
    return g_len;
}
