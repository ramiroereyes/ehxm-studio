/* Arreglo de la duración del MP4 que graba el navegador (MediaRecorder).
   El navegador escribe el MP4 "en trozos" (fragmentado) y deja mal la duración en la cabecera:
   algunos reproductores y apps creen que el video dura 3 segundos y lo cortan.
   fixMp4Duration(blob) lee los trozos y arma un MP4 normal con la duración exacta.
   No vuelve a codificar nada: copia los mismos datos de video y audio, así que tarda muy poco. */
(function (global) {
"use strict";

const NON_SYNC = 0x00010000;

function dv(u8) { return new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
function u64(d, o) { return d.getUint32(o) * 4294967296 + d.getUint32(o + 4); }
function tag(u8, o) { return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]); }
async function read(blob, s, e) { return new Uint8Array(await blob.slice(s, e).arrayBuffer()); }

// Cajas hijas dentro de u8[s, e)
function kids(u8, s, e) {
  const d = dv(u8), out = [];
  while (s + 8 <= e) {
    let size = d.getUint32(s), hdr = 8;
    const t = tag(u8, s + 4);
    if (size === 1) { size = u64(d, s + 8); hdr = 16; } else if (size === 0) size = e - s;
    if (size < hdr || s + size > e) throw new Error("caja rota: " + t);
    out.push({ t, s, e: s + size, h: s + hdr });
    s += size;
  }
  return out;
}
function find(list, t) { return list.find(b => b.t === t); }

async function topLevel(blob) {
  const out = [], n = blob.size;
  let pos = 0;
  while (pos + 8 <= n) {
    const h = await read(blob, pos, Math.min(n, pos + 16)), d = dv(h);
    let size = d.getUint32(0), hdr = 8;
    const t = tag(h, 4);
    if (size === 1) { size = u64(d, 8); hdr = 16; } else if (size === 0) size = n - pos;
    if (size < hdr) throw new Error("caja rota: " + t);
    const end = Math.min(n, pos + size);   // si la grabación quedó cortada, la última caja llega hasta el final
    out.push({ t, s: pos, e: end, h: pos + hdr, cut: pos + size > n });
    pos += size;
  }
  return out;
}

/* ---------- Escritura de cajas ---------- */
function cat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const o = new Uint8Array(n); let k = 0;
  for (const p of parts) { o.set(p, k); k += p.length; }
  return o;
}
function box(t, ...parts) {
  const body = cat(parts), o = new Uint8Array(8 + body.length), d = dv(o);
  d.setUint32(0, o.length);
  for (let i = 0; i < 4; i++) o[4 + i] = t.charCodeAt(i);
  o.set(body, 8);
  return o;
}
function full(t, v, f, ...parts) { return box(t, new Uint8Array([v, (f >> 16) & 255, (f >> 8) & 255, f & 255]), ...parts); }
function u32s(arr) { const o = new Uint8Array(arr.length * 4), d = dv(o); arr.forEach((x, i) => d.setUint32(i * 4, x >>> 0)); return o; }
function i32s(arr) { const o = new Uint8Array(arr.length * 4), d = dv(o); arr.forEach((x, i) => d.setInt32(i * 4, x | 0)); return o; }
function u64s(arr) { const o = new Uint8Array(arr.length * 8), d = dv(o); arr.forEach((x, i) => { d.setUint32(i * 8, Math.floor(x / 4294967296)); d.setUint32(i * 8 + 4, x >>> 0); }); return o; }
function copy(u8, b) { return u8.slice(b.s, b.e); }

// Cambia la duración dentro de una copia de mvhd / tkhd / mdhd
function patchDur(bytes, kind, dur) {
  const d = dv(bytes), v = bytes[8];
  const at = kind === "tkhd" ? (v === 1 ? 36 : 28) : (v === 1 ? 32 : 24);
  if (v === 1) { d.setUint32(at, Math.floor(dur / 4294967296)); d.setUint32(at + 4, dur >>> 0); }
  else d.setUint32(at, Math.min(dur, 4294967295) >>> 0);
  return bytes;
}
function timescaleOf(u8, b) { const v = u8[b.h]; return dv(u8).getUint32(b.h + (v === 1 ? 20 : 12)); }

