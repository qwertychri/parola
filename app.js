/* Parola web – lettore EPUB parola per parola. */
'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Math.round(n).toLocaleString('it-IT');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const VERSION = '2.7';

/* ---------- storage ---------- */
const mem = {};
const LS = {
  get(k, d) { try { const v = localStorage.getItem('parola.' + k); return v == null ? (k in mem ? mem[k] : d) : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
  set(k, v) { mem[k] = v; try { localStorage.setItem('parola.' + k, JSON.stringify(v)); } catch (e) { } },
  del(k) { delete mem[k]; try { localStorage.removeItem('parola.' + k); } catch (e) { } }
};
let dbP = null;
function db() {
  if (!dbP) dbP = new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open('parola', 2); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['books', 'data', 'blobs', 'covers', 'files']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onblocked = () => toast('Per aggiornare Parola chiudi le altre schede o finestre di Parola aperte, poi ricarica questa pagina.', 15000);
    r.onsuccess = () => {
      const d = r.result;
      // a newer Parola opened in another tab needs the database: let it, and reload into the new version
      d.onversionchange = () => { d.close(); dbP = null; toast('Parola è stata aggiornata in un\'altra scheda: ricarico…'); setTimeout(() => location.reload(), 900); };
      res(d);
    };
    r.onerror = () => rej(r.error);
  });
  return dbP;
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode), st = tx.objectStore(store);
    const r = fn(st);
    tx.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('Spazio esaurito?'));
  });
}
const dbGet = (s, k) => idb(s, 'readonly', st => st.get(k));
const dbPut = (s, k, v) => idb(s, 'readwrite', st => st.put(v, k));
const dbDel = (s, k) => idb(s, 'readwrite', st => st.delete(k));
const dbAll = s => idb(s, 'readonly', st => st.getAll());
const dbDelPrefix = (s, p) => idb(s, 'readwrite', st => st.delete(IDBKeyRange.bound(p, p + '￿')));

/* ---------- prefs ---------- */
const DEF = { wpm: 300, size: 56, wordFont: 0, ctxFont: 1, ctxSize: 20, ctxLh: 1.5, ctxMar: 24, ctxJust: false, bg: 0, accent: 0, pause: 3, smart: true, ramp: true, pivot: true,
  imgSec: 6, imgPause: false, hideBtn: false, resumeBack: 5, textMode: false, view: '', sSize: 22, sLh: 1.45, sMar: 32, sJust: true, sFont: 1, textCol: 0, guides: true, tts: false, ttsLang: 'auto', voice_it: '', voice_en: '', sizeChosen: false, fitLong: false, mvOn: false, mvChars: false, mailTo: '' };
const P = Object.assign({}, DEF, LS.get('prefs', {}));
const save = () => LS.set('prefs', P);

const BG_NAMES = ['Grafite', 'Nero', 'Blu notte', 'Viola notte', 'Verde notte', 'Cioccolato', 'Bianco', 'Seppia', 'Grigio chiaro', 'Azzurro chiaro'];
const BG = ['#141414', '#000000', '#0e1a2b', '#1b1028', '#0f1f17', '#21170f', '#fafaf7', '#f3ead7', '#e4e4e4', '#e6f0fa'];
const AC_NAMES = ['Corallo', 'Arancione', 'Rosso', 'Viola', 'Blu', 'Azzurro', 'Turchese', 'Verde', 'Giallo', 'Rosa'];
const AC = ['#ff5a4f', '#ff8a1f', '#e53935', '#9c5cff', '#3d7bff', '#29b6f6', '#14c9a8', '#43a047', '#ffc21a', '#ff4fa3'];
const FACES = [['Atkinson Hyperlegible', 'Atkinson, system-ui, sans-serif'], ['Literata', 'Literata, Georgia, serif'], ['Merriweather', 'Merriweather, Georgia, serif'],
  ['Source Serif', 'SourceSerif, Georgia, serif'], ['Lexend', 'Lexend, system-ui, sans-serif'], ['Sans di sistema', 'system-ui, -apple-system, sans-serif'], ['Serif di sistema', 'ui-serif, "New York", Georgia, serif']];
const PAUSE_NAMES = ['nessuna', 'minime', 'molto brevi', 'brevi', 'medie', 'normali', 'normali+', 'lunghe', 'lunghe+', 'molto lunghe', 'massime'];

/* colours for the word and the text around it: automatic, soft grey, cream, or a light/dark tint of any accent */
function textColors() {
  const bg = BG[P.bg] || BG[0], light = lum(bg) > 0.5, ink = light ? '#151515' : '#ededed';
  const out = [['Automatico', ink], ['Grigio tenue', blend(bg, ink, 0.72)], [light ? 'Marrone' : 'Crema', light ? '#4a3a28' : '#e6d8bc']];
  AC.forEach((a, i) => out.push([AC_NAMES[i] + (light ? ' scuro' : ' chiaro'), light ? blend(a, '#000000', 0.45) : blend(a, '#ffffff', 0.55)]));
  return out;
}
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = h => { const [r, g, b] = rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const blend = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v * (1 - t) + y[i] * t).toString(16).padStart(2, '0')).join(''); };
let C = {};
const R = { book: null, meta: null, pos: 0, playing: false, timer: 0, ramp: 0, imgK: -1, closedK: -1, imgLeft: 0, back: null, ctxA: -1, ctxB: -1, lastSave: 0, playStart: 0, wordsRead: 0, urls: new Map() };
function applyTheme() {
  const bg = BG[P.bg] || BG[0], light = lum(bg) > 0.5, ink = light ? '#151515' : '#ededed';
  C = { bg, ink, dim: blend(bg, ink, 0.55), acc: AC[P.accent] || AC[0], panel: blend(bg, ink, light ? 0.05 : 0.07), btn: blend(bg, ink, light ? 0.10 : 0.13), light };
  C.onacc = lum(C.acc) > 0.62 ? '#151515' : '#ffffff';
  const tc = textColors();
  C.word = (tc[P.textCol] || tc[0])[1];
  document.documentElement.style.setProperty('--word', C.word);
  const r = document.documentElement.style;
  for (const k of ['bg', 'ink', 'dim', 'acc', 'panel', 'btn', 'onacc']) r.setProperty('--' + k, C[k]);
  document.documentElement.style.colorScheme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]').content = bg;
  r.setProperty('--cfont', FACES[P.ctxFont][1]);
  r.setProperty('--csz', P.ctxSize + 'px');
  r.setProperty('--clh', P.ctxLh);
  r.setProperty('--mar', P.ctxMar + 'px');
  r.setProperty('--cal', P.ctxJust ? 'justify' : 'left');
  if (R.book) drawWord();
  Simple.restyle();
}

/* ---------- ui helpers ---------- */
let toastT = 0;
function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 2600);
}
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    if (k === 'class') e.className = attrs[k];
    else if (k === 'text') e.textContent = attrs[k];
    else if (k === 'html') e.innerHTML = attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
    else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const sheets = [];
