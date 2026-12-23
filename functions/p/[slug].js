// 商品別ページをアクセス時に生成する（静的ページの陳腐化対策）
// 価格・ポイントは検索APIの最新値を使い、1時間キャッシュする
const ITEMS = {
  "dyson-v12": "ダイソン V12",
  "wf-1000xm6": "WF-1000XM6",
  "wh-1000xm5": "WH-1000XM5",
  "airpods-pro-3": "AirPods Pro 3",
  "iphone-16-pro-256gb": "iPhone 16 Pro 256GB",
  "galaxy-z-fold7": "Galaxy Z Fold7",
  "switch-oled": "Nintendo Switch 有機ELモデル",
  "roomba-j7": "ルンバ j7",
  "mx-master-3s": "Logicool MX MASTER 3S",
  "kindle-paperwhite": "Kindle Paperwhite",
  "anker-737-power-bank": "Anker 737 Power Bank",
  "switchbot-curtain-3": "SwitchBot カーテン3",
  "benq-screenbar": "BenQ ScreenBar",
  "elgato-stream-deck-mk2": "Elgato Stream Deck MK.2",
  "shokz-openrun-pro-2": "Shokz OpenRun Pro 2",
  "dji-osmo-pocket-3": "DJI Osmo Pocket 3",
  "jbl-flip-7": "JBL FLIP 7",
  "echo-dot-5": "Echo Dot 第5世代",
  "ugreen-nexode-65w": "UGREEN Nexode 充電器 65W",
  "esr-magsafe-3in1": "ESR MagSafe対応 3in1 ワイヤレス充電スタンド",
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const yen = (n) => Number(n).toLocaleString("ja-JP") + "円";
// 全価格で条件を統一する: 実質価格は常に決済分（PayPay残高0.5%+LINE連携2.5%）と
// 当日ボーナス分まで差し引いた「今日の実質価格」。実測内訳があれば実測値を使う。
const todayEff = (x) => x.effective - (x.bonusPoint || 0) - (x.payPoint != null ? x.payPoint : Math.floor(x.price * 0.005) + Math.floor(Math.floor(x.price / 1.1) * 0.025));

export async function onRequestGet({ params }) {
  const slug = String(params.slug || "").replace(/\.html$/, "");
  const name = ITEMS[slug];
  if (!name) return new Response("not found", { status: 404 });
  let rows = []; let priceHistory = null;
  try {
    const r = await fetch("https://ec-price-search.blacksugar0331.workers.dev/search?q=" + encodeURIComponent(name));
    const data = await r.json();
    const all = (data.rows || []).filter((x) => x.price > 0).sort((a, b) => a.price - b.price);
    const maxPrice = all.length ? all[all.length - 1].price : 0;
    rows = all.filter((x) => x.price >= maxPrice * 0.35).sort((a, b) => todayEff(a) - todayEff(b)).slice(0, 15);
    priceHistory = data.priceHistory || null;
  } catch (e) {}
  const best = rows[0];
  const updated = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");
  const desc = best
    ? `${name}の実質価格比較。最安は${best.seller}の実質約${yen(todayEff(best))}（本体${yen(best.price)}−店舗ポイント−決済分、今日・決済分込み）。5のつく日・ボーナスストアPlusなどキャンペーン込みの買い時も確認できます。`
    : `${name}の実質価格比較と買い時。ポイント還元込みの実質負担額で店舗を比較できます。`;
  const table = rows.length
    ? `<table><tr><th>店舗</th><th>本体価格</th><th>ポイント還元</th><th>実質価格（今日・決済分込み）</th><th>送料</th></tr>` +
      rows.map((x) => `<tr><td><a href="${esc(x.url)}" rel="nofollow sponsored" target="_blank">${esc(x.seller)}</a></td><td class="num">${yen(x.price)}</td><td class="num">${Number(x.point || 0).toLocaleString("ja-JP")}pt</td><td class="num"><strong>約${yen(todayEff(x))}</strong></td><td>${x.shippingFree ? "無料" : "送料別"}</td></tr>`).join("") +
      `</table>`
    : `<p>現在、価格情報を取得できませんでした。検索ページでご確認ください。</p>`;
  const slugs = Object.keys(ITEMS);
  const rel = slugs.filter((x) => x !== slug).slice(slugs.indexOf(slug) % 10, (slugs.indexOf(slug) % 10) + 6);
  const relatedHtml = `<h2>他の人気商品の実質価格</h2><p>` +
    rel.map((x) => `<a href="/p/${x}">${esc(ITEMS[x])}</a>`).join("／") + `</p>` +
    `<p><a href="/guide/purchase-timing.html">購入タイミングの考え方</a>／<a href="/guide/replacement-timing.html">買い替え時期とセール待ちの判断</a>／<a href="/guide/">解説記事一覧</a></p>`;
  const historyHtml = priceHistory
    ? (priceHistory.days > 1
      ? `<p class="note">価格履歴: ${priceHistory.since}から${priceHistory.days}日分を記録。過去30日の本体最安（送料無料）は${priceHistory.minPriceFree30 ? yen(priceHistory.minPriceFree30.value) : "—"}、実質最安（決済分込み）は${priceHistory.minEffective30 ? yen(priceHistory.minEffective30.value) : "—"}です。</p>`
      : `<p class="note">価格履歴は本日から記録を開始しました。毎日記録し、過去最安との比較ができるようになります。</p>`)
    : "";
  const html = `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)} の実質価格と買い時 | ポイ活買い時ラボ</title>
<link rel="canonical" href="https://kaidoki-lab.pages.dev/p/${esc(slug)}">
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(name)} の実質価格と買い時 | ポイ活買い時ラボ">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kaidoki-lab.pages.dev/p/${esc(slug)}">
<script async src="https://www.googletagmanager.com/gtag/js?id=G-KTZQJ9HK23"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','G-KTZQJ9HK23');</script>
<style>body{font-family:"BIZ UDGothic","Hiragino Sans",sans-serif;max-width:860px;margin:0 auto;padding:16px;line-height:1.7;color:#222}h1{font-size:1.4rem}table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{border:1px solid #ccc;padding:8px}th{background:#f2f2f2}.num{text-align:right;white-space:nowrap}.note{color:#555;font-size:.9rem}.cta{display:inline-block;background:#f60;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold}a{color:#06c}.gnav{display:flex;gap:4px;overflow-x:auto;white-space:nowrap;padding:8px 0;margin:0 0 12px;border-bottom:2px solid #f60}.gnav a{color:#06c;text-decoration:none;padding:4px 10px;border-radius:999px}.gnav a.brand{color:#222;font-weight:bold;padding-left:0}.gnav a.on{background:#fff3e6;color:#c50;font-weight:bold}</style>
</head>
<body>
<nav class="gnav" aria-label="サイト内ナビゲーション"><a class="brand" href="/">ポイ活買い時ラボ</a><a href="/search.html">実質価格を検索</a><a href="/guide/">解説記事</a><a href="/guide/#campaign">キャンペーン</a><a class="on" href="/#popular">人気商品</a></nav>
<h1>${esc(name)} の実質価格と買い時</h1>
<p>${esc(desc)}</p>
<p class="note">価格・ポイント還元は${updated}時点の取得値です。実質価格＝本体価格−店舗ポイント−決済分（PayPay残高・LINE連携、1pt=1円）。全店舗で同じ条件で計算しています。送料別の店舗は送料を含みません。キャンペーン上乗せ込みのおすすめ購入日は検索ページで確認できます。</p>
${table}
${historyHtml}
<p><a class="cta" href="/search.html?q=${encodeURIComponent(name)}">キャンペーン込みの買い時を見る</a></p>
<p><strong>価格・ポイント還元・キャンペーン条件等の情報が正しいかどうかは、必ずリンク先の販売ページで確認してから購入してください。</strong></p>
${relatedHtml}
<p class="note"><a href="/privacy.html">プライバシーポリシー・運営者情報</a></p>
</body>
</html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
