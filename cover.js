/* 🖼️ 表紙を選ぶダイアログ（対訳ブック工房・PDF → EPUB 工房で共通）。
   CoverPicker.open({
     title,            // 本の名前
     current,          // いまの表紙の画像 URL（なければ null）
     currentLabel,     // 例: '自分で選んだ表紙' / '原本の表紙'
     pdf,              // PDF のパス（あればページから選べる）
     apply,            // { label, checked } → 「出力 EPUB にもすぐ反映」チェック（不要なら null）
     onSubmit: async ({ source: 'data' | 'pdf', data, pdf, page, apply }) => メッセージ,
     onClear: async () => メッセージ,  // 「原本の表紙に戻す」（不要なら null）
     max,              // 送る画像の長い辺（なければ 2000px）
   })
   画像は ファイル選択 / ドラッグ＆ドロップ / Ctrl+V 貼り付け / PDF のページ から。 */
(() => {
  const css = `
  .cpk-veil { position: fixed; inset: 0; z-index: 90; background: rgba(10,14,22,.6); display: grid; place-items: center; padding: 18px; }
  .cpk { width: min(820px, 100%); max-height: calc(100vh - 36px); overflow: auto; background: var(--surface, #fff); color: var(--text, #1b2232);
    border-radius: 18px; box-shadow: 0 20px 60px rgba(16,24,40,.35); }
  .cpk-h { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--line, #dce2ec); }
  .cpk-h .e { font-size: 26px; } .cpk-h h3 { margin: 0; font-size: 17px; } .cpk-h small { color: var(--muted, #6a7387); display: block; font-size: 12px; }
  .cpk-h .x { margin-left: auto; width: 34px; height: 34px; border-radius: 10px; border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); cursor: pointer; font-size: 15px; color: inherit; }
  .cpk-b { padding: 16px 18px; display: grid; grid-template-columns: 170px 40px minmax(0, 1fr); gap: 14px; align-items: center; }
  .cpk-cv { position: relative; aspect-ratio: 2 / 2.9; border-radius: 4px 12px 12px 4px; overflow: hidden; background: var(--surface-2, #f0f3f9);
    box-shadow: 0 1px 2px rgba(16,24,40,.08), 0 6px 18px rgba(16,24,40,.1); display: grid; place-items: center; color: var(--muted, #6a7387); font-size: 12px; text-align: center; }
  .cpk-cv img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .cpk-cv .tag { position: absolute; left: 6px; right: 6px; bottom: 6px; z-index: 2; background: rgba(0,0,0,.65); color: #fff; border-radius: 8px; padding: 3px 6px; font-size: 11px; font-weight: 700; }
  .cpk-arrow { font-size: 26px; color: var(--faint, #9aa3b5); text-align: center; }
  .cpk-new { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 14px; align-items: center; }
  .cpk-drop { border: 2.5px dashed var(--line, #dce2ec); background: var(--surface-2, #f0f3f9); }
  .cpk-drop { cursor: pointer; }
  .cpk-drop.over { border-color: var(--accent, #5b4ff0); background: var(--accent-weak, #eeecfe); }
  .cpk-src { display: grid; gap: 8px; }
  .cpk-src button, .cpk-btn { border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); color: inherit; border-radius: 12px; padding: 9px 12px; cursor: pointer;
    font-weight: 700; display: flex; align-items: center; gap: 10px; text-align: left; font-size: 13.5px; }
  .cpk-src button .i { font-size: 22px; } .cpk-src button small { display: block; font-weight: 400; color: var(--muted, #6a7387); font-size: 11.5px; }
  .cpk-src button:hover, .cpk-btn:hover { border-color: var(--accent, #5b4ff0); }
  .cpk-src button.on { border-color: var(--accent, #5b4ff0); background: var(--accent-weak, #eeecfe); }
  .cpk-pg { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .cpk-pg input { width: 64px; border: 1px solid var(--line, #dce2ec); border-radius: 8px; padding: 5px 6px; background: var(--surface, #fff); color: inherit; text-align: center; }
  .cpk-pg button { padding: 5px 10px; }
  .cpk-f { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 18px 16px; border-top: 1px solid var(--line, #dce2ec); }
  .cpk-f label { display: inline-flex; gap: 7px; align-items: center; cursor: pointer; font-weight: 700; font-size: 13px; }
  .cpk-f .grow { flex: 1; }
  .cpk-go { background: var(--ok, #15944f) !important; border-color: var(--ok, #15944f) !important; color: #fff !important; }
  .cpk-go .nt[data-c] { color: inherit; }
  .cpk-go:disabled, .cpk-btn:disabled { opacity: .45; cursor: not-allowed; }
  .cpk-msg { font-size: 12.5px; color: var(--muted, #6a7387); }
  .cpk-msg.err { color: var(--err, #d42b2b); font-weight: 700; }
  @media (max-width: 680px) { .cpk-b { grid-template-columns: minmax(0, 1fr) 26px minmax(0, 1fr); gap: 12px 8px; } .cpk-new { display: contents; } .cpk-src { grid-column: 1 / -1; }
    .cpk-f { justify-content: flex-end; padding-bottom: calc(16px + env(safe-area-inset-bottom)); } .cpk-f .grow { display: none; } .cpk-f .cpk-msg { flex-basis: 100%; } .cpk-f .cpk-msg:empty { display: none; } .cpk-f .cpk-go { flex: 1 1 auto; justify-content: center; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ảnh lớn → thu nhỏ trong trình duyệt (cạnh dài 2000px) để gửi nhẹ; webp/avif... cũng thành JPEG
  const TOUCH = matchMedia('(hover: none)').matches;   // iPhone: ドロップ・Ctrl+V はない → 枠をタップして選ぶ
  function toDataURL(blob, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, (max || 2000) / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        const d = c.toDataURL('image/jpeg', max ? 0.86 : 0.92);
        if (d.length < 200) return reject(new Error('画像として読めませんでした'));
        resolve(d);
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像として読めませんでした')); };
      im.src = url;
    });
  }

  function open(o) {
    const veil = document.createElement('div');
    veil.className = 'cpk-veil';
    const st = { pick: null, page: 1, busy: false };   // pick: {source:'data',data} | {source:'pdf',page}
    veil.innerHTML = `
      <div class="cpk" role="dialog" aria-label="表紙を変える">
        <div class="cpk-h"><span class="e">🖼️</span><div><h3>表紙を変える</h3><small>${esc(o.title || '')}</small></div><button class="x" data-x title="閉じる">✕</button></div>
        <div class="cpk-b">
          <div class="cpk-cv">${o.current ? `<img src="${esc(o.current)}" alt="" onerror="this.remove()">` : ''}<span>表紙なし</span><span class="tag">いま: ${esc(o.currentLabel || '表紙')}</span></div>
          <div class="cpk-arrow">➜</div>
          <div class="cpk-new">
            <div class="cpk-cv cpk-drop" data-drop title="${TOUCH ? '画像ファイルを選ぶ' : 'ここに画像をドロップ'}"><span>${TOUCH ? '📁<br>タップして<br>画像を選ぶ' : '⬇️<br>ここに画像を<br>ドロップ<br>または Ctrl+V'}</span></div>
            <div class="cpk-src">
              <button data-src="file"><span class="i">📁</span><span>${TOUCH ? '写真・画像から選ぶ' : '画像ファイルを選ぶ'}<small>JPG / PNG / WebP …</small></span></button>
              <button data-src="paste"><span class="i">📋</span><span>貼り付け<small>${TOUCH ? 'ネットで画像をコピー → ここをタップ' : 'ネットで画像をコピー → ここで Ctrl+V'}</small></span></button>
              ${o.pdf ? `<button data-src="pdf"><span class="i">📄</span><span>PDF のページから<small>スキャン本の表紙ページなど</small></span></button>
              <div class="cpk-pg hidden" data-pg><button class="cpk-btn" data-pgd="-1">◀</button><input type="number" min="1" value="1" data-pgn><button class="cpk-btn" data-pgd="1">▶</button><span class="cpk-msg">ページ</span></div>` : ''}
              <input type="file" accept="image/*" hidden data-file>
            </div>
          </div>
        </div>
        <div class="cpk-f">
          ${o.apply ? `<label><input type="checkbox" data-apply ${o.apply.checked ? 'checked' : ''}> ${esc(o.apply.label)}</label>` : ''}
          <span class="cpk-msg" data-msg></span>
          <span class="grow"></span>
          ${o.onClear ? '<button class="cpk-btn" data-clear title="自分で選んだ表紙をやめる">↺ 原本の表紙に戻す</button>' : ''}
          <button class="cpk-btn" data-x>キャンセル</button>
          <button class="cpk-btn cpk-go" data-go disabled>✅ この表紙にする</button>
        </div>
      </div>`;
    document.body.appendChild(veil);
    const q = (s) => veil.querySelector(s);
    const msg = (t, err) => { const m = q('[data-msg]'); m.textContent = t || ''; m.classList.toggle('err', !!err); };
    const drop = q('[data-drop]');
    function showNew(src) {
      // ⏳ は画像が読み込まれるまで見える（PDF のページは初回 数秒かかる）
      drop.innerHTML = `<span>⏳<br>読み込み中…</span><img src="${esc(src)}" alt=""><span class="tag">あたらしい表紙</span>`;
      const im = drop.querySelector('img');
      im.onerror = () => { im.remove(); msg('画像を表示できませんでした', true); q('[data-go]').disabled = true; };
      q('[data-go]').disabled = false;
    }
    async function takeBlob(blob) {
      if (!blob || !/^image\//.test(blob.type)) return msg('画像ではありません', true);
      try {
        msg('⏳ 読み込み中…');
        const data = await toDataURL(blob, o.max);
        st.pick = { source: 'data', data }; showNew(data); msg('');
        veil.querySelectorAll('[data-src]').forEach((b) => b.classList.toggle('on', b.dataset.src !== 'pdf' && b.dataset.src === (st.from || 'file')));
      } catch (e) { msg(e.message, true); }
    }
    function pdfPage(n) {
      st.page = Math.max(1, n || 1); q('[data-pgn]').value = st.page;
      st.pick = { source: 'pdf', pdf: o.pdf, page: st.page };
      showNew(`/api/pe/thumb?pdf=${encodeURIComponent(o.pdf)}&page=${st.page}`);
    }
    function close() { document.removeEventListener('paste', onPaste); document.removeEventListener('keydown', onKey); veil.remove(); }
    const onPaste = (e) => {
      const it = [...(e.clipboardData ? e.clipboardData.items : [])].find((x) => x.type.startsWith('image/'));
      if (it) { e.preventDefault(); st.from = 'paste'; takeBlob(it.getAsFile()); }
    };
    const onKey = (e) => { if (e.key === 'Escape' && !st.busy) close(); };
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onKey);
    veil.addEventListener('click', async (e) => {
      if (e.target === veil || e.target.closest('[data-x]')) { if (!st.busy) close(); return; }
      const s = e.target.closest('[data-src]');
      if (s) {
        veil.querySelectorAll('[data-src]').forEach((b) => b.classList.toggle('on', b === s));
        const pg = q('[data-pg]'); if (pg) pg.classList.toggle('hidden', s.dataset.src !== 'pdf');
        if (s.dataset.src === 'file') { st.from = 'file'; q('[data-file]').click(); }
        if (s.dataset.src === 'pdf') pdfPage(st.page);
        if (s.dataset.src === 'paste') {
          st.from = 'paste';
          try {
            const items = await navigator.clipboard.read();
            for (const it of items) {
              const t = it.types.find((x) => x.startsWith('image/'));
              if (t) return takeBlob(await it.getType(t));
            }
            msg(TOUCH ? 'コピーした画像がありません — 画像を長押しして「コピー」してから' : 'クリップボードに画像がありません — 画像をコピーしてから Ctrl+V', true);
          } catch { msg(TOUCH ? 'コピーした画像を読めませんでした — 上の「写真・画像から選ぶ」を使ってください' : 'Ctrl+V で貼り付けてください'); }
        }
        return;
      }
      if (e.target.closest('[data-drop]')) { st.from = 'file'; q('[data-file]').click(); return; }
      const d = e.target.closest('[data-pgd]'); if (d) return pdfPage(st.page + Number(d.dataset.pgd));
      if (e.target.closest('[data-clear]')) {
        if (!confirm('自分で選んだ表紙をやめて、原本の表紙に戻しますか？')) return;
        st.busy = true; msg('⏳ 戻しています…');
        try { const m = await o.onClear(); close(); if (m && o.toast) o.toast(m, 'ok'); } catch (err) { st.busy = false; msg(err.message, true); }
        return;
      }
      if (e.target.closest('[data-go]') && st.pick) {
        st.busy = true; q('[data-go]').disabled = true; msg('⏳ 表紙を作っています…');
        const ap = q('[data-apply]');
        try {
          const m = await o.onSubmit({ ...st.pick, apply: ap ? ap.checked : false });
          close(); if (m && o.toast) o.toast(m, 'ok');
        } catch (err) { st.busy = false; q('[data-go]').disabled = false; msg(err.message, true); }
      }
    });
    q('[data-file]').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) takeBlob(f); });
    const n = q('[data-pgn]'); if (n) n.addEventListener('change', () => pdfPage(parseInt(n.value, 10)));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault(); drop.classList.remove('over');
      const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
      if (f) { st.from = 'file'; takeBlob(f); } else msg('画像ファイルをドロップしてください', true);
    });
  }
  window.CoverPicker = { open };
})();
