/* Parola – simple reading mode: splits the book into whole pages, draws them and turns them with the finger. */
'use strict';
const Pages = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- where every page begins ---------- */
  /* s: { width, height, size, lh, justify, font, images: [[w,h]|null] } in CSS px */
  function paginate(book, s) {
    const W = book.words, F = book.flags, n = W.length, imgs = book.images;
    const cx = document.createElement('canvas').getContext('2d');
    const hSize = s.size * 1.3, fonts = [`${s.size}px ${s.font}`, `700 ${hSize}px ${s.font}`], cache = [new Map(), new Map()];
    let curFont = -1;
    const measure = (t, h) => {
      let v = cache[h].get(t);
      if (v === undefined) { if (curFont !== h) { cx.font = fonts[h]; curFont = h; } v = cx.measureText(t).width; cache[h].set(t, v); }
      return v;
    };
    const space = [measure(' ', 0), measure(' ', 1)];
    const para = i => F[i] & 1, head = i => (F[i] & 2 ? 1 : 0);
    const width = (i, h) => W[i] === '▣' ? 0 : Math.min(measure(W[i], h), s.width);   // longer words are squeezed when drawn
    const chap = new Uint8Array(n + 1);
    for (const c of book.chapters) if (c.startWord > 0 && c.startWord < n) chap[c.startWord] = 1;

    function fill(w, im) {
      const lines = []; let y = 0, onlyHeads = true, afterHead = true;
      while (w < n) {
        if (chap[w] && lines.length && !onlyHeads) break;
        if (im < imgs.length && imgs[im].wordIndex <= w) {
          const z = s.images[im];
          if (z) {
            const k = Math.min(1, s.width / z[0], s.height / z[1]), iw = z[0] * k, ih = z[1] * k, gap = y > 0 ? s.size * 0.5 : 0;
            if (y > 0 && y + gap + ih > s.height) break;
            lines.push({ img: im, from: w, to: w, top: y + gap, h: ih, w: iw });
            y += gap + ih + s.size * 0.5; onlyHeads = false; afterHead = true;
          }
          im++; continue;
        }
        if (W[w] === '▣') { lines.push({ from: w, to: ++w, top: y, h: 0, last: true }); onlyHeads = false; continue; }  // a picture-only page
        const hd = head(w), p = para(w), prev = lines[lines.length - 1];
        const l = { from: w, to: w + 1, head: hd, h: hd ? hSize * Math.min(s.lh, 1.3) : s.size * s.lh, indent: p && !hd && !afterHead ? s.size * 1.3 : 0, last: true };
        if (l.indent + width(w, hd) > s.width) l.indent = 0;
        let before = 0;
        if (prev && prev.img === undefined) {
          if (hd && (p || !prev.head)) before = s.size * (prev.head ? 0.4 : 1.1);
          else if (!hd && prev.head) before = s.size * 0.9;
        }
        if (lines.length && y + before + l.h + (hd && !onlyHeads && p ? s.size * s.lh * 2.5 : 0) > s.height) break;
        let x = l.indent + width(w, hd), j = w + 1;
        while (j < n && !para(j) && !chap[j] && head(j) === hd && !(im < imgs.length && imgs[im].wordIndex <= j)) {
          const ww = width(j, hd);
          if (x + space[hd] + ww > s.width) { l.last = false; break; }
          x += space[hd] + ww; j++;
        }
        l.to = j; l.top = y + before; y = l.top + l.h; lines.push(l);
        w = j; afterHead = !!hd; if (!hd) onlyHeads = false;
      }
      return { lines, w, im };
    }
    const first = [], firstIm = [];
    for (let w = 0, im = 0; w < n;) { first.push(w); firstIm.push(im); const p = fill(w, im); w = p.w; im = p.im; }
    const lastAtMost = (v, lo) => { let hi = first.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (first[m] <= v) lo = m; else hi = m - 1; } return lo; };
    return {
      spec: s, fonts, count: first.length, first: p => first[p], end: p => p + 1 < first.length ? first[p + 1] : n,
      page: p => fill(first[p], firstIm[p]).lines,
      holds(p, w) { return p >= 0 && p < first.length && (first[p] === w || (first[p] < w && w < this.end(p))); },
      pageOf(w) { let p = lastAtMost(w, 0); while (p > 0 && first[p] === w && first[p - 1] === w) p--; return p; },
      leftInChapter(p) { let e = n; for (const c of book.chapters) if (c.startWord > first[p]) { e = c.startWord; break; } return lastAtMost(e - 1, p) - p; },
      /* [left, width] of every word of a line */
      spots(l) {
        const c = l.to - l.from, ws = []; let sum = 0;
        for (let i = l.from; i < l.to; i++) { const v = width(i, l.head); ws.push(v); sum += v; }
        let gap = space[l.head], x = l.indent;
        if (l.head) x = Math.max(0, (s.width - sum - gap * (c - 1)) / 2);
        else if (s.justify && !l.last && c > 1) gap = (s.width - l.indent - sum) / (c - 1);
        return ws.map(v => { const r = [x, v]; x += v + gap; return r; });
      }
    };
  }

  /* width and height of a picture from the first bytes of its file, without decoding it */
  async function imageSize(blob) {
    const b = new DataView(await blob.slice(0, 262144).arrayBuffer()), n = b.byteLength;
    if (n > 24 && b.getUint32(0) === 0x89504e47) return [b.getUint32(16), b.getUint32(20)];
    if (n > 10 && b.getUint32(0) === 0x47494638) return [b.getUint16(6, true), b.getUint16(8, true)];
    if (n > 4 && b.getUint16(0) === 0xffd8) {
      for (let i = 2; i + 9 < n;) {
        if (b.getUint8(i) !== 0xff) { i++; continue; }
        const m = b.getUint8(i + 1);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.getUint16(i + 7), b.getUint16(i + 5)];
        if (m === 0xff) { i++; continue; }
        i += m === 1 || (m >= 0xd0 && m <= 0xd9) ? 2 : 2 + b.getUint16(i + 2);
      }
    }
    // SVG, WebP and the rest: let the browser open it
    return new Promise(res => {
      const u = URL.createObjectURL(blob), im = new Image(), end = v => { URL.revokeObjectURL(u); res(v); };
      im.onload = () => end(im.naturalWidth ? [im.naturalWidth, im.naturalHeight] : null); im.onerror = () => end(null); im.src = u;
    });
  }

  /* ---------- the pages on screen ---------- */
  /* o: { host, probe, style(), blob(path), url(path), onTurn, onTap, onHold, onImage, onChange } */
  function create(o) {
    const host = o.host, shown = new Map(), pics = new Map();
    let book = null, pg = null, cur = 0, pos = 0, reading = false, off = 0, controls = false, active = false, ticket = 0, since = 0, sizes = null, st = null;

    const inset = () => { const c = getComputedStyle(o.probe), f = k => parseFloat(c[k]) || 0; return { t: f('paddingTop'), r: f('paddingRight'), b: f('paddingBottom'), l: f('paddingLeft') }; };
    function geometry() {
      const w = host.clientWidth, h = host.clientHeight, i = inset(), s = o.style();
      const room = w - i.l - i.r, tw = Math.max(40, Math.min(760, room - 2 * s.margin));
      const big = Math.min(w, h) >= 600, top = Math.max(i.t, big ? 40 : 18) + 14, bottom = Math.max(i.b, 6) + 44;
      return { w, h, i, tw, left: i.l + (room - tw) / 2, top, bottom, th: Math.max(60, h - top - bottom) };
    }
    let G = null;

    async function build(keepOld) {
      const my = ++ticket;
      if (!book || !active) return;
      if (!keepOld) { pg = null; clear(); host.classList.add('wait'); }
      const s = o.style();
      try { await Promise.all([document.fonts.load(`${s.size}px ${s.font}`), document.fonts.load(`700 ${s.size}px ${s.font}`)]); } catch (e) { }
      if (!sizes) {
        const bk = book, all = await Promise.all(bk.images.map(async im => { try { const b = await o.blob(im.path); return b ? await imageSize(b) : null; } catch (e) { return null; } }));
        if (bk !== book) return;
        sizes = all;
      }
      if (my !== ticket || !active) return;
      G = geometry();
      if (!G.w || !G.h) return;
      st = s;
      pg = paginate(book, { width: G.tw, height: G.th, size: s.size, lh: s.lh, justify: s.justify, font: s.font, images: sizes });
      host.classList.remove('wait');
      clear(); off = 0; cur = pg.pageOf(pos); lay(false); o.onChange();
    }
    function clear() { for (const e of shown.values()) e.remove(); shown.clear(); }

    const small = () => clamp((G.h - barT() - barB() - 24) / G.h, 0.2, 0.664);
    const barT = () => G.i.t + 60, barB = () => G.i.b + 116;
    const scale = () => controls ? small() : 1;
    const step = () => G.w * (scale() + (controls ? 0.06 : 0));
    const topOf = () => controls ? barT() + (G.h - barT() - barB() - G.h * small()) / 2 : 0;

    /* puts every page of the strip in its place; the browser animates the way there */
    function lay(anim) {
      if (!pg) return;
      const s = scale(), x0 = (G.w - G.w * s) / 2, y = topOf(), reach = controls ? 2 : 1, fresh = [];
      for (let p = Math.max(0, cur - reach); p <= Math.min(pg.count - 1, cur + reach); p++) if (!shown.has(p)) fresh.push(draw(p));
      const place = (p, e, c) => { e.style.transform = `translate(${x0 + (p - c) * step() + off}px,${y}px) scale(${s})`; e.style.borderRadius = controls ? 14 / s + 'px' : '0'; };
      for (const [p, e] of [...shown]) {
        if (Math.abs(p - cur) > reach + 1) { e.remove(); shown.delete(p); continue; }
        e.classList.toggle('slide', anim && !fresh.includes(e));
        place(p, e, cur);
        e.setAttribute('aria-hidden', p === cur ? 'false' : 'true');
      }
      mark();
    }

    function draw(p) {
      const e = document.createElement('div'), c = document.createElement('canvas'), dpr = Math.min(2, window.devicePixelRatio || 1);
      e.className = 'pg'; e.setAttribute('role', 'img');
      c.width = Math.round(G.w * dpr); c.height = Math.round(G.h * dpr);
      e.append(c); host.append(e); shown.set(p, e);
      e._lines = pg.page(p);
      paint(p, e, dpr);
      return e;
    }
    function paint(p, e, dpr) {
      const x = e.firstChild.getContext('2d'), said = [];
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, G.w, G.h); x.textBaseline = 'alphabetic';
      for (const l of e._lines) {
        if (l.img !== undefined) {
          const im = picture(book.images[l.img].path);
          if (im) x.drawImage(im, G.left + (G.tw - l.w) / 2, G.top + l.top, l.w, l.h);
          continue;
        }
        if (!l.h) continue;
        x.font = pg.fonts[l.head]; x.fillStyle = l.head ? st.head : st.ink;
        const size = l.head ? st.size * 1.3 : st.size, base = G.top + l.top + l.h / 2 + size * 0.33;
        pg.spots(l).forEach(([sx, sw], k) => { const t = book.words[l.from + k]; said.push(t); if (sw >= G.tw) x.fillText(t, G.left + sx, base, G.tw); else x.fillText(t, G.left + sx, base); });
      }
      x.font = `13px ${st.ui}`; x.fillStyle = st.dim;
      const fy = G.h - G.bottom + 28, n = pg.leftInChapter(p);
      x.fillText(n === 0 ? 'Ultima pagina del capitolo' : n === 1 ? '1 pagina rimasta nel capitolo' : n + ' pagine rimaste nel capitolo', G.left, fy);
      x.textAlign = 'right'; x.fillText((p === pg.count - 1 ? 100 : Math.floor(pg.first(p) / book.words.length * 100)) + '%', G.left + G.tw, fy); x.textAlign = 'left';
      e.setAttribute('aria-label', said.join(' ') || 'Immagine');
    }
    function picture(path) {
      const had = pics.get(path);
      if (had) return had.ok ? had : null;
      const im = new Image(), bk = book; pics.set(path, im);
      if (pics.size > 16) pics.delete(pics.keys().next().value);
      o.url(path).then(u => {
        if (!u) return;
        im.onload = () => { im.ok = true; if (bk !== book || !pg) return; for (const [p, e] of shown) if (e._lines.some(l => l.img !== undefined && book.images[l.img].path === path)) paint(p, e, Math.min(2, window.devicePixelRatio || 1)); };
        im.src = u;
      });
      return null;
    }
    /* the word being read, while the words run by themselves or with the voice */
    let hl = null;
    function mark() {
      if (hl) { hl.remove(); hl = null; }
      const e = shown.get(cur);
      if (!reading || !e) return;
      const l = e._lines.find(q => q.img === undefined && q.h && q.from <= pos && pos < q.to);
      if (!l) return;
      const [sx, sw] = pg.spots(l)[pos - l.from], size = l.head ? st.size * 1.3 : st.size;
      hl = document.createElement('div'); hl.className = 'hl';
      hl.style.cssText = `left:${G.left + sx - 3}px;top:${G.top + l.top + l.h / 2 - size * 0.7}px;width:${sw + 6}px;height:${size * 1.4}px`;
      e.append(hl);
    }

    function show(to) { const anim = Math.abs(to - cur) === 1; cur = to; off = 0; lay(anim); o.onChange(); }
    function turn(d) {
      const to = cur + d;
      if (!pg || to < 0 || to >= pg.count) { off = 0; lay(true); return; }
      const now = Date.now(), words = d > 0 ? pg.end(cur) - pg.first(cur) : 0, ms = since ? now - since : 0;
      since = now;
      pos = pg.first(to); show(to);
      o.onTurn(pos, words, ms);
    }

    /* ---------- fingers and mouse ---------- */
    let t = null;
    const wordAt = (cx, cy) => {
      const s = scale(), r = host.getBoundingClientRect();
      const x = (cx - r.left - (G.w - G.w * s) / 2) / s - G.left, y = (cy - r.top - topOf()) / s - G.top;
      const l = (shown.get(cur) ? shown.get(cur)._lines : []).find(q => q.h && y >= q.top && y < q.top + q.h);
      if (!l) return null;
      if (l.img !== undefined) return Math.abs(x - G.tw / 2) <= l.w / 2 ? { img: l.img } : null;
      const k = pg.spots(l).findIndex(([a, w]) => x >= a - 4 && x <= a + w + 4);
      return k < 0 ? null : { word: l.from + k };
    };
    host.addEventListener('pointerdown', e => {
      if (!pg || t || e.button > 0) return;
      try { host.setPointerCapture(e.pointerId); } catch (x) { }
      t = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), drag: false, held: false };
      t.hold = setTimeout(() => { if (!t || t.drag) return; const h = wordAt(t.x, t.y); if (h && h.word !== undefined) { t.held = true; o.onHold(h.word); } }, 550);
    });
    host.addEventListener('pointermove', e => {
      if (!t || e.pointerId !== t.id || t.held) return;
      const dx = e.clientX - t.x, dy = e.clientY - t.y;
      if (!t.drag && Math.abs(dx) + Math.abs(dy) > 12) { clearTimeout(t.hold); if (Math.abs(dx) > Math.abs(dy)) t.drag = true; }
      if (!t.drag) return;
      const lim = step() * 0.15;      // the strip gives a little at both ends of the book
      off = clamp(dx, cur === pg.count - 1 ? -lim : -step(), cur === 0 ? lim : step());
      lay(false);
    });
    const up = e => {
      if (!t || e.pointerId !== t.id) return;
      const g = t; t = null; clearTimeout(g.hold);
      if (g.held || !pg) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y, ms = performance.now() - g.at;
      if (g.drag) {
        const quick = Math.abs(dx) / Math.max(1, ms) > 0.35 && Math.abs(dx) > 24;
        if (e.type === 'pointerup' && (quick || Math.abs(off) > step() * 0.3)) turn(dx < 0 ? 1 : -1); else { off = 0; lay(true); }
        return;
      }
      if (e.type !== 'pointerup' || Math.abs(dx) + Math.abs(dy) > 14) return;
      const x = e.clientX - host.getBoundingClientRect().left;
      if (controls) {
        const side = (G.w - G.w * scale()) / 2;
        if (x < side && cur > 0) turn(-1); else if (x > G.w - side && cur < pg.count - 1) turn(1); else o.onTap();
        return;
      }
      const h = wordAt(e.clientX, e.clientY);
      if (h && h.img !== undefined) { o.onImage(book.images[h.img].path); return; }
      if (x < G.w * 0.18) turn(-1); else if (x > G.w * 0.82) turn(1); else o.onTap();
    };
    host.addEventListener('pointerup', up); host.addEventListener('pointercancel', up);
    host.addEventListener('contextmenu', e => e.preventDefault());
    let wheel = 0, wheelAt = 0;
    host.addEventListener('wheel', e => {
      e.preventDefault();
      const now = Date.now(); if (now - wheelAt < 350) return;
      wheel += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(wheel) > 50) { turn(wheel > 0 ? 1 : -1); wheel = 0; wheelAt = now; }
    }, { passive: false });

    return {
      setActive(on) { if (on === active) return; active = on; if (on) build(false); else { ticket++; pg = null; clear(); } },
      setBook(b, p) { if (b === book) return; book = b; pos = p || 0; pg = null; sizes = null; since = 0; pics.clear(); clear(); if (b) build(false); },
      setPos(p, run) {
        pos = p; reading = run;
        if (!pg || (t && t.drag)) return;
        if (pg.holds(cur, pos)) mark(); else { since = 0; show(pg.pageOf(pos)); }
      },
      setControls(on) { if (on === controls) return; controls = on; if (pg) lay(true); },
      peek(p) { if (!pg) return; cur = clamp(p, 0, pg.count - 1); off = 0; since = 0; lay(false); },
      turn, rebuild: () => build(true),
      get ready() { return !!pg; }, get page() { return cur; }, get count() { return pg ? pg.count : 0; },
      pageOf: w => pg ? pg.pageOf(w) : 0, firstWord: p => pg ? pg.first(clamp(p, 0, pg.count - 1)) : 0, _pg: () => pg
    };
  }
  return { create, paginate, imageSize };
})();
