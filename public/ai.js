// EHXM Studio: letra automática y animación de fotos con fal.ai (a través del servidor de la app).
import { fal } from "/fal.js";

const { S, $, decodeVideo, drawThumbs, refresh, EXAMPLE, decodeAudio, makeBuffer, replay } = window.STUDIO;

/* ---------- Código de entrada ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
};
let pin = store.get("ehxm-pin", "");

async function checkPin(p) {
  try {
    const r = await fetch("/api/check?pin=" + encodeURIComponent(p));
    const j = await r.json();
    return j;
  } catch (_) { return { ok: false, offline: true }; }
}
function configure() { fal.config({ proxyUrl: "/api/fal/" + encodeURIComponent(pin) }); }

async function gate() {
  if (pin) {
    const j = await checkPin(pin);
    if (j.ok) { configure(); return; }
    if (j.offline) { configure(); return; }
  }
  $("#gate").hidden = false;
  $("#pinIn").focus();
  await new Promise(done => {
    const go = async () => {
      const p = $("#pinIn").value.trim(); if (!p) return;
      $("#pinMsg").textContent = "Comprobando…"; $("#pinMsg").className = "status";
      const j = await checkPin(p);
      if (j.ok) { pin = p; store.set("ehxm-pin", p); configure(); $("#gate").hidden = true; done(); }
      else { $("#pinMsg").textContent = j.offline ? "Sin conexión. Revisa el internet." : j.setup === false ? "Falta la clave de fal.ai en Vercel." : "Ese código no es. Revisa y vuelve a intentar."; $("#pinMsg").className = "status bad"; }
    };
    $("#pinGo").onclick = go;
    $("#pinIn").onkeydown = e => { if (e.key === "Enter") go(); };
  });
}

/* ---------- Gastos ---------- */
function monthKey() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
function money(v) { return v.toFixed(2).replace(".", ",") + " USD"; }
function showSpend() {
  const sp = store.get("ehxm-spend", {});
  $("#spend").textContent = "Gastado este mes: " + money(sp[monthKey()] || 0);
}
function addSpend(usd) {
  const sp = store.get("ehxm-spend", {}); const k = monthKey();
  sp[k] = (sp[k] || 0) + usd; store.set("ehxm-spend", sp); showSpend();
}
showSpend();

function errText(err) {
  const st = err && (err.status || (err.response && err.response.status));
  if (st === 401) return "El código de la app no es válido. Cierra y vuelve a abrir la app.";
  if (st === 403 || st === 402) return "Tu cuenta de IA no tiene saldo. Recarga en fal.ai y vuelve a intentar.";
  if (st === 422) return "La IA no aceptó este archivo. Prueba con otro.";
  return "Algo falló con la IA. Revisa tu internet y vuelve a intentar.";
}

