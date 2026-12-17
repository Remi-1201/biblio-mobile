/* Biblio iPhone 版 — ページと Service Worker の両方で使う部品
   ・MDB     : IndexedDB（本のファイル・本の情報・しおりなど）
   ・ZipRead : EPUB（ZIP）を Blob のまま必要な所だけ読む（100MB の音声つき EPUB でもメモリに全部は載せない） */
(function (g) {
  'use strict';

  /* ---------- 💾 IndexedDB ---------- */
  const MDB = {
    _p: null,
    open() {
      if (!MDB._p) {
        MDB._p = new Promise((res, rej) => {
          const r = indexedDB.open('biblio-m2', 1);
          r.onupgradeneeded = () => {
            const d = r.result;
            d.createObjectStore('books', { keyPath: 'id' });   // 本の情報（題名・目次・表紙…）
            d.createObjectStore('files');                       // id → EPUB の Blob
            d.createObjectStore('kv');                          // 設定・しおり・読んだ位置・同期
          };
          r.onsuccess = () => { const d = r.result, me = MDB._p; d.onclose = () => { if (MDB._p === me) MDB._p = null; }; res(d); };   // 勝手に閉じられた → 次は開き直す
          r.onerror = () => { MDB._p = null; rej(r.error); };
        });
      }
      return MDB._p;
    },
    /* つなぎ直す（iPhone: アプリを裏に置いたあと、前の接続が 切れていたり 固まっていたりする） */
    reset() { const p = MDB._p; MDB._p = null; if (p) p.then((d) => { try { d.close(); } catch (e) { /* なし */ } }, () => {}); },
    async req(store, mode, fn, again) {
      const job = (async () => {
        const db = await MDB.open();
        return new Promise((res, rej) => {
          const tx = db.transaction(store, mode); const q = fn(tx.objectStore(store));
          tx.oncomplete = () => res(q && 'result' in q ? q.result : undefined);
          tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('IndexedDB abort'));
        });
      })();
      // 読むだけ: iPhone では 接続が 返事をしないまま 固まることがある → 時間を切る（書き込みは 大きな EPUB で時間がかかるので 切らない）
      const ro = mode === 'readonly';
      try {
        return await (ro ? Promise.race([job, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('IndexedDB timeout'), { name: 'TimeoutError' })), again ? 4000 : 2500))]) : job);
      } catch (e) {
        // 接続が切れていた・固まっていた（InvalidStateError / UnknownError "Connection to Indexed Database server lost" / 時間切れ）→ つなぎ直して 1 回だけ やり直す
        if (!again && e && (/InvalidState|UnknownError|Timeout/i.test(e.name || '') || /connection|closing|closed/i.test(e.message || ''))) { MDB.reset(); return MDB.req(store, mode, fn, true); }
        throw e;
      }
    },
    get: (s, k) => MDB.req(s, 'readonly', (o) => o.get(k)),
    all: (s) => MDB.req(s, 'readonly', (o) => o.getAll()),
    put: (s, v, k) => MDB.req(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k))),
    del: (s, k) => MDB.req(s, 'readwrite', (o) => o.delete(k)),
  };

  /* ---------- 📦 ZIP ---------- */
  const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);
  const u64 = (v, o) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 4294967296;

  /* blob は本物の Blob か、{ size, read(a, b) → Promise<Blob> }（Google ドライブの本を必要な所だけ読むとき） */
  const part = async (b, s, e) => (b.read ? b.read(s, e) : b.slice(s, e));
  async function open(blob) {
    const tailLen = Math.min(blob.size, 65557);
    const tail = new DataView(await (await part(blob, blob.size - tailLen, blob.size)).arrayBuffer());
    let p = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { p = i; break; }
    if (p < 0) throw new Error('ZIP ではありません');
    let cdSize = u32(tail, p + 12), cdOff = u32(tail, p + 16);
    if (cdOff === 0xFFFFFFFF && p >= 20 && u32(tail, p - 20) === 0x07064b50) {   // ZIP64
      const z64 = u64(tail, p - 20 + 8);
      const h = new DataView(await (await part(blob, z64, z64 + 56)).arrayBuffer());
      cdSize = u64(h, 40); cdOff = u64(h, 48);
    }
    const cd = new DataView(await (await part(blob, cdOff, cdOff + cdSize)).arrayBuffer());
    const dec = new TextDecoder();
    const entries = new Map();
    let o = 0;
    while (o + 46 <= cd.byteLength && u32(cd, o) === 0x02014b50) {
      const method = u16(cd, o + 10);
      const crc = u32(cd, o + 16);
      let csize = u32(cd, o + 20), usize = u32(cd, o + 24), lho = u32(cd, o + 42);
      const nl = u16(cd, o + 28), el = u16(cd, o + 30), cl = u16(cd, o + 32);
      const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + o + 46, nl));
      if (csize === 0xFFFFFFFF || usize === 0xFFFFFFFF || lho === 0xFFFFFFFF) {
        let x = o + 46 + nl; const end = x + el;
        while (x + 4 <= end) {
          const id = u16(cd, x), sz = u16(cd, x + 2); let q = x + 4;
          if (id === 1) {
            if (usize === 0xFFFFFFFF) { usize = u64(cd, q); q += 8; }
            if (csize === 0xFFFFFFFF) { csize = u64(cd, q); q += 8; }
            if (lho === 0xFFFFFFFF) { lho = u64(cd, q); }
            break;
          }
          x += 4 + sz;
        }
      }
      if (!name.endsWith('/')) entries.set(name, { name, method, crc, csize, usize, lho, off: null });
      o += 46 + nl + el + cl;
    }
    return { blob, entries };
  }
  async function dataOff(zip, e) {
    if (e.off == null) {
      const h = new DataView(await (await part(zip.blob, e.lho, e.lho + 30)).arrayBuffer());
      e.off = e.lho + 30 + u16(h, 26) + u16(h, 28);
    }
    return e.off;
  }
  /* 中身を Blob で返す。stored（無圧縮）の音声などはコピーせずに元の Blob の一部を指すだけ */
  async function blob(zip, name, type) {
    const e = zip.entries.get(name);
    if (!e) return null;
    const off = await dataOff(zip, e);
    const raw = await part(zip.blob, off, off + e.csize);
    if (e.method === 0) return type ? raw.slice(0, raw.size, type) : raw;
    if (e.method !== 8) throw new Error('この ZIP の圧縮方式は読めません: ' + e.method);
    const out = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    return type ? out.slice(0, out.size, type) : out;
  }
  async function text(zip, name) {
    const b = await blob(zip, name);
    return b ? b.text() : null;
  }

  /* ⚠️ Safari（WebKit の BlobRegistryImpl::writeFilePathsOrDataBuffersToFile）: ファイルの一部（slice）を集めた Blob を IndexedDB に入れると、
     一部ではなく「元のファイル全部」を 集めた数だけ書きこむ（6 MB の本が 423 MB になり、開き直すと ZIP として読めない）。Chrome では起きない。
     → IndexedDB に入れる Blob は、必ず ここで 中身を実際に読んで 作り直してから。 */
  async function solid(b, type) {
    const out = [], N = 8 * 1024 * 1024;
    for (let a = 0; a < b.size; a += N) out.push(new Blob([await b.slice(a, Math.min(b.size, a + N)).arrayBuffer()]));
    return new Blob(out, { type: type || b.type });
  }
  /* しまってある EPUB が 壊れていないか（目次と、はじめ・まん中・おわりの中身の頭だけ 見る = 大きな本でも すぐ）。壊れていれば err.zip = true */
  async function check(f) {
    const ng = () => Object.assign(new Error('EPUB が壊れています'), { zip: true });
    if (!f || !f.size) throw ng();
    let z;
    try { z = await open(f); } catch (e) { if (/ZIP ではありません/.test(e.message) || e instanceof RangeError) throw ng(); throw e; }
    const l = [...z.entries.values()];
    if (!l.length) throw ng();
    for (const e of new Set([l[0], l[l.length >> 1], l[l.length - 1]])) {
      const h = await (await part(f, e.lho, e.lho + 30)).arrayBuffer();
      if (h.byteLength < 30 || u32(new DataView(h), 0) !== 0x04034b50) throw ng();
    }
    return z;
  }

  /* 新しい版の EPUB を組み立てる: nz（新しい版。ドライブを必要な所だけ読む）の形に、変わっていない中身は 手元の oz から写す。
     1 章だけ直した 50MB の本でも 数十 KB の通信ですむ。変わった所が多ければ null（ふつうに全部ダウンロード） */
  async function patch(oz, nz) {
    const list = [...nz.entries.values()].sort((a, b) => a.lho - b.lho), enc = new TextEncoder();
    const same = (e) => { const x = oz.entries.get(e.name); return x && x.crc === e.crc && x.csize === e.csize && x.usize === e.usize && x.method === e.method ? x : null; };
    const diff = list.filter((e) => !same(e)), sum = (l) => l.reduce((n, e) => n + e.csize, 0);
    if (!list.length || list.length > 60000 || nz.blob.size > 3e8 || sum(diff) > sum(list) / 3 || diff.length > 60) return null;
    const parts = [], cen = []; let pos = 0;
    for (const e of list) {
      const x = same(e), z = x ? oz : nz, off = await dataOff(z, x || e), nm = enc.encode(e.name);
      const head = (sig, n, at) => {
        const v = new DataView(new ArrayBuffer(n)); let o = 0; const w = (b, k) => { if (k === 4) v.setUint32(o, b, true); else v.setUint16(o, b, true); o += k; };
        w(sig, 4); if (at != null) w(20, 2); w(20, 2); w(0x800, 2); w(e.method, 2); w(0, 2); w(0x21, 2); w(e.crc, 4); w(e.csize, 4); w(e.usize, 4); w(nm.length, 2);
        if (at != null) v.setUint32(42, at, true);
        return v.buffer;
      };
      cen.push(head(0x02014b50, 46, pos), nm);
      parts.push(head(0x04034b50, 30), nm, await part(z.blob, off, off + e.csize));
      pos += 30 + nm.length + e.csize;
    }
    const cs = cen.reduce((n, x) => n + x.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, list.length, true); end.setUint16(10, list.length, true); end.setUint32(12, cs, true); end.setUint32(16, pos, true);
    const out = await solid(new Blob([...parts, ...cen, end.buffer]), 'application/epub+zip'), t = await check(out);   // solid: 手元の本の一部を 指したままにしない（↑ Safari）
    if (t.entries.size !== nz.entries.size) return null;
    for (const e of diff) if ((await blob(t, e.name)).size !== e.usize) return null;     // 取ってきた章が ちゃんと読めるか
    return out;
  }

  const MIME = {
    xhtml: 'application/xhtml+xml', html: 'text/html', htm: 'text/html', css: 'text/css', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', js: 'text/javascript', ncx: 'application/xml', opf: 'application/xml', xml: 'application/xml',
    smil: 'application/smil+xml', pdf: 'application/pdf', epub: 'application/epub+zip',
  };
  const mimeOf = (name) => MIME[(String(name).split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

  /* 🖼️ 本の表紙: 選んだ表紙（kv cov:<id> = {t, buf}）→ なければ 本の中の表紙 */
  async function coverOf(id, bk) {
    const c = await MDB.get('kv', 'cov:' + id);
    if (c && c.buf) return new Blob([c.buf], { type: 'image/jpeg' });
    const b = bk || (await MDB.get('books', id));
    return (b && b.cover) || null;
  }

  g.MDB = MDB; g.coverOf = coverOf;
  g.ZipRead = { open, blob, text, mimeOf, patch, solid, check };
})(self);