/* ---------- Lectura de los trozos (moof) ---------- */
function parseMoof(m, moofStart, trex, runs, tracks) {
  const d = dv(m);
  let prevEnd = moofStart;
  for (const traf of kids(m, 8, m.length).filter(b => b.t === "traf")) {
    const tk = kids(m, traf.h, traf.e), tf = find(tk, "tfhd");
    if (!tf) continue;
    const flags = d.getUint32(tf.h) & 0xffffff;
    let p = tf.h + 4;
    const id = d.getUint32(p); p += 4;
    const def = Object.assign({ dur: 0, size: 0, flags: 0 }, trex[id] || {});
    let base;
    if (flags & 0x1) { base = u64(d, p); p += 8; }
    else base = (flags & 0x20000) || prevEnd === moofStart ? moofStart : prevEnd;
    if (flags & 0x2) p += 4;
    if (flags & 0x8) { def.dur = d.getUint32(p); p += 4; }
    if (flags & 0x10) { def.size = d.getUint32(p); p += 4; }
    if (flags & 0x20) { def.flags = d.getUint32(p); p += 4; }
    const tfdt = find(tk, "tfdt");
    let dts = null;
    if (tfdt) dts = m[tfdt.h] === 1 ? u64(d, tfdt.h + 4) : d.getUint32(tfdt.h + 4);
    let next = base;
    for (const tr of tk.filter(b => b.t === "trun")) {
      const v = m[tr.h], f = d.getUint32(tr.h) & 0xffffff;
      let q = tr.h + 4;
      const count = d.getUint32(q); q += 4;
      let pos = next;
      if (f & 0x1) { pos = base + d.getInt32(q); q += 4; }
      let first = null;
      if (f & 0x4) { first = d.getUint32(q); q += 4; }
      const samples = [];
      let bytes = 0;
      for (let i = 0; i < count; i++) {
        const dur = f & 0x100 ? d.getUint32((q += 4) - 4) : def.dur;
        const size = f & 0x200 ? d.getUint32((q += 4) - 4) : def.size;
        let fl = f & 0x400 ? d.getUint32((q += 4) - 4) : def.flags;
        if (i === 0 && first !== null) fl = first;
        const cts = f & 0x800 ? (v === 1 ? d.getInt32((q += 4) - 4) : d.getUint32((q += 4) - 4)) : 0;
        samples.push({ dur, size, sync: !(fl & NON_SYNC), cts });
        bytes += size;
      }
      if (samples.length && tracks[id]) runs.push({ id, pos, size: bytes, samples, dts });
      // Un segundo trun del mismo traf sigue justo después en el tiempo.
      if (dts !== null) dts += samples.reduce((n, s) => n + s.dur, 0);
      next = pos + bytes; prevEnd = next;
    }
  }
}