function sheet(title, body, buttons, opts) {
  opts = opts || {};
  const ov = el('div', { class: 'ov' + (opts.clear ? ' clear' : '') });
  const sh = el('div', { class: 'sheet', role: 'dialog', 'aria-label': title });
  if (title) sh.append(el('h2', { text: title }));
  const b = el('div', { class: 'body' }); b.append(body); sh.append(b);
  let closed = false;
  const close = () => { if (closed) return; closed = true; ov.remove(); const i = sheets.indexOf(close); if (i >= 0) sheets.splice(i, 1); if (opts.onClose) opts.onClose(); };
  const foot = el('div', { class: 'foot' });
  for (const bt of (buttons || [{ t: 'Chiudi' }])) foot.append(el('button', { class: bt.pri ? 'pri' : '', text: bt.t, onclick: () => { if (!bt.fn || bt.fn() !== false) close(); } }));
  sh.append(foot);
  ov.append(sh);
  ov.addEventListener('pointerdown', e => { ov._down = e.target === ov; });
  ov.addEventListener('click', e => { if (e.target === ov && ov._down) close(); ov._down = false; });
  $('sheets').append(ov);
  sheets.push(close);
  return { close, body: b, sheet: sh };
}
function confirmSheet(title, msg, okText, fn) {
  sheet(title, el('p', { text: msg }), [{ t: 'Annulla' }, { t: okText, pri: true, fn }]);
}
function askText(title, value, placeholder, fn, multiline) {
  const inp = multiline ? el('textarea', { placeholder }) : el('input', { type: 'text', placeholder });
  inp.value = value || '';
  inp.style.width = '100%';
  const s = sheet(title, inp, [{ t: 'Annulla' }, { t: 'Salva', pri: true, fn: () => fn(inp.value.trim()) }]);
  if (!multiline) inp.addEventListener('keydown', e => { if (e.key === 'Enter') { fn(inp.value.trim()); s.close(); } });
  setTimeout(() => inp.focus(), 50);
}
function slider(label, min, max, step, val, fmt, onInput) {
  const sp = el('span', { text: fmt(val) });
  const r = el('input', { type: 'range', min, max, step, value: val, 'aria-label': label });
  r.addEventListener('input', () => { const v = +r.value; sp.textContent = fmt(v); onInput(v); });
  return el('div', { class: 'field' }, el('label', null, label, sp), r);
}
function seg(label, items, cur, onPick) {
  const box = el('div', { class: 'seg' });
  items.forEach((t, i) => {
    const b = el('button', { class: i === cur ? 'on' : '', text: t, onclick: () => { for (const x of box.children) x.classList.remove('on'); b.classList.add('on'); onPick(i); } });
    box.append(b);
  });
  return el('div', { class: 'field' }, label ? el('label', null, label) : null, box);
}
function check(label, val, fn) {
  const c = el('input', { type: 'checkbox' }); c.checked = !!val;
  c.addEventListener('change', () => fn(c.checked));
  return el('label', { class: 'check' }, c, label);
}
function longPress(node, fn, ms) {
  let t = 0, x = 0, y = 0;
  node.addEventListener('pointerdown', e => { x = e.clientX; y = e.clientY; clearTimeout(t); t = setTimeout(() => { node._lp = true; fn(e); }, ms || 550); });
  node.addEventListener('pointermove', e => { if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 12) clearTimeout(t); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(ev, () => clearTimeout(t));
  node.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(t); if (!node._lp) { node._lp = true; fn(e); } });
  node.addEventListener('click', e => { if (node._lp) { e.stopPropagation(); e.preventDefault(); node._lp = false; } }, true);
}
const fold = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function fmtMin(m) { m = Math.max(0, Math.round(m)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
const SENT_END = /[.!?…]["'»”’)\]]*$/;

/* ---------- library ---------- */
let BOOKS = [];
let shelves = LS.get('shelves', []);
let curShelf = LS.get('curShelf', 'all');
const coverURLs = new Map();
const progressOf = b => { const p = LS.get('p_' + b.id, 0); return b.finished ? 1 : (b.words > 1 ? p / (b.words - 1) : 0); };
const COVER_COLS = ['#7a3b2e', '#2e4a7a', '#3e6b48', '#6b3e6b', '#7a6230', '#2e6b6b', '#5a2e7a', '#7a2e4a'];

async function loadLibrary() {
  try { BOOKS = await dbAll('books'); } catch (e) { BOOKS = []; toast('Questo browser non permette di salvare i libri: ' + (e && e.message || e), 5000); }
  renderLibrary();
}
function renderStats() {
  const st = LS.get('stats', { days: {}, words: 0, ms: 0 });
  const t = st.days[today()] || 0;
  $('stats').textContent = st.words ? `Oggi ${nf(t)} parole · Totale ${nf(st.words)} · Media ${nf(st.ms ? st.words / (st.ms / 60000) : 0)} parole/min` : '';
}
function renderShelves() {
  const box = $('shelves'); box.innerHTML = '';
  if (curShelf !== 'all' && !shelves.some(s => s.id === curShelf)) curShelf = 'all';
  const mk = (id, name) => {
    const b = el('button', { class: curShelf === id ? 'on' : '', text: name, onclick: () => { curShelf = id; LS.set('curShelf', id); renderLibrary(); } });
    if (id !== 'all') longPress(b, () => shelfMenu(id));
    return b;
  };
  box.append(mk('all', 'Tutti i libri'));
  for (const s of shelves) box.append(mk(s.id, s.name));
  box.append(el('button', { text: '+ Nuova libreria', onclick: () => newShelf() }));
}
function newShelf(after) {
  askText('Nuova libreria', '', 'Nome, per esempio Da leggere', name => {
    if (!name) return;
    const s = { id: 's' + Date.now().toString(36), name }; shelves.push(s); LS.set('shelves', shelves);
    if (after) after(s); else { curShelf = s.id; LS.set('curShelf', s.id); }
    renderLibrary();
  });
}
function shelfMenu(id) {
  const s = shelves.find(x => x.id === id); if (!s) return;
  const list = el('div', { class: 'list' },
    el('button', { text: 'Rinomina', onclick: () => { m.close(); askText('Rinomina libreria', s.name, '', n => { if (n) { s.name = n; LS.set('shelves', shelves); renderLibrary(); } }); } }),
    el('button', { text: 'Elimina libreria (i libri restano)', onclick: () => {
      m.close();
      confirmSheet('Eliminare «' + s.name + '»?', 'I libri restano in «Tutti i libri».', 'Elimina', async () => {
        shelves = shelves.filter(x => x.id !== id); LS.set('shelves', shelves);
        for (const b of BOOKS) if ((b.shelves || []).includes(id)) { b.shelves = b.shelves.filter(x => x !== id); await dbPut('books', b.id, b); }
        renderLibrary();
      });
    } }));
  const m = sheet(s.name, list);
}
async function coverURL(b) {
  if (coverURLs.has(b.id)) return coverURLs.get(b.id);
  let u = null;
  try { const blob = await dbGet('covers', b.id); if (blob) u = URL.createObjectURL(blob); } catch (e) { }
  coverURLs.set(b.id, u);
  return u;
}
function renderLibrary() {
  renderShelves(); renderStats();
  try { Sync.soon(2000); } catch (e) { }
  const q = fold($('q').value || ''), sort = $('sort').value;
  let list = BOOKS.filter(b => curShelf === 'all' || (b.shelves || []).includes(curShelf));
  if (q) list = list.filter(b => fold(b.title + ' ' + b.author).includes(q));
  const cmp = {
    recent: (a, b) => (b.lastRead || b.added) - (a.lastRead || a.added), added: (a, b) => b.added - a.added,
    title: (a, b) => a.title.localeCompare(b.title, 'it'), author: (a, b) => (a.author || '').localeCompare(b.author || '', 'it'), progress: (a, b) => progressOf(b) - progressOf(a)
  }[sort] || ((a, b) => b.added - a.added);
  list.sort(cmp);
  const g = $('grid'); g.innerHTML = '';
  $('empty').hidden = BOOKS.length > 0;
  if (!BOOKS.length) {
    const ios = /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('installHint').textContent = ios && !standalone ? 'Per averla come app: in Safari tocca il pulsante Condividi e poi «Aggiungi alla schermata Home».' : '';
  }
  if (BOOKS.length && !list.length) g.append(el('p', { class: 'dim', text: q ? 'Nessun libro trovato.' : 'Questa libreria è vuota. Apri il menu di un libro e scegli «Librerie…» per aggiungerlo.' }));
  for (const b of list) {
    const pct = progressOf(b);
    const cov = el('div', { class: 'cover' });
    const gen = el('div', { class: 'gen' }, b.title, el('small', { text: b.author || '' }));
    let hsh = 0; for (const ch of b.title) hsh = (hsh * 31 + ch.charCodeAt(0)) | 0;
    gen.style.background = COVER_COLS[Math.abs(hsh) % COVER_COLS.length];
    cov.append(gen);
    coverURL(b).then(u => { if (u) { cov.innerHTML = ''; cov.append(el('img', { src: u, alt: '' })); } });
    const more = el('button', { class: 'more', 'aria-label': 'Menu del libro', html: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" class="f"/><circle cx="12" cy="12" r="1.6" class="f"/><circle cx="19" cy="12" r="1.6" class="f"/></svg>', onclick: e => { e.stopPropagation(); bookMenu(b); } });
    const card = el('div', { class: 'card', tabindex: 0, role: 'button', 'aria-label': b.title, onclick: () => openBook(b), onkeydown: e => { if (e.key === 'Enter') openBook(b); } },
      cov, more, b.finished ? el('span', { class: 'done', text: 'Finito' }) : null,
      el('div', { class: 't', text: b.title }), el('div', { class: 'a', text: (b.author || '—') + ' · ' + Math.round(pct * 100) + '%' }),
      el('div', { class: 'pbar' }, el('i', { style: 'width:' + (pct * 100).toFixed(1) + '%' })));
    longPress(card, () => bookMenu(b));
    g.append(card);
  }
}
function bookMenu(b) {
  const go = fn => () => { m.close(); fn(); };
  const list = el('div', { class: 'list' },
    el('button', { text: 'Apri', onclick: go(() => openBook(b)) }),
    el('button', { text: 'Librerie…', onclick: go(() => shelvesFor(b)) }),
    el('button', { text: 'Informazioni sul libro', onclick: go(() => bookInfo(b)) }),
    el('button', { text: 'Ricomincia dall\'inizio', onclick: go(async () => { LS.set('p_' + b.id, 0); b.finished = false; await dbPut('books', b.id, b); renderLibrary(); }) }),
    el('button', { text: b.finished ? 'Segna come non finito' : 'Segna come finito', onclick: go(async () => { b.finished = !b.finished; await dbPut('books', b.id, b); renderLibrary(); }) }),
    el('button', { text: 'Elimina libro', onclick: go(() => confirmSheet('Eliminare «' + b.title + '»?', 'Il libro, la posizione e i segnalibri verranno cancellati da questo dispositivo.', 'Elimina', () => { deleteBook(b); })) }));
  const m = sheet(b.title, list);
}
function shelvesFor(b) {
  const body = el('div');
  const draw = () => {
    body.innerHTML = '';
    if (!shelves.length) body.append(el('p', { class: 'note', text: 'Non hai ancora librerie. Creane una qui sotto.' }));
    for (const s of shelves) body.append(check(s.name, (b.shelves || []).includes(s.id), async v => {
      b.shelves = (b.shelves || []).filter(x => x !== s.id); if (v) b.shelves.push(s.id);
      await dbPut('books', b.id, b); renderLibrary();
    }));
    body.append(el('button', { text: '+ Nuova libreria', style: 'margin-top:10px', onclick: () => newShelf(async s => { b.shelves = (b.shelves || []).concat(s.id); await dbPut('books', b.id, b); draw(); }) }));
  };
  draw();
  sheet('Librerie di «' + b.title + '»', body);
}
function bookInfo(b) {
  const rows = [['Titolo', b.title], ['Autore', b.author || '—'], ['Lingua', b.language || '—'], ['Parole', nf(b.words)], ['Capitoli', nf(b.chapters || 0)],
    ['Tempo di lettura', fmtMin(b.words / P.wpm) + ' a ' + P.wpm + ' parole/min'], ['Letto', Math.round(progressOf(b) * 100) + '%'], ['Aggiunto il', new Date(b.added).toLocaleDateString('it-IT')]];
  sheet('Informazioni', el('div', { class: 'list' }, rows.map(([k, v]) => el('div', { class: 'row' }, el('span', { class: 'dim', style: 'width:9em;flex:none', text: k }), el('span', { text: v })))));
}
async function deleteBook(b) {
  try { await dbDel('books', b.id); await dbDel('data', b.id); await dbDel('covers', b.id); await dbDel('files', b.id); await dbDelPrefix('blobs', b.id + '|'); } catch (e) { }
  LS.del('p_' + b.id); LS.del('m_' + b.id); LS.del('back_' + b.id);
  BOOKS = BOOKS.filter(x => x.id !== b.id);
  renderLibrary();
  Sync.soon(500);
}
/* Adds one EPUB to the library. The id is the start of the file's MD5, the same id the Android app uses, so the
   same book is recognised on every device. Returns { meta, dup }. */
async function addBookBuffer(buf, opts) {
  opts = opts || {};
  const id = opts.id || md5hex(buf).slice(0, 16);
  const have = BOOKS.find(b => b.id === id);
  if (have) return { meta: have, dup: true };
  const { book, blobs, cover } = await Epub.parse(buf);
  if (!opts.id) {
    const dup = BOOKS.find(b => b.title === book.title && b.author === book.author && b.words === book.words.length);
    if (dup) return { meta: dup, dup: true };
  }
  const meta = Object.assign({ id, title: book.title, author: book.author, language: book.language, words: book.words.length, chapters: book.chapters.length, added: Date.now(), lastRead: 0, shelves: curShelf !== 'all' ? [curShelf] : [], finished: false }, opts.meta || {});
  meta.id = id; meta.words = book.words.length; meta.chapters = book.chapters.length; meta.language = book.language;
  await dbPut('files', id, new Blob([buf], { type: 'application/epub+zip' }));
  await dbPut('data', id, { words: book.words, flags: book.flags, chapters: book.chapters, images: book.images });
  for (const p in blobs) await dbPut('blobs', id + '|' + p, blobs[p]);
  if (cover) await dbPut('covers', id, cover);
  await dbPut('books', id, meta);
  BOOKS.push(meta);
  return { meta, dup: false };
}
async function importFiles(files) {
  files = Array.from(files || []).filter(f => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
  if (!files.length) { toast('Scegli un file .epub'); return; }
  let ok = 0, last = null;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    toast(`Importo ${files.length > 1 ? (i + 1) + '/' + files.length + ': ' : ''}${f.name}…`, 60000);
    try {
      const r = await addBookBuffer(await f.arrayBuffer());
      last = r.meta;
      if (r.dup) { toast('«' + r.meta.title + '» è già nella libreria'); continue; }
      ok++;
    } catch (e) {
      console.error(e);
      toast('Non riesco ad aprire ' + f.name + ': ' + (e && e.message || e), 6000);
      await new Promise(r => setTimeout(r, 2500));
    }
  }
  renderLibrary();
  if (ok) toast(ok === 1 ? 'Libro aggiunto' : ok + ' libri aggiunti');
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
  if (ok) Sync.soon(500);
  if (ok === 1 && files.length === 1 && last) openBook(last);
}

/* ---------- reader ---------- */
const W = $('word'), wctx = W.getContext('2d');
let hintText = '';

async function openBook(meta) {
  let data;
  try { data = await dbGet('data', meta.id); } catch (e) { }
  if (!data) { toast('Non trovo i dati di questo libro. Prova a importarlo di nuovo.', 4000); return; }
  await Sync.pullBook(meta.id, 2500);
  for (const u of R.urls.values()) if (u) URL.revokeObjectURL(u);
  R.urls.clear();
  R.book = { title: meta.title, language: meta.language, words: data.words, flags: data.flags instanceof Uint8Array ? data.flags : new Uint8Array(data.flags), chapters: data.chapters, images: data.images || [] };
  R.meta = meta;
  const p = LS.get('p_' + meta.id, 0);
  R.pos = clamp(p > 0 ? p - (simpleOn() ? 0 : P.resumeBack) : 0, 0, R.book.words.length - 1);
  R.back = LS.get('back_' + meta.id, null);
  R.imgK = -1; R.closedK = -1; R.ctxA = -1; R.ctxB = -1;
  meta.lastRead = Date.now(); dbPut('books', meta.id, meta).catch(() => { });
  $('lib').hidden = true; $('reader').hidden = false;
  Music.open(simpleOn());
  $('rTitle').textContent = meta.title;
  $('media').hidden = true;
  hintText = '';
  updateModeUI();
  try { await document.fonts.load('40px ' + FACES[P.wordFont][1].split(',')[0]); } catch (e) { }
  showWord();
  if (!P.sizeChosen && !simpleOn()) chooseSizeFirst();
}
function closeBook() {
  if (R.immersive) setImmersive(false);
  pause(); savePos(true);
  R.book = null;
  Music.close();
  Simple.close();
  Sync.soon(300);
  $('reader').hidden = true; $('lib').hidden = false;
  renderLibrary();
}
function savePos(force) {
  if (!R.meta || !R.book) return;
  const now = Date.now();
  if (!force && now - R.lastSave < 1500) return;
  R.lastSave = now;
  LS.set('p_' + R.meta.id, R.pos);
}
const isPara = i => i >= 0 && i < R.book.flags.length && (R.book.flags[i] & 1);
const isHead = i => i >= 0 && i < R.book.flags.length && (R.book.flags[i] & 2);
function chapterAt(i) { const ch = R.book.chapters; let c = 0; for (let k = 0; k < ch.length; k++) { if (ch[k].startWord <= i) c = k; else break; } return c; }
function chapterRange(i) { const ch = R.book.chapters, c = chapterAt(i); return [ch[c].startWord, c + 1 < ch.length ? ch[c + 1].startWord : R.book.words.length, c]; }

/* word drawing: the focus letter always sits at 40% of the width */
function pivotIndex(w) {
  let s = 0, e = w.length; const ok = ch => /[\p{L}\p{N}]/u.test(ch);
  while (s < e && !ok(w[s])) s++;
  while (e > s && !ok(w[e - 1])) e--;
  const len = e - s;
  if (len <= 0) return Math.min(w.length - 1, Math.max(0, w.length >> 1));
  const p = len <= 1 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : len <= 13 ? 3 : 4;
  let idx = s + p;
  if (!ok(w[idx])) { if (idx + 1 < e && ok(w[idx + 1])) idx++; else if (idx - 1 >= s) idx--; }
  return idx;
}
function drawWord() {
  if (!R.book || simpleOn()) return;
  const w = W.clientWidth || window.innerWidth, size = P.size, h = Math.round(size * 2.2);
  const dpr = Math.max(0.25, Math.min(window.devicePixelRatio || 1, Math.sqrt(16e6 / Math.max(1, w * h))));
  if (W.width !== Math.round(w * dpr) || W.height !== Math.round(h * dpr)) { W.width = Math.round(w * dpr); W.height = Math.round(h * dpr); W.style.height = h + 'px'; }
  const c = wctx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  const margin = w * 0.04, px = w * (window.innerWidth <= 560 ? 0.47 : 0.40), cy = h / 2;
  c.strokeStyle = C.dim; c.globalAlpha = R.immersive || P.guides === false ? 0 : 0.45; c.lineWidth = 1.2;
  const gT = h * 0.12, gB = h * 0.88, tk = h * 0.10;
  c.beginPath(); c.moveTo(margin, gT); c.lineTo(w - margin, gT); c.moveTo(margin, gB); c.lineTo(w - margin, gB);
  c.moveTo(px, gT); c.lineTo(px, gT + tk); c.moveTo(px, gB - tk); c.lineTo(px, gB); c.stroke();
  c.globalAlpha = 1;
  const fam = FACES[P.wordFont][1];
  const word = R.book.words[R.pos] || '';
  if (hintText || word === '▣') {
    c.font = `${Math.round(size * 0.42)}px ${fam}`; c.fillStyle = C.dim; c.textBaseline = 'middle'; c.textAlign = 'center';
    c.fillText(hintText || 'Immagine', w / 2, cy, w - 2 * margin); c.textAlign = 'left';
    return;
  }
  const bold = isHead(R.pos) ? '700 ' : '';
  let s = size; c.font = `${bold}${s}px ${fam}`;
  c.textBaseline = 'alphabetic';
  const m0 = c.measureText('Hx');
  const asc = m0.actualBoundingBoxAscent || s * 0.72;
  const base = cy + asc / 2;
  const p = pivotIndex(word), pre = word.slice(0, p), piv = word.slice(p, p + 1), post = word.slice(p + 1);
  let preW = c.measureText(pre).width, pivW = c.measureText(piv).width, postW = c.measureText(post).width;
  let sc = 1;
  if (preW + pivW / 2 > px - margin) sc = Math.min(sc, (px - margin) / (preW + pivW / 2));
  if (postW + pivW / 2 > w - margin - px) sc = Math.min(sc, (w - margin - px) / (postW + pivW / 2));
  if (sc < 1 && P.fitLong) { s *= sc; c.font = `${bold}${s}px ${fam}`; preW = c.measureText(pre).width; pivW = c.measureText(piv).width; }
  const x0 = px - pivW / 2 - preW;
  c.fillStyle = C.word; c.fillText(pre, x0, base);
  c.fillStyle = P.pivot ? C.acc : C.word; c.fillText(piv, x0 + preW, base);
  c.fillStyle = C.word; c.fillText(post, x0 + preW + pivW, base);
}

function showWord() {
  if (!R.book) return;
  const B = R.book, n = B.words.length;
  R.pos = clamp(R.pos, 0, n - 1);
  drawWord();
  const [a, b, ci] = chapterRange(R.pos);
  $('rChap').textContent = B.chapters[ci] ? B.chapters[ci].title : '';
  const sk = $('seek'); sk.min = a; sk.max = Math.max(a, b - 1); if (!R.seeking) sk.value = R.pos;
  $('pPct').textContent = Math.floor(R.pos / Math.max(1, n - 1) * 100) + '%';
  $('pLeft').textContent = '−' + fmtMin((b - R.pos) / P.wpm);
  placeDot(a, b);
  if (simpleOn()) Simple.word(); else checkImage();
  if (ctxVisible()) renderCtx();
  savePos();
}
function placeDot(a, b) {
  const d = $('dot');
  if (R.back == null || R.back === R.pos || R.back >= R.book.words.length) { d.hidden = true; return; }
  const f = R.back < a ? 0 : R.back >= b ? 1 : (R.back - a) / Math.max(1, b - 1 - a);
  d.hidden = false;
  d.style.left = `calc(11px + (100% - 22px) * ${f.toFixed(4)})`;
  d.title = 'Torna dove eri (' + Math.floor(R.back / R.book.words.length * 100) + '%)';
}
function setBack(from) {
  R.back = from; LS.set('back_' + R.meta.id, from);
  const pill = $('back');
  pill.textContent = '↩ Torna dove eri';
  pill.hidden = false;
  clearTimeout(pill._t); pill._t = setTimeout(() => { pill.hidden = true; }, 6000);
}
function goTo(p, opts) {
  opts = opts || {};
  const was = R.playing;
  if (was) stopEngine();
  const from = R.pos;
  R.pos = clamp(p, 0, R.book.words.length - 1);
  if (!opts.noBack && Math.abs(R.pos - from) > 30) setBack(from);
  hintText = '';
  showWord();
  if (was) startEngine();
}
function jump(d) { goTo(R.pos + d, { noBack: Math.abs(d) <= 30 }); }
function sentenceStart() {
  const w = R.book.words; let i = R.pos;
  const back = () => { while (i > 0 && !isPara(i) && !SENT_END.test(w[i - 1])) i--; };
  back();
  if (R.pos - i < 3 && i > 0) { i--; back(); }
  goTo(Math.max(0, i), { noBack: true });
}

/* playback without voice */
function delayFor(i) {
  const base = 60000 / P.wpm, w = R.book.words[i] || '';
  let f = 1;
  if (w === '▣') return P.imgSec * 1000;
  if (P.smart) {
    const k = P.pause / 5;
    const core = w.replace(/["'»”’)\]*]+$/, ''), last = core.slice(-1);
    if ('.!?…'.includes(last)) f = 1 + 1.2 * k;
    else if (',;:—–'.includes(last)) f = 1 + 0.6 * k;
    const letters = (w.match(/[\p{L}\p{N}]/gu) || []).length;
    if (letters > 8) f = Math.max(f, 1 + Math.min(0.4, (letters - 8) * 0.06));
    else if (letters <= 3 && f === 1) f = 0.9;
    if (isPara(i + 1)) f = Math.max(f, 1 + 1.4 * k);
    if (isHead(i)) f = Math.max(f, 1 + 0.5 * k);
  }
  if (P.ramp && R.ramp < 6) f *= 1 + (6 - R.ramp) * 0.15;
  return base * f;
}
function tick() {
  if (!R.playing) return;
  const d = delayFor(R.pos);
  R.ramp++;
  R.timer = setTimeout(() => {
    if (!R.playing) return;
    if (R.imgLeft > 0) { R.imgLeft -= d; if (R.imgLeft <= 0) hideImage(); }
    if (R.pos >= R.book.words.length - 1) { endOfBook(); return; }
    R.pos++; R.wordsRead++;
    showWord();
    if (R.pauseNow) { R.pauseNow = false; pause(); return; }
    tick();
  }, d);
}
function endOfBook() {
  pause(); hintText = 'Fine del libro'; drawWord(); savePos(true);
  if (R.meta && !R.meta.finished) { R.meta.finished = true; dbPut('books', R.meta.id, R.meta).catch(() => { }); }
}
let wakeLock = null;
function setPlaying(on) {
  R.playing = on;
  $('playIcon').setAttribute('d', on ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 5l11 7-11 7z');
  $('bPlay').setAttribute('aria-label', on ? 'Pausa' : 'Avvia');
  $('reader').classList.toggle('reading', on);
  updateModeUI();
  Music.reading(on, P.tts);
  try {
    if (on && navigator.wakeLock && !wakeLock) navigator.wakeLock.request('screen').then(l => { wakeLock = l; l.addEventListener('release', () => { wakeLock = null; }); }).catch(() => { });
    if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
  } catch (e) { }
}
function startEngine() { R.ramp = 0; if (P.tts) Tts.start(R.pos); else tick(); }
function stopEngine() { clearTimeout(R.timer); Tts.stop(); }
function play() {
  if (!R.book || R.playing) return;
  if (R.pos >= R.book.words.length - 1) R.pos = 0;
  hintText = '';
  R.playStart = Date.now(); R.wordsRead = 0;
  setPlaying(true);
  showWord();
  startEngine();
}
function addStats(words, ms) {
  if (words <= 0 || ms <= 0) return;
  const st = LS.get('stats', { days: {}, words: 0, ms: 0 });
  st.days[today()] = (st.days[today()] || 0) + words; st.words += words; st.ms += ms;
  LS.set('stats', st);
}
function pause() {
  if (!R.playing) return;
  stopEngine();
  setPlaying(false);
  const ms = Date.now() - R.playStart;
  addStats(R.wordsRead, ms);
  R.wordsRead = 0;
  savePos(true);
  showWord();
  Sync.soon(3000);
}
const togglePlay = () => R.playing ? pause() : play();

/* images */
function imageIndexAt(i) {
  const im = R.book.images; let lo = 0, hi = im.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (im[m].wordIndex <= i) { k = m; lo = m + 1; } else hi = m - 1; }
  return k;
}
async function imgURL(path) {
  if (R.urls.has(path)) return R.urls.get(path);
  let u = null;
  try { const b = await dbGet('blobs', R.meta.id + '|' + path); if (b) u = URL.createObjectURL(b); } catch (e) { }
  R.urls.set(path, u);
  return u;
}
function checkImage() {
  const k = imageIndexAt(R.pos);
  if (k < 0) { if (R.imgK >= 0) { $('media').hidden = true; R.imgK = -1; } return; }
  const near = R.pos - R.book.images[k].wordIndex <= 40;
  if (k !== R.imgK) {
    if (near && k !== R.closedK) showImage(k);
    else if (R.imgK >= 0) { $('media').hidden = true; R.imgK = -1; }
  }
}
async function showImage(k) {
  R.imgK = k;
  R.imgLeft = P.imgSec * 1000;
  if (R.playing && P.imgPause && R.book.words[R.pos] !== '▣') R.pauseNow = true;
  const u = await imgURL(R.book.images[k].path);
  if (R.imgK !== k || !u) return;
  $('mImg').src = u; $('media').hidden = false;
}
function hideImage() { $('media').hidden = true; R.imgLeft = 0; if (R.imgK >= 0) R.closedK = R.imgK; }

/* full screen image with zoom */
const Z = { s: 1, x: 0, y: 0, pts: new Map(), start: null, lastTap: 0, pan: null };
function zApply() { $('fullIn').style.transform = `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`; }
function openFull() {
  $('fImg').src = $('mImg').src; $('full').hidden = false; Z.s = 1; Z.x = 0; Z.y = 0; zApply();
  R.fullWasPlaying = R.playing; pause();
}
function closeFull() { $('full').hidden = true; if (R.fullWasPlaying) play(); }
{
  const f = $('full');
  const zoomAt = (mx, my, ns) => { ns = clamp(ns, 1, 8); Z.x = mx - (mx - Z.x) * (ns / Z.s); Z.y = my - (my - Z.y) * (ns / Z.s); Z.s = ns; if (Z.s === 1) { Z.x = 0; Z.y = 0; } zApply(); };
  f.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    f.setPointerCapture(e.pointerId);
    Z.pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (Z.pts.size === 2) { const [a, b] = [...Z.pts.values()]; Z.start = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s: Z.s }; }
    else if (Z.pts.size === 1) {
      const now = Date.now();
      if (now - Z.lastTap < 300) zoomAt(e.clientX, e.clientY, Z.s > 1 ? 1 : 2.5);
      Z.lastTap = now; Z.pan = [e.clientX, e.clientY];
    }
  });
  f.addEventListener('pointermove', e => {
    if (!Z.pts.has(e.pointerId)) return;
    Z.pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (Z.pts.size === 2 && Z.start) {
      const [a, b] = [...Z.pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Z.start.s * d / Z.start.d);
    } else if (Z.pts.size === 1 && Z.s > 1 && Z.pan) {
      Z.x += e.clientX - Z.pan[0]; Z.y += e.clientY - Z.pan[1]; Z.pan = [e.clientX, e.clientY]; zApply();
    }
  });
  const up = e => { Z.pts.delete(e.pointerId); if (Z.pts.size < 2) Z.start = null; Z.pan = Z.pts.size === 1 ? [...Z.pts.values()][0] : null; };
  f.addEventListener('pointerup', up); f.addEventListener('pointercancel', up);
  f.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Z.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
}

/* surrounding text */
const VIEWS = [['auto', 'Parola, e testo intorno quando è in pausa'], ['both', 'Parola e testo, sempre'], ['word', 'Solo la parola'], ['text', 'Solo il testo'], ['simple', 'Lettura semplice: pagine da sfogliare']];
const viewMode = () => P.view || (P.textMode ? 'both' : 'auto');
const ctxVisible = () => !!R.book && (!!L.editing || viewMode() === 'both' || viewMode() === 'text' || (viewMode() === 'auto' && !R.playing));
const wordVisible = () => !!L.editing || viewMode() !== 'text';
const simpleOn = () => viewMode() === 'simple' && !R.immersive;
function updateModeUI() {
  const r = $('reader');
  r.classList.toggle('reader-ctx', ctxVisible());
  r.classList.toggle('hidebtn', P.hideBtn && (viewMode() === 'auto' || viewMode() === 'word'));
  const vm = viewMode();
  r.classList.toggle('textmode', vm === 'both' || vm === 'text');
  r.classList.toggle('view-word', vm === 'word' && !L.editing);
  r.classList.toggle('view-text', vm === 'text' && !L.editing);
  $('rText').classList.toggle('on', vm !== 'auto');
  $('rTts').classList.toggle('on', P.tts);
  if (R.book) Music.pages(simpleOn());
  $('hint').textContent = R.book && !R.playing ? (matchMedia('(hover: hover) and (pointer: fine)').matches ? 'Clicca la parola o premi Spazio per iniziare · ← → una parola · ? per tutti i tasti' : 'Tocca la parola per iniziare · scorri a sinistra o a destra di una parola · tieni premuto per il menu') : '';
  $('wpm').value = P.wpm;
  $('wLbl').textContent = P.wpm + ' parole/min';
  if (ctxVisible()) renderCtx(true);
  Simple.update();
}
function renderCtx(force) {
  const B = R.book, n = B.words.length, box = $('ctx');
  if (force || R.ctxA < 0 || R.pos < R.ctxA + 20 || R.pos > R.ctxB - 80) {
    let a = Math.max(0, R.pos - 220); const lim = Math.max(0, a - 300);
    while (a > lim && !isPara(a)) a--;
    const b = Math.min(n, R.pos + 500);
    const parts = []; let open = '';
    for (let i = a; i < b; i++) {
      if (i === a || isPara(i)) { if (open) parts.push(open); const h = isHead(i); parts.push(h ? '<h3>' : '<p>'); open = h ? '</h3>' : '</p>'; }
      const w = B.words[i];
      parts.push(w === '▣' ? `<span data-i="${i}" class="pic">[immagine]</span> ` : `<span data-i="${i}">${esc(w)}</span> `);
    }
    if (open) parts.push(open);
    box.innerHTML = parts.join('');
    R.ctxA = a; R.ctxB = b; R.curSpan = null;
  }
  const s = box.querySelector(`span[data-i="${R.pos}"]`);
  if (R.curSpan && R.curSpan !== s) R.curSpan.classList.remove('cur');
  if (s) {
    s.classList.add('cur'); R.curSpan = s;
    const top = s.offsetTop - (s.offsetParent === box ? 0 : box.offsetTop), h = box.clientHeight;
    if (top < box.scrollTop + h * 0.15 || top > box.scrollTop + h * 0.7) box.scrollTop = top - h * 0.35;
  }
}
$('ctx').addEventListener('click', e => {
  const s = e.target.closest('span[data-i]'); if (!s) return;
  goTo(+s.dataset.i, { noBack: true });
});

/* gestures on the word: tap = play/pause, swipe left = previous word, swipe right = next, pinch = size, long press = menu */
{
  const box = $('wordBox'); const pts = new Map(); let st = null, lp = 0, pinch = null, handled = false;
  box.addEventListener('pointerdown', e => {
    try { box.setPointerCapture(e.pointerId); } catch (x) { }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 1) {
      st = { x: e.clientX, y: e.clientY }; handled = false;
      clearTimeout(lp); lp = setTimeout(() => { handled = true; wordMenu(); }, 600);
    } else if (pts.size === 2) {
      clearTimeout(lp); handled = true;
      const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s: P.size };
    }
  });
  box.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      { const o = P.size; P.size = Math.round(clamp(pinch.s * d / pinch.d, 10, MAXW)); keepWordCentre(o); } applyLayout();
    } else if (st && Math.abs(e.clientX - st.x) + Math.abs(e.clientY - st.y) > 12) clearTimeout(lp);
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); clearTimeout(lp);
    if (pinch) { if (!pts.size) { pinch = null; save(); } return; }
    if (!st || handled) { st = null; return; }
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (e.type === 'pointerup') {
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) jump(dx < 0 ? -1 : 1);
      else if (Math.abs(dx) + Math.abs(dy) < 14) togglePlay();
    }
    st = null;
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('contextmenu', e => e.preventDefault());
}
function sentenceAround(i) {
  const w = R.book.words; let a = i, b = i;
  while (a > 0 && !isPara(a) && !SENT_END.test(w[a - 1])) a--;
  while (b < w.length - 1 && !SENT_END.test(w[b]) && !isPara(b + 1)) b++;
  return w.slice(a, Math.min(b + 1, a + 80)).join(' ');
}
const cleanWord = w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
function copy(text) {
  try { navigator.clipboard.writeText(text).then(() => toast('Copiato'), () => toast('Non riesco a copiare')); } catch (e) { toast('Non riesco a copiare'); }
}
function bookLang() {
  if (P.ttsLang !== 'auto') return P.ttsLang;
  const l = (R.book && R.book.language || '').slice(0, 2);
  return l === 'en' ? 'en' : l === 'it' ? 'it' : (l || 'it');
}
function wordMenu(at) {
  if (!R.book) return;
  pause();
  if (at === undefined) at = R.pos;
  const w = cleanWord(R.book.words[at] || ''); if (!w) return;
  const lang = bookLang(), wl = lang === 'en' ? 'en' : 'it';
  const list = el('div', { class: 'list' },
    R.immersive ? el('button', { text: 'Esci dalla modalità immersione', onclick: () => { m.close(); setImmersive(false); } }) : null,
    el('button', { text: 'Aggiungi segnalibro qui', onclick: () => { m.close(); addBookmark(null, at); } }),
    el('button', { text: 'Copia la parola', onclick: () => { copy(w); m.close(); } }),
    el('button', { text: 'Copia la frase', onclick: () => { copy(sentenceAround(at)); m.close(); } }),
    el('a', { class: 'row', href: `https://${wl}.wiktionary.org/wiki/${encodeURIComponent(w.toLowerCase())}`, target: '_blank', rel: 'noopener', text: 'Significato (Wikizionario)' }),
    el('a', { class: 'row', href: `https://translate.google.com/?sl=auto&tl=${lang === 'it' ? 'en' : 'it'}&text=${encodeURIComponent(w)}&op=translate`, target: '_blank', rel: 'noopener', text: 'Traduci' }));
  const m = sheet('«' + w + '»', list);
}

