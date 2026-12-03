"use strict";
// =====================================================================================================
// 3D preview: reads Cobblemon's Bedrock models, poses, and animations from the jar and draws them with
// plain WebGL. Follows Blockbench's conventions for Bedrock geometry (x mirrored, Euler order ZYX).
// =====================================================================================================
const View3D = (() => {
  const canvas = document.getElementById("c3d");
  const gl = canvas.getContext("webgl", { antialias: true, premultipliedAlpha: false });
  const panel = canvas.closest(".view3d");
  const info = t => document.getElementById("modelInfo").textContent = t;
  const empty = on => panel.classList.toggle("empty", on);

  // ---------------------------------------------------------------- small matrix kit (column-major)
  const M4 = {
    id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
      }
      return o;
    },
    t(x, y, z) { const m = M4.id(); m[12] = x; m[13] = y; m[14] = z; return m; },
    s(x, y, z) { const m = M4.id(); m[0] = x; m[5] = y; m[10] = z; return m; },
    rx(a) { const c = Math.cos(a), s = Math.sin(a), m = M4.id(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
    ry(a) { const c = Math.cos(a), s = Math.sin(a), m = M4.id(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    rz(a) { const c = Math.cos(a), s = Math.sin(a), m = M4.id(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
    /** degrees, Euler order ZYX (Blockbench) */
    rot(d) { const k = Math.PI / 180; return M4.mul(M4.rz(d[2] * k), M4.mul(M4.ry(d[1] * k), M4.rx(d[0] * k))); },
    persp(fov, asp, n, f) {
      const t = 1 / Math.tan(fov / 2), m = new Float32Array(16);
      m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m;
    },
    look(e, c, u) {
      const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]), x = norm(cross(u, z)), y = cross(z, x);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
        -dot(x, e), -dot(y, e), -dot(z, e), 1]);
    },
    pt(m, p) { return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]]; },
    dir(m, p) { return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]]; },
  };
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { const l = Math.hypot(...a) || 1; return a.map(v => v / l); }
  const around = (p, m) => M4.mul(M4.t(p[0], p[1], p[2]), M4.mul(m, M4.t(-p[0], -p[1], -p[2])));

  // ---------------------------------------------------------------- Molang (the maths inside animations)
  const D = Math.PI / 180;
  const MATH = {
    sin: x => Math.sin(x * D), cos: x => Math.cos(x * D), tan: x => Math.tan(x * D),
    asin: x => Math.asin(x) / D, acos: x => Math.acos(x) / D, atan: x => Math.atan(x) / D, atan2: (y, x) => Math.atan2(y, x) / D,
    abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log,
    pow: Math.pow, min: Math.min, max: Math.max, mod: (a, b) => a % b, clamp: (v, a, b) => Math.min(Math.max(v, a), b),
    lerp: (a, b, t) => a + (b - a) * t, lerprotate: (a, b, t) => a + (((b - a) % 360 + 540) % 360 - 180) * t,
    hermite_blend: t => 3 * t * t - 2 * t * t * t, sign: Math.sign, pi: Math.PI,
    random: (a = 0, b = 1) => (a + b) / 2, random_integer: (a = 0, b = 1) => Math.round((a + b) / 2), die_roll: () => 0, die_roll_integer: () => 0,
  };
  const molangCache = new Map();
  function molang(src) {
    if (typeof src === "number") return () => src;
    if (molangCache.has(src)) return molangCache.get(src);
    let fn = () => 0;
    try {
      let s = String(src).trim().toLowerCase();
      if (s.includes(";")) s = (s.split(";").map(x => x.trim()).filter(Boolean).find(x => x.startsWith("return ")) || "0").replace(/^return /, "");
      const js = s.replace(/'[^']*'/g, "0").replace(/[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*/g, id => {
        if (id === "math.pi") return "Math.PI";
        if (id.startsWith("math.")) return MATH[id.slice(5)] ? "M." + id.slice(5) : "0";
        if (/^(q|query)\.(anim_time|life_time)$/.test(id)) return "t";
        if (id === "true") return "1";
        if (id === "false") return "0";
        return "0";
      });
      if (/[^0-9t.+\-*/%()<>=!&|?:,\sMa-zA-Z_]/.test(js)) throw 0;
      const f = new Function("t", "M", "Math", `return +(${js});`);
      fn = t => { const v = f(t, MATH, Math); return Number.isFinite(v) ? v : 0; };
      fn(0);
    } catch { fn = () => 0; }
    molangCache.set(src, fn);
    return fn;
  }
  const vec = (v, t, uniform) => {
    if (Array.isArray(v)) return v.map(x => molang(x)(t));
    const n = molang(v)(t); return uniform ? [n, n, n] : [n, n, n];
  };

  /** Value of an animation channel at time t (seconds). */
  function channel(ch, t) {
    if (ch === undefined) return null;
    if (Array.isArray(ch) || typeof ch !== "object") return vec(ch, t, true);
    const keys = Object.keys(ch).map(k => [parseFloat(k), ch[k]]).filter(k => !isNaN(k[0])).sort((a, b) => a[0] - b[0]);
    if (!keys.length) return null;
    const pre = k => Array.isArray(k) || typeof k !== "object" ? k : (k.pre ?? k.post), post = k => Array.isArray(k) || typeof k !== "object" ? k : (k.post ?? k.pre);
    if (t <= keys[0][0]) return vec(pre(keys[0][1]), t, true);
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, k0] = keys[i], [t1, k1] = keys[i + 1];
      if (t > t1) continue;
      const f = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
      const a = vec(post(k0), t, true), b = vec(pre(k1), t, true);
      const smooth = (k0 && k0.lerp_mode === "catmullrom") || (k1 && k1.lerp_mode === "catmullrom");
      if (smooth) {
        const p0 = i > 0 ? vec(post(keys[i - 1][1]), t, true) : a, p3 = i + 2 < keys.length ? vec(pre(keys[i + 2][1]), t, true) : b;
        return a.map((_, d) => { const f2 = f * f, f3 = f2 * f; return 0.5 * ((2 * a[d]) + (-p0[d] + b[d]) * f + (2 * p0[d] - 5 * a[d] + 4 * b[d] - p3[d]) * f2 + (-p0[d] + 3 * a[d] - 3 * b[d] + p3[d]) * f3); });
      }
      return a.map((v, d) => v + (b[d] - v) * f);
    }
    return vec(post(keys[keys.length - 1][1]), t, true);
  }

  // ---------------------------------------------------------------- finding things in the jar
  let zip = null, idx = null;
  const base = p => p.split("/").pop().toLowerCase();
  const rootOf = p => p.slice(0, p.indexOf("assets/"));

  async function index() {
    if (idx) return idx;
    idx = { textures: new Map(), models: new Map(), posers: new Map(), anims: new Map() };
    const add = (map, key, p) => { if (!map.has(key)) map.set(key, []); map.get(key).push(p); };
    const resolvers = [];
    for (const p of zip.names) {
      if (!p.endsWith(".json")) continue;
      if (p.includes("/bedrock/pokemon/models/")) add(idx.models, base(p).replace(/\.geo\.json$/, "").replace(/\.json$/, ""), p);
      else if (p.includes("/bedrock/pokemon/posers/")) add(idx.posers, base(p).replace(/\.json$/, ""), p);
      else if (p.includes("/bedrock/pokemon/animations/")) add(idx.anims, base(p).replace(/\.animation\.json$/, "").replace(/\.json$/, ""), p);
      else if (p.includes("/bedrock/pokemon/resolvers/")) resolvers.push(p);
    }
    info("Reading Cobblemon's model list…");
    await Promise.all(resolvers.map(async p => {
      try {
        const d = JSON.parse(await (await zip.read(p)).text());
        const vars = d.variations || [];
        const first = vars.find(v => !v.aspects || !v.aspects.length) || vars[0] || {};
        for (const v of vars) {
          const model = v.model || first.model, poser = v.poser || first.poser;
          if (!model) continue;
          const layers = (v.layers || first.layers || []).filter(l => typeof l.texture === "string");
          const entry = { species: d.species, model, poser, layers, aspects: v.aspects || [], root: rootOf(p), texture: typeof v.texture === "string" ? v.texture : first.texture };
          if (typeof v.texture === "string") add(idx.textures, v.texture, entry);
          for (const l of v.layers || []) if (typeof l.texture === "string") add(idx.textures, l.texture, { ...entry, layer: true });
        }
      } catch { }
    }));
    return idx;
  }
  const pickPath = (list, root) => list && (list.find(p => p.startsWith(root)) || list.find(p => p.startsWith("assets/")) || list[0]);
  const keyOf = p => { const a = p.slice(p.indexOf("assets/") + 7); const i = a.indexOf("/"); return a.slice(0, i) + ":" + a.slice(i + 1); };
  const pathOf = (key, root) => { const [ns, rest] = key.split(":"); return `${root}assets/${ns}/${rest}`; };
  async function json(p) { return JSON.parse(await (await zip.read(p)).text()); }
  async function image(p) {
    const b = await zip.read(p); if (!b) return null;
    const bmp = await createImageBitmap(b); const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d");
    x.drawImage(bmp, 0, 0); return x.getImageData(0, 0, bmp.width, bmp.height);
  }

  // ---------------------------------------------------------------- species data (types, egg groups, generation)
  let speciesData = null;
  const GEN_ENDS = [151, 251, 386, 493, 649, 721, 809, 905, 1025];
  async function speciesIndex() {
    if (speciesData) return speciesData;
    const data = new Map();
    const files = zip.names.filter(n => /^data\/[^/]+\/species\/.+\.json$/.test(n));
    await Promise.all(files.map(async p => {
      try {
        const d = await json(p), ns = p.split("/")[1], name = p.split("/").pop().replace(/\.json$/, "");
        const gm = /generation(\d+)/.exec(p), dex = d.nationalPokedexNumber;
        const gen = gm ? +gm[1] : (dex ? GEN_ENDS.findIndex(e => dex <= e) + 1 || null : null);
        data.set(`${ns}:${name}`, { types: [d.primaryType, d.secondaryType].filter(Boolean), egg: d.eggGroups || [], gen, forms: d.forms || [] });
      } catch { }
    }));
    // add-ons can change a species with species_additions
    for (const p of zip.names.filter(n => /^data\/[^/]+\/species_additions\/.+\.json$/.test(n))) {
      try {
        const d = await json(p), e = d.target && data.get(d.target); if (!e) continue;
        if (d.primaryType) e.types = [d.primaryType, d.secondaryType].filter(Boolean);
        if (d.eggGroups) e.egg = d.eggGroups;
        if (Array.isArray(d.forms)) for (const f of d.forms) { const old = e.forms.find(x => x.name === f.name); if (old) Object.assign(old, f); else e.forms.push(f); }
      } catch { }
    }
    speciesData = data;
    return data;
  }

  // ---------------------------------------------------------------- geometry
  const FACES = {
    north: { n: [0, 0, -1], c: (a, b) => [[b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], a[2]], [b[0], a[1], a[2]]] },
    south: { n: [0, 0, 1], c: (a, b) => [[a[0], b[1], b[2]], [b[0], b[1], b[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]]] },
    east: { n: [1, 0, 0], c: (a, b) => [[b[0], b[1], b[2]], [b[0], b[1], a[2]], [b[0], a[1], a[2]], [b[0], a[1], b[2]]] },
    west: { n: [-1, 0, 0], c: (a, b) => [[a[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[1], b[2]], [a[0], a[1], a[2]]] },
    up: { n: [0, 1, 0], c: (a, b) => [[a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]] },
    down: { n: [0, -1, 0], c: (a, b) => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]]] },
  };

  /** UV rectangles [u0, v0, u1, v1] for each face of a cube. */
  function faceUVs(cube, mirror) {
    const [w, h, d] = cube.size, uv = cube.uv;
    if (Array.isArray(uv) || uv === undefined) {
      const [u, v] = uv || [0, 0];
      const r = {
        east: [u, v + d, u + d, v + d + h], north: [u + d, v + d, u + d + w, v + d + h],
        west: [u + d + w, v + d, u + 2 * d + w, v + d + h], south: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
        up: [u + d, v, u + d + w, v + d], down: [u + d + w, v + d, u + d + 2 * w, v],
      };
      if (mirror) { [r.east, r.west] = [r.west, r.east]; for (const k in r) r[k] = [r[k][2], r[k][1], r[k][0], r[k][3]]; }
      return r;
    }
    const r = {};
    for (const k in FACES) {
      const f = uv[k]; if (!f || !f.uv) continue;
      const s = f.uv_size || [0, 0];
      r[k] = [f.uv[0], f.uv[1], f.uv[0] + s[0], f.uv[1] + s[1]];
    }
    return r;
  }

  /** Model ready for posing: bones in Blockbench space, parents before children. */
  function buildModel(geo) {
    const g = (geo["minecraft:geometry"] || [])[0] || geo;
    const desc = g.description || {};
    const tw = desc.texture_width || geo.texturewidth || 64, th = desc.texture_height || geo.textureheight || 64;
    const byName = new Map(), bones = [];
    for (const b of g.bones || []) {
      const bone = {
        name: b.name, parent: b.parent || null,
        pivot: [-(b.pivot?.[0] || 0), b.pivot?.[1] || 0, b.pivot?.[2] || 0],
        rot: [-(b.rotation?.[0] || 0), -(b.rotation?.[1] || 0), b.rotation?.[2] || 0],
        cubes: [],
      };
      for (const c of b.cubes || []) {
        const inf = c.inflate || 0, o = c.origin || [0, 0, 0], s = c.size || [0, 0, 0];
        const from = [-(o[0] + s[0]) - inf, o[1] - inf, o[2] - inf], to = [-o[0] + inf, o[1] + s[1] + inf, o[2] + s[2] + inf];
        const cube = { from, to, uvs: faceUVs({ size: s, uv: c.uv }, c.mirror ?? b.mirror) };
        if (c.rotation) cube.m = around([-(c.pivot?.[0] || 0), c.pivot?.[1] || 0, c.pivot?.[2] || 0], M4.rot([-c.rotation[0], -c.rotation[1], c.rotation[2]]));
        bone.cubes.push(cube);
      }
      byName.set(b.name, bone); bones.push(bone);
    }
    const ordered = [], seen = new Set();
    const visit = b => { if (seen.has(b)) return; seen.add(b); const p = byName.get(b.parent); if (p) visit(p); ordered.push(b); };
    bones.forEach(visit);
    return { bones: ordered, byName, tw, th };
  }

  /** Bone matrices for a pose: anims = [{bones, length}], t in seconds. */
  function pose(model, anims, t) {
    const mats = new Map();
    for (const b of model.bones) {
      const rot = [...b.rot], pos = [0, 0, 0], scl = [1, 1, 1];
      for (const a of anims) {
        const ch = a.bones[b.name] || a.bones[b.name.toLowerCase()]; if (!ch) continue;
        const at = a.length > 0 ? (a.loop === false || a.loop === "hold_on_last_frame" ? t % (a.length + 0.6) : t % a.length) : t;
        const r = channel(ch.rotation, at), p = channel(ch.position, at), s = channel(ch.scale, at);
        if (r) { rot[0] -= r[0]; rot[1] -= r[1]; rot[2] += r[2]; }
        if (p) { pos[0] -= p[0]; pos[1] += p[1]; pos[2] += p[2]; }
        if (s) { scl[0] *= s[0]; scl[1] *= s[1]; scl[2] *= s[2]; }
      }
      let m = around(b.pivot, M4.mul(M4.rot(rot), M4.s(...scl)));
      m = M4.mul(M4.t(...pos), m);
      const parent = mats.get(b.parent);
      mats.set(b.name, parent ? M4.mul(parent, m) : m);
    }
    return mats;
  }

  /** Triangles for the posed model: positions, uvs, normals. */
  function mesh(model, mats) {
    const P = [], U = [], N = [];
    for (const b of model.bones) {
      const bm = mats.get(b.name);
      for (const c of b.cubes) {
        const m = c.m ? M4.mul(bm, c.m) : bm;
        for (const k in c.uvs) {
          const f = FACES[k], [u0, v0, u1, v1] = c.uvs[k];
          const q = f.c(c.from, c.to).map(p => M4.pt(m, p)), n = norm(M4.dir(m, f.n));
          const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [u / model.tw, v / model.th]);
          for (const i of [0, 1, 2, 0, 2, 3]) { P.push(...q[i]); U.push(...uv[i]); N.push(...n); }
        }
      }
    }
    return { P: new Float32Array(P), U: new Float32Array(U), N: new Float32Array(N), count: P.length / 3 };
  }

  // ---------------------------------------------------------------- which texture pixel sits where on the model
  const CAT_RULES = [[/(^|_)ears?($|_|\d)/, "ears"], [/head|skull|face|jaw|mouth|eye|nose|snout|beak|muzzle|hair|horn|crest|brow|cheek|teeth|tongue|mane/, "head"],
    [/neck/, "neck"], [/wing|feather/, "wings"], [/tail/, "tail"], [/arm|hand|shoulder|elbow|finger|claw|wrist/, "arms"],
    [/leg|foot|feet|thigh|knee|toe|paw|shin|ankle|hoof/, "legs"], [/(^|_)fins?($|_|\d)|flipper/, "fins"],
    [/body|torso|chest|belly|hip|pelvis|waist|spine|trunk|abdomen|back|stomach|root/, "body"]];
  const CATS = ["head", "ears", "neck", "body", "arms", "legs", "tail", "wings", "fins"];
  const mapCache = new Map();
  /**
   * For a model and a texture size: each pixel's body part (category bits and bone names), height on the model
   * (0 at the feet, 1 at the top), and height in model pixels (for stripes). Uses the rest pose.
   */
  function whereMap(model, w, h) {
    const key = w + "x" + h;
    model.maps = model.maps || new Map();
    if (model.maps.has(key)) return model.maps.get(key);
    const n = w * h, mapped = new Uint8Array(n), cats = new Uint16Array(n), ysum = new Float32Array(n), ycnt = new Uint16Array(n), bones = Array.from({ length: n }, () => []);
    const names = model.bones.map(b => b.name.toLowerCase());
    const cat = new Map();
    for (const b of model.bones) {
      const nm = b.name.toLowerCase(), hit = CAT_RULES.find(([re]) => re.test(nm));
      cat.set(b.name, hit ? hit[1] : (b.parent && cat.get(b.parent)) || "body");
    }
    const mats = pose(model, [], 0), sx = w / model.tw, sy = h / model.th;
    let lo = Infinity, hi = -Infinity, present = 0;
    model.bones.forEach((b, bi) => {
      const bm = mats.get(b.name), cbit = 1 << CATS.indexOf(cat.get(b.name));
      for (const c of b.cubes) {
        const m = c.m ? M4.mul(bm, c.m) : bm;
        for (const k in c.uvs) {
          const [u0, v0, u1, v1] = c.uvs[k];
          if (Math.abs(u1 - u0) < 1e-6 || Math.abs(v1 - v0) < 1e-6) continue;
          const q = FACES[k].c(c.from, c.to).map(p => M4.pt(m, p));
          const x0 = Math.max(0, Math.floor(Math.min(u0, u1) * sx)), x1 = Math.min(w, Math.ceil(Math.max(u0, u1) * sx));
          const y0 = Math.max(0, Math.floor(Math.min(v0, v1) * sy)), y1 = Math.min(h, Math.ceil(Math.max(v0, v1) * sy));
          for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
            const s = ((px + 0.5) / sx - u0) / (u1 - u0), t = ((py + 0.5) / sy - v0) / (v1 - v0);
            if (s < 0 || s > 1 || t < 0 || t > 1) continue;
            const yTop = q[0][1] + (q[1][1] - q[0][1]) * s, yBot = q[3][1] + (q[2][1] - q[3][1]) * s, y = yTop + (yBot - yTop) * t;
            const i = py * w + px;
            mapped[i] = 1; cats[i] |= cbit; ysum[i] += y; ycnt[i]++; present |= cbit;
            if (!bones[i].includes(bi)) bones[i].push(bi);
            lo = Math.min(lo, y); hi = Math.max(hi, y);
          }
        }
      }
    });
    const yy = new Float32Array(n), hh = new Float32Array(n), span = Math.max(hi - lo, 1e-3);
    for (let i = 0; i < n; i++) if (ycnt[i]) { yy[i] = ysum[i] / ycnt[i] - lo; hh[i] = yy[i] / span; }
    const out = { mapped, cats, bones, names, y: yy, h: hh, present };
    model.maps.set(key, out);
    return out;
  }

  // ---------------------------------------------------------------- WebGL
  const VS = `attribute vec3 p; attribute vec2 uv; attribute vec3 n; uniform mat4 vp; varying vec2 vUv; varying vec3 vN;
    void main(){ vUv = uv; vN = n; gl_Position = vp * vec4(p, 1.0); }`;
  const FS = `precision mediump float; uniform sampler2D tex; uniform float lit; varying vec2 vUv; varying vec3 vN;
    void main(){ vec4 c = texture2D(tex, vUv); if (c.a < 0.1) discard;
      vec3 L1 = normalize(vec3(0.35, 1.0, -0.6)), L2 = normalize(vec3(-0.5, 0.2, 0.8));
      float s = 0.45 + 0.42 * abs(dot(normalize(vN), L1)) + 0.18 * max(dot(normalize(vN), L2), 0.0);
      gl_FragColor = vec4(c.rgb * mix(1.0, min(s, 1.05), lit), c.a); }`;
  let prog, buf = {}, texMain, texOrig, layerTex = [];
  if (gl) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    for (const k of ["p", "uv", "n"]) buf[k] = gl.createBuffer();
    texMain = gl.createTexture(); texOrig = gl.createTexture();
  }
  function upload(tex, data, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
  }

  // ---------------------------------------------------------------- state and drawing
  const cam = { yaw: -0.55, pitch: 0.22, dist: 60, target: [0, 10, 0], home: null };
  let direct = null, origFor = null, model = null, poses = {}, anims = [], playing = true, t0 = performance.now(), paused = 0, showOrig = false, token = 0, haveTex = false;

  function draw() {
    requestAnimationFrame(draw);
    drawPins();
    if (!gl || !model || !haveTex) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const t = playing ? (performance.now() - t0) / 1000 : paused;
    const mats = pose(model, anims, t), m = mesh(model, mats);
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog);
    for (const [k, arr, size] of [["p", m.P, 3], ["uv", m.U, 2], ["n", m.N, 3]]) {
      const loc = gl.getAttribLocation(prog, k); gl.bindBuffer(gl.ARRAY_BUFFER, buf[k]); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    const cp = Math.cos(cam.pitch), eye = [cam.target[0] + Math.sin(cam.yaw) * cp * cam.dist, cam.target[1] + Math.sin(cam.pitch) * cam.dist, cam.target[2] - Math.cos(cam.yaw) * cp * cam.dist];
    const vp = M4.mul(M4.persp(32 * D, w / h, Math.max(0.5, cam.dist / 200), cam.dist * 20), M4.look(eye, cam.target, [0, 1, 0]));
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "vp"), false, vp);
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(gl.getUniformLocation(prog, "tex"), 0);
    gl.bindTexture(gl.TEXTURE_2D, showOrig ? texOrig : texMain);
    gl.uniform1f(gl.getUniformLocation(prog, "lit"), 1);
    gl.drawArrays(gl.TRIANGLES, 0, m.count);
    // the extra layers on top (glowing ones unlit)
    gl.depthFunc(gl.LEQUAL);
    for (const l of layerTex) { gl.uniform1f(gl.getUniformLocation(prog, "lit"), l.lit ? 1 : 0); gl.bindTexture(gl.TEXTURE_2D, showOrig ? l.orig : l.tx); gl.drawArrays(gl.TRIANGLES, 0, m.count); }
    gl.depthFunc(gl.LESS);
  }
  requestAnimationFrame(draw);

  /** Points the camera at the model as it looks at the start of its pose (hidden parts don't count). */
  function frame() {
    if (!model) return;
    cam.home = homeFor(model, anims);
    resetCam();
  }
  /** Where a camera should look to frame a model at the start of its pose (hidden parts don't count). */
  function homeFor(model, anims) {
    const m = mesh(model, pose(model, anims, 0)); let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < m.count; i += 6) {
      const a = [m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]], c = [m.P[i * 3 + 6], m.P[i * 3 + 7], m.P[i * 3 + 8]];
      if (Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]) < 0.01) continue;      // a part scaled away to nothing
      for (let j = i; j < i + 6; j++) for (let d = 0; d < 3; d++) { const v = m.P[j * 3 + d]; lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v); }
    }
    if (lo[0] > hi[0]) { lo = [-8, 0, -8]; hi = [8, 16, 8]; }
    const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    return { target: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], dist: size * 2.1 + 4 };
  }
  function resetCam() { if (!cam.home) return; cam.target = [...cam.home.target]; cam.dist = cam.home.dist; cam.yaw = -0.55; cam.pitch = 0.22; }

  // ---------------------------------------------------------------- choosing a pose
  const poseSel = document.getElementById("pose");
  /** The poses a model has (from its poser, or idle-looking animations), and which one to start on. */
  async function posesFor(entry, root, modelName) {
    const out = {};
    const files = new Map();     // animation file name -> parsed animations
    const getFile = async name => {
      if (files.has(name)) return files.get(name);
      const p = pickPath(idx.anims.get(name.toLowerCase()), root);
      let d = {}; try { d = p ? (await json(p)).animations || {} : {}; } catch { }
      files.set(name, d); return d;
    };
    const poserName = entry && entry.poser ? entry.poser.split(":").pop() : null;
    const poserPath = poserName && pickPath(idx.posers.get(poserName), root);
    if (poserPath) {
      try {
        const d = await json(poserPath);
        for (const [name, ps] of Object.entries(d.poses || {})) {
          const list = [];
          for (const a of ps.animations || []) {
            const m = /bedrock\(\s*'([^']+)'\s*,\s*'([^']+)'/.exec(String(a)); if (!m) continue;
            const file = await getFile(m[1]), an = file[`animation.${m[1]}.${m[2]}`];
            if (an) list.push({ bones: an.bones || {}, length: an.animation_length || 0, loop: an.loop });
          }
          out[name] = { list, stand: (ps.poseTypes || []).some(x => x === "STAND" || x === "NONE") && !ps.isBattle };
        }
      } catch { }
    }
    if (!Object.keys(out).length) {
      // no poser: offer the idle-looking animations from a file named like the model
      const guess = modelName.replace(/_(male|female)$/, "");
      const file = await getFile(guess);
      for (const [k, an] of Object.entries(file)) if (/idle|walk|sleep/.test(k)) out[k.split(".").pop()] = { list: [{ bones: an.bones || {}, length: an.animation_length || 0, loop: an.loop }], stand: /ground_idle$/.test(k) };
    }
    const names = Object.keys(out);
    const first = names.find(n => n === "standing") || names.find(n => out[n].stand) || names[0];
    return { poses: out, first };
  }
  async function loadPoses(entry, root, modelName) {
    poseSel.innerHTML = "";
    const r = await posesFor(entry, root, modelName);
    poses = r.poses;
    for (const n of Object.keys(poses)) poseSel.append(new Option(n, n));
    poseSel.append(new Option("still (no animation)", ""));
    poseSel.value = r.first || "";
    anims = r.first ? poses[r.first].list : [];
    t0 = performance.now();
  }
  poseSel.onchange = () => { anims = poseSel.value ? poses[poseSel.value].list : []; t0 = performance.now(); };

  // ---------------------------------------------------------------- controls
  const ptrs = new Map(); let pinch = 0;
  canvas.addEventListener("pointerdown", e => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); });
  canvas.addEventListener("pointermove", e => {
    if (!ptrs.has(e.pointerId)) return;
    const [x0, y0] = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 1) {
      cam.yaw -= (e.clientX - x0) * 0.01; cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + (e.clientY - y0) * 0.01));
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) cam.dist = Math.max(4, Math.min(600, cam.dist * pinch / d));
      pinch = d;
    }
  });
  const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = 0; };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", e => { e.preventDefault(); cam.dist = Math.max(4, Math.min(600, cam.dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });
  canvas.addEventListener("dblclick", resetCam);
  document.getElementById("resetCam").onclick = resetCam;
  const playBtn = document.getElementById("play");
  playBtn.onclick = () => {
    if (playing) { paused = (performance.now() - t0) / 1000; playing = false; playBtn.textContent = "Play"; }
    else { t0 = performance.now() - paused * 1000; playing = true; playBtn.textContent = "Pause"; }
  };
  const hold = document.getElementById("holdOrig");
  hold.addEventListener("pointerdown", e => { e.preventDefault(); showOrig = true; });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) hold.addEventListener(ev, () => showOrig = false);
  hold.addEventListener("contextmenu", e => e.preventDefault());

  function toOrig() {
    const t = state.tex, o = new Uint8ClampedArray(t.n * 4);
    for (let i = 0; i < t.n; i++) { o[i * 4] = t.r[i] * 255; o[i * 4 + 1] = t.g[i] * 255; o[i * 4 + 2] = t.b[i] * 255; o[i * 4 + 3] = t.a[i]; }
    return o;
  }

  /** Each extra layer with the rules applied, sorted into the main texture's colour groups. */
  function layerResults() {
    const on = document.getElementById("recolourLayers").checked, out = [];
    for (const l of layerTex) {
      if (l === direct) continue;
      if (!on || !state.tex) { upload(l.tx, l.img.data, l.img.width, l.img.height); continue; }
      if (l.texFor !== state.tex || l.k !== state.tex.k) {
        l.tex = new Texture(l.img.data, l.img.width, l.img.height, state.tex.k, state.tex); l.texFor = state.tex; l.k = state.tex.k;
        if (model) l.tex.where = whereMap(model, l.img.width, l.img.height);
      }
      out.push({ layer: l, path: l.path, bytes: applyRules(l.tex, effective()), w: l.img.width, h: l.img.height });
    }
    return out;
  }
  document.getElementById("recolourLayers").onchange = () => render();

  // ---------------------------------------------------------------- pinned models
  // Up to 5 other Pokémon shown small under the main view, each recoloured with its own version of the rules
  // (its exceptions, type colours, and so on). They're drawn with one shared WebGL canvas, copied into each tile.
  const MAX_PINS = 5, pins = [];
  const pinBox = document.getElementById("pins"), pinBtn = document.getElementById("pinBtn");
  const pr = (() => {                      // a second, off-screen renderer just for the pins
    const c = document.createElement("canvas"), g = c.getContext("webgl", { antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!g) return null;
    const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
    const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, VS)); g.attachShader(p, sh(g.FRAGMENT_SHADER, FS)); g.linkProgram(p);
    const b = {}; for (const k of ["p", "uv", "n"]) b[k] = g.createBuffer();
    const up = (tex, data, w, h) => {
      g.bindTexture(g.TEXTURE_2D, tex); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      for (const [k, val] of [[g.TEXTURE_MIN_FILTER, g.NEAREST], [g.TEXTURE_MAG_FILTER, g.NEAREST], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, val);
    };
    return { c, g, p, b, up };
  })();
  const origBytes = t => { const o = new Uint8ClampedArray(t.n * 4); for (let i = 0; i < t.n; i++) { o[i * 4] = t.r[i] * 255; o[i * 4 + 1] = t.g[i] * 255; o[i * 4 + 2] = t.b[i] * 255; o[i * 4 + 3] = t.a[i]; } return o; };

  function savePins() { try { localStorage.setItem("fpl-pins", JSON.stringify(pins.map(p => p.path))); } catch { } }
  function pinButton() {
    pinBtn.disabled = !model || !state.path || pins.length >= MAX_PINS || pins.some(p => p.path === state.path);
    pinBtn.title = pins.length >= MAX_PINS ? `You can pin up to ${MAX_PINS}` : "Pin this Pokémon under the main view";
  }

  async function addPin(path, quiet) {
    if (!pr || !zip || pins.length >= MAX_PINS || pins.some(p => p.path === path)) return;
    try {
      await index();
      const root = rootOf(path), entry = (idx.textures.get(keyOf(path)) || []).filter(e => !e.layer).sort((a, b) => a.aspects.length - b.aspects.length)[0];
      if (!entry) { if (!quiet) status("Only textures with a model can be pinned."); return; }
      const modelName = entry.model.split(":").pop().replace(/\.geo$/, "");
      const mp = pickPath(idx.models.get(modelName), root); if (!mp) return;
      const built = buildModel(await json(mp)), ps = await posesFor(entry, root, modelName);
      const img = await image(path); if (!img) return;
      const sp = await View3D.speciesOf(path), form = await View3D.formOf(path, sp), info = await View3D.speciesInfo(path);
      const tex = new Texture(img.data, img.width, img.height, +document.getElementById("k").value);
      tex.where = whereMap(built, tex.w, tex.h);
      const pin = { path, sp, form, info, tex, k: tex.k, model: built, anims: ps.first ? ps.poses[ps.first].list : [], layers: [],
        tx: pr.g.createTexture(), orig: pr.g.createTexture(), t0: performance.now(), yaw: -0.55 };
      pin.home = homeFor(built, pin.anims);
      pr.up(pin.orig, origBytes(tex), tex.w, tex.h);
      for (const l of entry.layers) {
        let lp = pathOf(l.texture, root), li = await image(lp);
        if (!li) { lp = pathOf(l.texture, ""); li = await image(lp); }
        if (!li) continue;
        const L = { img: li, lit: !l.emissive, tex: new Texture(li.data, li.width, li.height, tex.k, tex), tx: pr.g.createTexture(), orig: pr.g.createTexture() };
        L.tex.where = whereMap(built, li.width, li.height);
        pr.up(L.orig, li.data, li.width, li.height); pin.layers.push(L);
      }
      // the tile
      const name = typeof keyName === "function" ? keyName(form && !form.endsWith("/base") ? form : sp) : path.split("/").pop();
      pin.el = el(`<div class="pin" title="Open ${name} in the main view"><canvas></canvas><div class="pinbar"><span>${name}</span><button title="Unpin">×</button></div></div>`);
      pin.cv = pin.el.querySelector("canvas");
      pin.el.onclick = e => { if (e.target.tagName !== "BUTTON") load(path); };
      pin.el.querySelector("button").onclick = () => { pins.splice(pins.indexOf(pin), 1); pin.el.remove(); savePins(); pinButton(); };
      pinBox.append(pin.el);
      pins.push(pin); updatePin(pin); savePins(); pinButton();
    } catch (e) { if (!quiet) status("Couldn't pin that: " + e.message); }
  }

  function updatePin(pin) {
    const k = +document.getElementById("k").value;
    if (pin.k !== k) {
      pin.tex.split(k); pin.k = k;
      for (const L of pin.layers) { L.tex = new Texture(L.img.data, L.img.width, L.img.height, k, pin.tex); L.tex.where = whereMap(pin.model, L.img.width, L.img.height); }
    }
    const rules = rulesFor(pin.sp, pin.form), ctx = { info: pin.info, tables: state.ctx.tables };
    pr.up(pin.tx, applyRules(pin.tex, rules, ctx), pin.tex.w, pin.tex.h);
    const on = document.getElementById("recolourLayers").checked;
    for (const L of pin.layers) {
      if (on) pr.up(L.tx, applyRules(L.tex, rules, ctx), L.img.width, L.img.height);
      else pr.up(L.tx, L.img.data, L.img.width, L.img.height);
    }
  }
  let pinTimer = 0;
  function updatePins() {                      // after rule changes; held back a moment so dragging a slider stays smooth
    clearTimeout(pinTimer);
    pinTimer = setTimeout(() => { for (const p of pins) try { updatePin(p); } catch { } }, 120);
  }

  let lastPinDraw = performance.now();
  function drawPins() {
    if (!pr || !pins.length) return;
    const now = performance.now(), dt = Math.min(0.1, (now - lastPinDraw) / 1000); lastPinDraw = now;
    const { c, g, p, b } = pr, dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const pin of pins) {
      const w = Math.max(32, Math.round(pin.cv.clientWidth * dpr)), h = Math.max(32, Math.round(pin.cv.clientHeight * dpr));
      if (pin.cv.width !== w || pin.cv.height !== h) { pin.cv.width = w; pin.cv.height = h; }
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      pin.yaw += dt * 0.35;                    // a slow turn, so you see every side
      const t = playing ? (now - pin.t0) / 1000 : 0;
      const m = mesh(pin.model, pose(pin.model, pin.anims, t));
      g.viewport(0, 0, w, h); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      g.enable(g.DEPTH_TEST); g.disable(g.CULL_FACE); g.enable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
      g.useProgram(p);
      for (const [k, arr, size] of [["p", m.P, 3], ["uv", m.U, 2], ["n", m.N, 3]]) {
        const loc = g.getAttribLocation(p, k); g.bindBuffer(g.ARRAY_BUFFER, b[k]); g.bufferData(g.ARRAY_BUFFER, arr, g.DYNAMIC_DRAW);
        g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, size, g.FLOAT, false, 0, 0);
      }
      const home = pin.home, pitch = 0.22, cp = Math.cos(pitch), dist = home.dist * 0.95;
      const eye = [home.target[0] + Math.sin(pin.yaw) * cp * dist, home.target[1] + Math.sin(pitch) * dist, home.target[2] - Math.cos(pin.yaw) * cp * dist];
      const vp = M4.mul(M4.persp(32 * D, w / h, Math.max(0.5, dist / 200), dist * 20), M4.look(eye, home.target, [0, 1, 0]));
      g.uniformMatrix4fv(g.getUniformLocation(p, "vp"), false, vp);
      g.activeTexture(g.TEXTURE0); g.uniform1i(g.getUniformLocation(p, "tex"), 0);
      g.bindTexture(g.TEXTURE_2D, showOrig ? pin.orig : pin.tx); g.uniform1f(g.getUniformLocation(p, "lit"), 1);
      g.drawArrays(g.TRIANGLES, 0, m.count);
      g.depthFunc(g.LEQUAL);
      for (const L of pin.layers) { g.uniform1f(g.getUniformLocation(p, "lit"), L.lit ? 1 : 0); g.bindTexture(g.TEXTURE_2D, showOrig ? L.orig : L.tx); g.drawArrays(g.TRIANGLES, 0, m.count); }
      g.depthFunc(g.LESS);
      const x = pin.cv.getContext("2d"); x.clearRect(0, 0, w, h); x.drawImage(c, 0, 0);
    }
  }
  if (pinBtn) pinBtn.onclick = () => state.path && addPin(state.path);
  async function restorePins() {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem("fpl-pins") || "[]"); } catch { }
    for (const p of saved) if (zip && zip.names.includes(p)) await addPin(p, true);
  }

  // ---------------------------------------------------------------- the outside
  return {
    source(z) {
      zip = z; idx = null; speciesData = null; mapCache.clear(); model = null; empty(true); info(z ? "" : "3D needs the Cobblemon jar");
      pins.splice(0).forEach(p => p.el.remove());
      if (z) restorePins(); pinButton();
    },
    /** The body-part map for a texture (for Batch to pack), or null if it has no model. */
    async whereFor(path, w, h) {
      if (!zip) return null;
      try {
        await index();
        const root = rootOf(path), entry = (idx.textures.get(keyOf(path)) || []).sort((a, b) => (a.layer ? 1 : 0) - (b.layer ? 1 : 0) || a.aspects.length - b.aspects.length)[0];
        if (!entry) return null;
        const mp = pickPath(idx.models.get(entry.model.split(":").pop().replace(/\.geo$/, "")), root); if (!mp) return null;
        if (!mapCache.has(mp)) mapCache.set(mp, buildModel(await json(mp)));
        return whereMap(mapCache.get(mp), w, h);
      } catch { return null; }
    },
    /** Recolour the pinned models (after any rule change). */
    refreshPins() { updatePins(); },
    /** Called when a texture is chosen. Finds its model and poses. */
    async show(path) {
      const my = ++token; model = null; layerTex = []; direct = null; haveTex = false; empty(true);
      if (!gl) { info("Your browser can't do 3D (no WebGL)"); return; }
      if (!zip) { info("3D needs the Cobblemon jar"); return; }
      try {
        await index(); if (my !== token) return;
        const root = rootOf(path), entries = idx.textures.get(keyOf(path)) || [];
        const entry = entries.filter(e => !e.layer).sort((a, b) => a.aspects.length - b.aspects.length)[0] || entries[0];
        if (!entry) { info("No model uses this texture"); return; }
        const modelName = entry.model.split(":").pop().replace(/\.geo$/, "");
        const mp = pickPath(idx.models.get(modelName), root);
        if (!mp) { info("Model not found: " + modelName); return; }
        const built = buildModel(await json(mp)); if (my !== token) return;
        await loadPoses(entry, root, modelName); if (my !== token) return;
        // opened a glowing layer itself: show it on top of its main texture (which stays as it is)
        if (entry.layer && typeof entry.texture === "string") {
          const bimg = await image(pathOf(entry.texture, root)) || await image(pathOf(entry.texture, ""));
          if (bimg && my === token) {
            upload(texMain, bimg.data, bimg.width, bimg.height); upload(texOrig, bimg.data, bimg.width, bimg.height);
            const me = entry.layers.find(l => l.texture === keyOf(path));
            direct = { tx: gl.createTexture(), orig: gl.createTexture(), lit: !(me && me.emissive), fresh: true };
            layerTex.push(direct);
          }
        }
        // extra layers as they are in the jar: glowing parts (eyes and the like) and overlays
        if (!entry.layer) for (const l of entry.layers) {
          let lp = pathOf(l.texture, root), img = await image(lp);
          if (!img) { lp = pathOf(l.texture, ""); img = await image(lp); }
          if (!img || my !== token) continue;
          const tx = gl.createTexture(), orig = gl.createTexture();
          upload(tx, img.data, img.width, img.height); upload(orig, img.data, img.width, img.height);
          layerTex.push({ tx, orig, img, path: lp, lit: !l.emissive, tex: null, texFor: null });
        }
        document.getElementById("layerCount").textContent = layerTex.length ? `(${layerTex.length})` : "(none)";
        model = built; frame(); empty(false);
        if (state.tex) state.tex.where = whereMap(built, state.tex.w, state.tex.h);
        for (const l of layerTex) if (l.tex) l.tex.where = whereMap(built, l.img.width, l.img.height);
        drawEditor();
        haveTex = !!state.result; if (state.result) render();
        info(`${modelName} · ${Object.keys(poses).length} poses`);
        pinButton();
      } catch (e) { info("Couldn't build the model: " + e.message); }
    },
    /** Called whenever the recolour changes. */
    texture(bytes, w, h) {
      const none = { orig: [], now: [] };
      if (!gl || !state.tex) return none;
      if (direct) {                                  // the texture being edited is itself a glowing layer
        upload(direct.tx, bytes, w, h);
        if (direct.fresh) { upload(direct.orig, toOrig(), w, h); direct.fresh = false; }
        haveTex = true;
        return none;
      }
      upload(texMain, bytes, w, h);
      if (origFor !== state.tex) {
        const o = new Uint8ClampedArray(state.tex.n * 4), t = state.tex;
        for (let i = 0; i < t.n; i++) { o[i * 4] = t.r[i] * 255; o[i * 4 + 1] = t.g[i] * 255; o[i * 4 + 2] = t.b[i] * 255; o[i * 4 + 3] = t.a[i]; }
        upload(texOrig, o, w, h); origFor = t;
      }
      const res = layerResults();
      for (const l of res) upload(l.layer.tx, l.bytes, l.w, l.h);
      haveTex = true;
      const on = document.getElementById("recolourLayers").checked;
      return {
        orig: layerTex.map(l => ({ bytes: l.img.data, w: l.img.width, h: l.img.height })),
        now: on ? res.map(l => ({ bytes: l.bytes, w: l.w, h: l.h })) : layerTex.map(l => ({ bytes: l.img.data, w: l.img.width, h: l.img.height })),
      };
    },
    /** A texture's Pokémon info: types, egg groups, generation (its form's, if the texture is a regional form). */
    async speciesInfo(path) {
      if (!zip) return null;
      try {
        const sp = await View3D.speciesOf(path), data = await speciesIndex(), base = data.get(sp);
        if (!base) return null;
        const info = { species: sp, types: [...base.types], egg: [...base.egg], gen: base.gen };
        const entries = (idx.textures.get(keyOf(path)) || []).filter(e => !e.layer);
        const aspects = new Set(entries.flatMap(e => e.aspects));
        const form = base.forms.find(f => (f.aspects || []).some(a => aspects.has(a)));
        if (form) {
          if (form.primaryType) info.types = [form.primaryType, form.secondaryType].filter(Boolean);
          if (form.eggGroups && form.eggGroups.length) info.egg = [...form.eggGroups];
        }
        return info;
      } catch { return null; }
    },
    /**
     * Which form a texture is, as a key like "cobblemon:furfrou/heart-trim" (from the aspects Cobblemon shows it
     * for, leaving out shiny and gender). The plain look is "…/base". Null if it can't tell.
     */
    async formOf(path, species) {
      if (!zip || !species) return null;
      try {
        await index();
        const entries = (idx.textures.get(keyOf(path)) || []).filter(e => !e.layer).sort((a, b) => a.aspects.length - b.aspects.length);
        if (!entries.length) return null;
        const asp = entries[0].aspects.filter(a => !["shiny", "male", "female"].includes(a)).sort();
        return `${species}/${asp.length ? asp.join("+") : "base"}`;
      } catch { return null; }
    },
    /** Which Pokémon a texture belongs to (e.g. "cobblemon:trevenant"), for per-Pokémon exceptions. */
    async speciesOf(path) {
      if (zip) {
        try { await index(); const e = (idx.textures.get(keyOf(path)) || []).find(x => x.species); if (e) return e.species; } catch { }
      }
      const m = /textures\/pokemon\/(?:\d+_)?([^/]+)\//.exec(path);
      if (m) return (path.includes("assets/") ? keyOf(path).split(":")[0] : "cobblemon") + ":" + m[1];
      return "file:" + path.split("/").pop().replace(/\.png$/i, "");
    },
    /** The recoloured extra layers, for the pack. Empty if "recolour glowing layers" is off. */
    layerResults() { return layerResults(); },
    /** The extra layer textures that go with a texture (for Batch to pack). */
    async layerPaths(path) {
      if (!zip) return [];
      try {
        await index();
        const root = rootOf(path), entries = (idx.textures.get(keyOf(path)) || []).filter(e => !e.layer);
        const entry = entries.sort((a, b) => a.aspects.length - b.aspects.length)[0];
        if (!entry) return [];
        return entry.layers.map(l => zip.names.includes(pathOf(l.texture, root)) ? pathOf(l.texture, root) : pathOf(l.texture, ""));
      } catch { return []; }
    },
  };
})();