async function fixMp4Duration(blob) {
  const top = await topLevel(blob);
  const ftypB = find(top, "ftyp"), moovB = find(top, "moov");
  if (!moovB) throw new Error("sin moov");
  const moofs = top.filter(b => b.t === "moof" && !b.cut);
  if (!moofs.length) return blob;   // ya es un MP4 normal

  const moov = await read(blob, moovB.s, moovB.e), md = dv(moov);
  const mk = kids(moov, 8, moov.length);
  const mvhd = find(mk, "mvhd");
  const movieTs = timescaleOf(moov, mvhd) || 1000;

  // Valores por defecto de cada pista (trex)
  const trex = {};
  const mvex = find(mk, "mvex");
  if (mvex) for (const t of kids(moov, mvex.h, mvex.e).filter(b => b.t === "trex")) {
    const o = t.h + 4;
    trex[md.getUint32(o)] = { dur: md.getUint32(o + 8), size: md.getUint32(o + 12), flags: md.getUint32(o + 16) };
  }

  const tracks = {};
  for (const trak of mk.filter(b => b.t === "trak")) {
    const tk = kids(moov, trak.h, trak.e), tkhd = find(tk, "tkhd"), mdia = find(tk, "mdia");
    if (!tkhd || !mdia) continue;
    const id = md.getUint32(tkhd.h + (moov[tkhd.h] === 1 ? 20 : 12));
    const mdk = kids(moov, mdia.h, mdia.e), mdhd = find(mdk, "mdhd"), hdlr = find(mdk, "hdlr"), minf = find(mdk, "minf");
    if (!mdhd || !minf) continue;
    const mik = kids(moov, minf.h, minf.e), stbl = find(mik, "stbl");
    if (!stbl) continue;
    const stsd = find(kids(moov, stbl.h, stbl.e), "stsd");
    if (!stsd) continue;
    tracks[id] = { id, trak, tk, tkhd, mdia, mdk, mdhd, hdlr, minf, mik, stsd, ts: timescaleOf(moov, mdhd) || movieTs,
      kind: hdlr ? tag(moov, hdlr.h + 8) : "", runs: [] };
  }

  const runs = [];
  for (const b of moofs) parseMoof(await read(blob, b.s, b.e), b.s, trex, runs, tracks);
  const ok = runs.filter(r => r.pos >= 0 && r.pos + r.size <= blob.size);
  if (!ok.length) throw new Error("sin muestras");
  ok.sort((a, b) => a.pos - b.pos);
  for (const r of ok) tracks[r.id].runs.push(r);

  // Tiempos: si entre un trozo y el siguiente hay un salto, la última muestra se alarga o acorta para cuadrar con tfdt.
  const live = Object.values(tracks).filter(t => t.runs.length);
  for (const t of live) {
    t.runs.sort((a, b) => (a.dts ?? 0) - (b.dts ?? 0) || a.pos - b.pos);
    let clock = t.runs[0].dts ?? 0;
    t.start = clock;
    for (let i = 0; i < t.runs.length; i++) {
      const r = t.runs[i], nx = t.runs[i + 1];
      for (const s of r.samples) clock += s.dur;
      if (nx && nx.dts != null) {
        const gap = nx.dts - clock, last = r.samples[r.samples.length - 1];
        if (gap !== 0 && last.dur + gap > 0) { last.dur += gap; clock += gap; }
      }
    }
    t.dur = clock - t.start;
    t.samples = t.runs.reduce((n, r) => n + r.samples.length, 0);
  }

  // Orden de los datos en el archivo nuevo: igual que en el original.
  const order = live.flatMap(t => t.runs).sort((a, b) => a.pos - b.pos);
  const dataBytes = order.reduce((n, r) => n + r.size, 0);
  const ftyp = ftypB ? await read(blob, ftypB.s, ftypB.e) : box("ftyp", new Uint8Array([105, 115, 111, 109, 0, 0, 2, 0, 105, 115, 111, 109, 105, 115, 111, 50, 109, 112, 52, 49]));
  const big = ftyp.length + 4096 + live.reduce((n, t) => n + t.samples * 32, 0) + dataBytes > 4294967000;

  const movieDur = Math.max(...live.map(t => Math.round((t.start + t.dur) / t.ts * movieTs)));

  function buildMoov(offsetOf) {
    const traks = live.map(t => {
      const all = t.runs.flatMap(r => r.samples);
      const stts = [];
      for (const s of all) { const L = stts[stts.length - 1]; if (L && L[1] === s.dur) L[0]++; else stts.push([1, s.dur]); }
      const parts = [copy(moov, t.stsd),
        full("stts", 0, 0, u32s([stts.length]), u32s(stts.flat()))];
      if (all.some(s => s.cts)) {
        const neg = all.some(s => s.cts < 0), ct = [];
        for (const s of all) { const L = ct[ct.length - 1]; if (L && L[1] === s.cts) L[0]++; else ct.push([1, s.cts]); }
        parts.push(full("ctts", neg ? 1 : 0, 0, u32s([ct.length]), cat(ct.map(([n, o]) => cat([u32s([n]), neg ? i32s([o]) : u32s([o])])))));
      }
      if (all.some(s => !s.sync)) {
        const ss = []; all.forEach((s, i) => { if (s.sync) ss.push(i + 1); });
        parts.push(full("stss", 0, 0, u32s([ss.length]), u32s(ss)));
      }
      const stsc = [];
      t.runs.forEach((r, i) => { const L = stsc[stsc.length - 1]; if (!L || L[1] !== r.samples.length) stsc.push([i + 1, r.samples.length, 1]); });
      parts.push(full("stsc", 0, 0, u32s([stsc.length]), u32s(stsc.flat())));
      parts.push(full("stsz", 0, 0, u32s([0, all.length]), u32s(all.map(s => s.size))));
      const offs = t.runs.map(offsetOf);
      parts.push(big ? full("co64", 0, 0, u32s([offs.length]), u64s(offs)) : full("stco", 0, 0, u32s([offs.length]), u32s(offs)));
      const stbl = box("stbl", ...parts);
      const minf = box("minf", ...t.mik.filter(b => b.t !== "stbl").map(b => copy(moov, b)), stbl);
      const mdhd = patchDur(copy(moov, t.mdhd), "mdhd", t.dur);
      const mdia = box("mdia", ...t.mdk.map(b => b.t === "mdhd" ? mdhd : b.t === "minf" ? minf : copy(moov, b)));
      const tdur = Math.round(t.dur / t.ts * movieTs);
      const tkhd = patchDur(copy(moov, t.tkhd), "tkhd", tdur + Math.round(t.start / t.ts * movieTs));
      const kidsOut = [tkhd];
      if (t.start > 0) {
        // La pista empieza un poco después: se respeta con una lista de edición (silencio al principio).
        kidsOut.push(box("edts", full("elst", 0, 0, u32s([2]),
          u32s([Math.round(t.start / t.ts * movieTs)]), i32s([-1]), u32s([0x00010000]),
          u32s([tdur]), i32s([0]), u32s([0x00010000]))));
      }
      for (const b of t.tk) if (b.t !== "tkhd" && b.t !== "edts") kidsOut.push(b.t === "mdia" ? mdia : copy(moov, b));
      return box("trak", ...kidsOut);
    });
    const mv = patchDur(copy(moov, mvhd), "mvhd", movieDur);
    const rest = mk.filter(b => b.t !== "mvhd" && b.t !== "trak" && b.t !== "mvex").map(b => copy(moov, b));
    return box("moov", mv, ...traks, ...rest);
  }

  const probe = buildMoov(() => 0);
  const mdatHdr = dataBytes + 8 > 4294967295
    ? (() => { const h = new Uint8Array(16), d = dv(h); d.setUint32(0, 1); h.set([109, 100, 97, 116], 4); d.setUint32(8, Math.floor((dataBytes + 16) / 4294967296)); d.setUint32(12, (dataBytes + 16) >>> 0); return h; })()
    : (() => { const h = new Uint8Array(8); dv(h).setUint32(0, dataBytes + 8); h.set([109, 100, 97, 116], 4); return h; })();
  const where = new Map();
  let at = ftyp.length + probe.length + mdatHdr.length;
  for (const r of order) { where.set(r, at); at += r.size; }
  const moovOut = buildMoov(r => where.get(r));
  if (moovOut.length !== probe.length) throw new Error("tamaño de moov");
  return new Blob([ftyp, moovOut, mdatHdr, ...order.map(r => blob.slice(r.pos, r.pos + r.size))], { type: "video/mp4" });
}

global.fixMp4Duration = fixMp4Duration;
})(typeof window !== "undefined" ? window : globalThis);