/* reader dialogs */
function tocSheet() {
  pause();
  const ch = R.book.chapters, cur = chapterAt(R.pos), list = el('div', { class: 'list' });
  ch.forEach((c, i) => list.append(el('button', { class: i === cur ? 'cur' : '', onclick: () => { m.close(); goTo(c.startWord); } },
    el('span', null, c.title, el('span', { class: 'sub', text: Math.floor(c.startWord / R.book.words.length * 100) + '%' })))));
  const inp = el('input', { type: 'number', min: 0, max: 100, step: 'any', inputmode: 'decimal', placeholder: '%', style: 'width:110px', 'aria-label': 'Percentuale' });
  const go = () => { const v = parseFloat(String(inp.value).replace(',', '.')); if (isNaN(v)) return false; m.close(); goTo(Math.round(clamp(v, 0, 100) / 100 * (R.book.words.length - 1))); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  const pctRow = el('div', { class: 'field', style: 'display:flex;gap:8px;align-items:center' }, el('b', { text: 'Vai a' }), inp, el('button', { class: 'pri', text: 'Vai', onclick: go }));
  const m = sheet('Capitoli', el('div', null, pctRow, list));
  const c = list.children[cur]; if (c) setTimeout(() => c.scrollIntoView({ block: 'center' }), 30);
}
function snippet(i, len) {
  len = len || 1;
  const w = R.book.words, a = Math.max(0, i - 6), b = Math.min(w.length, i + len + 8);
  return w.slice(a, i).map(esc).join(' ') + ' <mark>' + w.slice(i, i + len).map(esc).join(' ') + '</mark> ' + w.slice(i + len, b).map(esc).join(' ');
}
let lastQuery = '';
function searchSheet() {
  pause();
  const inp = el('input', { type: 'search', placeholder: 'Parola o frase', style: 'flex:1', 'aria-label': 'Cerca nel libro' }); inp.value = lastQuery;
  const res = el('div', { class: 'list', style: 'margin-top:10px' });
  const run = () => {
    const q = inp.value.trim().split(/\s+/).map(fold).filter(Boolean); lastQuery = inp.value;
    res.innerHTML = ''; if (!q.length) return;
    const w = R.book.words, out = [];
    for (let i = 0; i + q.length <= w.length && out.length < 300; i++) {
      let ok = true;
      for (let k = 0; k < q.length; k++) {
        const f = fold(w[i + k]);
        const mt = q.length === 1 ? f.includes(q[0]) : k === 0 ? f.endsWith(q[k]) : k === q.length - 1 ? f.startsWith(q[k]) : f === q[k];
        if (!mt) { ok = false; break; }
      }
      if (ok) out.push(i);
    }
    res.append(el('p', { class: 'note', text: out.length ? (out.length >= 300 ? 'Primi 300 risultati' : out.length + (out.length === 1 ? ' risultato' : ' risultati')) : 'Nessun risultato' }));
    for (const i of out) res.append(el('button', { onclick: () => { m.close(); goTo(i); } }, el('span', { html: '…' + snippet(i, q.length) + '…' + `<span class="sub">${esc(R.book.chapters[chapterAt(i)].title)} · ${Math.floor(i / w.length * 100)}%</span>` })));
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  const m = sheet('Cerca nel libro', el('div', null, el('div', { style: 'display:flex;gap:8px' }, inp, el('button', { class: 'pri', text: 'Cerca', onclick: run })), res));
  if (lastQuery) run();
  setTimeout(() => inp.focus(), 50);
}
const marksOf = () => LS.get('m_' + R.meta.id, []);
function addBookmark(after, at) {
  if (at === undefined) at = R.pos;
  askText('Segnalibro', '', 'Nota (facoltativa)', note => {
    const m = marksOf(); m.push({ pos: at, note, t: Date.now() }); m.sort((a, b) => a.pos - b.pos);
    LS.set('m_' + R.meta.id, m); toast('Segnalibro aggiunto'); if (after) after();
  }, true);
}
function marksSheet() {
  pause();
  const body = el('div');
  const draw = () => {
    body.innerHTML = '';
    body.append(el('button', { class: 'pri', text: '+ Segnalibro qui', onclick: () => addBookmark(draw) }));
    const ms = marksOf();
    if (!ms.length) body.append(el('p', { class: 'note', text: 'Nessun segnalibro. Puoi aggiungerne uno anche tenendo premuta la parola.' }));
    const list = el('div', { class: 'list', style: 'margin-top:8px' });
    ms.forEach((mk, idx) => {
      list.append(el('div', { class: 'vrow' },
        el('button', { class: 'n', style: 'background:transparent;text-align:left;padding:6px 0', onclick: () => { s.close(); goTo(mk.pos); } },
          el('span', null, mk.note ? el('b', { text: mk.note }) : null, el('span', { class: 'sub', html: '…' + snippet(mk.pos) + '… · ' + Math.floor(mk.pos / R.book.words.length * 100) + '%' }))),
        el('button', { text: 'Nota', onclick: () => askText('Nota del segnalibro', mk.note, 'Nota', v => { const a = marksOf(); if (a[idx]) a[idx].note = v; LS.set('m_' + R.meta.id, a); draw(); }, true) }),
        el('button', { text: 'Elimina', onclick: () => { const a = marksOf(); a.splice(idx, 1); LS.set('m_' + R.meta.id, a); draw(); } })));
    });
    body.append(list);
  };
  draw();
  const s = sheet('Segnalibri', body);
}
function aaSheet() {
  if (simpleOn()) { simpleAa(); return; }
  const fonts = FACES.map(f => f[0]);
  pause();
  const body = el('div', null,
    el('h4', { text: 'Testo intorno' }),
    slider('Dimensione', 12, 120, 1, Math.min(P.ctxSize, 120), v => v + ' px', v => { P.ctxSize = v; save(); applyTheme(); renderCtx(); }),
    slider('Interlinea', 1, 2, 0.05, P.ctxLh, v => v.toFixed(2).replace('.', ','), v => { P.ctxLh = v; save(); applyTheme(); }),
    slider('Margini', 0, 120, 4, P.ctxMar, v => v + ' px', v => { P.ctxMar = v; save(); applyTheme(); }),
    seg('Allineamento', ['A sinistra', 'Giustificato'], P.ctxJust ? 1 : 0, i => { P.ctxJust = i === 1; save(); applyTheme(); }),
    seg('Carattere', fonts, P.ctxFont, i => { P.ctxFont = i; save(); applyTheme(); }),
    el('h4', { text: 'Parola' }),
    slider('Dimensione', 16, 400, 1, Math.min(P.size, 400), v => v + ' px', v => { P.size = v; save(); drawWord(); applyLayout(); }),
    el('p', { class: 'note', text: 'Per andare oltre 400 allarga due dita sulla parola, usa + sulla tastiera o «Disponi».' }),
    seg('Carattere', fonts, P.wordFont, i => { P.wordFont = i; save(); document.fonts.load('40px ' + FACES[i][1].split(',')[0]).catch(() => { }).then(drawWord); }));
  sheet('Testo e carattere', body, [{ t: 'Fatto' }], { clear: true });
}
function chooseSizeFirst() {
  const body = el('div', null, el('p', { text: 'Scegli quanto grande vuoi la parola. Puoi cambiarla quando vuoi da Aa o allargando due dita sulla parola.' }),
    slider('Dimensione della parola', 16, 400, 1, Math.min(P.size, 400), v => v + ' px', v => { P.size = v; drawWord(); }));
  sheet('Dimensione della parola', body, [{ t: 'Va bene', pri: true }], { clear: true, onClose: () => { P.sizeChosen = true; save(); } });
}
function colorsSheet() {
  const prev = el('div', { class: 'preview' });
  const drawPrev = () => { prev.style.background = C.bg; prev.style.color = C.word; prev.innerHTML = `le<b style="color:${C.acc}">t</b>tura`; };
  const sw = (cols, names, key, onBg, after) => {
    const box = el('div', { class: 'sw' });
    cols.forEach((c, i) => {
      const b = el('button', { class: (P[key] || 0) === i ? 'on' : '', style: 'background:' + (onBg ? C.bg : c) + (onBg ? ';color:' + c + ';font-size:26px;font-weight:700;box-shadow:inset 0 0 0 1px ' + C.btn : ''), text: onBg ? 'Aa' : '', 'aria-label': names[i], title: names[i], onclick: () => { P[key] = i; save(); applyTheme(); drawPrev(); for (const x of box.querySelectorAll('button')) x.classList.remove('on'); b.classList.add('on'); if (after) after(); } });
      box.append(el('div', null, b, el('small', { text: names[i] })));
    });
    return box;
  };
  const tBox = el('div');
  const drawText = () => { tBox.innerHTML = ''; const tc = textColors(); tBox.append(sw(tc.map(x => x[1]), tc.map(x => x[0]), 'textCol', true)); };
  drawPrev(); drawText();
  const body = el('div', null, prev, el('h4', { text: 'Sfondo' }), sw(BG, BG_NAMES, 'bg', false, drawText), el('h4', { text: 'Colore della lettera e dei pulsanti' }), sw(AC, AC_NAMES, 'accent', false, drawText),
    el('h4', { text: 'Colore del resto della parola e del testo' }), el('p', { class: 'note', text: 'Di notte un colore più tenue del bianco stanca meno gli occhi.' }), tBox);
  sheet('Colori', body, [{ t: 'Fatto' }]);
}
function feedbackSheet() {
  const kinds = [['Idea o richiesta', 'Richiesta', 'Scrivi qui la tua idea o richiesta:\n\n'], ['Segnala un problema', 'Problema', 'Cosa è successo? Cosa stavi facendo (quale libro, quale schermata)?\n\n'], ['Altro', 'Feedback', '\n\n']];
  const info = `\n\n\n---\nParola web ${VERSION} · ${navigator.userAgent}`;
  const body = el('div');
  const draw = () => {
    body.innerHTML = '';
    const to = P.mailTo;
    if (to) body.append(el('div', { class: 'list' }, kinds.map(([t, tag, hint]) => el('a', { class: 'row', href: `mailto:${encodeURIComponent(to).replace('%40', '@')}?subject=${encodeURIComponent('[Parola] ' + tag)}&body=${encodeURIComponent(hint + info)}`, text: t }))));
    const inp = el('input', { type: 'email', placeholder: 'Indirizzo email per il feedback', style: 'flex:1', 'aria-label': 'Indirizzo email per il feedback' }); inp.value = to;
    body.append(el('p', { class: 'note', text: to ? 'Si apre l\'app Mail con il messaggio pronto, oggetto «[Parola]». Se non si apre, scrivi a ' + to + '.' : 'Scrivi una volta l\'indirizzo a cui mandare idee e problemi: si aprirà l\'app Mail con il messaggio pronto, oggetto «[Parola]».' }),
      el('div', { style: 'display:flex;gap:8px;margin-top:8px' }, inp, el('button', { text: 'Salva', onclick: () => { P.mailTo = inp.value.trim(); save(); draw(); } })));
  };
  draw();
  sheet('Feedback e richieste', body);
}
/* ---------- background music ---------- */
function musicSheet() {
  const body = el('div');
  let marks = {}, power = null;
  const update = () => {
    const on = Music.S.on && Music.sounding(), cur = Music.current(), ids = Music.chosen();
    power.textContent = on ? '❚❚  Ferma' : '▶  Suona'; power.classList.toggle('on', !on);
    for (const id in marks) { marks[id].textContent = id === cur ? '♪' : ids.includes(id) ? '✓' : ''; marks[id].closest('.mrow').setAttribute('aria-pressed', ids.includes(id)); }
  };
  const draw = () => {
    const S = Music.S; body.innerHTML = ''; marks = {};
    power = el('button', { onclick: () => Music.setOn(!(Music.S.on && Music.sounding())) });
    body.append(el('div', { class: 'seg' }, power), seg('', ['Un brano che si ripete', 'Playlist'], S.playlist ? 1 : 0, i => { Music.set('playlist', i === 1); draw(); }));
    if (S.playlist) body.append(el('p', { class: 'note', text: 'I brani con la spunta suonano uno dopo l\'altro.' }));
    const list = el('div', { class: 'list' });
    for (const t of Music.tracks()) {
      marks[t.id] = el('span', { class: 'mmark' });
      const row = el('button', { class: 'mrow', onclick: () => { Music.tap(t.id); update(); } }, marks[t.id], el('span', { class: 'mname' }, t.name, el('span', { class: 'sub', text: t.about })));
      list.append(t.blob ? el('div', { class: 'mown' }, row, el('button', { class: 'ib', 'aria-label': 'Togli ' + t.name, text: '✕', onclick: () => confirmSheet('Togliere «' + t.name + '»?', 'Lo tolgo solo da Parola: il file originale resta.', 'Togli', () => { Music.remove(t.id).then(draw); }) })) : row);
    }
    const pick = el('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.aac,.wav', multiple: true, hidden: true });
    pick.onchange = async () => {
      let bad = 0; const added = [];
      for (const f of [...pick.files]) try { added.push(await Music.add(f)); } catch (e) { bad++; }
      if (bad) toast(bad === 1 ? 'Un file non si può suonare qui.' : bad + ' file non si possono suonare qui.', 4000);
      if (Music.S.playlist) added.forEach(Music.tap); else if (added.length) Music.tap(added[0]);
      draw();
    };
    body.append(list, pick, el('div', { class: 'seg' }, el('button', { text: '＋ Aggiungi un tuo brano', onclick: () => pick.click() })));
    if (S.playlist) body.append(check('Ordine casuale', S.shuffle, v => Music.set('shuffle', v)));
    body.append(slider('Volume', 0, 100, 5, S.vol, v => v + '%', v => Music.set('vol', v)), slider('Volume sotto la voce', 0, 100, 5, S.voiceVol, v => v + '%', v => Music.set('voiceVol', v)),
      check('Continua anche quando la lettura è in pausa', S.always, v => Music.set('always', v)));
    update();
  };
  draw();
  Music.onChange = () => { musicButton(); update(); };
  Music.loaded.then(draw);
  sheet('Musica di sottofondo', body, [{ t: 'Fatto' }], { clear: true, onClose: () => { Music.onChange = musicButton; } });
}
function musicButton() { $('rMusic').classList.toggle('on', Music.S.on); }
function settingsSheet() {
  pause();
  const body = el('div', null,
    slider('Velocità', 50, 1500, 10, P.wpm, v => v + ' parole/min', v => { P.wpm = v; save(); updateModeUI(); }),
    slider('Lunghezza delle pause (parola e voce)', 0, 10, 1, P.pause, v => PAUSE_NAMES[v], v => { P.pause = v; save(); }),
    check('Pause intelligenti (punteggiatura, parole lunghe, paragrafi)', P.smart, v => { P.smart = v; save(); }),
    check('Partenza graduale', P.ramp, v => { P.ramp = v; save(); }),
    check('Rimpicciolisci le parole lunghe che non entrano (altrimenti la grandezza resta fissa)', P.fitLong, v => { P.fitLong = v; save(); drawWord(); }),
    check('Righe guida sopra e sotto la parola', P.guides !== false, v => { P.guides = v; save(); drawWord(); }),
    check('Lettera di fissazione colorata', P.pivot, v => { P.pivot = v; save(); drawWord(); }),
    check('Nascondi i pulsanti durante la lettura', P.hideBtn, v => { P.hideBtn = v; save(); updateModeUI(); }),
    slider('Alla riapertura torna indietro di', 0, 30, 1, P.resumeBack, v => v + ' parole', v => { P.resumeBack = v; save(); }),
    el('h4', { text: 'Immagini' }),
    slider('Restano visibili per', 1, 30, 1, P.imgSec, v => v + ' secondi', v => { P.imgSec = v; save(); }),
    check('Metti in pausa quando arriva un\'immagine', P.imgPause, v => { P.imgPause = v; save(); }),
    el('h4', { text: 'Lettura ad alta voce' }),
    seg('Lingua della voce', ['Automatica', 'Italiano', 'Inglese'], ['auto', 'it', 'en'].indexOf(P.ttsLang), i => { P.ttsLang = ['auto', 'it', 'en'][i]; save(); }),
    el('button', { text: 'Scegli la voce…', onclick: voicesSheet }),
    el('h4', { text: 'Altro' }),
    el('div', { class: 'seg' }, Music.ok ? el('button', { text: '♪ Musica di sottofondo…', onclick: musicSheet }) : null, el('button', { text: 'Colori…', onclick: colorsSheet }), el('button', { text: 'Feedback e richieste…', onclick: feedbackSheet })),
    el('p', { class: 'note', text: `Parola web ${VERSION}. I libri sono salvati solo in questo browser, su questo dispositivo.` }));
  sheet('Impostazioni', body, [{ t: 'Fatto' }]);
}

/* ---------- multiple voices (beta): narrator, dialogue, male/female, one voice per character ---------- */
const Dlg = (() => {
  const VERBS = new Set(('disse dice dicendo rispose risponde chiese chiede domandò domanda esclamò esclama gridò grida urlò mormorò sussurrò replicò aggiunse continuò fece ' +
    'osservò spiegò ribatté ripeté sospirò concluse insistette intervenne riprese ' +
    'said says asked asks replied answered cried shouted whispered muttered exclaimed added continued called yelled murmured observed returned remarked inquired demanded sighed').split(' '));
  const PRO_M = new Set(['lui', 'egli', 'he']), PRO_F = new Set(['lei', 'ella', 'she']);
  const T_M = /^(mr|signor|sig|don|padre|fra|sir|lord|captain|capitano|dottor|conte|zio|uncle)\.?$/i, T_F = /^(mrs|miss|ms|signora|signorina|donna|madame|lady|suor|contessa|zia|aunt)\.?$/i;
  const NOT_NAME = new Set('Il La Lo Le Gli I Un Una E Ma Poi Allora Quando Mentre Se Che Non Sì No The A An He She It They Then And But When While If I We You Oh Ah Eh'.split(' '));
  const IT_M_A = new Set(['andrea', 'luca', 'nicola', 'mattia', 'elia', 'enea', 'tobia', 'battista', 'joshua', 'noah']);
  const EN_M = new Set(['charlie', 'archie', 'freddie', 'joshua', 'luca', 'jamie', 'eddie', 'ronnie', 'willie', 'jimmie']);
  const clean = w => (w || '').replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, '');
  const OPEN = { '«': '»', '“': '”', '"': '"', '‘': '’', '„': '“' };
  function guessGender(name, title, lang) {
    if (title && T_M.test(title)) return 'm';
    if (title && T_F.test(title)) return 'f';
    const n = name.toLowerCase().split(' ').pop();
    if (lang === 'en') return EN_M.has(n) ? 'm' : /(a|ine|elle|ette|een|ie)$/.test(n) ? 'f' : 'm';
    return IT_M_A.has(n) ? 'm' : /a$/.test(n) ? 'f' : 'm';
  }
  function analyze(B, lang, over) {
    const w = B.words, n = w.length, spk = new Int16Array(n).fill(-1), isP = i => B.flags[i] & 1;
    let inQ = false, close = '', dash = false;
    for (let i = 0; i < n; i++) {
      const x = w[i];
      if (isP(i)) { inQ = false; dash = false; close = ''; }
      const f = x[0];
      if (f === '—' || f === '–' || (f === '-' && x.length <= 2)) {
        if (isP(i)) { inQ = true; dash = true; } else if (dash) inQ = !inQ;
      } else if (!inQ && OPEN[f]) { inQ = true; close = OPEN[f]; dash = false; }
      else if (!inQ) { const m = x.match(/^[—–\-(]+([«“"‘„])/); if (m) { inQ = true; close = OPEN[m[1]]; dash = false; } }
      if (inQ) spk[i] = 0;
      if (inQ && !dash && close) { const t = x.replace(/[.,;:!?…)\]]+$/, ''); if (t.length > (OPEN[f] ? 1 : 0) && t.endsWith(close)) { inQ = false; close = ''; } }
    }
    // dialogue units: a run of dialogue words inside one paragraph (narration pieces in between join them)
    const chars = [], byName = new Map(), units = [];
    let i = 0;
    while (i < n) {
      if (spk[i] !== 0) { i++; continue; }
      let pa = i; while (pa > 0 && !isP(pa)) pa--;
      let pe = i + 1; while (pe < n && !isP(pe)) pe++;
      units.push({ a: i, pa, pe });
      i = pe;
    }
    const lastOf = { m: -1, f: -1 };
    const charId = (name, title) => {
      const key = name.split(' ').filter(p => !T_M.test(p) && !T_F.test(p)).join(' ').toLowerCase() || name.toLowerCase();
      if (!byName.has(key)) {
        const o = over && over[name];
        const g = o && o.g ? o.g : guessGender(name, title, lang);
        byName.set(key, chars.length); chars.push({ name, g, n: 0 });
      }
      return byName.get(key);
    };
    const find = (from, to) => {
      for (let k = from; k < to; k++) {
        if (spk[k] === 0) continue;
        if (!VERBS.has(clean(w[k]).toLowerCase())) continue;
        for (let [d, j] of [[1, k + 1], [-1, k - 1]]) {
          if (j < from || j >= to || spk[j] === 0) continue;
          let c = clean(w[j]).split(/[—–’'-]/)[0], lc = c.toLowerCase();
          if (d > 0 && /^(old|young|little|poor|il|la|lo|l|the|vecchio|vecchia|giovane|povero|povera)$/.test(lc) && j + 1 < to && spk[j + 1] !== 0) { j++; c = clean(w[j]).split(/[—–’'-]/)[0]; lc = c.toLowerCase(); }
          if (c.length < 2 || c === c.toUpperCase()) { if (!PRO_M.has(lc) && !PRO_F.has(lc)) continue; }
          if (PRO_M.has(lc)) return { g: 'm' };
          if (PRO_F.has(lc)) return { g: 'f' };
          if (/^\p{Lu}/u.test(c) && !NOT_NAME.has(c)) {
            let title = '', name = c.replace(/\.$/, '');
            if (T_M.test(c) || T_F.test(c)) { title = c; const nx = clean(w[j + d]); if (!nx || !/^\p{Lu}/u.test(nx)) continue; name = c + ' ' + nx.replace(/\.$/, ''); if (d < 0) name = nx + ' ' + c; }
            else if (d > 0 && j + 1 < to && /^\p{Lu}/u.test(clean(w[j + 1])) && !NOT_NAME.has(clean(w[j + 1])) && !/[.,;:!?]$/.test(w[j])) name = c + ' ' + clean(w[j + 1]).replace(/\.$/, '');
            else if (d < 0 && j - 1 >= from && (T_M.test(clean(w[j - 1])) || T_F.test(clean(w[j - 1])))) { title = clean(w[j - 1]); name = title + ' ' + name; }
            return { name, title };
          }
        }
      }
      return null;
    };
    let prev = [];
    units.forEach((u, ui) => {
      const hit = find(u.pa, Math.min(u.pe, u.pa + 400));
      let id = 0;
      if (hit && hit.name) { id = 3 + charId(hit.name, hit.title); }
      else if (hit && hit.g) { id = lastOf[hit.g] >= 0 && u.a - lastOf[hit.g + 'at'] < 400 ? 3 + lastOf[hit.g] : (hit.g === 'm' ? 1 : 2); }
      else if (prev.length >= 2 && prev[0].id !== prev[1].id && prev[0].id >= 3 && prev[1].id >= 3 && prev[0].pe === u.pa) id = prev[1].id;
      if (id >= 3) { const c = chars[id - 3]; c.n++; lastOf[c.g] = id - 3; lastOf[c.g + 'at'] = u.a; }
      for (let k = u.pa; k < u.pe; k++) if (spk[k] === 0) spk[k] = id === 0 ? 0 : id;
      u.id = id; prev = [u, prev[0]].filter(Boolean);
    });
    return { spk, chars };
  }
  return { analyze };
})();
const VOICE_G = { f: /alice|federica|paola|emma|elsa|isabella|samantha|karen|moira|tessa|fiona|victoria|allison|ava|susan|serena|kate|zoe|nicky|martha|catherine|zira|hazel|sandy|shelley|flo|grandma|amelie|anna|laura|sara|silvia|giulia|chiara|female|donna/i,
  m: /luca|diego|cosimo|giorgio|daniel|alex|fred|tom\b|aaron|arthur|oliver|gordon|rishi|evan|nathan|lee\b|reed|rocko|eddy|grandpa|david|mark|george|male|uomo|riccardo|marco|paolo/i };
const voiceGender = v => v.g ? v.g : VOICE_G.f.test(v.name) ? 'f' : VOICE_G.m.test(v.name) ? 'm' : '';
const charOver = () => R.meta ? LS.get('chars_' + R.meta.id, {}) : {};
function dialogueFor() {
  if (!R.book) return null;
  if (R.dlgBook !== R.book) { R.dlg = Dlg.analyze(R.book, bookLang(), charOver()); R.dlgBook = R.book; }
  return R.dlg;
}
/* voice and pitch for a speaker id: -1 narrator, 0 unknown, 1 male, 2 female, 3+ character */
function voiceForSpeaker(id, lang) {
  const all = Tts.voicesFor(lang), byURI = u => all.find(v => v.voiceURI === u);
  const narr = byURI(P['mv_' + lang + '_narr']) || Tts.pickVoice(lang);
  if (id < 0 || !P.mvOn) return { voice: narr, pitch: 1 };
  const d = dialogueFor(), ch = id >= 3 && d ? d.chars[id - 3] : null;
  const g = ch ? ch.g : id === 1 ? 'm' : id === 2 ? 'f' : 'x';
  let voice = byURI(P['mv_' + lang + '_' + g]);
  if (!voice) voice = all.find(v => voiceGender(v) === g && (!narr || v.voiceURI !== narr.voiceURI)) || (g === 'x' ? all.find(v => !narr || v.voiceURI !== narr.voiceURI) : null) || narr;
  let pitch = 1;
  if (ch && P.mvChars) {
    const o = charOver()[ch.name];
    const ov = o && o.v && byURI(o.v);
    if (ov) voice = ov;
    else {
      const same = d.chars.filter(c => c.g === ch.g && c.n > 0), k = Math.max(0, same.indexOf(ch));
      const pool = all.filter(v => voiceGender(v) === g && (!narr || v.voiceURI !== narr.voiceURI));
      if (pool.length) voice = pool[k % pool.length];
      pitch = [1, 0.88, 1.12, 0.8, 1.2][Math.floor(k / Math.max(1, pool.length)) % 5];
    }
  }
  if (narr && voice && voice.voiceURI === narr.voiceURI) pitch *= g === 'm' ? 0.75 : g === 'f' ? 1.35 : 1.15;
  return { voice, pitch: clamp(pitch, 0.5, 2) };
}
function voiceSelect(lang, key, label) {
  const sel = el('select', { 'aria-label': label, style: 'width:100%' });
  sel.append(el('option', { value: '', text: 'Automatica' }));
  for (const v of Tts.voicesFor(lang)) { const o = el('option', { value: v.voiceURI, text: v.name + (voiceGender(v) ? (voiceGender(v) === 'f' ? ' (f)' : ' (m)') : '') }); if (P[key] === v.voiceURI) o.selected = true; sel.append(o); }
  sel.onchange = () => { P[key] = sel.value; save(); };
  return el('div', { class: 'field' }, el('label', null, label), sel);
}
function charactersSheet() {
  if (!R.book) return;
  pause();
  R.dlgBook = null;
  const d = dialogueFor(), lang = bookLang(), body = el('div');
  const list = d.chars.filter(c => c.n > 0).sort((a, b) => b.n - a.n).slice(0, 40);
  if (!list.length) body.append(el('p', { class: 'note', text: 'Non ho riconosciuto personaggi in questo libro. Funziona quando il testo dice chi parla, per esempio «disse Maria».' }));
  for (const c of list) {
    const over = charOver(), o = over[c.name] || {};
    const sel = el('select', { 'aria-label': 'Voce di ' + c.name });
    sel.append(el('option', { value: '', text: 'Automatica' }));
    for (const v of Tts.voicesFor(lang)) { const op = el('option', { value: v.voiceURI, text: v.name }); if (o.v === v.voiceURI) op.selected = true; sel.append(op); }
    const store = patch => { const a = charOver(); a[c.name] = Object.assign({}, a[c.name], patch); LS.set('chars_' + R.meta.id, a); R.dlgBook = null; };
    sel.onchange = () => store({ v: sel.value });
    const g = el('select', { 'aria-label': 'Maschio o femmina' }, el('option', { value: 'm', text: 'Maschio' }), el('option', { value: 'f', text: 'Femmina' }));
    g.value = c.g; g.onchange = () => { store({ g: g.value }); };
    body.append(el('div', { class: 'vrow' }, el('span', { class: 'n' }, c.name, el('span', { class: 'sub dim', style: 'display:block;font-size:13px', text: c.n + (c.n === 1 ? ' battuta' : ' battute') })), g, sel,
      el('button', { text: 'Prova', onclick: () => { R.dlgBook = null; const r = voiceForSpeaker(3 + dialogueFor().chars.findIndex(x => x.name === c.name), lang); if (r.voice) Tts.test(r.voice, lang === 'en' ? 'Hello, my name is ' + c.name + '.' : 'Ciao, sono ' + c.name + '.', r.pitch); } })));
  }
  sheet('Personaggi (beta)', body, [{ t: 'Fatto' }]);
}

/* text to speech with the device voices */
const Tts = (() => {
  const ss = window.speechSynthesis;
  let wdT = 0, lastDiag = '';
  let session = 0, est = 0, msPerChar = 60, boundaryOk = false, pauseT = 0;
  const BASE = 175;
  // On iPad/iPhone/Mac Safari lists also Eloquence and "novelty" voices, and some voices twice.
  // Keep only Apple's own system voices (com.apple.voice.*), one per name.
  const isApple = () => (ss ? ss.getVoices() : []).some(v => /^com\.apple\./.test(v.voiceURI));
  const voicesAll = lang => {
    const all = (ss ? ss.getVoices() : []).filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(lang));
    const seen = new Set();
    return Piper.voicesFor(lang).concat(all.filter(v => { const k = v.voiceURI + '|' + v.name + '|' + v.lang; if (seen.has(k)) return false; seen.add(k); return true; }));
  };
  // voices that a check found silent (on iPad: listed but not downloaded) are left out
  const voicesFor = lang => { const bad = LS.get('vbad', {}); const all = voicesAll(lang), good = all.filter(v => !bad[v.voiceURI]); return good.length ? good : all; };
  function pickVoice(lang) {
    const vs = voicesFor(lang); if (!vs.length) return null;
    const want = P['voice_' + lang];
    return vs.find(v => v.voiceURI === want) || vs.find(v => /\.compact\./.test(v.voiceURI)) || vs.find(v => v.localService) || vs[0];
  }
  function chunkAt(p) {
    const dd = P.mvOn ? dialogueFor() : null, spk = dd ? dd.spk : null;
    const w = R.book.words, n = w.length; let e = p;
    while (e < n && w[e] === '▣') e++;
    if (e > p) return { img: true, p, e };
    const words = [];
    for (e = p; e < n && e - p < 40; e++) {
      if (w[e] === '▣') break;
      if (e > p && isPara(e)) break;
      if (spk && e > p && spk[e] !== spk[p]) break;
      words.push(w[e]);
      if (SENT_END.test(w[e]) && words.length >= 3) { e++; break; }
      if (e - p >= 28 && /[,;:]$/.test(w[e])) { e++; break; }
    }
    if (!words.length) { words.push(w[p]); e = p + 1; }
    let text = ''; const offs = [];
    for (const x of words) { offs.push(text.length); text += x.replace(/­/g, '') + ' '; }
    return { p, e, text, offs };
  }
  let player = null, pt = 0;
  // pause after a piece of text, longer after a sentence or a paragraph
  function gapAfter(ch) {
    const last = R.book.words[ch.e - 1] || '';
    const gap = isPara(ch.e) ? 320 : SENT_END.test(last) ? 200 : /[,;:]$/.test(last) ? 90 : 20;
    return gap * (P.pause / 5) / Math.max(0.4, P.wpm / 300);
  }
  const voiceOf = (p, lang) => P.mvOn ? voiceForSpeaker(dialogueFor().spk[p], lang) : { voice: pickVoice(lang), pitch: 1 };
  // Piper: speed comes from the voice model; a pitch change plays faster/slower a longer/shorter synth
  const piperSpeed = pitch => clamp(P.wpm / BASE, 0.5, 3) / pitch;
  function piperPrefetch(p, lang) {
    if (p >= R.book.words.length) return;
    const ch = chunkAt(p); if (ch.img) return;
    const sv = voiceOf(p, lang);
    if (sv.voice && sv.voice.piper) Piper.synth(sv.voice.piper, ch.text, piperSpeed(sv.pitch)).catch(() => { });
  }
  function piperSpeak(ch, v, pitch, s, lang) {
    const slow = setTimeout(() => { if (s === session) toast('Preparo la voce…', 2500); }, 900);
    Piper.synth(v.piper, ch.text, piperSpeed(pitch)).then(r => {
      clearTimeout(slow);
      if (s !== session || !R.playing) return;
      const idxOf = ci => { let k = 0; while (k + 1 < ch.offs.length && ch.offs[k + 1] <= ci) k++; return k; };
      player = Piper.play(r.pcm, r.sr, pitch, () => {
        clearInterval(pt);
        if (s !== session) return;
        if (ch.e >= R.book.words.length) { endOfBook(); return; }
        setWord(s, ch.e);
        pauseT = setTimeout(() => speakFrom(ch.e, s), gapAfter(ch));
      });
      clearInterval(pt);
      // the word follows the share of the text already spoken
      const len = Math.max(1, ch.text.length - 1);
      pt = setInterval(() => { if (s !== session || !player) { clearInterval(pt); return; } setWord(s, ch.p + idxOf(player.frac() * len)); }, 40);
      piperPrefetch(ch.e, lang);
    }).catch(err => {
      clearTimeout(slow);
      if (s !== session) return;
      toast('La voce ' + v.name + ' non funziona (' + err.message + '): uso quella del sistema', 4000);
      speakFrom(ch.p, s, true);
    });
  }
  function setWord(s, p) { if (s !== session || !R.playing) return; if (p !== R.pos) { R.pos = p; R.wordsRead++; showWord(); } }
  function speakFrom(p, s, plain) {
    if (s !== session || !R.playing) return;
    if (p >= R.book.words.length) { endOfBook(); return; }
    const ch = chunkAt(p);
    if (ch.img) { setWord(s, p); pauseT = setTimeout(() => speakFrom(ch.e, s), P.imgSec * 1000); return; }
    const lang = bookLang();
    const u = new SpeechSynthesisUtterance(ch.text);
    const sv = voiceOf(p, lang), v = sv.voice;
    if (v && v.piper && !plain) { piperSpeak(ch, v, sv.pitch, s, lang); return; }
    if (v && v.piper) { const sys = voicesAll(lang).find(x => !x.piper); u.lang = sys ? sys.lang : lang === 'it' ? 'it-IT' : 'en-US'; }
    u.pitch = sv.pitch;
    if (v && v.piper) { } else if (v && !plain) { u.voice = v; u.lang = v.lang; } else u.lang = v ? v.lang : lang === 'en' ? 'en-US' : lang === 'it' ? 'it-IT' : lang;
    u.rate = clamp(P.wpm / BASE, 0.5, 2);
    let gotB = false, t0 = 0;
    const idxOf = ci => { let k = 0; while (k + 1 < ch.offs.length && ch.offs[k + 1] <= ci) k++; return k; };
    u.onstart = () => {
      if (s !== session) return;
      t0 = performance.now();
      clearInterval(est);
      est = setInterval(() => {
        if (s !== session || gotB) { clearInterval(est); return; }
        if (boundaryOk && performance.now() - t0 < 900) return;
        setWord(s, ch.p + idxOf((performance.now() - t0) / msPerChar));
      }, 60);
    };
    u.onboundary = e => {
      if (s !== session) return;
      if (e.name && e.name !== 'word') return;
      gotB = true; boundaryOk = true;
      setWord(s, ch.p + idxOf(e.charIndex));
    };
    u.onend = () => {
      clearInterval(est);
      if (s !== session) return;
      if (t0) { const per = (performance.now() - t0) / Math.max(1, ch.text.length); if (per > 5 && per < 400) msPerChar = msPerChar * 0.6 + per * 0.4; }
      const gap = gapAfter(ch);
      if (ch.e >= R.book.words.length) { endOfBook(); return; }
      setWord(s, ch.e);
      pauseT = setTimeout(() => speakFrom(ch.e, s), gap);
    };
    u.onerror = e => { if (s !== session) return; if (e.error === 'interrupted' || e.error === 'canceled') return; clearInterval(est); toast('Errore della voce: ' + e.error); pause(); };
    Tts._u = u; // iOS drops events of utterances that get garbage-collected
    ss.speak(u);
    clearTimeout(wdT);
    wdT = setTimeout(() => {
      if (s !== session || t0) return;
      lastDiag = 'la voce ' + (v && !plain ? '«' + v.name + '» ' : 'di sistema ') + 'non è partita';
      if (!plain) {
        if (v) { const b = LS.get('vbad', {}); b[v.voiceURI] = 1; LS.set('vbad', b); toast('La voce «' + v.name + '» non parte: uso la voce di sistema', 3500); }
        try { ss.cancel(); } catch (e) { }
        setTimeout(() => speakFrom(p, s, true), 120);
      } else { toast('La voce non parte. Controlla che la modalità Silenzioso sia spenta e il volume alzato.', 5000); pause(); }
    }, 2500);
  }
  const busy = () => ss && (ss.speaking || ss.pending);
  // iPad/iPhone: speech is muted by silent mode and needs an audio session started from a tap.
  // Playing a silent sound in the same tap switches the page to "playback" like a video does.
  let silent = null;
  function silentURL() {
    const n = 8000, b = new Uint8Array(44 + n), v = new DataView(b.buffer), w = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    b.fill(128, 44);
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  }
  function unlock() {
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) { }
    try {
      if (!silent) { silent = new Audio(silentURL()); silent.setAttribute('playsinline', ''); }
      silent.currentTime = 0; const pr = silent.play(); if (pr && pr.catch) pr.catch(() => { });
    } catch (e) { }
    try { if (ss && ss.paused) ss.resume(); } catch (e) { }
    try { if (Piper.ok && (Piper.voicesFor('it').length || Piper.voicesFor('en').length)) Piper.ctx(); } catch (e) { }
  }

  return {
    voicesFor, voicesAll, pickVoice, unlock,
    start(p) {
      const pv = pickVoice(bookLang());
      if (!ss && !(pv && pv.piper)) { toast('Questo browser non ha la lettura ad alta voce'); P.tts = false; save(); updateModeUI(); tick(); return; }
      session++;
      unlock();
      if (busy()) ss.cancel();
      if (P.wpm > 2 * BASE && !(pv && pv.piper)) hintOnce('La voce arriva al massimo a circa ' + (2 * BASE) + ' parole al minuto.');
      speakFrom(p, session);
    },
    stop() { session++; clearTimeout(pauseT); clearInterval(est); clearInterval(pt); if (player) { player.stop(); player = null; } Piper.stopTest(); if (busy()) ss.cancel(); },
    test(v, text, pitch, plain) {
      if (v && v.piper && !plain) {
        session++; if (busy()) ss.cancel(); unlock();
        const slow = setTimeout(() => toast('Preparo la voce…', 2500), 900);
        Piper.say(v.piper, text, pitch).then(() => clearTimeout(slow), e => { clearTimeout(slow); toast('La voce non funziona: ' + e.message, 4000); });
        return;
      }
      if (!ss) { toast('Questo browser non ha la lettura ad alta voce'); return; }
      session++; const s0 = session; unlock(); if (busy()) ss.cancel();
      const u = new SpeechSynthesisUtterance(text); if (v && !plain) u.voice = v; u.lang = v ? v.lang : 'it-IT'; if (pitch) u.pitch = pitch;
      let started = 0;
      u.onstart = () => { started = performance.now(); };
      u.onend = () => { lastDiag = started ? 'ultima prova: partita, durata ' + Math.round(performance.now() - started) + ' ms' : 'ultima prova: finita senza partire'; };
      u.onerror = ev => { lastDiag = 'ultima prova: errore ' + (ev && ev.error); if (ev && ev.error && ev.error !== 'interrupted' && ev.error !== 'canceled') toast('Errore della voce: ' + ev.error); };
      Tts._u = u;
      const go = () => ss.speak(u);
      go();
      setTimeout(() => {
        if (started || s0 !== session) return;
        lastDiag = 'ultima prova: «' + (v ? v.name : 'sistema') + '» non è partita';
        if (!plain) { try { ss.cancel(); } catch (e) { } setTimeout(() => this.test(v, text, pitch, true), 150); toast('Non parte: riprovo con la voce di sistema', 2500); }
        else toast('La voce non parte. Controlla che la modalità Silenzioso sia spenta e il volume alzato.', 5000);
      }, 2000);
    },
    diag() {
      const all = ss ? ss.getVoices() : [];
      return ['Lettura ad alta voce: ' + (ss ? 'presente' : 'assente'), 'Voci in totale: ' + all.length + ', di sistema in italiano: ' + voicesAll('it').length + ', in inglese: ' + voicesAll('en').length,
        'App dalla schermata Home: ' + ((navigator.standalone || matchMedia('(display-mode: standalone)').matches) ? 'sì' : 'no'),
        'Sessione audio: ' + (navigator.audioSession ? navigator.audioSession.type : 'non disponibile'), 'Sta parlando: ' + (ss && ss.speaking ? 'sì' : 'no') + (ss && ss.paused ? ' (in pausa)' : ''), lastDiag ? 'Ultimo risultato: ' + lastDiag : ''].filter(Boolean).join('\n');
    }
  };
})();
let hinted = false;
function hintOnce(m) { if (hinted) return; hinted = true; toast(m, 4000); }
let sampleAudio = null;
function stopSample() { if (sampleAudio) { sampleAudio.pause(); sampleAudio = null; } }
function piperStatus(v) {
  const d = Piper.dl[v.key];
  if (d) return 'Scarico… ' + (d.total ? Math.round(d.loaded / d.total * 100) + '% di ' + Math.round(d.total / 1048576) + ' MB' : Math.round(d.loaded / 1048576) + ' MB');
  return (Piper.installed(v.key) ? '✓ scaricata · ' : '') + Piper.details(v);
}
/* the Piper voices of the Android app: listen to a sample, download, delete */
function piperSection(body, draw, getAll, setAll) {
  body.append(el('h4', { text: 'Voci da scaricare (più naturali, anche offline)' }),
    el('p', { class: 'note', text: 'Sono le stesse voci Piper dell\'app Android. Ascolta l\'esempio, scarica quella che ti piace e Parola la usa subito. La prima volta scarica anche il motore della voce (circa 30 MB, una volta sola). Le voci restano nel browser.' }));
  for (const [lang, title] of [['it', 'Italiano'], ['en', 'Inglese']]) {
    const all = Piper.CAT.filter(v => v.lang === lang);
    const list = getAll() || lang === 'it' ? all : all.filter(v => v.rec || Piper.installed(v.key) || Piper.dl[v.key]);
    body.append(el('b', { text: title }));
    for (const v of list) {
      const inst = Piper.installed(v.key), down = !!Piper.dl[v.key];
      const btns = [el('button', { text: 'Ascolta', onclick: () => { stopSample(); Piper.stopTest(); sampleAudio = new Audio('samples/' + v.key + '.m4a'); sampleAudio.play().catch(() => toast('Esempio non disponibile')); } })];
      if (inst) {
        const using = P['voice_' + lang] === 'piper:' + v.key;
        btns.push(el('button', { class: using ? 'on' : '', text: using ? 'In uso' : 'Usa questa', onclick: () => { P['voice_' + lang] = 'piper:' + v.key; save(); draw(); } }),
          el('button', { text: 'Elimina', onclick: () => { if (P['voice_' + lang] === 'piper:' + v.key) { P['voice_' + lang] = ''; save(); } Piper.remove(v.key).then(draw, e => toast(e.message)); } }));
      } else btns.push(el('button', { text: down ? 'Scarico…' : 'Scarica', disabled: down ? '' : null, onclick: () => {
        stopSample();
        Piper.download(v.key).then(() => { P['voice_' + lang] = 'piper:' + v.key; save(); toast('Voce ' + v.name + ' pronta', 2500); draw(); },
          e => toast('Download non riuscito: ' + e.message + '. Controlla la connessione e riprova.', 5000));
      } }));
      body.append(el('div', { class: 'vrow' }, el('span', { class: 'n' }, v.name, el('span', { id: 'pv-' + v.key, class: 'sub dim', style: 'display:block;font-size:13px', text: piperStatus(v) })), ...btns));
    }
    if (lang === 'en') body.append(el('button', { text: getAll() ? 'Mostra solo le consigliate' : 'Mostra tutte le voci inglesi (' + all.length + ')', onclick: () => setAll(!getAll()) }));
  }
}
function voicesSheet() {
  pause();
  const body = el('div');
  let showAll = false;
  const draw = () => {
    body.innerHTML = '';
    const diagBox = el('pre', { class: 'note', style: 'white-space:pre-wrap;margin:6px 0' });
    body.append(el('p', { class: 'note', text: 'Se il dispositivo è in modalità Silenzioso la voce non si sente. Se una voce non parte, Parola la nasconde e usa quella di sistema.' }),
      el('div', { class: 'seg' }, el('button', { text: 'Prova la voce di sistema', onclick: () => Tts.test(null, 'Ciao! Questa è la voce del tuo dispositivo.', 1, true) }),
        el('button', { text: 'Diagnostica', onclick: () => { diagBox.textContent = Tts.diag(); } }),
        el('button', { text: 'Rimostra le voci nascoste', onclick: () => { LS.del('vbad'); draw(); } })), diagBox);
    if (Piper.ok) piperSection(body, draw, () => showAll, v => { showAll = v; draw(); });
    for (const [lang, title, sample] of [['it', 'Italiano', 'Ciao! Questa è la voce che leggerà i tuoi libri.'], ['en', 'Inglese', 'Hello! This is the voice that will read your books.']]) {
      body.append(el('h4', { text: title }));
      const okMap = LS.get('vbad', {}), vs = Tts.voicesFor(lang), cur = Tts.pickVoice(lang);
      if (!vs.length) body.append(el('p', { class: 'note', text: 'Nessuna voce in ' + title.toLowerCase() + ' su questo dispositivo.' }));
      for (const v of vs) {
        const using = cur && cur.voiceURI === v.voiceURI;
        body.append(el('div', { class: 'vrow' },
          el('span', { class: 'n' }, v.name, el('span', { class: 'sub dim', style: 'display:block;font-size:13px', text: v.lang + (v.localService === false ? ' · online' : '') + '' })),
          el('button', { text: 'Prova', onclick: () => Tts.test(v, sample) }),
          el('button', { class: using ? 'on' : '', text: using ? 'In uso' : 'Usa questa', onclick: () => { P['voice_' + lang] = v.voiceURI; save(); draw(); } })));
      }
    }
    body.append(el('h4', { text: 'Voci diverse per narratore e dialoghi (beta)' }));
    body.append(check('Usa voci diverse per narratore, dialoghi, uomini e donne (beta)', P.mvOn, v => { P.mvOn = v; save(); draw(); }));
    if (P.mvOn) {
      body.append(el('p', { class: 'note', text: 'Il testo tra virgolette o dopo il trattino è letto come dialogo. Chi parla si capisce da frasi come «disse Maria» o «rispose lui»: a volte sbaglia. Se c\'è una sola voce, cambia il tono.' }));
      for (const [lang, title] of [['it', 'Italiano'], ['en', 'Inglese']]) {
        if (!Tts.voicesFor(lang).length) continue;
        body.append(el('b', { text: title }));
        body.append(voiceSelect(lang, 'mv_' + lang + '_narr', 'Narratore'), voiceSelect(lang, 'mv_' + lang + '_m', 'Dialoghi di un uomo'), voiceSelect(lang, 'mv_' + lang + '_f', 'Dialoghi di una donna'), voiceSelect(lang, 'mv_' + lang + '_x', 'Dialoghi quando non si sa chi parla'));
      }
      body.append(check('Una voce diversa per ogni personaggio (beta)', P.mvChars, v => { P.mvChars = v; save(); draw(); }));
      if (P.mvChars && R.book) body.append(el('button', { text: 'Personaggi di questo libro…', onclick: charactersSheet }));
    }
    body.append(el('p', { class: 'note', html: 'Su Windows puoi aggiungere voci del sistema da <b>Impostazioni › Ora e lingua › Voce › Aggiungi voci</b>. In Microsoft Edge trovi anche le voci «Natural» (online), molto più naturali: compaiono qui sopra con la scritta «online».' }));
    body.append(el('p', { class: 'note', html: 'Su iPad puoi scaricare voci migliori (quelle «Migliorata» o «Premium»): <b>Impostazioni › Accessibilità › Contenuto letto › Voci</b>. Dopo averle scaricate chiudi e riapri Parola.' }));
  };
  draw();
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = draw;
  let busyKeys = '';
  Piper.onChange = () => {
    const k = Object.keys(Piper.dl).join(',');
    if (k && k === busyKeys) { for (const key of Object.keys(Piper.dl)) { const n = document.getElementById('pv-' + key); if (n) n.textContent = piperStatus(Piper.byKey(key)); } return; }
    busyKeys = k; draw();
  };
  sheet('Voci', body, [{ t: 'Fatto' }], { onClose: () => { Piper.onChange = null; Piper.stopTest(); stopSample(); } });
}


/* ---------- free layout ("Disponi"): move and resize the word and the text like desktop icons ---------- */
const MAXW = 3000, MAXC = 600;
const L = { editing: false, sel: 'word', guides: [] };
const stage = $('stage');
function stageRect() { return stage.getBoundingClientRect(); }
function applyLayout() {
  const r = $('reader'), lay = P.lay;
  r.classList.toggle('free', !!lay);
  const wb = $('wordBox'), cx = $('ctx');
  if (!lay) { for (const e of [wb, cx]) e.style.left = e.style.top = e.style.width = e.style.height = ''; }
  else {
    wb.style.left = lay.word.x * 100 + '%'; wb.style.top = lay.word.y * 100 + '%'; wb.style.width = lay.word.w * 100 + '%'; wb.style.height = '';
    cx.style.left = lay.ctx.x * 100 + '%'; cx.style.top = lay.ctx.y * 100 + '%'; cx.style.width = lay.ctx.w * 100 + '%'; cx.style.height = lay.ctx.h * 100 + '%';
  }
  if (R.book) drawWord();
  if (L.editing) drawFrames();
}
function captureLayout() {
  const sr = stageRect(), rel = el => { const b = el.getBoundingClientRect(); return { x: (b.left - sr.left) / sr.width, y: (b.top - sr.top) / sr.height, w: b.width / sr.width, h: b.height / sr.height }; };
  const w = rel($('wordBox')), c = rel($('ctx'));
  if (c.h < 0.05) { c.y = Math.min(0.9, w.y + w.h + 0.02); c.h = Math.max(0.1, 1 - c.y - 0.02); }
  if (w.w > 0.85) { w.x += (w.w - 0.8) / 2; w.w = 0.8; }
  return { word: { x: w.x, y: w.y, w: w.w }, ctx: c };
}
function toggleEdit() { if (L.editing) endEdit(); else startEdit(); }
function startEdit() {
  if (!R.book) return;
  pause();
  L.editing = true;
  $('reader').classList.add('editing');
  updateModeUI();
  if (!P.lay) { P.lay = captureLayout(); save(); }
  applyLayout();
  $('editBar').hidden = false;
  $('rLayout').classList.add('on');
  drawFrames();
}
function endEdit() {
  L.editing = false;
  $('reader').classList.remove('editing');
  $('frames').innerHTML = ''; $('editBar').hidden = true; $('rLayout').classList.remove('on');
  clearGuides(); save(); updateModeUI(); showWord();
}
function drawFrames() {
  const fr = $('frames'); fr.innerHTML = '';
  for (const [key, node, label] of [['ctx', $('ctx'), 'Testo'], ['word', $('wordBox'), 'Parola']]) {
    const f = el('div', { class: 'frame' + (L.sel === key ? ' sel' : ''), 'data-k': key }, el('b', { text: label }), ...['nw', 'ne', 'sw', 'se'].map(c => el('i', { class: c, 'data-c': c })));
    const sr = stageRect(), b = node.getBoundingClientRect();
    Object.assign(f.style, { left: (b.left - sr.left) + 'px', top: (b.top - sr.top) + 'px', width: b.width + 'px', height: b.height + 'px' });
    fr.append(f);
  }
}
function clearGuides() { for (const g of L.guides) g.remove(); L.guides = []; }
function showGuides(xs, ys) {
  clearGuides();
  for (const x of xs) { const g = el('div', { class: 'guide v', style: 'left:' + (x * 100) + '%' }); stage.append(g); L.guides.push(g); }
  for (const y of ys) { const g = el('div', { class: 'guide h', style: 'top:' + (y * 100) + '%' }); stage.append(g); L.guides.push(g); }
}
/* box of an item in stage fractions */
function boxOf(k) {
  const sr = stageRect();
  if (k === 'word') { const w = P.lay.word; return { x: w.x, y: w.y, w: w.w, h: P.size * 2.2 / sr.height }; }
  return Object.assign({}, P.lay.ctx);
}
function setBox(k, b) {
  b.x = clamp(b.x, 0.08 - b.w, 0.92); b.y = clamp(b.y, 0.04 - b.h, 0.96);
  if (k === 'word') { P.lay.word = { x: b.x, y: b.y, w: Math.max(0.05, b.w) }; }
  else P.lay.ctx = { x: b.x, y: b.y, w: Math.max(0.05, b.w), h: Math.max(0.04, b.h) };
  applyLayout();
}
/* snap a moving box to the stage edges/centre and to the other box */
function snap(k, b) {
  const sr = stageRect(), tx = 8 / sr.width, ty = 8 / sr.height, o = boxOf(k === 'word' ? 'ctx' : 'word');
  const xs = [0, 0.5, 1, o.x, o.x + o.w, o.x + o.w / 2], ys = [0, 0.5, 1, o.y, o.y + o.h, o.y + o.h / 2];
  const gx = [], gy = [];
  const tryAxis = (pos, size, targets, tol, out) => {
    for (const [edge, off] of [[pos, 0], [pos + size / 2, size / 2], [pos + size, size]]) for (const t of targets) if (Math.abs(edge - t) < tol) { out.push(t); return t - off; }
    return pos;
  };
  b.x = tryAxis(b.x, b.w, xs, tx, gx); b.y = tryAxis(b.y, b.h, ys, ty, gy);
  showGuides(gx, gy);
  return b;
}
{
  const fr = $('frames'); let drag = null;
  fr.addEventListener('pointerdown', e => {
    const f = e.target.closest('.frame'); if (!f) return;
    e.preventDefault();
    const k = f.dataset.k; L.sel = k;
    for (const x of fr.children) x.classList.toggle('sel', x === f);
    const corner = e.target.dataset.c || null;
    fr.setPointerCapture(e.pointerId);
    drag = { k, corner, x0: e.clientX, y0: e.clientY, b: boxOf(k), size: P.size, sr: stageRect() };
  });
  fr.addEventListener('pointermove', e => {
    if (!drag) return;
    const sr = drag.sr, dx = (e.clientX - drag.x0) / sr.width, dy = (e.clientY - drag.y0) / sr.height;
    const b = Object.assign({}, drag.b);
    if (!drag.corner) { b.x += dx; b.y += dy; setBox(drag.k, snap(drag.k, b)); return; }
    const c = drag.corner;
    if (c.includes('e')) b.w = drag.b.w + dx; else { b.w = drag.b.w - dx; b.x = drag.b.x + dx; }
    if (c.includes('s')) b.h = drag.b.h + dy; else { b.h = drag.b.h - dy; b.y = drag.b.y + dy; }
    if (drag.k === 'word') {
      // the corner scales the word, like resizing an icon: height follows the size
      const ns = clamp(drag.size * Math.max(0.02, b.h) / drag.b.h, 10, MAXW);
      P.size = Math.round(ns);
      const nh = P.size * 2.2 / sr.height;
      if (!c.includes('s')) b.y = drag.b.y + drag.b.h - nh;
    }
    setBox(drag.k, b);
  });
  const up = () => { if (drag) { drag = null; clearGuides(); save(); drawFrames(); } };
  fr.addEventListener('pointerup', up); fr.addEventListener('pointercancel', up);
  fr.addEventListener('wheel', e => {
    const f = e.target.closest('.frame'); if (!f) return;
    e.preventDefault(); L.sel = f.dataset.k; resizeSel(L.sel, e.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  // two fingers on the text while arranging = text size
  const pts = new Map(); let pin = null;
  fr.addEventListener('touchstart', e => { if (e.touches.length === 2) { const f = e.target.closest('.frame'); if (!f) return; drag = null; const [a, b] = e.touches; pin = { k: f.dataset.k, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, s: f.dataset.k === 'word' ? P.size : P.ctxSize }; } }, { passive: true });
  fr.addEventListener('touchmove', e => { if (pin && e.touches.length === 2) { const [a, b] = e.touches, d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pin.k === 'word') { const o = P.size; P.size = Math.round(clamp(pin.s * d / pin.d, 10, MAXW)); keepWordCentre(o); } else P.ctxSize = Math.round(clamp(pin.s * d / pin.d, 8, MAXC)); applyTheme(); applyLayout(); } }, { passive: true });
  fr.addEventListener('touchend', () => { if (pin) { pin = null; save(); } });
}
/* + / − : word = word size; text = text size */
function keepWordCentre(old) {
  if (!P.lay) return;
  const sh = stageRect().height || 1;
  P.lay.word.y -= (P.size - old) * 1.1 / sh;
}
function resizeSel(which, dir) {
  const k = L.editing ? L.sel : 'word';
  if (k === 'word') { const o = P.size; P.size = Math.round(clamp(P.size * (dir > 0 ? 1.1 : 1 / 1.1), 10, MAXW)); keepWordCentre(o); }
  else P.ctxSize = Math.round(clamp(P.ctxSize * (dir > 0 ? 1.1 : 1 / 1.1), 8, MAXC));
  save(); applyTheme(); applyLayout();
  toast(k === 'word' ? 'Parola: ' + P.size + ' px' : 'Testo: ' + P.ctxSize + ' px', 900);
}
function editKey(e) {
  const k = L.sel;
  if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'd' || e.key === 'D') { e.preventDefault(); endEdit(); return true; }
  if (e.key === 'Tab') { e.preventDefault(); L.sel = k === 'word' ? 'ctx' : 'word'; drawFrames(); return true; }
  if (e.key === '+' || e.key === '=') { e.preventDefault(); resizeSel(k, 1); return true; }
  if (e.key === '-') { e.preventDefault(); resizeSel(k, -1); return true; }
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dirs) return false;
  e.preventDefault();
  const st = e.shiftKey ? 0.05 : 0.01, b = boxOf(k);
  if (e.altKey) {
    if (k === 'word') { if (dirs[0]) b.w += dirs[0] * st; if (dirs[1]) { P.size = Math.round(clamp(P.size * (dirs[1] < 0 ? 1.1 : 1 / 1.1), 10, MAXW)); save(); } }
    else { b.w += dirs[0] * st; b.h += dirs[1] * st; }
  } else { b.x += dirs[0] * st; b.y += dirs[1] * st; }
  setBox(k, b); save();
  return true;
}
$('rLayout').onclick = toggleEdit;
$('eDone').onclick = endEdit;
$('eBigger').onclick = () => resizeSel(L.sel, 1);
$('eSmaller').onclick = () => resizeSel(L.sel, -1);
$('eReset').onclick = () => { P.lay = null; P.size = DEF.size; P.ctxSize = DEF.ctxSize; save(); applyTheme(); applyLayout(); updateModeUI(); P.lay = captureLayout(); applyLayout(); };
if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('editTip').textContent = 'Trascina per spostare · angoli o rotellina per ingrandire · frecce per spostare · Tab cambia';
window.addEventListener('resize', () => { if (L.editing) setTimeout(drawFrames, 120); });
/* ---------- account and sync (Supabase) ----------
   One row per key in table kv: shelves, book:<id>, pos:<id>, marks:<id>; EPUB files in bucket books/<user>/<id>.epub.
   lastL/lastR hold, per key, the local and the server value as they were after the last sync, so each side's own
   changes are recognised even when the two apps describe the same thing a little differently (word counts). */
const SUPA = Object.assign({ url: 'https://lrvwtwxiicbwuhxeuqpy.supabase.co', key: 'sb_publishable_ntXVWzub4fzGS_H14SFGPw_ceILt-DC' }, LS.get('supa', {}));
const Sync = (() => {
  let auth = LS.get('auth', null);
  let lastL = LS.get('sync_l', {}), lastR = LS.get('sync_r', {}), up = LS.get('sync_up', {});
  let chain = Promise.resolve(), timer = 0, status = '', lastOk = LS.get('sync_ok', 0), localOnly = 0;
  const watchers = new Set();
  const configured = () => !/YOUR-/.test(SUPA.url + SUPA.key);
  const on = () => configured() && !!auth;
  const setStatus = t => { status = t; for (const f of watchers) f(); };
  const canon = v => v === undefined ? undefined : JSON.stringify(sortKeys(v));
  function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]); return o; }
    return v;
  }
  const ERR = [[/invalid login/i, 'Email o password sbagliate.'], [/already registered|already exists/i, 'Esiste già un account con questa email: tocca «Accedi».'],
    [/at least 6/i, 'La password deve avere almeno 6 caratteri.'], [/not confirmed/i, 'Devi prima confermare l\'email: apri il link che ti è arrivato.'],
    [/valid email|invalid format|unable to validate email/i, 'L\'indirizzo email non sembra valido.'], [/rate limit|too many/i, 'Troppi tentativi: riprova tra qualche minuto.'],
    [/failed to fetch|network|load failed/i, 'Nessuna connessione a Internet.']];
  const italian = m => { for (const [re, t] of ERR) if (re.test(m)) return t; return m; };

  async function call(path, o) {
    o = o || {};
    const h = Object.assign({ apikey: SUPA.key }, o.headers || {});
    if (o.auth !== false) { await fresh(); h.Authorization = 'Bearer ' + auth.access; }
    let body = o.body;
    if (o.json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(o.json); }
    const r = await fetch(SUPA.url + path, { method: o.method || 'GET', headers: h, body });
    if (!r.ok) {
      let m = '';
      try { const j = await r.json(); m = j.msg || j.message || j.error_description || j.error || ''; } catch (e) { }
      const err = new Error(m || ('Errore del server ' + r.status)); err.status = r.status; throw err;
    }
    return r;
  }
  function keep(j, email) {
    auth = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000,
      uid: (j.user && j.user.id) || (auth && auth.uid), email: (j.user && j.user.email) || email || (auth && auth.email) };
    LS.set('auth', auth);
  }
  async function fresh() {
    if (!auth) throw new Error('Non hai fatto l\'accesso.');
    if (Date.now() < auth.exp - 60000) return;
    const r = await fetch(SUPA.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: SUPA.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: auth.refresh }) });
    if (!r.ok) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { auth = null; LS.del('auth'); setStatus('Accesso scaduto: entra di nuovo.'); throw new Error('Accesso scaduto: entra di nuovo.'); }
      throw new Error('Errore del server ' + r.status);
    }
    keep(await r.json());
  }
  async function signIn(email, password, create) {
    let j;
    try {
      const r = await call(create ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { method: 'POST', auth: false, json: { email, password } });
      j = await r.json();
    } catch (e) { throw new Error(italian(e.message || String(e))); }
    if (!j.access_token) throw new Error('Ti è arrivata un\'email: apri il link per confermare l\'account, poi torna qui e tocca «Accedi».');
    keep(j, email);
    if (auth.uid !== LS.get('sync_uid', null)) { lastL = {}; lastR = {}; up = {}; persist(); LS.set('sync_uid', auth.uid); }
    return run();
  }
  function signOut() { auth = null; LS.del('auth'); clearTimeout(timer); setStatus(''); }
  function persist() { LS.set('sync_l', lastL); LS.set('sync_r', lastR); LS.set('sync_up', up); }

  /* ---- local state as sync values ---- */
  const fileIds = async () => new Set(await idb('files', 'readonly', st => st.getAllKeys()));
  async function collect() {
    const out = { shelves: shelves.map(s => ({ id: s.id, name: s.name })) };
    const files = await fileIds();
    localOnly = 0;
    for (const b of BOOKS) {
      if (!files.has(b.id)) { localOnly++; continue; }
      out['book:' + b.id] = { title: b.title, author: b.author || '', finished: !!b.finished, shelves: (b.shelves || []).slice().sort() };
      out['pos:' + b.id] = { pos: LS.get('p_' + b.id, 0), total: b.words };
      out['marks:' + b.id] = LS.get('m_' + b.id, []).map(m => ({ pos: m.pos, total: b.words, note: m.note || '', t: m.t || 0 }));
    }
    for (const k in lastR) if (k.startsWith('book:') && !(k in out) && !BOOKS.some(b => 'book:' + b.id === k)) out[k] = { deleted: true };
    return out;
  }
  const frac = v => v && v.total > 0 ? v.pos / v.total : 0;
  const scale = (v, total) => v.total && v.total !== total ? Math.round(v.pos / v.total * total) : v.pos;
  /* first sync of a key on this device, when both sides already have it */
  function merge(k, L, Rv) {
    if (k === 'shelves') { const o = Rv.slice(); for (const s of L) if (!o.some(x => x.id === s.id)) o.push(s); return o; }
    if (k.startsWith('book:')) {
      if (Rv.deleted) return L;
      if (L.deleted) return Rv;
      return { title: Rv.title || L.title, author: Rv.author || L.author, finished: !!(L.finished || Rv.finished), shelves: [...new Set([...(L.shelves || []), ...(Rv.shelves || [])])].sort() };
    }
    if (k.startsWith('pos:')) return frac(Rv) >= frac(L) ? Rv : L;
    if (k.startsWith('marks:')) {
      const o = L.slice();
      for (const m of Rv) if (!o.some(x => Math.abs(frac(x) - frac(m)) < 0.0005)) o.push(m);
      return o.sort((a, b) => frac(a) - frac(b));
    }
    return Rv;
  }
  /* applies a server value to this device; false = not now (retry at the next sync) */
  async function apply(k, v) {
    if (k === 'shelves') { shelves = v.map(s => ({ id: s.id, name: s.name })); LS.set('shelves', shelves); return true; }
    const i = k.indexOf(':'), kind = k.slice(0, i), id = k.slice(i + 1);
    const b = BOOKS.find(x => x.id === id);
    if (kind === 'book') {
      if (v.deleted) { if (b) { if (R.meta && R.meta.id === id) closeBook(); await deleteBook(b); } return true; }
      if (b) {
        b.title = v.title || b.title; b.author = v.author || ''; b.finished = !!v.finished; b.shelves = (v.shelves || []).slice();
        await dbPut('books', b.id, b); return true;
      }
      setStatus('Scarico «' + (v.title || 'libro') + '»…');
      let buf;
      try { buf = await (await call('/storage/v1/object/authenticated/books/' + auth.uid + '/' + id + '.epub')).arrayBuffer(); }
      catch (e) { if (e.status === 400 || e.status === 404) return false; throw e; }
      try { await addBookBuffer(buf, { id, meta: { title: v.title, author: v.author || '', finished: !!v.finished, shelves: (v.shelves || []).slice(), lastRead: 0 } }); }
      catch (e) { console.error(e); return false; }
      up[id] = true;
      return true;
    }
    if (!b) return false;
    if (kind === 'pos') {
      if (R.meta && R.meta.id === id && R.playing) return false;
      const p = clamp(scale(v, b.words), 0, Math.max(0, b.words - 1));
      LS.set('p_' + id, p);
      if (R.meta && R.meta.id === id && R.book && Math.abs(R.pos - p) > 3) { R.pos = p; showWord(); toast('Posizione aggiornata da un altro dispositivo'); }
      return true;
    }
    if (kind === 'marks') {
      LS.set('m_' + id, v.map(m => ({ pos: clamp(scale(m, b.words), 0, Math.max(0, b.words - 1)), note: m.note || '', t: m.t || 0 })));
      return true;
    }
    return true;
  }
  const order = k => k === 'shelves' ? 0 : k.startsWith('book:') ? 1 : 2;

  async function once(onlyKeys) {
    if (!on()) return;
    if (!navigator.onLine) { setStatus('Offline: sincronizzo quando torna Internet.'); return; }
    setStatus('Sincronizzo…');
    let q = '/rest/v1/kv?select=key,value,updated_at';
    if (onlyKeys) q += '&key=in.(' + onlyKeys.map(k => '"' + k + '"').join(',') + ')';
    const rows = await (await call(q)).json();
    const remote = {};
    for (const r of rows) remote[r.key] = r.value;
    let local = await collect();
    const keys = [...new Set([...Object.keys(local), ...Object.keys(remote)])]
      .filter(k => !onlyKeys || onlyKeys.includes(k)).sort((a, b) => order(a) - order(b));
    const push = [], settled = [];
    let changed = false;
    // upload the files of books that are not on the server yet, before telling other devices about them
    const files = await fileIds();
    for (const b of BOOKS) {
      if (up[b.id] || !files.has(b.id) || (onlyKeys && !onlyKeys.includes('book:' + b.id))) continue;
      const rv = remote['book:' + b.id];
      if (!(rv && !rv.deleted)) {
        setStatus('Carico «' + b.title + '»…');
        const blob = await dbGet('files', b.id);
        await call('/storage/v1/object/books/' + auth.uid + '/' + b.id + '.epub', { method: 'POST', body: blob, headers: { 'Content-Type': 'application/epub+zip', 'x-upsert': 'true' } });
      }
      up[b.id] = true;
    }
    let fresh2 = false;
    for (const k of keys) {
      // books just downloaded now have positions and bookmarks of their own: look at them again
      if (!fresh2 && order(k) === 2) { fresh2 = true; if (changed) local = await collect(); }
      const L = local[k], Rv = remote[k], Ls = canon(L), Rs = canon(Rv);
      if (L === undefined) {
        // a book this device doesn't have yet; positions and bookmarks of books it doesn't have are left alone
        if (Rv !== undefined && k.startsWith('book:') && !Rv.deleted) { if (await apply(k, Rv)) { lastR[k] = Rs; settled.push(k); changed = true; } }
        else if (Rv !== undefined && k.startsWith('book:')) { lastR[k] = Rs; settled.push(k); }
        continue;
      }
      if (Ls === Rs) { lastR[k] = Rs; settled.push(k); continue; }
      if (Rv === undefined) { push.push([k, L]); continue; }
      if (lastL[k] === undefined && lastR[k] === undefined) {
        const M = merge(k, L, Rv), Ms = canon(M);
        if (Ms !== Ls) { if (!(await apply(k, M))) continue; changed = true; }
        if (Ms !== Rs) push.push([k, M]); else { lastR[k] = Rs; settled.push(k); }
        continue;
      }
      if (Ls !== lastL[k]) push.push([k, L]);               // changed here: this device wins
      else if (Rs !== lastR[k]) {                          // changed elsewhere
        if (await apply(k, Rv)) { lastR[k] = Rs; settled.push(k); changed = true; }
      }                                                    // else: same thing, described differently by the two apps
    }
    if (push.length) {
      const now = Date.now();
      await call('/rest/v1/kv?on_conflict=user_id,key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        json: push.map(([k, v]) => ({ user_id: auth.uid, key: k, value: v, updated_at: now })) });
      for (const [k, v] of push) {
        lastR[k] = canon(v); settled.push(k);
        if (k.startsWith('book:') && v.deleted) {
          delete up[k.slice(5)];
          call('/storage/v1/object/books/' + auth.uid + '/' + k.slice(5) + '.epub', { method: 'DELETE' }).catch(() => { });
        }
      }
    }
    const after = await collect();
    for (const k of settled) lastL[k] = canon(after[k]);
    persist();
    lastOk = Date.now(); LS.set('sync_ok', lastOk);
    setStatus('');
    if (changed && !R.book) renderLibrary();
    else if (changed) { /* library is redrawn when the reader closes */ }
  }
  function run(onlyKeys) {
    const p = chain.then(() => once(onlyKeys)).catch(e => { setStatus(italian(e && e.message || String(e))); throw e; });
    chain = p.catch(() => { });
    return p;
  }
  let due = 0;
  function soon(ms) {
    if (!on()) return;
    const at = Date.now() + (ms || 1500);
    if (timer && due <= at) return;   // an earlier sync is already planned
    clearTimeout(timer); due = at;
    timer = setTimeout(() => { timer = 0; run().catch(() => { }); }, at - Date.now());
  }
  setInterval(() => { if (on() && !document.hidden) run().catch(() => { }); }, 45000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(300); });
  window.addEventListener('online', () => soon(300));
  /* position and bookmarks of one book, waited for at most ms when a book is opened */
  function pullBook(id, ms) {
    if (!on()) return Promise.resolve();
    return Promise.race([run(['pos:' + id, 'marks:' + id]).catch(() => { }), new Promise(r => setTimeout(r, ms || 2500))]);
  }
  return { on, configured, signIn, signOut, run, soon, pullBook, watch: f => { watchers.add(f); return () => watchers.delete(f); },
    info: () => ({ email: auth && auth.email, status, lastOk, localOnly }) };
})();