/* ---------- Letra automática ---------- */
const ts = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = (t % 60).toFixed(2).padStart(5, "0"); return "[" + String(m).padStart(2, "0") + ":" + s + "]"; };
// Con tiempos por palabra: cada línea empieza justo cuando se canta su primera palabra.
function wordsToLrc(chunks) {
  const out = []; let line = [], start = 0, lastEnd = -1;
  const flush = () => { if (line.length) out.push(ts(start) + " " + line.join(" ")); line = []; };
  for (const c of chunks) {
    const w = (c.text || "").trim(); if (!w) continue;
    const [a, b] = c.timestamp || [lastEnd, lastEnd];
    const gap = lastEnd >= 0 && a != null ? a - lastEnd : 0;
    if (line.length && (gap > 0.6 || line.length >= 7 || (/[.,;:!?]$/.test(line[line.length - 1]) && line.length >= 3))) flush();
    if (!line.length) start = a != null ? a : lastEnd;
    line.push(w); lastEnd = b != null ? b : (a != null ? a : lastEnd);
  }
  flush();
  return out.join("\n");
}
function toLrc(chunks) {
  const words = chunks.reduce((n, c) => n + (c.text || "").trim().split(/\s+/).length, 0);
  if (words / chunks.length <= 2) return wordsToLrc(chunks);
  const out = [];
  for (const c of chunks) {
    const text = (c.text || "").trim(); if (!text) continue;
    const [a, b0] = c.timestamp || [0, 0]; const b = b0 || a + 3;
    const ws = text.split(/\s+/);
    const parts = Math.max(1, Math.ceil(ws.length / 8));
    const per = Math.ceil(ws.length / parts);
    for (let i = 0; i < parts; i++) {
      const w = ws.slice(i * per, (i + 1) * per); if (!w.length) continue;
      out.push(ts(a + (b - a) * (i * per) / ws.length) + " " + w.join(" "));
    }
  }
  return out.join("\n");
}
// Frases que la IA inventa cuando solo oye música (no son la letra).
const GHOST = /suscr[ií]be|subscribe|subt[ií]tulos|amara\.org|gracias por ver|thanks? (you )?for (watching|listening)|like and subscribe|dale like|activa la campanita|^m[uú]sica$|^\[?(m[uú]sica|music|aplausos|applause)\]?$|^(\.|…)+$|^(oh,? )?thank you( so much| very much| all| guys)?[.!,]*$|^thanks[.!]*$|^(i'?ll )?see you (next time|later|soon)[.!]*$|^(bye[.!,]* ?)+$|^you[.!]*$|^(muchas )?gracias[.!]*$|^(hasta|nos vemos) (la pr[oó]xima|luego)[.!]*$/i;
try { const v = localStorage.getItem("ehxm-lyr-lang"); if (v != null) $("#lyrLang").value = v; } catch (_) {}
$("#lyrLang").addEventListener("change", () => { try { localStorage.setItem("ehxm-lyr-lang", $("#lyrLang").value); } catch (_) {} });
/* Alinear la letra que pegó el usuario con las palabras que oyó la IA. */
const norm = w => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9ñ]/g, "");
function lev(a, b) {
  const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function heardWords(chunks) {
  const out = [];
  for (const c of chunks) {
    const ws = (c.text || "").trim().split(/\s+/).filter(Boolean); if (!ws.length) continue;
    const [a, b0] = c.timestamp || [null, null]; if (a == null) continue;
    const b = b0 != null ? b0 : a + 0.4 * ws.length;
    ws.forEach((w, i) => { const n = norm(w); if (n) out.push({ w: n, r: w, t: a + (b - a) * i / ws.length, e: a + (b - a) * (i + 1) / ws.length }); });
  }
  return out;
}
function pastedLines() {
  // Solo se ignora el cuadro si tiene la letra de ejemplo (o está vacío).
  if ($("#lyrics").value.trim() === (EXAMPLE || "").trim()) return null;
  const raw = $("#lyrics").value.split("\n").map(l => l.trim()).filter(Boolean);
  // Siempre se usa el texto del cuadro (con o sin tiempos); solo si está vacío se escribe la letra desde cero.
  const lines = raw.map(l => l.replace(/^\[\d+:[\d.]+\]\s*/, "")).filter(l => l && !GHOST.test(l)).filter(l => !/^[\[(].*[\])]$/.test(l));           // quita [Verse 1], (Coro)…
  return lines.length ? lines : null;
}
/* Dónde suena la voz de verdad (en la pista de voz separada). La IA que escucha a veces pone las primeras
   palabras antes de tiempo cuando la canción tiene introducción sin voz, o "oye" frases en el silencio. */
function vadFrom(buf) {
  if (!buf) return null;
  const sr = buf.sampleRate, hop = Math.max(1, Math.round(sr * 0.02)), n = Math.floor(buf.length / hop), ch = buf.numberOfChannels;
  if (n < 10) return null;
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  const rms = new Float32Array(n);
  for (let f = 0; f < n; f++) { let acc = 0; for (let c = 0; c < ch; c++) { const x = data[c]; for (let i = f * hop, e = i + hop; i < e; i++) acc += x[i] * x[i]; } rms[f] = Math.sqrt(acc / (hop * ch)); }
  const p95 = Float32Array.from(rms).sort()[Math.floor(n * 0.95)];
  if (!(p95 > 1e-4)) return null;
  const th = 0.12 * p95, out = [];
  let st = -1;
  for (let f = 0; f <= n; f++) {
    const on = f < n && rms[f] > th;
    if (on && st < 0) st = f;
    if (!on && st >= 0) { out.push({ t: st * 0.02, e: f * 0.02 }); st = -1; }
  }
  const merged = [];
  for (const iv of out) { const p = merged[merged.length - 1]; if (p && iv.t - p.e < 0.3) p.e = iv.e; else merged.push({ ...iv }); }
  return merged.filter(iv => iv.e - iv.t >= 0.12);
}
function voicedAt(vad, t, e) { if (!vad) return true; for (const iv of vad) if (e >= iv.t - 0.25 && t <= iv.e + 0.25) return true; return false; }
function parseMs(v) { v = String(v || "").trim(); if (!v) return 0; if (v.includes(":")) { const [m, s] = v.split(":"); return (+m || 0) * 60 + (parseFloat(s) || 0); } return parseFloat(v) || 0; }

function alignLines(lines, heardAll, opt = {}) {
  const vad = opt.vad || null, from = opt.from || 0;
  // Fuera: lo que la IA "oyó" donde no suena la voz, o antes de donde el usuario dijo que empieza a cantarse.
  const heard = heardAll.filter(h => h.t >= from - 0.05 && voicedAt(vad, h.t, h.e));
  const T = []; lines.forEach((l, li) => { let k = 0; l.split(/\s+/).forEach(w => { const n = norm(w); if (n) T.push({ w: n, li, k: k++ }); }); });
  const m = T.length, n = heard.length, GAP = -0.6;
  const sim = (a, b) => a === b ? 2 : (Math.max(a.length, b.length) >= 3 && lev(a, b) / Math.max(a.length, b.length) <= 0.34 ? 1.2 : -1);
  const H = Array.from({ length: m + 1 }, () => new Float32Array(n + 1));
  const P = Array.from({ length: m + 1 }, () => new Uint8Array(n + 1));
  for (let i = 1; i <= m; i++) { H[i][0] = i * GAP; P[i][0] = 1; }
  for (let j = 1; j <= n; j++) { H[0][j] = 0; P[0][j] = 2; }            // ruido al inicio no cuesta
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const d = H[i - 1][j - 1] + sim(T[i - 1].w, heard[j - 1].w), u = H[i - 1][j] + GAP, l = H[i][j - 1] + (i === m ? 0 : GAP);
    if (d >= u && d >= l) { H[i][j] = d; P[i][j] = 0; } else if (u >= l) { H[i][j] = u; P[i][j] = 1; } else { H[i][j] = l; P[i][j] = 2; }
  }
  const L = lines.length, nw = new Array(L).fill(0); T.forEach(x => nw[x.li]++);
  const start = new Array(L).fill(null), last = new Array(L).fill(null), segEnd = new Array(L).fill(null);
  const firstJ = new Array(L).fill(null), firstK = new Array(L).fill(0), lastJ = new Array(L).fill(null), lastK = new Array(L).fill(0);
  const used = new Uint8Array(n), hits = Array.from({ length: L }, () => []);
  let i = m, j = n;
  while (i > 0 && j > 0) {
    const p = P[i][j];
    // Se recorre de atrás hacia adelante: la primera palabra que se ve de cada línea es la última que se cantó.
    if (p === 0) {
      if (sim(T[i - 1].w, heard[j - 1].w) > 0) {
        const li = T[i - 1].li; used[j - 1] = 1; hits[li].push({ j: j - 1, len: T[i - 1].w.length });
        firstJ[li] = j - 1; firstK[li] = T[i - 1].k;
        if (lastJ[li] == null) { lastJ[li] = j - 1; lastK[li] = T[i - 1].k; }
      }
      i--; j--;
    }
    else if (p === 1) i--; else j--;
  }
  // Una sola palabra corta en común ("in", "the", "a") no basta para decir que la línea se encontró.
  for (let k = 0; k < L; k++) {
    const hk = hits[k];
    if (!hk.length || hk.length >= 2 || hk[0].len >= 5) continue;
    hk.forEach(x => { used[x.j] = 0; }); firstJ[k] = lastJ[k] = null;
  }
  const matched = firstJ.filter(v => v != null).length;
  // Palabras mal oídas al principio o al final de una línea encontrada: se cuentan como parte de esa línea.
  let prevEnd = -1;
  for (let k = 0; k < L; k++) {
    if (firstJ[k] == null) continue;
    let q = firstJ[k] - 1, t = heard[firstJ[k]].t, c = 0;
    while (q > prevEnd && !used[q] && t - heard[q].e <= 0.7 && c < firstK[k]) { t = heard[q].t; used[q] = 1; q--; c++; }
    start[k] = Math.max(0, t - 0.3 * (firstK[k] - c));
    let r = lastJ[k] + 1, e = heard[lastJ[k]].e, d = 0;
    while (r < n && !used[r] && heard[r].t - e <= 0.7 && d < nw[k] - 1 - lastK[k]) { e = heard[r].e; used[r] = 1; r++; d++; }
    last[k] = e; prevEnd = r - 1;
  }
  // Líneas que la IA oyó mal (por ejemplo el "Gloria" en latín): se ubican en los tramos de voz que sobraron.
  const segs = []; let cur = null;
  for (let q = 0; q < n; q++) {
    const h = heard[q];
    if (used[q]) { cur = null; continue; }
    if (cur && h.t - cur.e <= 0.7) { cur.e = h.e; cur.words.push(h.r); }
    else { cur = { t: h.t, e: h.e, words: [h.r] }; segs.push(cur); }
    if (/[.!?…]["')\]]*$/.test(h.r)) cur = null;   // fin de frase: lo que sigue es otro tramo (y un "Thank you." queda aparte)
  }
  const voice = segs.filter(s => !GHOST.test(s.words.join(" ").trim()));
  let placed = 0;
  for (let k0 = 0; k0 < L; ) {
    if (start[k0] != null) { k0++; continue; }
    let k1 = k0; while (k1 + 1 < L && start[k1 + 1] == null) k1++;
    const a = k0 - 1, b = k1 + 1, u = k1 - k0 + 1;
    const lo = a >= 0 ? (last[a] != null ? last[a] : segEnd[a] != null ? segEnd[a] : start[a]) - 0.05 : -1, hi = b < L ? start[b] : Infinity;
    let g = voice.filter(s => s.t >= Math.max(lo, from - 0.01) && s.t < hi);
    // Si la IA no oyó nada útil ahí, se usan los tramos donde suena la voz.
    if (!g.length && vad) g = vad.filter(iv => iv.t >= Math.max(lo, from - 0.01) && iv.t < hi - 0.3).map(iv => ({ t: iv.t, e: iv.e, words: [] }));   // el tramo que empieza justo con la línea siguiente es de ella
    if (g.length >= u) {
      let groups;
      // Al final de la letra: lo que sobra después es voz extra (se agrega aparte).
      if (b >= L && a >= 0) groups = g.slice(0, u).map(s => [s]);
      else {
        // Cortar en los silencios más largos.
        const cuts = g.slice(1).map((s, x) => ({ x: x + 1, gap: s.t - g[x].e })).sort((p1, p2) => p2.gap - p1.gap).slice(0, u - 1).map(c => c.x).sort((p1, p2) => p1 - p2);
        groups = []; let p0 = 0; for (const c of [...cuts, g.length]) { groups.push(g.slice(p0, c)); p0 = c; }
      }
      groups.forEach((grp, q) => { start[k0 + q] = grp[0].t; segEnd[k0 + q] = grp[grp.length - 1].e; });
      placed += u;
    } else if (g.length) {
      // Menos tramos que líneas: repartir las líneas dentro de los tramos.
      for (let q = 0; q < u; q++) {
        const si = Math.floor(q * g.length / u), s = g[si];
        const same = []; for (let r = 0; r < u; r++) if (Math.floor(r * g.length / u) === si) same.push(r);
        const pos = same.indexOf(q), c = same.length;
        start[k0 + q] = s.t + (s.e - s.t) * pos / c; segEnd[k0 + q] = s.t + (s.e - s.t) * (pos + 1) / c;
      }
      placed += u;
    }
    k0 = k1 + 1;
  }
  // Líneas sin coincidencia: repartirlas entre sus vecinas.
  const total = S.audio && S.audio.dur ? S.audio.dur : (heard.length ? heard[heard.length - 1].t + 2 : 0);
  for (let k = 0; k < lines.length; k++) if (start[k] == null) {
    let a = k - 1; while (a >= 0 && start[a] == null) a--;
    let b = k + 1; while (b < lines.length && start[b] == null) b++;
    const ta = a >= 0 ? start[a] : Math.max(from, vad && vad.length ? vad[0].t : 0), tb = b < lines.length ? start[b] : total;
    for (let q = (a >= 0 ? a : -1) + 1; q < b; q++) start[q] = ta + (tb - ta) * (q - a) / (b - a);
  }
  for (let k = 0; k < L; k++) if (start[k] < from) start[k] = from;
  for (let k = 1; k < lines.length; k++) if (start[k] < start[k - 1]) start[k] = start[k - 1] + 0.1;
  // Una línea no empieza donde la voz está callada: se corre al momento en que vuelve a sonar.
  if (vad) for (let k = 0; k < L; k++) {
    const t = start[k]; if (vad.some(v => t >= v.t - 0.15 && t <= v.e)) continue;
    const nx = k + 1 < L ? start[k + 1] : Infinity, iv = vad.find(v => v.t > t);
    if (iv && iv.t < nx - 0.3 && iv.t - t < 10) start[k] = iv.t;
  }
  for (let k = 1; k < lines.length; k++) if (start[k] < start[k - 1]) start[k] = start[k - 1] + 0.1;
  // Fin de cada línea: cuando termina de cantarse su última palabra (así un "Gloria" largo no se quita antes de tiempo).
  const end = lines.map((_, k) => last[k] != null ? Math.max(start[k] + 0.8, last[k] + 0.4) : segEnd[k] != null ? Math.max(start[k] + 0.8, segEnd[k] + 0.3) : null);
  // Si hay una pausa antes de la línea siguiente, se escribe una marca de fin: una línea solo con el tiempo.
  const out = [];
  lines.forEach((l, k) => {
    out.push(ts(start[k]) + " " + l);
    const nx = k + 1 < lines.length ? start[k + 1] : null;
    if (end[k] != null && (nx == null || nx - end[k] > 1.5)) out.push(ts(end[k]));
  });
  // Desde dónde la voz sigue cantando algo que no está en el cuadro (solo si la última línea se ubicó en la voz).
  const lastHeard = last[L - 1] != null ? last[L - 1] : segEnd[L - 1];
  const tailFrom = lastHeard != null ? lastHeard + 0.05 : null;
  return { lrc: out.join("\n"), matched, placed, tailFrom };
}
// Lo que la voz canta después de la última línea del cuadro (coros repetidos, versos que faltan).
function tailLines(chunks, from, vad) {
  if (from == null) return [];
  const rest = chunks.filter(c => c.timestamp && c.timestamp[0] != null && c.timestamp[0] >= from && (c.text || "").trim() && voicedAt(vad, c.timestamp[0], c.timestamp[1] != null ? c.timestamp[1] : c.timestamp[0] + 0.4));
  if (!rest.length) return [];
  const all = toLrc(rest).split("\n");
  const lines = all.filter(l => { const x = l.replace(/^\[[^\]]*\]\s*/, "").trim(); return x && !GHOST.test(x); });
  const words = lines.reduce((n, l) => n + l.replace(/^\[[^\]]*\]\s*/, "").split(/\s+/).filter(Boolean).length, 0);
  if (words < 4) return [];
  // Marca de fin para la última línea agregada: cuando termina su última palabra.
  const tOf = l => { const m = /^\[(\d+):([\d.]+)\]/.exec(l); return m ? +m[1] * 60 + parseFloat(m[2]) : null; };
  const lastL = lines[lines.length - 1], k = all.indexOf(lastL), t0 = tOf(lastL);
  const t1 = k + 1 < all.length ? tOf(all[k + 1]) : Infinity;
  const ends = t0 == null ? [] : rest.filter(c => c.timestamp[0] >= t0 - 0.01 && c.timestamp[0] < t1).map(c => c.timestamp[1] != null ? c.timestamp[1] : c.timestamp[0] + 0.5);
  if (ends.length) lines.push(ts(Math.max(t0 + 0.8, Math.max(...ends) + 0.4)));
  return lines;
}
// Los tiempos nuevos salen de la voz misma: un "Mover la letra" anterior los correría.
function zeroOffset() { const o = $("#lyrOff"); if ((parseFloat(o.value) || 0) !== 0) { o.value = "0"; o.dispatchEvent(new Event("input")); } }
/* ---------- Subir la canción y separar la voz (una sola vez por canción) ---------- */
// Los formatos que la IA acepta tal cual; un video (por ejemplo el MP4 de Suno) se convierte a WAV aquí mismo.
function aiReady(f) { return /^audio\/(mpeg|mp3|wav|x-wav|wave|aac|mp4|x-m4a|m4a|ogg|flac)$/i.test(f.type || "") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(f.name || ""); }
function toWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, rate = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o, t) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); out.setUint32(4, 36 + len * ch * 2, true); str(8, "WAVE"); str(12, "fmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, rate, true);
  out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, "data"); out.setUint32(40, len * ch * 2, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new File([out], "cancion.wav", { type: "audio/wav" });
}
async function songUrl(a) {
  if (!a.url) a.url = await fal.storage.upload(aiReady(a.file) ? a.file : toWav(a.buffer));
  return a.url;
}
async function separate(a, say) {
  if (a.stems) return a.stems;
  say && say("Subiendo la canción…");
  const url = await songUrl(a);
  say && say("Separando la voz de la música… tarda de 1 a 3 minutos. No cierres la página.");
  const sep = await fal.subscribe("fal-ai/demucs", { input: { audio_url: url, model: "htdemucs", stems: ["vocals", "drums", "bass", "other"], output_format: "mp3" }, pollInterval: 3000 });
  addSpend(Math.round((a.dur || 120) * 0.0007 * 100) / 100);
  const d = sep.data || {}, u = x => x && (x.url || (typeof x === "string" ? x : null));
  const st = { vocals: u(d.vocals), drums: u(d.drums), bass: u(d.bass), other: u(d.other) };
  if (!st.vocals) throw { msg: "sin voz" };
  return a.stems = st;
}

