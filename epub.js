/* Parola – EPUB parser for the browser: zip reader (DecompressionStream) + DOM walk into a flat word list. */
'use strict';
const Epub = (() => {
  const td = new TextDecoder();

  async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let e = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw new Error('Il file non è un EPUB valido (zip non riconosciuto).');
    const count = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const entries = new Map();
    for (let k = 0; k < count && dv.getUint32(p, true) === 0x02014b50; k++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      entries.set(name, { method, csize, lho });
      p += 46 + nlen + xlen + clen;
    }
    const lower = new Map();
    for (const k of entries.keys()) lower.set(k.toLowerCase(), k);
    async function bytes(name) {
      let en = entries.get(name);
      if (!en) { const k = lower.get(name.toLowerCase()); if (k) en = entries.get(k); }
      if (!en) return null;
      const l = en.lho, start = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true);
      const raw = u8.subarray(start, start + en.csize);
      if (en.method === 0) return raw;
      if (en.method !== 8) throw new Error('Compressione non supportata.');
      if (typeof DecompressionStream === 'undefined') throw new Error('Questo browser è troppo vecchio: aggiorna iPadOS (serve la versione 16.4 o successiva).');
      const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(ds).arrayBuffer());
    }
    async function text(name) { const b = await bytes(name); return b ? td.decode(b) : null; }
    return { entries, bytes, text, has: n => entries.has(n) || lower.has(n.toLowerCase()) };
  }

  const dirOf = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); };
  function resolve(base, href) {
    href = (href || '').split('#')[0];
    try { href = decodeURIComponent(href); } catch (e) { }
    if (/^[a-z]+:/i.test(href)) return null;
    const parts = (href.startsWith('/') ? href.slice(1) : base + href).split('/');
    const out = [];
    for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); }
    return out.join('/');
  }
  const frag = h => { const i = (h || '').indexOf('#'); return i < 0 ? '' : h.slice(i + 1); };
  function parseXml(s, type) {
    let d = new DOMParser().parseFromString(s, type || 'application/xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(s, 'text/html');
    return d;
  }
  const byLocal = (root, name) => Array.from(root.getElementsByTagName('*')).filter(x => { const l = (x.localName || '').toLowerCase(); return l === name.toLowerCase() || l.endsWith(':' + name.toLowerCase()); });
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
  const mimeOf = p => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

  const BLOCK = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'table', 'tr', 'td', 'th', 'caption', 'figure', 'figcaption', 'header', 'footer', 'aside', 'nav', 'hr', 'body', 'main', 'address', 'center', 'tbody', 'thead']);
  const SKIP = new Set(['script', 'style', 'head', 'title', 'noscript', 'template', 'math', 'rt', 'rp']);
  const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;

  async function parse(buf) {
    const z = await unzip(buf);
    const enc = await z.text('META-INF/encryption.xml');
    if (enc && /URI\s*=\s*["'][^"']*\.x?html?["']/i.test(enc)) throw new Error('Questo libro è protetto da DRM e non si può aprire. Serve un EPUB senza protezione.');
    const cont = await z.text('META-INF/container.xml');
    let opfPath = null;
    if (cont) { const m = cont.match(/full-path\s*=\s*["']([^"']+)["']/i); if (m) opfPath = m[1]; }
    if (!opfPath) { for (const k of z.entries.keys()) if (/\.opf$/i.test(k)) { opfPath = k; break; } }
    if (!opfPath) throw new Error('Il file non sembra un EPUB (manca il pacchetto OPF).');
    const opf = parseXml(await z.text(opfPath) || '');
    const base = dirOf(opfPath);
    const meta = n => { const el = byLocal(opf, n)[0]; return el ? el.textContent.trim() : ''; };
    const book = { title: meta('title'), author: meta('creator'), language: meta('language').toLowerCase(), words: [], flags: [], chapters: [], images: [] };
    const manifest = new Map();
    let coverId = null;
    for (const m of byLocal(opf, 'meta')) if (m.getAttribute('name') === 'cover') coverId = m.getAttribute('content');
    let coverPath = null, navPath = null, ncxPath = null;
    for (const it of byLocal(opf, 'item')) {
      const id = it.getAttribute('id'), href = resolve(base, it.getAttribute('href')), mt = it.getAttribute('media-type') || '', props = it.getAttribute('properties') || '';
      manifest.set(id, { href, mt });
      if (/cover-image/.test(props) || (coverId && id === coverId && /^image/.test(mt))) coverPath = href;
      if (/\bnav\b/.test(props)) navPath = href;
      if (mt === 'application/x-dtbncx+xml') ncxPath = href;
    }
    const spineEl = byLocal(opf, 'spine')[0];
    if (spineEl && spineEl.getAttribute('toc') && manifest.get(spineEl.getAttribute('toc'))) ncxPath = manifest.get(spineEl.getAttribute('toc')).href;
    const spine = [];
    for (const r of byLocal(opf, 'itemref')) { const m = manifest.get(r.getAttribute('idref')); if (m) spine.push(m); }

    const anchors = new Map(), fileStart = new Map(), headings = [], imgSet = new Set();
    let paraNext = true, join = false;
    const W = book.words, F = book.flags;
    function push(w, heading) {
      let f = 0;
      if (paraNext) { f |= 1; paraNext = false; }
      if (heading) f |= 2;
      W.push(w); F.push(f);
    }
    function addText(s, heading) {
      if (!s) return;
      const startsSpace = /^\s/.test(s), endsSpace = /\s$/.test(s);
      const toks = s.split(/\s+/).filter(Boolean);
      if (!toks.length) { if (s.length) join = false; return; }
      toks.forEach((t, i) => {
        if (i === 0 && join && !startsSpace && W.length) { W[W.length - 1] += t; return; }
        if (CJK.test(t) && t.length > 4) { for (let k = 0; k < t.length; k += 4) push(t.slice(k, k + 4), heading); }
        else push(t, heading);
      });
      join = !endsSpace;
    }
    function addImage(path) {
      if (!path || !z.has(path)) return;
      book.images.push({ path, wordIndex: W.length });
      imgSet.add(path);
      join = false;
    }
    function walk(node, file, fdir, heading) {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 || c.nodeType === 4) { addText(c.data, heading); continue; }
        if (c.nodeType !== 1) continue;
        const name = (c.localName || '').toLowerCase();
        if (SKIP.has(name)) continue;
        const et = (c.getAttribute('epub:type') || c.getAttributeNS && c.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '') + ' ' + (c.getAttribute('role') || '');
        if (/noteref/.test(et)) continue;
        if (/footnote|endnote|rearnote/.test(et) && name === 'aside') continue;
        if (name === 'sup' && /^\s*[\[(]?[\d*†a-z]{1,3}[\])]?\s*$/i.test(c.textContent)) continue;
        if (name === 'a' && /^\s*[\[(]?\d{1,3}[\])]?\s*$/.test(c.textContent) && /#.*(note|fn|ftn)|(note|fn|ftn).*#/i.test((c.getAttribute('href') || '') + ' ' + (c.getAttribute('class') || ''))) continue;
        const id = c.getAttribute('id');
        if (id) anchors.set(file + '#' + id, W.length);
        if (name === 'img') { addImage(resolve(fdir, c.getAttribute('src'))); continue; }
        if (name === 'image') { addImage(resolve(fdir, c.getAttribute('href') || c.getAttribute('xlink:href') || c.getAttributeNS('http://www.w3.org/1999/xlink', 'href'))); continue; }
        if (name === 'br') { join = false; continue; }
        const block = BLOCK.has(name), h = /^h[1-6]$/.test(name);
        if (block) { paraNext = true; join = false; }
        if (h) headings.push({ idx: W.length, title: c.textContent.replace(/\s+/g, ' ').trim() });
        walk(c, file, fdir, heading || h);
        if (block) { paraNext = true; join = false; }
      }
    }
    for (const it of spine) {
      const file = it.href;
      fileStart.set(file, W.length);
      paraNext = true; join = false;
      if (/^image\//.test(it.mt)) { addImage(file); push('▣'); continue; }
      const s = await z.text(file);
      if (s == null) continue;
      const doc = parseXml(s, /html/.test(it.mt) && !/xhtml/.test(it.mt) ? 'text/html' : 'application/xhtml+xml');
      const body = byLocal(doc, 'body')[0] || doc.documentElement;
      const before = W.length, imgBefore = book.images.length;
      walk(body, file, dirOf(file), false);
      if (W.length === before && book.images.length > imgBefore) { paraNext = true; push('▣'); book.images.length = imgBefore + 1; book.images[imgBefore].wordIndex = before; }
    }
    if (!W.length) throw new Error('Non ho trovato testo in questo libro.');

    // table of contents
    let toc = [];
    if (navPath) {
      const s = await z.text(navPath);
      if (s) {
        const d = parseXml(s, 'application/xhtml+xml'), nd = dirOf(navPath);
        let nav = byLocal(d, 'nav').find(n => /toc/.test((n.getAttribute('epub:type') || '') + (n.getAttributeNS ? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '' : '') + (n.getAttribute('role') || '') + (n.getAttribute('id') || ''))) || byLocal(d, 'nav')[0];
        if (nav) for (const a of byLocal(nav, 'a')) { const h = a.getAttribute('href'); if (h) toc.push({ title: a.textContent.replace(/\s+/g, ' ').trim(), file: resolve(nd, h), frag: frag(h) }); }
      }
    }
    if (!toc.length && ncxPath) {
      const s = await z.text(ncxPath);
      if (s) {
        const d = parseXml(s), nd = dirOf(ncxPath);
        for (const np of byLocal(d, 'navPoint')) {
          const lab = byLocal(np, 'text')[0], ct = byLocal(np, 'content')[0];
          if (ct) { const h = ct.getAttribute('src'); toc.push({ title: lab ? lab.textContent.trim() : '', file: resolve(nd, h), frag: frag(h) }); }
        }
      }
    }
    let ch = [];
    for (const t of toc) {
      let i = t.frag && anchors.has(t.file + '#' + t.frag) ? anchors.get(t.file + '#' + t.frag) : fileStart.get(t.file);
      if (i == null || !t.title) continue;
      ch.push({ title: t.title, startWord: Math.min(i, W.length - 1) });
    }
    if (ch.length < 2) ch = headings.filter(h => h.title).map(h => ({ title: h.title.slice(0, 90), startWord: Math.min(h.idx, W.length - 1) }));
    if (!ch.length) ch = [{ title: book.title || 'Inizio', startWord: 0 }];
    ch.sort((a, b) => a.startWord - b.startWord);
    const seen = new Set();
    book.chapters = ch.filter(c => { if (seen.has(c.startWord)) return false; seen.add(c.startWord); return true; });
    if (book.chapters[0].startWord > 0) book.chapters.unshift({ title: 'Inizio', startWord: 0 });

    // image blobs
    if (!coverPath) { for (const p of imgSet) { coverPath = p; break; } }
    const blobs = {};
    for (const p of imgSet) { const b = await z.bytes(p); if (b) blobs[p] = new Blob([b], { type: mimeOf(p) }); }
    let cover = null;
    if (coverPath) { const b = blobs[coverPath] || await z.bytes(coverPath); if (b) cover = b instanceof Blob ? b : new Blob([b], { type: mimeOf(coverPath) }); }
    book.flags = new Uint8Array(F);
    if (!book.title) book.title = 'Senza titolo';
    return { book, blobs, cover };
  }
  return { parse };
})();
