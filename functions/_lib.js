// 商品別ページ・比較ページ共通の補助関数
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const yen = (n) => Number(n).toLocaleString("ja-JP") + "円";
export const jstNow = () => new Date(Date.now() + 9 * 3600 * 1000);
export const jstDateKey = () => jstNow().toISOString().slice(0, 10);
// ボーナスストアPlus「さらに+2%」の日（公式告知で確認した分のみ。過ぎた日は自動で無効）
export const BONUS_EXTRA_DAYS = ["2027-01-02", "2027-01-07", "2027-01-09", "2027-01-13", "2027-01-20", "2027-01-27"];
// 全価格で条件を統一する: 実質価格は常に決済分（PayPay残高0.5%+LINE連携2.5%）と
// 当日ボーナス分まで差し引いた「今日の実質価格」。実測内訳があれば実測値を使う。
export function todayEff(x) {
  const taxEx = Math.floor(x.price / 1.1);
  const bonus = x.bonusPoint != null ? x.bonusPoint
    : (x.bonusRate ? Math.min(Math.floor(taxEx * x.bonusRate / 100), x.bonusRate === 9 ? 10000 : 5000) : 0);
  const extra = (x.bonusRate && BONUS_EXTRA_DAYS.includes(jstDateKey()) && x.price >= 3000)
    ? Math.min(Math.floor(taxEx * 2 / 100), 5000) : 0;
  const pay = x.payPoint != null ? x.payPoint
    : Math.floor(x.price * 0.005) + Math.floor(taxEx * 0.025);
  return x.price - (x.point || 0) - bonus - extra - pay;
}
// 検索APIから本体価格帯の行（実質価格順）と価格履歴要約を取る
export async function fetchItem(name) {
  let rows = []; let priceHistory = null;
  try {
    const r = await fetch("https://ec-price-search.blacksugar0331.workers.dev/search?q=" + encodeURIComponent(name));
    const data = await r.json();
    const all = (data.rows || []).filter((x) => x.price > 0).sort((a, b) => a.price - b.price);
    const maxPrice = all.length ? all[all.length - 1].price : 0;
    rows = all.filter((x) => x.price >= maxPrice * 0.35).sort((a, b) => todayEff(a) - todayEff(b)).slice(0, 15);
    priceHistory = data.priceHistory || null;
  } catch (e) {}
  return { rows, best: rows[0] || null, priceHistory };
}
export const gnav = (on) => `<nav class="gnav" aria-label="サイト内ナビゲーション"><a class="brand" href="/">ポイ活買い時ラボ</a><a href="/search.html">実質価格を検索</a><a href="/guide/">解説記事</a><a href="/guide/#campaign">キャンペーン</a><a${on === "popular" ? ' class="on"' : ""} href="/#popular">人気商品</a></nav>`;
export const baseCss = `body{font-family:"BIZ UDGothic","Hiragino Sans",sans-serif;max-width:860px;margin:0 auto;padding:16px;line-height:1.7;color:#222}h1{font-size:1.4rem}table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{border:1px solid #ccc;padding:8px}th{background:#f2f2f2}.num{text-align:right;white-space:nowrap}.note{color:#555;font-size:.9rem}.cta{display:inline-block;background:#f60;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold}a{color:#06c}.gnav{display:flex;gap:4px;overflow-x:auto;white-space:nowrap;padding:8px 0;margin:0 0 12px;border-bottom:2px solid #f60}.gnav a{color:#06c;text-decoration:none;padding:4px 10px;border-radius:999px}.gnav a.brand{color:#222;font-weight:bold;padding-left:0}.gnav a.on{background:#fff3e6;color:#c50;font-weight:bold}`;
export const gaTag = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-KTZQJ9HK23"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','G-KTZQJ9HK23');</script>`;
export const disclaimer = `<p><strong>価格・ポイント還元・キャンペーン条件等の情報が正しいかどうかは、必ずリンク先の販売ページで確認してから購入してください。</strong></p>`;
export const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;