/* ---------- Voz en el video: original, voz guía o solo música ---------- */
async function getBuf(url) { const r = await fetch(url); if (!r.ok) throw new Error("dl"); return await decodeAudio(await r.arrayBuffer()); }
async function karaokeBuffers(a, say) {
  if (a.inst) return;
  const st = await separate(a, say);
  if (!st.drums || !st.bass || !st.other) throw { msg: "sin voz" };
  say("Preparando la música sin voz…");
  const [voc, dr, ba, ot] = await Promise.all([st.vocals, st.drums, st.bass, st.other].map(getBuf));
  const ref = a.buffer, len = ref.length, ch = ref.numberOfChannels;
  // Música = batería + bajo + lo demás, con el mismo largo que la canción para que la letra no se corra.
  const inst = makeBuffer(ch, len, ref.sampleRate), vb = makeBuffer(ch, len, ref.sampleRate);
  for (let c = 0; c < ch; c++) {
    const o = inst.getChannelData(c), ov = vb.getChannelData(c);
    for (const b of [dr, ba, ot]) { const x = b.getChannelData(Math.min(c, b.numberOfChannels - 1)), n = Math.min(len, x.length); for (let i = 0; i < n; i++) o[i] += x[i]; }
    const xv = voc.getChannelData(Math.min(c, voc.numberOfChannels - 1)), nv = Math.min(len, xv.length); ov.set(xv.subarray(0, nv));
  }
  a.inst = inst; a.voc = vb;
}
let voiceBusy = false;
$("#voiceSel").addEventListener("change", async () => {
  const sel = $("#voiceSel"), st = $("#voiceStatus"), want = sel.value;
  const say = m => { st.textContent = m; st.className = "status warn"; };
  if (S.recording) { sel.value = S.voice; say("Espera a que termine la grabación para cambiar la voz."); return; }
  if (want === "orig") { S.voice = "orig"; st.textContent = ""; replay(); refresh(); return; }
  if (!S.audio) { sel.value = "orig"; say("Primero sube tu canción arriba."); return; }
  const a = S.audio;
  if (a.inst) { S.voice = want; st.textContent = want === "off" ? "Sin voz: suena solo la música." : "Voz guía baja encima de la música."; st.className = "status ok"; replay(); refresh(); return; }
  if (voiceBusy) return;
  voiceBusy = true; sel.disabled = true;
  try {
    await karaokeBuffers(a, say);
    if (S.audio !== a) return;                         // cambiaron de canción mientras tanto
    S.voice = sel.value === "orig" ? "orig" : sel.value;
    st.textContent = S.voice === "off" ? "Listo: suena solo la música. Ya puedes grabar el karaoke." : "Listo: voz guía baja encima de la música."; st.className = "status ok";
    replay(); refresh();
  } catch (err) {
    if (S.audio === a) { S.voice = "orig"; sel.value = "orig"; }
    st.textContent = err && err.msg === "sin voz" ? "La IA no devolvió la voz separada. Prueba otra vez." : errText(err); st.className = "status bad";
  } finally { voiceBusy = false; sel.disabled = false; }
});

