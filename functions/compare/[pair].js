// 2商品比較ページをアクセス時に生成する（/compare/<slugA>-vs-<slugB>）
// 組み合わせは _items.js の COMPARE_PAIRS にあるものだけ表示する
import { ITEMS, COMPARE_PAIRS } from "../_items.js";
import { esc, yen, jstNow, todayEff, fetchItem, gnav, baseCss, gaTag, disclaimer, jsonLd } from "../_lib.js";

export async function onRequestGet({ params }) {
  const pair = String(params.pair || "").replace(/\.html$/, "");
  const found = COMPARE_PAIRS.find((p) => `${p[0]}-vs-${p[1]}` === pair);
  if (!found || !ITEMS[found[0]] || !ITEMS[found[1]]) return new Response("not found", { status: 404 });
  const [slugA, slugB] = found;
  const [a, b] = await Promise.all([fetchItem(ITEMS[slugA]), fetchItem(ITEMS[slugB])]);
  const nameA = ITEMS[slugA], nameB = ITEMS[slugB];
  const updated = jstNow().toISOString().slice(0, 16).replace("T", " ");
  const effA = a.best ? todayEff(a.best) : null;
  const effB = b.best ? todayEff(b.best) : null;
  const cheaper = effA != null && effB != null
    ? (effA === effB ? "今日の実質価格は同額です。" : `今日の実質価格では${effA < effB ? nameA : nameB}が${yen(Math.abs(effA - effB))}安い水準です。`)
    : "";
  const desc = `${nameA}と${nameB}の実質価格比較。` +
    (effA != null ? `${nameA}は実質約${yen(effA)}（${a.best.seller}）。` : "") +
    (effB != null ? `${nameB}は実質約${yen(effB)}（${b.best.seller}）。` : "") +
    `ポイント還元・決済分込みの同じ条件で比べ、キャンペーン込みの買い時も確認できます。`;
  const cell = (item, slug) => item.best
    ? `<td class="num"><strong>約${yen(todayEff(item.best))}</strong><br><span class="note">本体${yen(item.best.price)}／${esc(item.best.seller)}${item.best.shippingFree ? "／送料無料" : "／送料別"}</span></td>`
    : `<td>取得できませんでした</td>`;
  const histCell = (item) => {
    const h = item.priceHistory;
    if (!h) return `<td>—</td>`;
    if (h.days <= 1) return `<td>記録開始（${h.since}）</td>`;
    return `<td class="num">${h.minEffective30 ? yen(h.minEffective30.value) + "<br><span class=\"note\">" + h.minEffective30.date + "／" + h.days + "日分記録</span>" : "—"}</td>`;
  };
  const otherPairs = COMPARE_PAIRS.filter((p) => p !== found && ITEMS[p[0]] && ITEMS[p[1]])
    .slice(0, 6)
    .map((p) => `<a href="/compare/${p[0]}-vs-${p[1]}">${esc(ITEMS[p[0]])} vs ${esc(ITEMS[p[1]])}</a>`);
  const faq = [
    {
      q: `${nameA}と${nameB}はどちらが安く買えますか？`,
      a: `${cheaper}実質価格は本体価格から店舗ポイントと決済分のポイント還元を差し引いた金額で、全店舗・両商品とも同じ条件で計算しています。価格は日々変わるため、購入前に販売ページで確認してください。`,
    },
    {
      q: `キャンペーンを使うとどちらが得ですか？`,
      a: `Yahoo!ショッピングの5のつく日（毎月5日・15日・25日、+4%・上限2,000pt）とボーナスストアPlus（対象ストアで毎日+4%・+9%）は商品ではなく店舗と金額で決まります。各商品の検索ページで、キャンペーン込みのおすすめ購入日と実質価格を確認できます。`,
    },
  ];
  const ld = [
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "ポイ活買い時ラボ", item: "https://kaidoki-lab.pages.dev/" },
        { "@type": "ListItem", position: 2, name: `${nameA} vs ${nameB} 実質価格比較`, item: `https://kaidoki-lab.pages.dev/compare/${pair}` },
      ],
    },
    {
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
  const html = `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(nameA)} vs ${esc(nameB)} 実質価格比較 | ポイ活買い時ラボ</title>
<link rel="canonical" href="https://kaidoki-lab.pages.dev/compare/${esc(pair)}">
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(nameA)} vs ${esc(nameB)} 実質価格比較 | ポイ活買い時ラボ">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kaidoki-lab.pages.dev/compare/${esc(pair)}">
${ld.map(jsonLd).join("\n")}
${gaTag}
<style>${baseCss}</style>
</head>
<body>
${gnav("popular")}
<h1>${esc(nameA)} vs ${esc(nameB)} 実質価格比較</h1>
<p>${esc(desc)}${esc(cheaper)}</p>
<p class="note">価格・ポイント還元は${updated}時点の取得値です。実質価格＝本体価格−店舗ポイント−決済分（PayPay残高・LINE連携、1pt=1円）。両商品とも同じ条件で計算しています。</p>
<table>
<tr><th></th><th><a href="/p/${slugA}">${esc(nameA)}</a></th><th><a href="/p/${slugB}">${esc(nameB)}</a></th></tr>
<tr><th>今日の実質最安（決済分込み）</th>${cell(a, slugA)}${cell(b, slugB)}</tr>
<tr><th>過去30日の実質最安（当サイト記録）</th>${histCell(a)}${histCell(b)}</tr>
<tr><th>店舗別の比較・買い時</th><td><a href="/p/${slugA}">店舗一覧を見る</a>／<a href="/search.html?q=${encodeURIComponent(nameA)}">検索で買い時を見る</a></td><td><a href="/p/${slugB}">店舗一覧を見る</a>／<a href="/search.html?q=${encodeURIComponent(nameB)}">検索で買い時を見る</a></td></tr>
</table>
${disclaimer}
<h2>よくある質問</h2>
${faq.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("")}
<h2>他の商品比較</h2>
<p>${otherPairs.join("／")}</p>
<p><a href="/guide/purchase-timing.html">購入タイミングの考え方</a>／<a href="/guide/">解説記事一覧</a></p>
<p class="note"><a href="/privacy.html">プライバシーポリシー・運営者情報</a></p>
</body>
</html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