function accountSheet() {
  const body = el('div');
  let unwatch = null;
  const draw = () => {
    body.innerHTML = '';
    if (!Sync.configured()) { body.append(el('p', { text: 'La sincronizzazione non è ancora configurata in questa versione.' })); return; }
    const i = Sync.info();
    if (!Sync.on()) {
      body.append(el('p', { text: 'Entra con lo stesso account su telefono, iPad e computer: libri, posizione di lettura, segnalibri e librerie restano uguali ovunque.' }));
      const em = el('input', { type: 'email', placeholder: 'Email', autocomplete: 'email', autocapitalize: 'off', style: 'width:100%;margin-bottom:8px' });
      const pw = el('input', { type: 'password', placeholder: 'Password (almeno 6 caratteri)', autocomplete: 'current-password', style: 'width:100%' });
      const msg = el('p', { class: 'note', text: i.status || '' });
      const go = create => async () => {
        if (!em.value.trim() || !pw.value) { msg.textContent = 'Scrivi email e password.'; return; }
        msg.textContent = create ? 'Creo l\'account…' : 'Accedo…';
        try { await Sync.signIn(em.value.trim(), pw.value, create); draw(); renderLibrary(); toast('Sincronizzato'); }
        catch (e) { msg.textContent = e.message || String(e); if (Sync.on()) draw(); }
      };
      body.append(em, pw, el('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
        el('button', { text: 'Crea account', onclick: go(true) }), el('button', { class: 'pri', text: 'Accedi', onclick: go(false) })), msg);
      setTimeout(() => em.focus(), 50);
      return;
    }
    const when = i.lastOk ? new Date(i.lastOk).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'mai';
    body.append(el('p', null, 'Account: ', el('b', { text: i.email || '' })),
      el('p', { class: 'dim', text: i.status || ('Ultima sincronizzazione: ' + when) }));
    if (i.localOnly) body.append(el('p', { class: 'note', text: i.localOnly === 1 ? '1 libro importato prima dell\'account resta solo su questo dispositivo: eliminalo e importalo di nuovo per averlo ovunque.' : i.localOnly + ' libri importati prima dell\'account restano solo su questo dispositivo: eliminali e importali di nuovo per averli ovunque.' }));
    body.append(el('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
      el('button', { class: 'pri', text: 'Sincronizza ora', onclick: () => Sync.run().then(() => { renderLibrary(); }).catch(() => { }) }),
      el('button', { text: 'Esci', onclick: () => confirmSheet('Uscire dall\'account?', 'I libri restano su questo dispositivo, ma non si sincronizzano più finché non rientri.', 'Esci', () => { Sync.signOut(); draw(); }) })));
  };
  unwatch = Sync.watch(draw);
  draw();
  sheet('Account e sincronizzazione', body, [{ t: 'Chiudi' }], { onClose: () => unwatch && unwatch() });
}