$("#autoLyr").addEventListener("click", async () => {
  const st = $("#autoStatus"), btn = $("#autoLyr");
  if (!S.audio || !S.audio.file) { st.textContent = "Primero sube tu canción arriba."; st.className = "status warn"; return; }
  btn.disabled = true;
  const t0 = Date.now(); let base = "";
  const say = m => { base = m; st.textContent = m; st.className = "status warn"; };
  const tick = setInterval(() => { st.textContent = base + "  ⏱ " + Math.round((Date.now() - t0) / 1000) + " s"; }, 1000);
  try {
    const a = S.audio;
    // Primero separar la voz de la música: así la IA oye bien las palabras. (Si ya se separó para el karaoke, no se paga otra vez.)
    let voice = null, sepFail = "";
    try { voice = (await separate(a, m => say("Paso 1 de 2: " + m.charAt(0).toLowerCase() + m.slice(1)))).vocals; }
    catch (e) { console.warn("demucs", e); sepFail = " (no se pudo separar la voz: " + errText(e) + ")"; voice = await songUrl(a); }
    say("Paso 2 de 2: escuchando tu voz y buscando cada línea…");
    const res = await fal.subscribe("fal-ai/whisper", {
      input: Object.assign({ audio_url: voice, task: "transcribe", chunk_level: "word" }, $("#lyrLang").value ? { language: $("#lyrLang").value } : {}),
      pollInterval: 3000,
    });
    const lyrFrom = parseMs($("#lyrStart") && $("#lyrStart").value);
    let vad = null;
    if (!sepFail) { try { say("Paso 2 de 2: midiendo dónde suena tu voz…"); vad = a.vad || (a.vad = vadFrom(a.voc || await getBuf(voice))); } catch (e) { console.warn("vad", e); } }
    // No se borra nada aquí por estar en silencio: la IA suele poner las primeras líneas antes de tiempo
    // cuando hay introducción. Se corrigen más abajo, moviéndolas a donde suena la voz.
    const chunks = ((res.data && res.data.chunks) || []).filter(c => !c.timestamp || c.timestamp[0] == null || c.timestamp[0] >= lyrFrom - 0.05);
    const mine = pastedLines();
    if (mine) {
      const heard = heardWords(chunks);
      const { lrc, matched, placed, tailFrom } = alignLines(mine, heard, { vad, from: lyrFrom });
      if (matched < Math.min(mine.length, Math.max(2, mine.length * 0.25))) throw { msg: "noalign" };
      const extra = tailLines(chunks, tailFrom, vad);
      clearInterval(tick); $("#lyrics").value = lrc + (extra.length ? "\n" + extra.join("\n") : ""); addSpend(0.02); zeroOffset(); refresh();
      const nExtra = extra.filter(l => l.replace(/^\[[^\]]*\]\s*/, "").trim()).length;
      const more = nExtra ? ` La voz siguió cantando después de tu última línea: agregué ${nExtra} ${nExtra === 1 ? "línea" : "líneas"} al final con lo que oyó la IA. ${nExtra === 1 ? "Revísala" : "Revísalas"} y corrige las palabras.` : "";
      st.textContent = `Tu letra quedó pegada a la música (${Math.min(mine.length, matched + placed)} de ${mine.length} líneas ubicadas en la voz)${sepFail}.${more} Dale play para revisar.`; st.className = "status ok";
      btn.disabled = false; return;
    }
    const lines = chunks.length ? toLrc(chunks).split("\n").filter(l => !GHOST.test(l.replace(/^\[[^\]]*\]\s*/, "").trim())) : [];
    const realWords = lines.reduce((n, l) => n + l.replace(/^\[[^\]]*\]\s*/, "").split(/\s+/).filter(Boolean).length, 0);
    if (realWords < 4) throw { msg: "vacío" };
    // La letra que escribió la IA se vuelve a pegar a la voz: las líneas con tiempo adelantado
    // (típico con introducción) pasan a donde de verdad suena la voz, sin perder ninguna.
    let out = lines.join("\n");
    if (vad) {
      try {
        const text = lines.map(l => l.replace(/^\[[^\]]*\]\s*/, "").trim()).filter(Boolean);
        const r = alignLines(text, heardWords(chunks), { vad, from: lyrFrom });
        if (r.matched >= Math.max(1, text.length * 0.25)) out = r.lrc;
      } catch (e) { console.warn("realinear", e); }
    }
    $("#lyrics").value = out; zeroOffset();
    $("#lyrEx").hidden = true;
    addSpend(0.02);
    refresh();
    clearInterval(tick); st.textContent = "Letra lista con sus tiempos. Revisa las palabras. Si va adelantada o atrasada, usa Mover la letra."; st.className = "status ok";
  } catch (err) {
    clearInterval(tick);
    st.textContent = err && err.msg === "noalign" ? "No pude encontrar tu letra en la voz. Elige el idioma correcto arriba y prueba otra vez, o usa Marcar tiempos." : err && err.msg === "vacío" ? "No se oyó la voz bien: la música está muy fuerte o el idioma no es el elegido. Elige el idioma correcto arriba y prueba otra vez, o pega la letra aquí." : errText(err);
    st.className = "status bad";
  }
  btn.disabled = false;
});

