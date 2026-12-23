// 商品別ページをアクセス時に生成する（静的ページの陳腐化対策）
// 価格・ポイントは検索APIの最新値を使い、1時間キャッシュする
import { ITEMS, COMPARE_PAIRS } from "../_items.js";
import { esc, yen, jstNow, todayEff, fetchItem, gnav, baseCss, gaTag, disclaimer, jsonLd } from "../_lib.js";

export async function onRequestGet({ params }) {
  const slug = String(params.slug || "").replace(/\.html$/, "");
  const name = ITEMS[slug];
  if (!name) return new Response("not found", { status: 404 });
  const { rows, best, priceHistory } = await fetchItem(name);
  // 価格履歴の推移（記録がたまるほど詳しくなる。2日分以上で表を出す）
  let historyRows = [];
  if (priceHistory && priceHistory.jan && priceHistory.days > 1) {
    try {
      const r = await fetch("https://ec-price-search.blacksugar0331.workers.dev/history?jan=" + priceHistory.jan);
      const d = await r.json();
      historyRows = (d.rows || []).slice(-30);
    } catch (e) {}
  }
  const updated = jstNow().toISOString().slice(0, 16).replace("T", " ");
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
  const compareLinks = COMPARE_PAIRS.filter((p) => p.includes(slug) && ITEMS[p[0]] && ITEMS[p[1]])
    .map((p) => `<a href="/compare/${p[0]}-vs-${p[1]}">${esc(ITEMS[p[0]])} vs ${esc(ITEMS[p[1]])} 実質価格比較</a>`);
  const relatedHtml = (compareLinks.length ? `<h2>${esc(name)}と比較される商品</h2><p>` + compareLinks.join("／") + `</p>` : "") +
    `<h2>他の人気商品の実質価格</h2><p>` +
    rel.map((x) => `<a href="/p/${x}">${esc(ITEMS[x])}</a>`).join("／") + `</p>` +
    `<p><a href="/guide/purchase-timing.html">購入タイミングの考え方</a>／<a href="/guide/replacement-timing.html">買い替え時期とセール待ちの判断</a>／<a href="/guide/">解説記事一覧</a></p>`;
  let historyHtml = "";
  if (priceHistory) {
    if (priceHistory.days > 1) {
      const minEff = priceHistory.minEffective30;
      const todayEffPrice = priceHistory.today ? priceHistory.today.minEffective : null;
      const diff = (minEff && todayEffPrice) ? todayEffPrice - minEff.value : null;
      historyHtml = `<h2>${esc(name)}の価格推移</h2>` +
        `<p>${priceHistory.since}から${priceHistory.days}日分を記録しています。過去30日の実質最安（決済分込み）は${minEff ? yen(minEff.value) + "（" + minEff.date + "）" : "—"}` +
        (diff != null ? `で、今日の実質最安はそれより${diff <= 0 ? "安い水準" : yen(diff) + "高い水準"}です。` : "です。") + `</p>` +
        (historyRows.length > 1
          ? `<table><tr><th>日付</th><th>本体最安（送料無料）</th><th>実質最安（決済分込み）</th><th>店舗数</th></tr>` +
            historyRows.slice().reverse().map((h) => `<tr><td>${esc(h.date)}</td><td class="num">${h.min_price_free ? yen(h.min_price_free) : "—"}</td><td class="num">${h.min_effective ? yen(h.min_effective) : "—"}</td><td class="num">${h.store_count ?? "—"}</td></tr>`).join("") +
            `</table><p class="note">価格履歴は当サイトが毎日記録した集計値です。過去の価格で購入できることを保証するものではありません。</p>`
          : "");
    } else {
      historyHtml = `<p class="note">価格履歴は本日から記録を開始しました。毎日記録し、過去最安との比較ができるようになります。</p>`;
    }
  }
  const faq = [
    {
      q: `${name}はいつ買うのが安いですか？`,
      a: `Yahoo!ショッピングでは毎月5日・15日・25日の「5のつく日」（+4%・上限2,000pt、要エントリー）と、対象ストアで毎日+4%・+9%のボーナスストアPlusを重ねられる日が狙い目です。超PayPay祭の期間中はさらに対象商品で上乗せがあります。検索ページでキャンペーン込みのおすすめ購入日と実質価格を確認できます。`,
    },
    {
      q: `${name}の実質価格とは何ですか？`,
      a: `本体価格から店舗ポイントと決済分（PayPay残高・LINE連携）のポイント還元を差し引いた実質負担額です。1pt=1円で計算し、全店舗で同じ条件で比較しています。送料別の店舗は送料を含みません。`,
    },
    {
      q: `${name}の価格が下がったら通知してもらえますか？`,
      a: `検索ページの見守り通知で、基準価格から設定した割合（1〜20%）以上下がったときや、5のつく日などのキャンペーン条件で通知を受け取れます。通知機能はショッピングサイトの公式機能ではないため、安価になったら必ず通知されるものではありません。`,
    },
  ];
  const faqHtml = `<h2>よくある質問</h2>` + faq.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("");
  const ld = [
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "ポイ活買い時ラボ", item: "https://kaidoki-lab.pages.dev/" },
        { "@type": "ListItem", position: 2, name: `${name} の実質価格と買い時`, item: `https://kaidoki-lab.pages.dev/p/${slug}` },
      ],
    },
    ...(best ? [{
      "@context": "https://schema.org", "@type": "Product", name,
      description: desc,
      offers: {
        "@type": "AggregateOffer", priceCurrency: "JPY",
        lowPrice: Math.min(...rows.map((x) => x.price)),
        highPrice: Math.max(...rows.map((x) => x.price)),
        offerCount: rows.length,
        offers: rows.slice(0, 5).map((x) => ({
          "@type": "Offer", price: x.price, priceCurrency: "JPY",
          availability: "https://schema.org/InStock", url: x.url,
          seller: { "@type": "Organization", name: x.seller },
        })),
      },
    }] : []),
    {
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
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
${ld.map(jsonLd).join("\n")}
${gaTag}
<style>${baseCss}</style>
</head>
<body>
${gnav("popular")}
<h1>${esc(name)} の実質価格と買い時</h1>
<p>${esc(desc)}</p>
<p class="note">価格・ポイント還元は${updated}時点の取得値です。実質価格＝本体価格−店舗ポイント−決済分（PayPay残高・LINE連携、1pt=1円）。全店舗で同じ条件で計算しています。送料別の店舗は送料を含みません。キャンペーン上乗せ込みのおすすめ購入日は検索ページで確認できます。</p>
${table}
${historyHtml}
<p><a class="cta" href="/search.html?q=${encodeURIComponent(name)}">キャンペーン込みの買い時を見る</a></p>
${disclaimer}
${faqHtml}
${relatedHtml}
<p class="note"><a href="/privacy.html">プライバシーポリシー・運営者情報</a></p>
</body>
</html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