/* ---------- immersion: only the word, nothing else ---------- */
function setImmersive(on) {
  R.immersive = !!on;
  const r = $('reader');
  r.classList.toggle('immersive', R.immersive);
  try {
    if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { });
  } catch (e) { }
  if (on) {
    toast(matchMedia('(hover: hover) and (pointer: fine)').matches ? 'Spazio o clic: avvia e ferma · Esc per uscire' : 'Tocca: avvia e ferma · tocca due volte per uscire', 3500);
  }
  updateModeUI(); drawWord(); showWord();
}
{
  // in immersion the whole screen is the control: tap = play/pause, double tap = exit
  const st = $('stage'); let last = 0, tt = 0;
  st.addEventListener('click', e => {
    if (!R.immersive || e.target.closest('#wordBox')) return;
    const now = Date.now();
    if (now - last < 320) { clearTimeout(tt); last = 0; setImmersive(false); return; }
    last = now; tt = setTimeout(togglePlay, 330);
  });
  $('wordBox').addEventListener('dblclick', () => { if (R.immersive) setImmersive(false); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && R.immersive && matchMedia('(hover: hover) and (pointer: fine)').matches) setImmersive(false); });
}

/* ---------- simple reading: whole pages; the controls come with a tap ---------- */
const Simple = (() => {
  const box = $('simple');
  let open = false, seeking = false, redo = 0;
  const pages = Pages.create({
    host: $('sPages'), probe: $('sProbe'),
    style: () => ({ size: P.sSize, lh: P.sLh, margin: P.sMar, justify: P.sJust, font: FACES[P.sFont][1], ui: FACES[0][1], ink: P.textCol ? C.word : blend(C.bg, C.ink, 0.85), head: P.textCol ? C.word : C.ink, dim: blend(C.bg, C.ink, 0.75) }),
    blob: path => dbGet('blobs', R.meta.id + '|' + path),
    url: path => imgURL(path),
    onTurn(first, words, ms) {
      // count pages read by eye, not the ones only leafed through
      if (!R.playing && ms > words * 40 && ms < 300000) addStats(words, ms);
      goTo(first, { noBack: true });
    },
    onTap: () => controls(!open),
    onHold: w => wordMenu(w),
    onImage: async path => { const u = await imgURL(path); if (u) { $('mImg').src = u; openFull(); } },
    onChange: () => labels()
  });
  function labels() {
    if (seeking || !pages.ready) return;
    const n = pages.count, sk = $('sSeek'), d = $('sDot');
    sk.max = Math.max(1, n - 1); sk.value = pages.page;
    $('sNum').textContent = (pages.page + 1) + '/' + n;
    const back = R.back == null || !R.book || R.back >= R.book.words.length ? -1 : pages.pageOf(R.back);
    d.hidden = back < 0 || back === pages.page;
    if (!d.hidden) d.style.left = `calc(11px + (100% - 22px) * ${(back / Math.max(1, n - 1)).toFixed(4)})`;
  }
  function controls(on) { open = on; box.classList.toggle('open', on); pages.setControls(on); labels(); }
  function update() {
    const on = !!R.book && simpleOn();
    box.hidden = !on;
    $('reader').classList.toggle('view-simple', on);
    if (!on) { pages.setActive(false); return; }
    $('sPlayT').textContent = (R.playing ? '❚❚  ' : '▶  ') + P.wpm + '/min';
    $('sPlay').setAttribute('aria-label', R.playing ? 'Ferma' : 'Avvia la lettura automatica');
    $('sTts').classList.toggle('on', P.tts); $('sTts').textContent = P.tts ? 'Voce sì' : 'Voce no';
    pages.setActive(true);
    pages.setBook(R.book, R.pos);
    labels();
  }
  const sk = $('sSeek');
  sk.addEventListener('input', () => { if (!seeking) { seeking = true; pause(); } pages.peek(+sk.value); $('sNum').textContent = (+sk.value + 1) + '/' + pages.count; });
  sk.addEventListener('change', () => { seeking = false; goTo(pages.firstWord(+sk.value)); labels(); });
  $('sDot').onclick = () => { $('dot').click(); labels(); };
  $('sPlay').onclick = () => { togglePlay(); if (R.playing) controls(false); };
  $('sTts').onclick = () => $('rTts').click();
  $('sSlow').onclick = () => setWpm(P.wpm - 10);
  $('sFast').onclick = () => setWpm(P.wpm + 10);
  $('sBack').onclick = () => closeBook();
  $('sToc').onclick = () => tocSheet();
  $('sSearch').onclick = () => searchSheet();
  $('sMode').onclick = () => viewSheet();
  $('sAa').onclick = () => aaSheet();
  $('sMore').onclick = () => simpleMore();
  return {
    update, controls, pages,
    word() { pages.setPos(R.pos, R.playing); labels(); },
    close() { controls(false); pages.setActive(false); pages.setBook(null); box.hidden = true; },
    restyle() { clearTimeout(redo); redo = setTimeout(() => { if (R.book && simpleOn()) pages.rebuild(); }, 90); },
    turn: d => pages.turn(d)
  };
})();
function simpleMore() {
  const go = fn => () => { m.close(); fn(); };
  const m = sheet('Altro', el('div', { class: 'list' },
    el('button', { text: 'Segnalibri', onclick: go(marksSheet) }),
    el('button', { text: P.tts ? 'Spegni la voce' : 'Leggi ad alta voce', onclick: go(() => $('rTts').click()) }),
    el('button', { text: 'Scegli la voce', onclick: go(voicesSheet) }),
    Music.ok ? el('button', { text: 'Musica di sottofondo' + (Music.S.on ? ' (accesa)' : ''), onclick: go(musicSheet) }) : null,
    el('button', { text: 'Colori', onclick: go(colorsSheet) }),
    el('button', { text: 'Immersione: solo la parola, nient\'altro', onclick: go(() => setImmersive(true)) }),
    el('button', { text: 'Impostazioni', onclick: go(settingsSheet) })));
}
function simpleAa() {
  const set = (k, v) => { P[k] = v; save(); Simple.restyle(); };
  sheet('Testo e carattere', el('div', null,
    slider('Dimensione', 12, 60, 1, P.sSize, v => v + ' px', v => set('sSize', v)),
    slider('Interlinea', 1, 2, 0.05, P.sLh, v => v.toFixed(2).replace('.', ','), v => set('sLh', v)),
    slider('Margini', 8, 120, 4, P.sMar, v => v + ' px', v => set('sMar', v)),
    seg('Allineamento', ['A sinistra', 'Giustificato'], P.sJust ? 1 : 0, i => set('sJust', i === 1)),
    seg('Carattere', FACES.map(f => f[0]), P.sFont, i => set('sFont', i))), [{ t: 'Fatto' }], { clear: true });
}

