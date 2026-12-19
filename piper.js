/* Parola: downloadable Piper voices (the same as the Android app). The work runs in piper-worker.js. */
const Piper = (() => {
  const LIST = 'en_GB-alan-low en_GB-alan-medium en_GB-alba-medium en_GB-aru-medium en_GB-cori-high en_GB-cori-medium en_GB-jenny_dioco-medium en_GB-northern_english_male-medium en_GB-semaine-medium en_GB-southern_english_female-low en_GB-vctk-medium en_US-amy-low en_US-amy-medium en_US-arctic-medium en_US-bryce-medium en_US-danny-low en_US-hfc_female-medium en_US-hfc_male-medium en_US-joe-medium en_US-john-medium en_US-kathleen-low en_US-kristin-medium en_US-kusal-medium en_US-l2arctic-medium en_US-lessac-high en_US-lessac-low en_US-lessac-medium en_US-libritts-high en_US-libritts_r-medium en_US-ljspeech-high en_US-ljspeech-medium en_US-norman-medium en_US-reza_ibrahim-medium en_US-ryan-high en_US-ryan-low en_US-ryan-medium en_US-sam-medium it_IT-paola-medium it_IT-riccardo-x_low';
  const REC = ['it_IT-paola-medium', 'it_IT-riccardo-x_low', 'en_US-lessac-medium', 'en_US-amy-medium', 'en_US-ryan-high', 'en_GB-alba-medium', 'en_GB-cori-high', 'en_GB-alan-medium'];
  const FEM = /alba|cori|jenny|female|semaine|amy|kathleen|kristin|lessac|ljspeech|paola/, MAS = /alan|male|bryce|danny|joe|john|kusal|norman|reza|ryan|sam|riccardo/;
  const MB = { x_low: 21, low: 63, medium: 63, high: 114 };
  const CAT = LIST.split(' ').map(key => {
    const [locale, ...rest] = key.split('-'), quality = rest.pop(), nm = rest.join('-');
    const name = nm.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
    return { key, locale, lang: locale.slice(0, 2), name, quality, mb: MB[quality] || 63, rec: REC.includes(key),
      g: /female/.test(nm) ? 'f' : FEM.test(nm) ? 'f' : MAS.test(nm) ? 'm' : '',
      path: locale.slice(0, 2) + '/' + locale + '/' + nm + '/' + quality + '/' + key + '.onnx' };
  }).sort((a, b) => (b.rec - a.rec) || a.name.localeCompare(b.name));
  const byKey = k => CAT.find(v => v.key === k);
  const QN = { high: 'qualità alta', medium: 'qualità media', low: 'qualità base', x_low: 'qualità minima' };
  const details = v => (v.rec ? '★ consigliata · ' : '') + (v.locale === 'it_IT' ? 'Italiano' : v.locale === 'en_GB' ? 'Inglese britannico' : 'Inglese americano') + ' · ' + QN[v.quality] + ' · circa ' + v.mb + ' MB';
  const ok = typeof Worker !== 'undefined' && typeof caches !== 'undefined' && typeof WebAssembly !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);

  let inst = new Set(JSON.parse(localStorage.getItem('parola.piperInst') || '[]'));
  const saveInst = () => localStorage.setItem('parola.piperInst', JSON.stringify([...inst]));
  const dl = {}; // key -> {loaded,total} while downloading
  let onChange = () => { };

  let w = null, rid = 0; const pend = {};
  function worker() {
    if (w) return w;
    w = new Worker('piper-worker.js');
    w.onmessage = e => {
      const m = e.data, p = pend[m.rid]; if (!p) return;
      if (m.t === 'prog') { if (p.prog) p.prog(m.loaded, m.total); return; }
      delete pend[m.rid];
      if (m.t === 'ok') p.res(m); else p.rej(new Error(m.msg));
    };
    w.onerror = e => { for (const k in pend) { pend[k].rej(new Error(e.message || 'errore del motore voce')); delete pend[k]; } w = null; };
    return w;
  }
  const call = (msg, prog) => new Promise((res, rej) => { const id = ++rid; pend[id] = { res, rej, prog }; worker().postMessage(Object.assign({ rid: id }, msg)); });

  // check that the installed voices are still in the cache (the browser may clear it)
  if (ok) caches.open('parola-piper').then(async c => {
    let changed = false;
    for (const k of [...inst]) { const v = byKey(k); if (!v || !(await c.match('https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/' + v.path))) { inst.delete(k); changed = true; } }
    if (changed) { saveInst(); onChange(); }
  }).catch(() => { });

  async function download(key) {
    const v = byKey(key); if (!v || dl[key]) return;
    dl[key] = { loaded: 0, total: 0 }; onChange();
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
      await call({ t: 'download', path: v.path }, (loaded, total) => { dl[key] = { loaded, total }; onChange(); });
      inst.add(key); saveInst();
    } finally { delete dl[key]; onChange(); }
  }
  async function remove(key) { const v = byKey(key); if (!v) return; await call({ t: 'remove', path: v.path }); inst.delete(key); saveInst(); onChange(); }

  // results of the last synths, so a prefetched sentence is not made twice
  const memo = new Map();
  function synth(key, text, speed) {
    const v = byKey(key), id = key + '|' + speed.toFixed(3) + '|' + text;
    if (memo.has(id)) return memo.get(id);
    const pr = call({ t: 'synth', path: v.path, text, speed });
    memo.set(id, pr); pr.catch(() => memo.delete(id));
    while (memo.size > 6) memo.delete(memo.keys().next().value);
    return pr;
  }
  let ac = null;
  function ctx() {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume().catch(() => { });
    return ac;
  }
  // plays the samples; rate also moves the pitch (the synth was made longer to make up for it)
  function play(pcm, sr, rate, onend) {
    const c = ctx(), b = c.createBuffer(1, Math.max(1, pcm.length), sr);
    b.getChannelData(0).set(pcm);
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = rate || 1; s.connect(c.destination);
    let stopped = false; const t0 = c.currentTime + 0.02;
    s.onended = () => { if (!stopped && onend) onend(); };
    s.start(t0);
    return { stop() { stopped = true; try { s.stop(); } catch (e) { } }, frac: () => Math.min(1, Math.max(0, (c.currentTime - t0) * (rate || 1) / b.duration)) };
  }
  let tester = null;
  async function say(key, text, pitch) {
    if (tester) tester.stop();
    ctx();
    const p = pitch || 1, r = await synth(key, text, 1 / p);
    tester = play(r.pcm, r.sr, p);
  }
  const voiceObj = v => ({ voiceURI: 'piper:' + v.key, name: v.name + ' · Piper', lang: v.locale.replace('_', '-'), localService: true, piper: v.key, g: v.g, default: false });
  return {
    ok, CAT, byKey, details, dl, download, remove, synth, play, say, ctx,
    installed: k => inst.has(k),
    voicesFor: lang => ok ? CAT.filter(v => v.lang === lang && inst.has(v.key)).map(voiceObj) : [],
    set onChange(f) { onChange = f || (() => { }); },
    stopTest() { if (tester) { tester.stop(); tester = null; } }
  };
})();
