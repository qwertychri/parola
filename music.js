/* Parola: background music while reading, alone or under the voice (the same pieces as the Android app).
   The included pieces end with a tail after `loop` seconds: the next round starts over that tail, so there is no gap.
   They play through Web Audio because on iPhone and iPad a web page can't change the volume of an <audio>. */
const Music = (() => {
  const INCLUDED = [
    ['pianoforte', 'Pianoforte', 'lento e tranquillo', 72.381], ['pioggia', 'Pioggia', 'pioggia sui vetri e piano lontano', 68.571],
    ['chitarra', 'Chitarra', 'arpeggio leggero', 69.12], ['lofi', 'Lo-fi', 'ritmo morbido per concentrarsi', 77.838],
    ['carillon', 'Carillon', 'dolce, da favola', 59.52], ['nebbia', 'Nebbia', 'solo suoni lunghi, il meno invadente', 72],
    ['archi', 'Archi', 'caldi e un po\' malinconici', 66.207], ['mare', 'Mare', 'onde e arpa', 72]
  ].map(([id, name, about, loop]) => ({ id, name, about, loop }));
  const BETWEEN = 1.5, FADE = 0.7, KEY = 'parola.music';
  const S = { on: false, playlist: false, shuffle: false, always: false, vol: 65, voiceVol: 40, one: 'pianoforte', list: INCLUDED.map(t => t.id) };
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } };
  const ok = !!(window.AudioContext || window.webkitAudioContext);

  let own = [];                       // the user's own pieces: {id, name, about, blob}
  let screen = false, held = true, pages = false, wanted = false, voice = false;
  let onChange = () => { }, onError = () => { };
  let ac = null, master = null, watch = 0, sleepT = 0, session = 0, failures = 0, order = [];
  let now = null, next = null;        // {track, node, at} or {track, el}

  /* the user's own music, in its own database so the books are never touched */
  let dbP = null;
  function store(mode, fn) {
    if (!dbP) { dbP = new Promise((res, rej) => { const r = indexedDB.open('parola-music', 1); r.onupgradeneeded = () => r.result.createObjectStore('tracks', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); dbP.catch(() => { dbP = null; }); }
    return dbP.then(d => new Promise((res, rej) => { const tx = d.transaction('tracks', mode), r = fn(tx.objectStore('tracks')); tx.oncomplete = () => res(r.result); tx.onerror = tx.onabort = () => rej(tx.error); }));
  }
  const loaded = ok ? store('readonly', s => s.getAll()).then(l => { own = l; onChange(); }).catch(() => { }) : Promise.resolve();

  const tracks = () => INCLUDED.concat(own);
  const byId = id => tracks().find(t => t.id === id);
  function chosen() {
    const ids = S.playlist ? tracks().map(t => t.id).filter(id => S.list.includes(id)) : byId(S.one) ? [S.one] : [];
    return ids.length ? ids : [INCLUDED[0].id];
  }
  function queue() {
    const ids = chosen();
    if (!S.playlist || !S.shuffle) return ids;
    if (order.length !== ids.length || !ids.every(i => order.includes(i))) { order = ids; for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } }
    return order;
  }
  const following = id => { const q = queue(); return q[(q.indexOf(id) + 1) % q.length]; };

  /* players */
  function context() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
    }
    return ac;
  }
  // must run inside a tap on iPhone and iPad; harmless otherwise
  function wake() {
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) { }
    const c = context();
    if (c.state !== 'running') c.resume().catch(() => { });
  }
  const files = new Map();            // decoded pieces, at most the current and the next one
  function decoded(t) {
    if (!files.has(t.id)) {
      const pr = fetch('music/' + t.id + '.m4a').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
        .then(b => new Promise((res, rej) => { const q = context().decodeAudioData(b, res, rej); if (q && q.catch) q.catch(rej); }));
      pr.catch(() => files.delete(t.id));
      files.set(t.id, pr);
      while (files.size > 2) files.delete(files.keys().next().value);
    }
    const pr = files.get(t.id); files.delete(t.id); files.set(t.id, pr);  // most recent last
    return pr;
  }
  let el = null;                      // the user's pieces can be long: they stream from the file instead of being decoded
  function element() {
    if (!el) {
      el = new Audio(); el.setAttribute('playsinline', '');
      context().createMediaElementSource(el).connect(master);
      el.onended = () => { if (now && now.el) step(); };
      el.onerror = () => { if (now && now.el) failed(session); };
    }
    return el;
  }
  function silence(d) {
    if (!d) return;
    if (d.node) { try { d.node.stop(); } catch (e) { } }
    if (d.tail) { try { d.tail.stop(); } catch (e) { } }
    if (d.el) { d.el.pause(); if (d.url) URL.revokeObjectURL(d.url); d.url = null; }
  }
  function node(buf, at) { const n = ac.createBufferSource(); n.buffer = buf; n.connect(master); n.start(at); return n; }

  /** Leaves what sounds now and starts another piece. */
  function start(id) {
    const t = byId(id) || INCLUDED[0], s = ++session, c = context();
    silence(now); if (next) silence(next); next = null;
    now = { track: t };
    clearInterval(watch); watch = setInterval(look, 500);
    onChange();
    if (t.blob) { playOwn(t); return; }
    decoded(t).then(buf => {
      if (s !== session) return;
      failures = 0;
      now.at = c.currentTime + 0.05; now.node = node(buf, now.at);
    }).catch(() => failed(s));
  }
  function playOwn(t) {
    const e = element(), s = session;
    now.el = e; now.url = URL.createObjectURL(t.blob); e.src = now.url;
    if (wanted) e.play().then(() => { failures = 0; }).catch(err => { if (err && err.name === 'NotAllowedError') needTap = true; else if (!(err && err.name === 'AbortError')) failed(s); });
  }
  function failed(s) {
    if (s !== session || !now) return;
    const id = now.track.id;
    silence(now); now = null; session++;
    if (++failures >= Math.max(2, chosen().length)) { failures = 0; setOn(false); onError(navigator.onLine === false ? 'Senza internet posso suonare solo i brani già ascoltati.' : 'Non riesco a suonare la musica scelta.'); }
    else start(following(id));
  }
  /** Books the next round, or the next piece, a few seconds before it is due. */
  function look() {
    if (!wanted || !now || !now.node || next || ac.state !== 'running') return;
    const to = byId(following(now.track.id)) || INCLUDED[0], due = now.at + now.track.loop + (to.id === now.track.id ? 0 : BETWEEN);
    if (due - ac.currentTime > 8) return;
    const s = session, mine = next = { track: to };
    if (to.blob) { mine.at = due; swapAt(mine, s); return; }
    decoded(to).then(buf => {
      if (s !== session || next !== mine) return;
      mine.at = Math.max(due, ac.currentTime + 0.05); mine.node = node(buf, mine.at);
      swapAt(mine, s);
    }).catch(() => { if (next === mine) { next = null; if (to.id !== now.track.id) { silence(now); now = { track: to }; failed(s); } } });
  }
  // the clock of the audio stops with the music, so look at it instead of using a long timer
  function swapAt(d, s) {
    const iv = setInterval(() => {
      if (s !== session || next !== d) { clearInterval(iv); return; }
      if (ac.currentTime < d.at) return;
      clearInterval(iv);
      if (d.track.blob) { step(d.track.id); return; }
      d.tail = now.node; now = d; next = null; onChange();
    }, 100);
  }
  const step = id => { const t = id || following(now.track.id); if (now.el || byId(t).blob) start(t); };

  /* volume: on under the voice it goes down */
  function level() {
    if (!ac) return;
    const v = (voice ? S.voiceVol : S.vol) / 100, g = master.gain, t = ac.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(wanted ? v * v : 0, t + FADE);
  }

  let needTap = false;
  function refresh() {
    if (!ok) return;
    const want = S.on && !held && screen && !document.hidden;
    if (want !== wanted) {
      wanted = want; clearTimeout(sleepT);
      if (want) {
        wake();
        if (!now) start(S.playlist ? queue()[0] : chosen()[0]);
        else if (now.el) now.el.play().catch(() => { needTap = true; });
      } else sleepT = setTimeout(() => {
        if (now && now.el) now.el.pause();
        if (ac && ac.state === 'running') ac.suspend().catch(() => { });
      }, document.hidden ? 0 : FADE * 1000 + 80);
    }
    level();
    onChange();
  }
  if (ok) {
    document.addEventListener('visibilitychange', refresh);
    // the browser starts sound only from a tap, and a call can stop it: the next tap brings it back
    for (const ev of ['pointerup', 'keydown']) document.addEventListener(ev, () => {
      if (!wanted) return;
      if (ac && ac.state !== 'running') wake();
      if (needTap && now && now.el) { needTap = false; now.el.play().catch(() => { }); }
    }, true);
  }

  function setOn(on) { S.on = on; held = !on; save(); if (on) failures = 0; refresh(); }
  function listChanged() {
    order = []; save();
    if (next) { silence(next); next = null; }
    if (now && !chosen().includes(now.track.id)) { if (wanted) start(chosen()[0]); else { silence(now); now = null; session++; } }
    onChange();
  }
  return {
    ok, S, loaded, tracks, chosen, setOn,
    sounding: () => wanted,
    current: () => wanted && now ? now.track.id : null,
    set onChange(f) { onChange = f || (() => { }); },
    set onError(f) { onError = f; },
    /** Tap on a piece: choose it, or put it in / take it out of the playlist. */
    tap(id) {
      if (!S.playlist) { S.one = id; save(); wake(); if (!now || now.track.id !== id) start(id); setOn(true); return; }
      const ids = chosen();
      if (!ids.includes(id)) ids.push(id); else if (ids.length > 1) ids.splice(ids.indexOf(id), 1);
      S.list = ids; listChanged();
    },
    set(k, v) { S[k] = v; save(); if (k === 'playlist' || k === 'shuffle') listChanged(); else level(); },
    async add(file) {
      const url = URL.createObjectURL(file);
      try {
        await new Promise((res, rej) => { const a = new Audio(); a.preload = 'metadata'; a.onloadedmetadata = res; a.onerror = () => rej(new Error('formato')); setTimeout(() => rej(new Error('tempo')), 8000); a.src = url; });
      } finally { URL.revokeObjectURL(url); }
      const t = { id: 'own:' + Date.now() + Math.random().toString(36).slice(2, 6), name: file.name.replace(/\.[^.]+$/, ''), about: 'aggiunto da te', blob: file };
      await store('readwrite', s => s.put(t));
      own.push(t);
      return t.id;
    },
    async remove(id) { await store('readwrite', s => s.delete(id)); own = own.filter(t => t.id !== id); S.list = S.list.filter(i => i !== id); listChanged(); },
    /** The reader opened or closed; simple = reading by pages, which has no play button to wait for. */
    open(simple) { screen = true; pages = !!simple; held = !pages && !S.always; refresh(); },
    close() { screen = false; refresh(); },
    pages(simple) { if (pages === !!simple) return; pages = !!simple; if (pages) held = false; refresh(); },
    /** The words started or stopped running; withVoice = read aloud. */
    reading(on, withVoice) { voice = !!(on && withVoice); if (on) held = false; else if (!S.always && !pages) held = true; refresh(); },
    debug: () => ({ wanted, held, screen, pages, voice, state: ac && ac.state, gain: master && master.gain.value, now: now && now.track.id, at: now && now.at, next: next && next.track.id, nextAt: next && next.at, time: ac && ac.currentTime, el: now && now.el && { paused: now.el.paused, t: now.el.currentTime }, files: files.size }),
    debugContext: () => context(), debugMaster: () => master
  };
})();