/* wiring */
$('bSync').onclick = accountSheet;
$('bImport').onclick = () => $('file').click();
$('file').onchange = e => { importFiles(e.target.files); e.target.value = ''; };
$('bColors').onclick = colorsSheet;
$('bFeedback').onclick = feedbackSheet;
$('q').oninput = renderLibrary;
$('sort').value = LS.get('sort', 'recent');
$('sort').onchange = () => { LS.set('sort', $('sort').value); renderLibrary(); };
$('rBack').onclick = closeBook;
$('rToc').onclick = tocSheet;
$('rSearch').onclick = searchSheet;
$('rMarks').onclick = marksSheet;
function setView(v) {
  if (L.editing) toggleEdit();
  if (v === 'simple') { hideImage(); if (viewMode() !== 'simple') Simple.controls(false); }
  P.view = v; P.textMode = v === 'both' || v === 'text'; save(); R.ctxA = -1; updateModeUI(); applyLayout(); showWord();
  if (v === 'simple') hintOnce('Scorri per girare pagina · tocca al centro per i comandi');
}
function viewSheet() {
  const cur = viewMode();
  const m = sheet('Cosa mostrare', el('div', { class: 'list' }, VIEWS.map(([k, t]) => el('button', { class: k === cur ? 'cur' : '', text: t, onclick: () => { m.close(); setView(k); } })),
    el('button', { text: 'Immersione: solo la parola, nient\'altro', onclick: () => { m.close(); setImmersive(true); } })));
}
$('rText').onclick = viewSheet;
$('rAa').onclick = aaSheet;
$('rTts').onclick = () => {
  const was = R.playing; if (was) stopEngine();
  P.tts = !P.tts; save(); updateModeUI();
  toast(P.tts ? 'Lettura ad alta voce attiva' : 'Voce spenta');
  if (was) { startEngine(); Music.reading(true, P.tts); }
};
$('rSet').onclick = settingsSheet;
$('rMusic').onclick = musicSheet;
if (!Music.ok) $('rMusic').hidden = true;
Music.onChange = musicButton;
Music.onError = m => toast(m, 4000);
musicButton();
$('rMore').onclick = () => {
  pause();
  const go = id => () => { m.close(); $(id).click(); };
  const m = sheet('Altro', el('div', { class: 'list' },
    el('button', { text: 'Cerca nel libro', onclick: go('rSearch') }),
    el('button', { text: 'Segnalibri', onclick: go('rMarks') }),
    Music.ok ? el('button', { text: 'Musica di sottofondo' + (Music.S.on ? ' (accesa)' : ''), onclick: go('rMusic') }) : null,
    el('button', { text: 'Cosa mostrare: ' + VIEWS.find(v => v[0] === viewMode())[1].toLowerCase(), onclick: go('rText') }),
    el('button', { text: viewMode() === 'text' ? 'Mostra di nuovo la parola' : 'Nascondi la parola, lascia il testo', onclick: () => { m.close(); setView(viewMode() === 'text' ? 'both' : 'text'); } }),
    el('button', { text: 'Disponi parola e testo', onclick: go('rLayout') }),
    el('button', { text: 'Immersione: solo la parola, nient\'altro', onclick: () => { m.close(); setImmersive(true); } })));
};
$('bPlay').onclick = togglePlay;
$('bSent').onclick = sentenceStart;
for (const b of document.querySelectorAll('[data-j]')) b.onclick = () => jump(+b.dataset.j);
$('mClose').onclick = hideImage;
$('mZoom').onclick = openFull;
$('mImg').onclick = openFull;
$('fClose').onclick = closeFull;
$('dot').onclick = () => { if (R.back == null) return; const b = R.back; R.back = R.pos; LS.set('back_' + R.meta.id, R.back); goTo(b, { noBack: true }); $('back').hidden = true; };
$('back').onclick = () => $('dot').click();
{
  const sk = $('seek');
  sk.addEventListener('pointerdown', () => { R.seekFrom = R.pos; pause(); R.seeking = true; });
  sk.addEventListener('input', () => { if (R.seekFrom == null) R.seekFrom = R.pos; R.pos = +sk.value; hintText = ''; showWord(); });
  sk.addEventListener('change', () => {
    R.seeking = false;
    if (R.seekFrom != null && Math.abs(R.pos - R.seekFrom) > 30) setBack(R.seekFrom);
    R.seekFrom = null; showWord();
  });
}
const setWpm = v => { P.wpm = clamp(Math.round(v / 10) * 10, 50, 1500); save(); updateModeUI(); };
$('wpm').oninput = e => setWpm(+e.target.value);
$('wDown').onclick = () => setWpm(P.wpm - 10);
$('wUp').onclick = () => setWpm(P.wpm + 10);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheets.length) { sheets[sheets.length - 1](); return; }
  const ae = document.activeElement;
  if (!R.book || sheets.length || (ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae.type !== 'range')) return;
  if (L.editing && editKey(e)) return;
  if (R.immersive && (e.key === 'Escape' || e.key === 'i' || e.key === 'I')) { e.preventDefault(); setImmersive(false); return; }
  if (!$('full').hidden) { if (e.key === 'Escape') closeFull(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const acts = {
    ' ': togglePlay, ArrowLeft: () => jump(e.shiftKey ? -10 : -1), ArrowRight: () => jump(e.shiftKey ? 10 : 1),
    ArrowUp: () => setWpm(P.wpm + (e.shiftKey ? 50 : 10)), ArrowDown: () => setWpm(P.wpm - (e.shiftKey ? 50 : 10)),
    PageUp: () => jump(-100), PageDown: () => jump(100), Home: sentenceStart, Backspace: sentenceStart,
    c: tocSheet, f: searchSheet, '/': searchSheet, b: marksSheet, m: () => { pause(); addBookmark(); }, t: () => { const i = VIEWS.findIndex(v => v[0] === viewMode()); setView(VIEWS[(i + 1) % VIEWS.length][0]); toast(VIEWS[(i + 1) % VIEWS.length][1]); }, v: () => $('rTts').click(),
    a: aaSheet, s: settingsSheet, u: musicSheet, '?': keysSheet, Escape: closeBook, '+': () => resizeSel('w', 1), '=': () => resizeSel('w', 1), '-': () => resizeSel('w', -1), d: toggleEdit, i: () => setImmersive(true)
  };
  if (simpleOn()) Object.assign(acts, { ArrowLeft: () => Simple.turn(-1), ArrowRight: () => Simple.turn(1), PageUp: () => Simple.turn(-1), PageDown: () => Simple.turn(1),
    '+': () => { P.sSize = Math.min(60, P.sSize + 1); save(); Simple.restyle(); }, '-': () => { P.sSize = Math.max(12, P.sSize - 1); save(); Simple.restyle(); }, d: () => { } }), acts['='] = acts['+'];
  if (acts[k]) { e.preventDefault(); acts[k](); }
});
const KEYS = [['Spazio', 'Avvia / pausa'], ['U', 'Musica di sottofondo'], ['← →', 'Una parola indietro / avanti'], ['Maiusc + ← →', '10 parole indietro / avanti'], ['Pag ↑ / Pag ↓', '100 parole indietro / avanti'],
  ['Home o ⌫', 'Inizio della frase'], ['↑ ↓', 'Velocità ±10 (con Maiusc ±50)'], ['+ −', 'Parola più grande / più piccola'], ['D', 'Disponi: sposta e ingrandisci parola e testo'], ['In «Disponi»: frecce', 'Sposta (Maiusc: di più) · Tab cambia parola/testo'], ['In «Disponi»: Alt + frecce', 'Allarga / stringi il riquadro'], ['In «Disponi»: + −', 'Ingrandisci / rimpicciolisci'], ['C', 'Capitoli e Vai a %'], ['F o /', 'Cerca nel libro'],
  ['B', 'Segnalibri'], ['M', 'Nuovo segnalibro qui'], ['T', 'Cambia modalità (parola, testo, tutti e due, lettura semplice)'], ['In «Lettura semplice»: ← →', 'Pagina indietro / avanti'], ['I', 'Immersione: solo la parola (Esc per uscire)'], ['V', 'Voce sì / no'], ['A', 'Testo e carattere'], ['S', 'Impostazioni'], ['Esc', 'Torna alla libreria'], ['?', 'Questa lista']];