/* ---------- Animar foto ---------- */
let pick = -1;
function photos() { return S.images.map((im, i) => ({ im, i })).filter(x => !x.im.video); }
window.onThumbs = () => {
  const box = $("#animPick"); box.textContent = "";
  const list = photos();
  if (!list.some(x => x.i === pick)) pick = list.length ? list[0].i : -1;
  $("#animPickHint").textContent = list.length ? "Toca la foto que quieres animar." : "Primero sube una foto en el paso 1.";
  for (const { im, i } of list) {
    const b = document.createElement("button");
    b.className = "thumb"; b.style.padding = "0"; b.style.cursor = "pointer";
    b.style.outline = i === pick ? "3px solid var(--pink)" : "none";
    b.setAttribute("aria-label", "Animar " + im.name);
    const img = document.createElement("img"); img.src = im.thumb; img.alt = "";
    b.append(img); b.onclick = () => { pick = i; window.onThumbs(); };
    box.append(b);
  }
};
window.onThumbs();

const MODELS = {
  fast: { id: "fal-ai/minimax/hailuo-02/standard/image-to-video", cost: 0.27, secs: 6, input: { duration: "6", resolution: "768P", prompt_optimizer: true } },
  hq:   { id: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video", cost: 0.35, secs: 5, input: { duration: "5", negative_prompt: "blur, distort, low quality, deformed hands, extra fingers, text, watermark" } },
  hq10: { id: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video", cost: 0.70, secs: 10, input: { duration: "10", negative_prompt: "blur, distort, low quality, deformed hands, extra fingers, text, watermark" } },
};

$("#animChips").addEventListener("click", e => {
  const b = e.target.closest(".chip"); if (!b) return;
  b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
  buildPrompt();
});
$("#animDesc").addEventListener("input", buildPrompt);
function buildPrompt() {
  const acts = [...document.querySelectorAll("#animChips .chip[aria-pressed=true]")].map(b => b.dataset.en);
  const free = $("#animDesc").value.trim();
  const mood = S.pal === "csr" ? "cosmic night mood, violet and cyan light, soft stars" : "dreamy ethereal haze, pink and cyan neon glow";
  const p = "Animate this exact photo. Keep the same person, face, body, clothes and background. " +
    (acts.length ? "The person " + acts.join(", and ") + ". " : "") +
    (free ? "Direction (in Spanish): " + free + ". " : "") +
    "Realistic natural motion in time with a slow reggaeton beat, about 95 BPM. " + mood +
    ". Subtle cinematic camera, stable framing. No text, no extra people, no morphing.";
  $("#animOut").value = p; return p;
}
buildPrompt();

async function photoBlob(im) {
  const c = im.bmp, k = Math.min(1, 1600 / Math.max(c.width, c.height));
  const o = document.createElement("canvas"); o.width = Math.round(c.width * k); o.height = Math.round(c.height * k);
  o.getContext("2d").drawImage(c, 0, 0, o.width, o.height);
  return await new Promise(res => o.toBlob(b => res(b), "image/jpeg", .9));
}
async function addClip(url, name) {
  const r = await fetch(url); if (!r.ok) throw new Error("dl");
  const blob = await r.blob();
  const file = new File([blob], name + ".mp4", { type: "video/mp4" });
  const it = await decodeVideo(file); it.file = file; it.name = name;
  S.images.push(it); drawThumbs(); refresh();
}

function dlLink(url, text) {
  const a = document.createElement("a");
  a.href = url; a.target = "_blank"; a.rel = "noopener"; a.className = "chip"; a.textContent = "⬇ " + text;
  a.style.textDecoration = "none"; a.style.color = "var(--cyan)";
  return a;
}
function renderClips() {
  const box = $("#myClips"); box.textContent = "";
  const clips = store.get("ehxm-clips", []);
  if (!clips.length) return;
  const h = document.createElement("p"); h.className = "hint"; h.style.width = "100%"; h.style.margin = "0";
  h.textContent = "Tus clips animados (toca uno para añadirlo otra vez al video):"; box.append(h);
  clips.slice(-12).reverse().forEach(c => {
    const b = document.createElement("button"); b.className = "chip"; b.textContent = c.label;
    b.onclick = async () => {
      b.disabled = true; b.textContent = "Añadiendo…";
      try { await addClip(c.url, c.label); b.textContent = "Añadido"; }
      catch (_) { b.textContent = "Ya no está disponible"; }
    };
    box.append(b, dlLink(c.url, "Descargar " + c.label.toLowerCase()));
  });
}
renderClips();

let busy = false;
$("#animGo").addEventListener("click", async () => {
  if (busy) return;
  const st = $("#animStatus");
  const im = S.images[pick];
  if (!im || im.video) { st.textContent = "Primero sube una foto en el paso 1 y tócala aquí arriba."; st.className = "status warn"; return; }
  const prompt = buildPrompt();
  if (!document.querySelector("#animChips .chip[aria-pressed=true]") && !$("#animDesc").value.trim()) {
    st.textContent = "Di qué debe pasar: escribe algo o toca uno de los botones."; st.className = "status warn"; return;
  }
  const m = MODELS[$("#animQ").value];
  busy = true; $("#animGo").disabled = true; $("#animBar").hidden = false; $("#animFill").style.width = "3%";
  const t0 = Date.now();
  const tick = setInterval(() => { const p = Math.min(95, (Date.now() - t0) / 1000 / 150 * 100); $("#animFill").style.width = p + "%"; }, 1000);
  try {
    st.textContent = "Subiendo la foto…"; st.className = "status";
    const imageUrl = await fal.storage.upload(new File([await photoBlob(im)], "foto.jpg", { type: "image/jpeg" }));
    st.textContent = "Animando tu foto… tarda de 1 a 4 minutos. No cierres la app.";
    const res = await fal.subscribe(m.id, {
      input: { prompt, image_url: imageUrl, ...m.input },
      pollInterval: 4000,
      onQueueUpdate(u) {
        if (u.status === "IN_QUEUE") st.textContent = "En fila para animar" + (u.queue_position ? " (puesto " + (u.queue_position + 1) + ")" : "") + "… No cierres la app.";
        else if (u.status === "IN_PROGRESS") st.textContent = "Animando tu foto… tarda de 1 a 4 minutos. No cierres la app.";
      },
    });
    const url = res.data && res.data.video && res.data.video.url;
    if (!url) throw { msg: "sin video" };
    addSpend(m.cost);
    const n = store.get("ehxm-clips", []).length + 1;
    const label = "Clip " + n + " (" + m.secs + " s)";
    const clips = store.get("ehxm-clips", []); clips.push({ url, label, cost: m.cost, at: Date.now() }); store.set("ehxm-clips", clips);
    st.textContent = "Clip listo. Lo estoy añadiendo a tu video…";
    try { await addClip(url, label); st.textContent = "Clip añadido a tu video. Para guardarlo en tu teléfono, toca Descargar abajo."; st.className = "status ok"; }
    catch (_) {
      st.textContent = "El clip está listo pero no pude añadirlo solo. Descárgalo abajo y súbelo en el paso 1."; st.className = "status warn";
    }
    renderClips();
  } catch (err) {
    st.textContent = err && err.msg === "sin video" ? "La IA no devolvió el clip. Prueba otra vez." : errText(err);
    st.className = "status bad";
  }
  clearInterval(tick); $("#animFill").style.width = "100%";
  setTimeout(() => { $("#animBar").hidden = true; }, 800);
  busy = false; $("#animGo").disabled = false;
});

/* ---------- Aviso si se abre dentro de otra app ---------- */
(() => {
  const ua = navigator.userAgent || "";
  const inApp = /; wv\)|FBAN|FBAV|Instagram|Line\/|Claude/i.test(ua);
  if (!inApp) return;
  const d = document.createElement("div");
  d.className = "card"; d.style.borderColor = "var(--warn)";
  d.innerHTML = '<p class="status warn" style="margin:0"><b>Abre esta app en Chrome.</b> Aquí dentro el teléfono no deja guardar tus videos. Toca ⋮ arriba y luego <b>Abrir en Chrome</b>.</p>';
  document.querySelector(".wrap").prepend(d);
})();

gate();
