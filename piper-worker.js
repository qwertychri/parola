/* Parola: Piper voices in the browser. Downloads the voice, turns text into sounds (espeak-ng)
   and runs the voice model (onnxruntime-web). Everything downloaded stays in the cache, so it
   works offline afterwards. */
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
const PH = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/';
const CACHE = 'parola-piper';
const RUNTIME = [ORT + 'ort.wasm.min.js', ORT + 'ort-wasm-simd.wasm', PH + '.js', PH + '.wasm', PH + '.data'];

const post = (m, tr) => self.postMessage(m, tr || []);
const modelUrl = path => HF + path;

async function cached(url) { const c = await caches.open(CACHE); return c.match(url); }
// download with progress into the cache; prog(loaded) gets bytes
async function fetchToCache(url, prog) {
  const hit = await cached(url);
  if (hit) return hit;
  const r = await fetch(url, { mode: 'cors' });
  if (!r.ok) throw new Error('download non riuscito (' + r.status + ')');
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (prog) prog(got); }
  const blob = new Blob(parts);
  const res = new Response(blob, { headers: { 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream', 'Content-Length': String(blob.size) } });
  await (await caches.open(CACHE)).put(url, res.clone());
  return res;
}
async function blobURL(url, type) { const r = await fetchToCache(url); const b = await r.blob(); return URL.createObjectURL(type ? new Blob([b], { type }) : b); }

// sizes are known roughly, the real ones come from the server
async function download(rid, path) {
  const files = RUNTIME.concat([modelUrl(path), modelUrl(path) + '.json']);
  const sizes = {}, got = {};
  for (const f of files) { const h = await cached(f); if (h) { const n = +(h.headers.get('Content-Length') || 1); sizes[f] = got[f] = n; } }
  const need = files.filter(f => !(f in got));
  // ask the sizes first so the progress bar is right
  await Promise.all(need.map(async f => { try { const r = await fetch(f, { method: 'HEAD', mode: 'cors' }); sizes[f] = +(r.headers.get('Content-Length') || 0); } catch (e) { sizes[f] = 0; } got[f] = 0; }));
  const total = () => Object.values(sizes).reduce((a, b) => a + b, 0), done = () => Object.values(got).reduce((a, b) => a + b, 0);
  let last = 0;
  const tellP = () => { const now = Date.now(); if (now - last < 150) return; last = now; post({ rid, t: 'prog', loaded: done(), total: Math.max(total(), done()) }); };
  // two at a time
  const q = need.slice();
  const workerFn = async () => { while (q.length) { const f = q.shift(); await fetchToCache(f, n => { got[f] = n; if (n > sizes[f]) sizes[f] = n; tellP(); }); } };
  await Promise.all([workerFn(), workerFn()]);
  post({ rid, t: 'prog', loaded: done(), total: done() });
}

let ortReady = null, phon = null, phonOut = [];
function loadOrt() {
  if (!ortReady) ortReady = (async () => {
    importScripts(await blobURL(RUNTIME[0], 'text/javascript'));
    const w = await blobURL(RUNTIME[1], 'application/wasm');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': w, 'ort-wasm.wasm': w, 'ort-wasm-simd-threaded.wasm': w, 'ort-wasm-threaded.wasm': w };
  })().catch(e => { ortReady = null; throw e; });
  return ortReady;
}
async function loadPhon() {
  if (phon) return phon;
  const js = await blobURL(PH + '.js', 'text/javascript'), wasm = await blobURL(PH + '.wasm', 'application/wasm'), data = await blobURL(PH + '.data');
  importScripts(js);
  phon = await createPiperPhonemize({
    print: l => phonOut.push(l), printErr: () => { },
    locateFile: f => f.endsWith('.wasm') ? wasm : f.endsWith('.data') ? data : f
  });
  return phon;
}
function phonemize(text, voice) {
  phonOut = [];
  phon.callMain(['-l', voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
  const ids = [];
  for (const l of phonOut) { try { const j = JSON.parse(l); if (j.phoneme_ids) ids.push(...j.phoneme_ids); } catch (e) { } }
  return ids;
}

const voices = {}; // path -> {cfg, sess}
async function loadVoice(path) {
  if (voices[path]) return voices[path];
  await Promise.all([loadOrt(), loadPhon()]);
  const m = await cached(modelUrl(path)), j = await cached(modelUrl(path) + '.json');
  if (!m || !j) throw new Error('voce non scaricata');
  const cfg = await j.json();
  const sess = await ort.InferenceSession.create(new Uint8Array(await m.arrayBuffer()), { executionProviders: ['wasm'] });
  // keep at most two voices in memory
  const keys = Object.keys(voices); if (keys.length >= 2) { try { voices[keys[0]].sess.release(); } catch (e) { } delete voices[keys[0]]; }
  return (voices[path] = { cfg, sess });
}
async function synth(path, text, speed) {
  const v = await loadVoice(path), cfg = v.cfg;
  const ids = phonemize(text, cfg.espeak.voice);
  if (!ids.length) return { pcm: new Float32Array(0), sr: cfg.audio.sample_rate };
  const inf = cfg.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / speed, inf.noise_w ?? 0.8]), [3])
  };
  if (cfg.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const out = await v.sess.run(feeds);
  const pcm = new Float32Array(out.output.data);
  return { pcm, sr: cfg.audio.sample_rate };
}

// one job at a time keeps the order and the memory low
let chain = Promise.resolve();
self.onmessage = e => {
  const m = e.data, rid = m.rid;
  chain = chain.then(async () => {
    try {
      if (m.t === 'download') { await download(rid, m.path); post({ rid, t: 'ok' }); }
      else if (m.t === 'load') { await loadVoice(m.path); post({ rid, t: 'ok' }); }
      else if (m.t === 'synth') { const r = await synth(m.path, m.text, m.speed || 1); post({ rid, t: 'ok', pcm: r.pcm, sr: r.sr }, [r.pcm.buffer]); }
      else if (m.t === 'remove') { const c = await caches.open(CACHE); await c.delete(modelUrl(m.path)); await c.delete(modelUrl(m.path) + '.json'); delete voices[m.path]; post({ rid, t: 'ok' }); }
    } catch (err) { post({ rid, t: 'err', msg: String(err && err.message || err) }); }
  });
};