function keysSheet() {
  sheet('Tasti rapidi', el('div', { class: 'list' }, KEYS.map(([k, d]) => el('div', { class: 'row' }, el('kbd', { text: k }), el('span', { text: d })))),
    [{ t: 'Chiudi' }]);
}
$('rKeys').onclick = keysSheet;
/* install as an app on computer (Chrome / Edge) */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('bInstall').hidden = false; });
window.addEventListener('appinstalled', () => { $('bInstall').hidden = true; installEvt = null; toast('Parola è installata'); });
$('bInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { } installEvt = null; $('bInstall').hidden = true; };
/* drop an EPUB anywhere, also while reading */
{
  let dz = 0;
  const showDrop = on => document.body.classList.toggle('dropping', on);
  window.addEventListener('dragenter', e => { if ([...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files')) { dz++; showDrop(true); } });
  window.addEventListener('dragleave', () => { dz = Math.max(0, dz - 1); if (!dz) showDrop(false); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); dz = 0; showDrop(false); if (e.dataTransfer && e.dataTransfer.files.length) { if (R.book) closeBook(); importFiles(e.dataTransfer.files); } });
}
/* mouse wheel on the word: up = back, down = forward */
{
  let acc = 0;
  $('wordBox').addEventListener('wheel', e => { e.preventDefault(); acc += e.deltaY; if (Math.abs(acc) > 40) { jump(acc > 0 ? 1 : -1); acc = 0; } }, { passive: false });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); savePos(true); } });
window.addEventListener('pagehide', () => savePos(true));
let rsT = 0;
window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { if (R.book) { drawWord(); if (ctxVisible()) renderCtx(true); Simple.restyle(); } }, 80); });

applyTheme();
applyLayout();
updateModeUI();
loadLibrary().then(() => Sync.soon(200));
if (document.fonts) document.fonts.load('40px Atkinson').then(() => { if (R.book) drawWord(); }).catch(() => { });
try {
  if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) {
    // new versions arrive by themselves: check at start and when the app comes back, then reload once
    const had = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!had || reloaded) return;
      const go = () => { if (reloaded) return; reloaded = true; if (R.book) savePos(true); location.reload(); };
      if (!R.playing) go(); else { toast('C\'è una nuova versione di Parola: si aggiorna appena metti in pausa', 4000); const iv = setInterval(() => { if (!R.playing) { clearInterval(iv); go(); } }, 1000); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      const check = () => reg.update().catch(() => { });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => { });
  }
} catch (e) { }
window.Parola = { Simple, setView, dialogueFor, voiceForSpeaker, R, P, openBook, closeBook, importFiles, deleteBook, books: () => BOOKS, play, pause, jump, goTo, Sync, LS, renderLibrary };
}
