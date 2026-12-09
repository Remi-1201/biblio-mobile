#!/usr/bin/env python3
"""Biblio iPhone 版を作る: PC の読書室（launcher/reader.html など）+ mobile/ の iPhone 用部品 → dist フォルダ。

  python build.py <出力フォルダ>

PC の reader.html を直したら、これをもう一度動かして出力を GitHub Pages（Remi-1201/biblio-mobile）へ push する。
⚠️ 出力に入るのはアプリのコードだけ。Users/ ・ Ebook/ ・ API キーなどの個人データは入れない。
"""
import shutil
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
LAUNCHER = HERE.parent / "launcher"


def sub(text, old, new, count):
    """決まった回数だけ置き換える。回数が違う = PC 側が変わった → 止めて気づけるようにする。"""
    n = text.count(old)
    if n != count:
        raise SystemExit(f"build: 「{old}」が {n} 回（{count} 回のはず）— reader.html が変わったので build.py を直してください")
    return text.replace(old, new)


def build(out: Path):
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")

    # --- iPhone 用の部品（そのまま） ---
    for name in ("shared.js", "backend.js", "mobile.js", "mobile.css", "jszip.min.js", "manifest.json", "icon.png", "test.html"):
        shutil.copyfile(HERE / name, out / name)
    (out / "sw.js").write_text((HERE / "sw.js").read_text(encoding="utf-8").replace("__BUILD__", stamp), encoding="utf-8", newline="\n")
    (out / ".nojekyll").write_text("", encoding="utf-8")
    (out / "version.json").write_text('{"v": "%s"}\n' % stamp, encoding="utf-8", newline="\n")

    # --- PC と同じもの ---
    shutil.copyfile(LAUNCHER / "theme.css", out / "theme.css")
    shutil.copyfile(LAUNCHER / "emoji.js", out / "emoji.js")   # 絵文字 → Noto（PC と同じ見た目）
    shutil.copyfile(LAUNCHER / "i18n" / "i18n_en.js", out / "i18n_en.js")
    (out / "icons").mkdir(exist_ok=True)
    shutil.copyfile(LAUNCHER / "icons" / "reading_room.png", out / "icons" / "reading_room.png")
    shutil.copyfile(LAUNCHER / "icons" / "reading_room.ico", out / "favicon.ico")
    (out / "tabs.js").write_text("/* iPhone 版に工房タブはありません */\n", encoding="utf-8", newline="\n")

    i18n = (LAUNCHER / "i18n" / "i18n.js").read_text(encoding="utf-8")
    i18n = sub(i18n, """document.write('<script src="/i18n_en.js"><\\/script>')""", """document.write('<script src="i18n_en.js"><\\/script>')""", 1)
    (out / "i18n.js").write_text(i18n, encoding="utf-8", newline="\n")

    # --- reader.html（PC の読書室）を iPhone で動く形に ---
    h = (LAUNCHER / "reader.html").read_text(encoding="utf-8")
    h = sub(h, '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            '<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n'
            '<meta name="apple-mobile-web-app-status-bar-style" content="default">\n<meta name="apple-mobile-web-app-title" content="Biblio">\n'
            '<meta name="theme-color" content="#F1F1F6">\n<link rel="manifest" href="manifest.json">', 1)
    # Service Worker がまだ付いていない（初回・更新直後）→ index.html で準備してから戻る
    guard = (f"<script>window.MB_VER = '{stamp}';</script>\n"   # 🆕 mobile.js が version.json と比べて、新しければ自動で読み直す
             "<script>if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) location.replace('index.html' + location.hash); else try { sessionStorage.removeItem('mbBoot'); } catch (e) {}</script>\n"
             f'<script src="shared.js?v={stamp}"></script>\n<script src="backend.js?v={stamp}"></script>\n<script src="i18n.js?v={stamp}"></script>')
    h = sub(h, '<script src="/i18n.js"></script>', guard, 1)
    h = sub(h, '<link rel="icon" type="image/x-icon" href="/favicon.ico?v=2">', '<link rel="icon" type="image/x-icon" href="favicon.ico">', 1)
    h = sub(h, '<link rel="apple-touch-icon" href="/icons/reading_room.png">', '<link rel="apple-touch-icon" href="icon.png">', 1)
    h = sub(h, '<link rel="stylesheet" href="/theme.css">', f'<link rel="stylesheet" href="theme.css?v={stamp}">\n<link rel="stylesheet" href="mobile.css?v={stamp}">', 1)
    h = sub(h, '<script src="/emoji.js"></script>', f'<script src="emoji.js?v={stamp}"></script>', 1)
    h = sub(h, '<script src="/tabs.js"></script>', f'<script src="jszip.min.js"></script>\n<script src="mobile.js?v={stamp}"></script>', 1)
    # 本文: /rd/<id>/… → <アプリの場所>/rd/<id>/…（Service Worker が iPhone の中の EPUB から返す）
    h = sub(h, "/rd/${", "${MB_BASE}rd/${", 4)
    # 表紙・ダウンロード（<img> / <a> が直接読むもの）もアプリの場所の下に
    h = sub(h, "`/api/rd/cover?id=", "`${MB_BASE}api/rd/cover?id=", 3)
    h = sub(h, 'href="/api/rd/download?id=', 'href="${MB_BASE}api/rd/download?id=', 1)
    # 同期で PC の変更が入ったときに画面を描き直す入口
    boot = "  loadReading().then(() => loadLib(false)).then(loadMarks).then(openFromHash).then(loadInbox);"
    h = sub(h, boot, boot + "\n  window.MB_refresh = () => ($('rd').classList.contains('hidden')"
            " ? loadReading().then(() => loadLib(false)).then(loadMarks) : loadMarks());"
            "\n  window.MB_inbox = loadInbox;", 1)   # 📥 Drive の共有で しおりが届いたとき
    (out / "reader.html").write_text(h, encoding="utf-8", newline="\n")

    # --- 入口: Service Worker を入れてから reader.html へ ---
    (out / "index.html").write_text(f"""<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Biblio">
<meta name="theme-color" content="#F1F1F6">
<link rel="manifest" href="manifest.json">
<link rel="apple-touch-icon" href="icon.png">
<title>Biblio</title>
<style>
  html, body {{ height: 100%; margin: 0; background: #F1F1F6; color: #555686; font-family: system-ui, sans-serif; }}
  body {{ display: grid; place-items: center; text-align: center; }}
  img {{ width: 96px; height: 96px; border-radius: 22px; box-shadow: 0 8px 24px rgba(43,42,61,.18); }}
  p {{ font-weight: 700; margin: 14px 0 0; }} small {{ display: block; margin-top: 8px; color: #C94A33; min-height: 1.4em; padding: 0 20px; }}
</style>
</head>
<body>
<div><img src="icon.png" alt=""><p>Biblio</p><small id="st">⏳</small></div>
<script>
(async () => {{
  const st = document.getElementById('st');
  const go = () => location.replace('reader.html' + location.hash);
  if (!('serviceWorker' in navigator)) {{ st.textContent = '⚠️ このブラウザでは動きません（Safari で開いてください）'; return; }}
  const sw = navigator.serviceWorker;
  // 📴 一度入っていれば、ネットを待たずにすぐ開く（オフラインの iPhone は register() が返ってこないことがある）
  if (sw.controller) {{ sw.register('sw.js').catch(() => {{}}); return go(); }}
  const reg = await Promise.race([sw.getRegistration().catch(() => null), new Promise((r) => setTimeout(r, 2000))]);
  if (!navigator.onLine && !(reg && reg.active)) {{
    st.textContent = '📴 最初の 1 回はインターネットが必要です（つながったら開き直してください）';
    addEventListener('online', () => location.reload());
    return;
  }}
  setTimeout(() => {{ st.innerHTML = '⚠️ 準備に時間がかかっています（ネットを確認してください）<br><button onclick="location.reload()" style="margin-top:10px;font:inherit;padding:6px 14px;border-radius:10px;border:1px solid #c8c8dc;background:#fff">🔄 もう一度</button>'; }}, 10000);
  try {{
    if (reg && reg.active) sw.register('sw.js').catch(() => {{}});   // もう入っている → 待たない
    else await sw.register('sw.js');
    if (navigator.serviceWorker.controller) return go();
    navigator.serviceWorker.addEventListener('controllerchange', go);
    await navigator.serviceWorker.ready;
    setTimeout(() => {{
      if (navigator.serviceWorker.controller) return go();
      const n = +(sessionStorage.getItem('mbBoot') || 0);          // 強制再読み込みの直後は SW が付かない → 2 回まで読み直す
      if (n < 2) {{ sessionStorage.setItem('mbBoot', n + 1); location.reload(); }}
      else st.textContent = '⚠️ 準備できませんでした。プライベートブラウズを切って、もう一度開いてください';
    }}, 1500);
  }} catch (e) {{ st.textContent = '⚠️ ' + (e && e.message || e); }}
}})();
</script>
</body>
</html>
""", encoding="utf-8", newline="\n")
    print(f"build OK → {out}  ({stamp})")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    build(Path(sys.argv[1]))
