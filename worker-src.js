// 購入ルート比較 バックエンド (Cloudflare Workers想定)
// 環境変数: YAHOO_CLIENT_ID (Secret), AMAZON_TAG
// GET /search?q=<型番|JAN|商品名>
// Yahoo!ショッピング商品検索API v3 を呼び、同一JANの店舗を実質負担額順に返す。
// Client ID をフロントエンドに置かないためのプロキシ。

const EXCLUDE = ["箱不良", "訳あり", "中古", "ジャンク", "シュリンク破れ", "外箱傷", "アウトレット", "開封済", "ふるさと納税", "レンタル", "定期購入"];

const YAHOO_CACHE = new Map();
async function yahooSearch(env, params) {
  const cacheKey = JSON.stringify(params);
  const cached = YAHOO_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 180000) return cached.data;
  const url = new URL("https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch");
  url.searchParams.set("appid", env.YAHOO_CLIENT_ID);
  if (env.VC_SID && env.VC_PID) { // サイト審査通過済み（2026-12-17）。VCアフィリエイトリンク有効
    url.searchParams.set("affiliate_type", "vc");
    url.searchParams.set("affiliate_id",
      `http://ck.jp.ap.valuecommerce.com/servlet/referral?sid=${env.VC_SID}&pid=${env.VC_PID}&vc_url=`);
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    if (res.status === 429 && cached) return cached.data; // 混雑時は少し古い結果でも返す
    throw new Error(res.status === 429 ? "混雑のため少し待って再検索してください" : "yahoo api " + res.status);
  }
  const data = await res.json();
  if (YAHOO_CACHE.size > 200) YAHOO_CACHE.clear();
  YAHOO_CACHE.set(cacheKey, { at: Date.now(), data });
  return data;
}



function normalizeQuery(q) {
  let t = String(q || "").replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
  if (/^[0-9\-\s]+$/.test(t) && t.replace(/[^0-9]/g, "").length === 13) t = t.replace(/[^0-9]/g, "");
  return t.slice(0, 100);
}
function tokensOf(q) { return q.toLowerCase().match(/[a-z0-9]+/g) || []; }
function matchHits(hits, q) {
  const qLower = q.toLowerCase();
  const tokens = qLower.match(/[a-z0-9]+/g) || [];
  const variants = ["max", "plus", "mini", "ultra", "lite", "pro"];
  // ブランド名1語だけの検索では派生名を除外しない（Anker Pro等を落とさない）
  const excludedVariants = tokens.length >= 2 ? variants.filter(v => !tokens.includes(v)) : [];
  // 日本語の語もAND条件にする（例: 「WF-1000XM6 ブラック」は商品名にブラックを含むものだけ）
  const jpWords = q.match(/[ぁ-ヶ一-鿿]{2,}/g) || [];
  return hits.filter(h => {
    const raw = h.name || "";
    const name = raw.toLowerCase().replace(/[\s\-_]/g, "");
    if (jpWords.length && !jpWords.every(w => raw.includes(w))) return false;
    if (excludedVariants.some(v => new RegExp(`(^|[^a-z])${v}([^a-z]|$)`).test(raw.toLowerCase()))) return false;
    if (!tokens.length) return raw.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""));
    if (tokens.length <= 1) return true;
    return tokens.every(t => /^\d+$/.test(t)
      ? new RegExp(`(?<![0-9])${t}(?![0-9])`).test(name)
      : name.includes(t));
  });
}

function campaignAdvice(rows) {
  // Yahoo! 5のつく日 (+4%, 上限2000, 要エントリー・PayPay系決済)
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), d = now.getUTCDate();
  const days = [5, 15, 25];
  let next = null;
  for (const day of days) if (day >= d) { next = new Date(Date.UTC(y, m, day)); break; }
  if (!next) next = new Date(Date.UTC(y, m + 1, 5));
  const isToday = next.getUTCDate() === d && next.getUTCMonth() === m;
  const waitDays = Math.round((next - Date.UTC(y, m, d)) / 86400000);
  const best = rows[0];
  let saving = 0, effectiveOnDay = null;
  if (best) {
    const taxable = Math.floor(best.price / 1.1);
    saving = Math.min(Math.floor(taxable * 0.04), 2000);
    effectiveOnDay = best.effective - saving;
  }
  return { mall: "yahoo", name: "5のつく日", ratePercent: 4, capPoints: 2000,
    entryRequired: true, isToday, waitDays,
    nextDate: next.toISOString().slice(0, 10), saving, effectiveOnDay,
    sourceUrl: "https://shopping.yahoo.co.jp/promotion/campaign/5day/" };
}

// ---- 見守り通知 (Web Push, ペイロードなし + SWがメッセージ取得) ----
function b64url(buf){return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function b64urlToBytes(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function vapidJwt(env, endpoint){
  const aud=new URL(endpoint).origin;
  const header=b64url(new TextEncoder().encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
  const payload=b64url(new TextEncoder().encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+12*3600,sub:'mailto:admin@example.com'})));
  const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:env.VAPID_X,y:env.VAPID_Y,d:env.VAPID_PRIVATE}, {name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(header+'.'+payload));
  return header+'.'+payload+'.'+b64url(sig);
}
async function sendPush(env, subscription){
  const jwt=await vapidJwt(env, subscription.endpoint);
  const res=await fetch(subscription.endpoint,{method:'POST',headers:{
    'Authorization':'vapid t='+jwt+', k='+env.VAPID_PUBLIC,'TTL':'86400','Urgency':'normal'}});
  return res.status;
}
async function sha256hex(s){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('');}
async function bestEffective(env,q){
  const isJan=/^\d{13}$/.test(q);
  const data=isJan?await yahooSearch(env,{jan_code:q,results:'50',condition:'new',sort:'+price'})
                  :await yahooSearch(env,{query:q,results:'100',condition:'new'});
  let all=data.hits||[];
  if(!isJan){ try{ const dh=await yahooSearch(env,{query:q,results:'50',condition:'new',sort:'-price'}); const seen=new Set(all.map(h=>h.url)); for(const h of (dh.hits||[])) if(!seen.has(h.url)) all.push(h);}catch(e){} }
  let hits=all.filter(h=>!EXCLUDE.some(x=>(h.name||'').includes(x)));
  if(isJan)hits=hits.filter(h=>h.janCode===q); else {const m=matchHits(hits,q); if(m.length)hits=m;}
  const rows=hits.map(h=>({price:h.price||0,effective:(h.price||0)-(h.point?.lyLimitedBonusAmount||0),shippingFree:h.shipping?.code===2,sellerId:(h.seller?.sellerId||'').toLowerCase()||null,url:h.url})).filter(r=>r.price>0);
  if(!rows.length)return null;
  const free=rows.filter(r=>r.shippingFree);
  const pool=free.length?free:rows;
  return pool.reduce((a,b)=>b.effective<a.effective?b:a);
}
async function checkWatches(env){
  if(!env.WATCH_KV)return;
  const now=new Date(Date.now()+9*3600*1000);
  const today=now.toISOString().slice(0,10);
  const is5day=[5,15,25].includes(now.getUTCDate());
  // 対象ストア判定（取得できない日は判定しない。推測で上乗せしない）
  const bonusData=await loadBonusStores(env).catch(()=>null);
  const festPeriod = today>="2026-12-18" && today<="2026-12-20";
  let cursor;
  do{
    const list=await env.WATCH_KV.list({prefix:'watch:',cursor});
    cursor=list.list_complete?undefined:list.cursor;
    for(const k of list.keys){
      const rec=await env.WATCH_KV.get(k.name,'json'); if(!rec)continue;
      let changed=false; const notes=[];
      for(const w of rec.watches){
        if(w.lastNotified===today)continue;
        const best=await bestEffective(env,w.query); if(!best)continue;
        const taxEx=Math.floor(best.price/1.1);
        let saving=is5day?Math.min(Math.floor(taxEx*0.04),2000):0;
        const reasons=is5day&&saving>0?['今日はYahoo! 5のつく日、要エントリー']:[];
        const bRate=bonusData&&best.sellerId?bonusData.stores[best.sellerId]:null;
        if(bRate){saving+=bonusSaving(best.price,bRate);reasons.push('ボーナスストアPlus +'+bRate+'%対象店舗、要エントリー');}
        if(festPeriod&&best.url){
          const fest=await checkFestItem(env,best.sellerId,best.url).catch(()=>null);
          const rate=best.price>=20000?7:best.price>=5000?4:0;
          if(fest&&fest.target===true&&rate){saving+=Math.min(Math.floor(taxEx*rate/100),7000);reasons.push('超PayPay祭 BONUS対象 +'+rate+'%、要エントリー');}
        }
        const effToday=best.effective-saving;
        const th=(typeof w.threshold==='number'&&w.threshold>0&&w.threshold<=50)?w.threshold:3;
        const dropped=w.baseline&&effToday<=w.baseline*(1-th/100);
        // 通知条件: 3%以上下落／5のつく日（月3回）／超PayPay祭は期間中1回／
        // ボーナス対象化で基準より下がったとき（毎日対象でも繰り返さない）
        const festHit=reasons.some(r=>r.startsWith('超PayPay祭'))&&w.lastFestNotified!=='2026-12';
        const bonusHit=bRate&&w.baseline&&effToday<w.baseline;
        if(dropped)reasons.unshift('基準価格から'+th+'%以上下落');
        if(dropped||(is5day&&saving>0)||festHit||bonusHit){
          if(festHit)w.lastFestNotified='2026-12';
          notes.push({w,effToday,reasons});
          w.lastNotified=today; w.baseline=effToday; changed=true;
        }else if(!w.baseline){w.baseline=best.effective;changed=true;}
      }
      if(notes.length){
        // 複数見守りでも通知は1通にまとめ、msg上書きで取りこぼさない
        const id=k.name.slice(6);
        const first=notes[0];
        const body=notes.length===1
          ? `${first.w.name} 実質約${first.effToday.toLocaleString()}円${first.reasons.length?'（'+first.reasons.join('／')+'）':''}`
          : notes.map(n=>`${n.w.name} 実質約${n.effToday.toLocaleString()}円`).join('、');
        const msg={title:'お得に買えるタイミングです',body,
          url:'https://kaidoki-lab.pages.dev/search.html?q='+encodeURIComponent(first.w.query)};
        await env.WATCH_KV.put('msg:'+id,JSON.stringify(msg),{expirationTtl:86400*3});
        const st=await sendPush(env,rec.subscription);
        if(st===404||st===410){await env.WATCH_KV.delete(k.name);continue;}
      }
      if(changed)await env.WATCH_KV.put(k.name,JSON.stringify(rec));
    }
  }while(cursor);
}

// ---- ボーナスストアPlus 対象ストア判定 (2026-12-16 実地確認) ----
// 公式ページから当日のイベントIDを読み取り、カテゴリ別対象ストア一覧を
// POST /promotion/campaign/buybuy/api/acstores/ で取得してKVへ保存する。
// 取得には公式ページのCookieとRefererが必要 (実地確認: 無いと400/無応答)。
// 当日分が取れていない日は判定せず、フロントの条件付き表示に戻す。
function jstDateKey(now = Date.now()) {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function extractStoreIds(text) {
  const ids = new Set();
  if (!text) return ids;
  for (const m of String(text).matchAll(/store\.shopping\.yahoo\.co\.jp\/([A-Za-z0-9_-]+)\/?/g)) ids.add(m[1].toLowerCase());
  return ids;
}
const BONUS_CAPS = { 4: 5000, 9: 10000 };
function bonusSaving(price, rate) {
  if (!price || !BONUS_CAPS[rate]) return 0;
  return Math.min(Math.floor((Math.floor(price / 1.1) * rate) / 100), BONUS_CAPS[rate]);
}
const BONUS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
async function fetchBonusCategoryStoreIds(eventId, category, cookie) {
  const res = await fetch("https://shopping.yahoo.co.jp/promotion/campaign/buybuy/api/acstores/", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", "user-agent": BONUS_UA,
      "referer": "https://shopping.yahoo.co.jp/promotion/campaign/bsplus/",
      "origin": "https://shopping.yahoo.co.jp", "cookie": cookie },
    body: JSON.stringify({ eventId: String(eventId), campaignType: "point", category: String(category) })
  });
  if (!res.ok) throw new Error("acstores " + res.status);
  const data = await res.json();
  if (data.code !== 0) throw new Error("acstores code " + data.code);
  return extractStoreIds(data.data && data.data.html);
}
// ボーナスストアPlusの開催分は日によって切替時刻が異なる
// (2026-12-20分は12/21 02:59まで、12/21分は12/21 03:00開始。公式確認)。
// 0時に取得した一覧を当日分として03:00以降も使い続けると前日分の判定になるため、
// 03:00をまたいだキャッシュは再取得する。
function bonusCacheStale(cached) {
  if (!cached || !cached.fetchedAt) return true;
  const jstNow = Date.now() + 9 * 3600 * 1000;
  const boundary = Math.floor(jstNow / 86400000) * 86400000 + 3 * 3600 * 1000; // 当日03:00 JST (JST換算epoch)
  const fetchedJst = Date.parse(cached.fetchedAt) + 9 * 3600 * 1000;
  return fetchedJst < boundary && jstNow >= boundary;
}
async function refreshBonusStores(env) {
  if (!env.WATCH_KV) return null;
  const today = jstDateKey();
  const cached = await env.WATCH_KV.get("bonus:" + today, "json");
  if (cached && cached.stores && Object.keys(cached.stores).length && !bonusCacheStale(cached)) return cached;
  const failKey = "bonus:fail:" + today + (new Date(Date.now() + 9 * 3600 * 1000).getUTCHours() < 3 ? ":pre3" : ":post3");
  if (await env.WATCH_KV.get(failKey)) return cached && !bonusCacheStale(cached) ? cached : null;
  try {
    const pageRes = await fetch("https://shopping.yahoo.co.jp/promotion/campaign/bsplus/",
      { headers: { "user-agent": BONUS_UA } });
    if (!pageRes.ok) throw new Error("bsplus page " + pageRes.status);
    const setCookies = pageRes.headers.getSetCookie ? pageRes.headers.getSetCookie() : [];
    const cookie = setCookies.map(c => c.split(";")[0]).join("; ");
    const pageHtml = await pageRes.text();
    const eventIds = { plus9: null, plus4: null };
    for (const m of pageHtml.matchAll(/(\+9%対象ストア|\+4%対象ストア)/g)) {
      const ev = pageHtml.slice(m.index, m.index + 3000).match(/'eventId': (\d+)/);
      if (ev) { if (m[1].startsWith("+9")) eventIds.plus9 = ev[1]; else eventIds.plus4 = ev[1]; }
    }
    if (!eventIds.plus9 || !eventIds.plus4) throw new Error("bonus event ids not found");
    // 家電・スマホ/パソコン・テレビ/オーディオ・ゲーム
    const categories = ["2505", "2502", "2504", "2511"];
    const stores = {};
    for (const category of categories)
      for (const id of await fetchBonusCategoryStoreIds(eventIds.plus4, category, cookie)) stores[id] = 4;
    for (const category of categories)
      for (const id of await fetchBonusCategoryStoreIds(eventIds.plus9, category, cookie)) stores[id] = 9;
    if (!Object.keys(stores).length) throw new Error("bonus stores empty");
    const data = { date: today, fetchedAt: new Date().toISOString(), stores,
      counts: { plus9: Object.values(stores).filter(r => r === 9).length,
                plus4: Object.values(stores).filter(r => r === 4).length },
      sourceUrl: "https://shopping.yahoo.co.jp/promotion/campaign/bsplus/" };
    await env.WATCH_KV.put("bonus:" + today, JSON.stringify(data), { expirationTtl: 86400 * 2 });
    return data;
  } catch (e) {
    await env.WATCH_KV.put(failKey, String(e && e.message || e), { expirationTtl: 600 }); // 失敗キャッシュは10分だけ。0時台の一時失敗を1時間引きずらない (2026-12-23・12-27に再発)
    return null;
  }
}
async function loadBonusStores(env) {
  if (!env.WATCH_KV) return null;
  const today = jstDateKey();
  const cached = await env.WATCH_KV.get("bonus:" + today, "json");
  if (cached && cached.date === today && cached.stores && Object.keys(cached.stores).length && !bonusCacheStale(cached)) return cached;
  return refreshBonusStores(env);
}
function annotateBonus(rows, bonusData) {
  const stores = bonusData && bonusData.date === jstDateKey() ? bonusData.stores : null;
  for (const r of rows) {
    const rate = stores && r.sellerId ? stores[r.sellerId] || null : null;
    r.bonusRate = rate;
    r.bonusSaving = rate ? bonusSaving(r.price, rate) : 0;
    r.effectiveWithBonusToday = rate ? r.effective - r.bonusSaving : null;
  }
  return rows;
}

// 対象ストア一覧APIは今回の超PayPay祭では空を返す（対象はBONUSアイコン付き商品）。
// 判定は下の checkFestItem（商品ページのポイント内訳）で行う。
// 将来の店舗方式キャンペーンに備え一覧取得処理は残す。
async function loadFestStores(env) {
  if (!env.WATCH_KV) return null;
  const today = jstDateKey();
  const cached = await env.WATCH_KV.get("fest:" + today, "json");
  if (cached && cached.date === today) return cached;
  if (await env.WATCH_KV.get("fest:fail:" + today)) return null;
  try {
    const pageRes = await fetch("https://shopping.yahoo.co.jp/promotion/sale/ppf/",
      { headers: { "user-agent": BONUS_UA } });
    if (!pageRes.ok) throw new Error("ppf page " + pageRes.status);
    const setCookies = pageRes.headers.getSetCookie ? pageRes.headers.getSetCookie() : [];
    const cookie = setCookies.map(c => c.split(";")[0]).join("; ");
    const pageHtml = await pageRes.text();
    const m = pageHtml.match(/eventIdList[^0-9]*([0-9]{4,})/);
    if (!m) throw new Error("fest event id not found");
    const stores = {};
    for (const category of ["2505", "2502", "2504", "2511"]) {
      try {
        for (const id of await fetchBonusCategoryStoreIds(m[1], category, cookie)) stores[id] = true;
      } catch (e) { /* 開始前は対象ストア一覧が空の場合がある */ }
    }
    const data = { date: today, fetchedAt: new Date().toISOString(), stores,
      count: Object.keys(stores).length, sourceUrl: "https://shopping.yahoo.co.jp/promotion/sale/ppf/" };
    await env.WATCH_KV.put("fest:" + today, JSON.stringify(data), { expirationTtl: data.count ? 86400 * 2 : 3600 }); // 空一覧は1時間だけ保持し、開始後に再取得する
    return data;
  } catch (e) {
    await env.WATCH_KV.put("fest:fail:" + today, String(e && e.message || e), { expirationTtl: 600 });
    return null;
  }
}
function annotateFest(rows, festData) {
  const stores = festData && festData.date === jstDateKey() && festData.count > 0 ? festData.stores : null;
  for (const r of rows) r.festTarget = stores && r.sellerId ? !!stores[r.sellerId] : null;
  return rows;
}

// ---- 超PayPay祭 BONUS対象判定 (2026-12-18 実測) ----
// 商品検索APIにも対象ストア一覧APIにも判定情報はないが、商品ページの
// ポイント内訳JSONにキャンペーン明細が入っており、超PayPay祭対象商品には
// {"title":"＜超PayPay祭＞…【対象ストア限定】","url":"https://shopping.yahoo.co.jp/promotion/sale/ppf/","point":N,"ratio":R}
// が含まれる（対象外商品には含まれない）。実測: 対象7件・対象外2件で一致、
// 同一店舗の価格帯違い商品でも判定は一致したため店舗単位でキャッシュする。
// 取得は検索結果上位の店舗（最大20店舗）だけに抑え、KVに6時間保持する。
// 取得失敗時は判定せず festTarget=null（未確認）のままにする。
function festPeriodActive() {
  const today = jstDateKey();
  return today >= "2026-12-18" && today <= "2026-12-20";
}
function unwrapItemUrl(url) {
  try {
    const u = new URL(url);
    const vc = u.searchParams.get("vc_url");
    const target = new URL(vc || url);
    return target.hostname === "store.shopping.yahoo.co.jp" ? target.href : null;
  } catch (e) { return null; }
}
async function checkFestItem(env, sellerId, itemUrl) {
  const today = jstDateKey();
  const cacheKey = sellerId ? "festitem3:" + today + ":" + sellerId : null;
  if (env.WATCH_KV && cacheKey) {
    const cached = await env.WATCH_KV.get(cacheKey, "json").catch(() => null);
    if (cached) return cached;
  }
  const target = unwrapItemUrl(itemUrl);
  if (!target) return null;
  let result = null;
  try {
    const res = await fetch(target, { headers: { "user-agent": BONUS_UA, "accept-language": "ja" },
      signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/"title":"[^"]*超PayPay祭[^"]*","url":"https:\/\/shopping\.yahoo\.co\.jp\/promotion\/sale\/ppf\/","point":(\d+),"ratio":([\d.]+)/)
        || html.match(/"url":"https:\/\/shopping\.yahoo\.co\.jp\/promotion\/sale\/ppf\/","point":(\d+),"ratio":([\d.]+)/);
      // 商品ページのポイント内訳（実測値）を分類して保持する。推定%計算より正確なため。
      const parts = [];
      const seenPart = new Set();
      for (const pm of html.matchAll(/"title":"((?:[^"\\]|\\.)*)","url":"([^"]*)","point":(\d+),"ratio":([\d.]+)/g)) {
        const key = pm[1] + "|" + pm[3];
        if (seenPart.has(key)) continue;
        seenPart.add(key);
        parts.push({ title: pm[1], point: Number(pm[3]), ratio: Number(pm[4]) });
        if (parts.length >= 12) break;
      }
      const sumParts = (re) => parts.filter(p => re.test(p.title)).reduce((a, p) => a + p.point, 0);
      const breakdown = {
        payPoint: sumParts(/PayPay残高|LINEと連携/),
        bonusPoint: sumParts(/ボーナスストア/),
        festPoint: sumParts(/超PayPay祭/),
      };
      // クーポン有無（金額・条件は未ログインでは取れないことが多いため有無のみ）
      const coupon = /"isCoupon":true/.test(html);
      result = m
        ? { target: true, point: Number(m[1]), ratio: Number(m[2]), breakdown, coupon, checkedAt: new Date().toISOString() }
        : { target: false, breakdown, coupon, checkedAt: new Date().toISOString() };
    }
  } catch (e) { result = null; }
  if (env.WATCH_KV && cacheKey) {
    // 判定できた分は6時間、失敗分は30分だけ保持して連続取得を避ける
    await env.WATCH_KV.put(cacheKey, JSON.stringify(result || { target: null }),
      { expirationTtl: result ? 21600 : 1800 }).catch(() => {});
  }
  return result;
}
async function annotateFestItems(env, rows) {
  for (const r of rows) { r.festTarget = null; r.festPoint = null; }
  if (!festPeriodActive()) return null;
  // 実質価格順の上位から店舗を最大20件まで判定する（全100件は取得しない）
  const samples = new Map();
  // 安いアクセサリ店舗で枠を使い切らないよう、店舗ごとの最高価格が高い順（本体店舗優先）に最大40店舗
  const bySeller = new Map();
  for (const r of rows) {
    if (!r.sellerId) continue;
    const cur = bySeller.get(r.sellerId);
    if (!cur || r.price > cur.price) bySeller.set(r.sellerId, r);
  }
  for (const r of [...bySeller.values()].sort((a, b) => b.price - a.price)) {
    if (samples.size >= 40) break;
    samples.set(r.sellerId, r);
  }
  const judged = new Map();
  const entries = [...samples.entries()];
  for (let i = 0; i < entries.length; i += 10) {
    const batch = entries.slice(i, i + 10);
    const results = await Promise.all(batch.map(([sid, r]) =>
      checkFestItem(env, sid, r.url).catch(() => null)));
    batch.forEach(([sid, r], j) => { if (results[j] && results[j].target !== null) judged.set(sid, { ...results[j], samplePrice: r.price }); });
  }
  for (const r of rows) {
    const j = r.sellerId ? judged.get(r.sellerId) : null;
    if (j) {
      r.festTarget = j.target;
      const scale = j.samplePrice ? r.price / j.samplePrice : 1;
      r.festPoint = j.target && j.breakdown ? Math.floor(j.breakdown.festPoint * scale) : (j.target ? j.point : null);
      r.payPoint = j.breakdown && j.breakdown.payPoint ? Math.floor(j.breakdown.payPoint * scale) : null;
      r.bonusPoint = j.breakdown && j.breakdown.bonusPoint ? Math.floor(j.breakdown.bonusPoint * scale) : null;
      r.coupon = j.coupon === true;
    }
  }
  return { date: jstDateKey(), sampledStores: samples.size, checkedStores: judged.size,
    targetStores: [...judged.values()].filter(j => j.target).length,
    sourceUrl: "https://shopping.yahoo.co.jp/promotion/sale/ppf/" };
}

// ---- 価格履歴 (2026-12-23 本人承認で実装) ----
// 検索された商品をJANコードで同定し、1商品・1日1行の集計値だけをD1へ記録する。
// 全店舗は保存しない。色・容量違いは別JANとして分ける。
// JANが確定しない検索（商品名だけ、一致なしのフォールバック等）は記録しない。
// 本体価格と実質価格（決済分・ボーナス込み、表示側と同じ計算条件）を分けて持つ。
const BONUS_EXTRA_DAYS = ["2027-01-02", "2027-01-07", "2027-01-09", "2027-01-13", "2027-01-20", "2027-01-27"];
function validJan(jan) {
  if (!/^\d{13}$/.test(String(jan || ""))) return false;
  const d = String(jan).split("").map(Number);
  const sum = d.slice(0, 12).reduce((a, n, i) => a + n * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === d[12];
}
function paySavingServer(r) {
  if (r.payPoint != null) return r.payPoint;
  return Math.floor(r.price * 0.005) + Math.floor(Math.floor(r.price / 1.1) * 0.025);
}
function effectiveTodayServer(r, dateKey) {
  const taxEx = Math.floor(r.price / 1.1);
  const bonus = r.bonusPoint != null ? r.bonusPoint
    : (r.bonusRate ? Math.min(Math.floor(taxEx * r.bonusRate / 100), r.bonusRate === 9 ? 10000 : 5000) : 0);
  const extra = (r.bonusRate && BONUS_EXTRA_DAYS.includes(dateKey) && r.price >= 3000)
    ? Math.min(Math.floor(taxEx * 2 / 100), 5000) : 0;
  return r.price - r.point - bonus - extra - paySavingServer(r);
}
function aggregateJanGroup(jan, groupRows, dateKey) {
  const prices = groupRows.map(r => r.price).sort((a, b) => a - b);
  const median = prices[Math.floor(prices.length / 2)];
  const free = groupRows.filter(r => r.shippingFree);
  const minBy = (list, fn) => list.length ? list.reduce((a, b) => (fn(b) < fn(a) ? b : a)) : null;
  const minFree = minBy(free, r => r.price);
  const minAll = minBy(groupRows, r => r.price);
  const minEff = minBy(groupRows, r => effectiveTodayServer(r, dateKey));
  const name = [...groupRows].sort((a, b) => a.name.length - b.name.length)[0].name.slice(0, 120);
  return { jan, name, date: dateKey, storeCount: groupRows.length, medianPrice: median,
    minPriceFree: minFree ? minFree.price : null, minPriceFreeSeller: minFree ? minFree.sellerId : null,
    minPriceAll: minAll.price, minPriceAllSeller: minAll.sellerId,
    minEffective: effectiveTodayServer(minEff, dateKey), minEffectiveSeller: minEff.sellerId,
    bonusRate: minEff.bonusRate || null,
    is5day: [5, 15, 25].includes(Number(dateKey.slice(8, 10))),
    extraDay: BONUS_EXTRA_DAYS.includes(dateKey) };
}
// 記録対象のJANグループを選ぶ。戻り値は集計済み配列（店舗数の多い順、最大5件）。
function identifyPriceGroups(q, rows, matched, dateKey) {
  const isJan = /^\d{13}$/.test(q);
  if (!isJan && !matched) return [];
  const groups = new Map();
  for (const r of rows) {
    if (!validJan(r.janCode)) continue;
    if (isJan && r.janCode !== q) continue;
    if (!groups.has(r.janCode)) groups.set(r.janCode, []);
    groups.get(r.janCode).push(r);
  }
  if (!groups.size) return [];
  const hasModelToken = tokensOf(q).some(t => /\d/.test(t));
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  if (!isJan && !hasModelToken) {
    // 商品名だけの検索は、支配的なJAN（JAN付き行の半数以上）がある場合だけ記録する
    const janRows = [...groups.values()].reduce((a, g) => a + g.length, 0);
    if (sorted[0][1].length <= janRows / 2) return [];
    return sorted[0][1].length >= 3 ? [aggregateJanGroup(sorted[0][0], sorted[0][1], dateKey)] : [];
  }
  return sorted.filter(([, g]) => g.length >= (isJan ? 1 : 3)).slice(0, 5)
    .map(([jan, g]) => aggregateJanGroup(jan, g, dateKey));
}
let priceSchemaReady = false;
async function ensurePriceSchema(env) {
  if (!env.PRICE_DB || priceSchemaReady) return !!env.PRICE_DB;
  await env.PRICE_DB.batch([
    env.PRICE_DB.prepare(`CREATE TABLE IF NOT EXISTS products (
      jan TEXT PRIMARY KEY, name TEXT, query TEXT,
      first_seen TEXT, last_seen TEXT, last_searched_at TEXT)`),
    env.PRICE_DB.prepare(`CREATE TABLE IF NOT EXISTS price_history (
      jan TEXT NOT NULL, date TEXT NOT NULL,
      min_price_free INTEGER, min_price_free_seller TEXT,
      min_price_all INTEGER, min_price_all_seller TEXT,
      min_effective INTEGER, min_effective_seller TEXT,
      median_price INTEGER, store_count INTEGER,
      is_5day INTEGER, bonus_rate INTEGER, extra_day INTEGER,
      fetched_at TEXT, source TEXT, PRIMARY KEY (jan, date))`),
  ]);
  for (const col of ["last_price_at TEXT", "stopped_at TEXT"]) {
    await env.PRICE_DB.prepare(`ALTER TABLE products ADD COLUMN ${col}`).run().catch(() => {});
  }
  priceSchemaReady = true;
  return true;
}
async function recordPriceGroups(env, groups, q, searched) {
  if (!groups.length || !(await ensurePriceSchema(env))) return;
  const nowIso = new Date().toISOString();
  const stmts = [];
  for (const g of groups) {
    stmts.push(env.PRICE_DB.prepare(
      `INSERT INTO products (jan, name, query, first_seen, last_seen, last_searched_at, last_price_at)
       VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?4)
       ON CONFLICT(jan) DO UPDATE SET name=?2, last_seen=?4, last_price_at=?4,
         stopped_at=CASE WHEN ?5 IS NOT NULL THEN NULL ELSE stopped_at END,
         last_searched_at=CASE WHEN ?5 IS NOT NULL THEN ?5 ELSE last_searched_at END,
         query=CASE WHEN ?5 IS NOT NULL THEN ?3 ELSE query END`)
      .bind(g.jan, g.name, q, nowIso, searched ? nowIso : null));
    stmts.push(env.PRICE_DB.prepare(
      `INSERT INTO price_history (jan, date, min_price_free, min_price_free_seller,
         min_price_all, min_price_all_seller, min_effective, min_effective_seller,
         median_price, store_count, is_5day, bonus_rate, extra_day, fetched_at, source)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,'yahoo')
       ON CONFLICT(jan, date) DO UPDATE SET
         min_price_free=?3, min_price_free_seller=?4, min_price_all=?5, min_price_all_seller=?6,
         min_effective=?7, min_effective_seller=?8, median_price=?9, store_count=?10,
         is_5day=?11, bonus_rate=?12, extra_day=?13, fetched_at=?14
       WHERE price_history.fetched_at < datetime('now', '-1 hour')`)
      .bind(g.jan, g.date, g.minPriceFree, g.minPriceFreeSeller, g.minPriceAll, g.minPriceAllSeller,
        g.minEffective, g.minEffectiveSeller, g.medianPrice, g.storeCount,
        g.is5day ? 1 : 0, g.bonusRate, g.extraDay ? 1 : 0, nowIso));
  }
  await env.PRICE_DB.batch(stmts);
}
async function priceHistorySummary(env, group) {
  if (!group) return null;
  const today = group.date;
  let past = [];
  if (await ensurePriceSchema(env).catch(() => false)) {
    const res = await env.PRICE_DB.prepare(
      `SELECT date, min_price_free, min_effective FROM price_history
       WHERE jan=?1 AND date>=date(?2,'-90 days') ORDER BY date`)
      .bind(group.jan, today).all().catch(() => null);
    past = (res && res.results) || [];
  }
  const byDate = new Map(past.map(r => [r.date, r]));
  byDate.set(today, { date: today, min_price_free: group.minPriceFree, min_effective: group.minEffective });
  const rows = [...byDate.values()].sort((a, b) => a.date < b.date ? -1 : 1);
  const within = (days) => rows.filter(r => r.date >= new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10));
  const minOf = (list, key) => list.filter(r => r[key] != null)
    .reduce((a, r) => (!a || r[key] < a.value ? { value: r[key], date: r.date } : a), null);
  return { jan: group.jan, name: group.name, days: rows.length, since: rows[0].date,
    today: { minPriceFree: group.minPriceFree, minEffective: group.minEffective, storeCount: group.storeCount },
    minPriceFree30: minOf(within(30), "min_price_free"),
    minEffective30: minOf(within(30), "min_effective"),
    minPriceFree90: minOf(rows, "min_price_free"),
    minEffective90: minOf(rows, "min_effective") };
}
// 一度検索された商品は基本的にずっと記録し続ける（2026-12-23 本人指定）。
// 価格データが30日以上取れなくなった商品だけ停止する。再検索されれば再開する。
// 1回の定期実行では古い順に最大200商品まで（商品数が増えたら回転になる）。
async function refreshPriceHistory(env) {
  if (!(await ensurePriceSchema(env).catch(() => false))) return;
  const res = await env.PRICE_DB.prepare(
    `SELECT jan, last_price_at FROM products WHERE stopped_at IS NULL
     ORDER BY last_seen ASC LIMIT 200`).all().catch(() => null);
  const products = (res && res.results) || [];
  if (!products.length) return;
  const bonusData = await loadBonusStores(env).catch(() => null);
  const dateKey = jstDateKey();
  const stopBefore = Date.now() - 30 * 86400000;
  for (const prod of products) {
    let gotPrice = false;
    try {
      const data = await yahooSearch(env, { jan_code: prod.jan, results: "50", condition: "new", sort: "+price" });
      const rows = (data.hits || []).filter(h => h.janCode === prod.jan && !EXCLUDE.some(x => (h.name || "").includes(x)))
        .map(h => ({ sellerId: (h.seller?.sellerId || "").toLowerCase() || null, price: h.price || 0,
          point: h.point?.lyLimitedBonusAmount || 0, name: h.name || "", janCode: h.janCode,
          shippingFree: h.shipping?.code === 2, url: h.url })).filter(r => r.price > 0);
      annotateBonus(rows, bonusData);
      const groups = identifyPriceGroups(prod.jan, rows, true, dateKey);
      if (groups.length) { await recordPriceGroups(env, groups, prod.jan, false); gotPrice = true; }
    } catch (e) { /* 取得失敗は価格データなしとして扱い、下の30日判定に任せる */ }
    if (!gotPrice && prod.last_price_at && Date.parse(prod.last_price_at) < stopBefore) {
      await env.PRICE_DB.prepare(`UPDATE products SET stopped_at=?2 WHERE jan=?1`)
        .bind(prod.jan, new Date().toISOString()).run().catch(() => {});
    }
  }
}

async function handleRequest(request, env, ctx) {
    const url = new URL(request.url);
    const reqOrigin = request.headers.get("origin") || "";
    const allowOrigin = ["https://kaidoki-lab.pages.dev", "https://kuro921617.github.io"].includes(reqOrigin) ? reqOrigin : "https://kaidoki-lab.pages.dev";
    const headers = { "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": allowOrigin, "cache-control": "no-store" };
    if (request.method === "OPTIONS") return new Response(null, { headers: { ...headers, "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/watch" && request.method === "POST") {
      if (!env.WATCH_KV) return new Response(JSON.stringify({ error: "kv not configured" }), { status: 503, headers });
      const body = await request.json().catch(() => null);
      if (!body?.subscription?.endpoint || !body?.query) return new Response(JSON.stringify({ error: "bad request" }), { status: 400, headers });
      let endpointUrl; try { endpointUrl = new URL(body.subscription.endpoint); } catch (e) { endpointUrl = null; }
      if (!endpointUrl || endpointUrl.protocol !== "https:") return new Response(JSON.stringify({ error: "bad endpoint" }), { status: 400, headers });
      const id = await sha256hex(body.subscription.endpoint);
      const rec = (await env.WATCH_KV.get("watch:" + id, "json")) || { subscription: body.subscription, watches: [] };
      rec.subscription = body.subscription;
      const wq = normalizeQuery(body.query);
      const thRaw = Number(body.threshold);
      const threshold = (Number.isFinite(thRaw) && thRaw > 0 && thRaw <= 50) ? thRaw : 3;
      const existing = rec.watches.find(w => w.query === wq);
      if (existing) { if (body.effective) existing.baseline = body.effective; existing.threshold = threshold; }
      else {
        if (rec.watches.length >= 20) return new Response(JSON.stringify({ error: "watch limit (20)" }), { status: 400, headers });
        rec.watches.push({ query: wq, name: String(body.name || wq).slice(0, 80), baseline: body.effective || null, threshold, lastNotified: null });
      }
      await env.WATCH_KV.put("watch:" + id, JSON.stringify(rec));
      return new Response(JSON.stringify({ ok: true, id, threshold }), { headers });
    }
    if (url.pathname === "/unwatch" && request.method === "POST") {
      if (!env.WATCH_KV) return new Response(JSON.stringify({ error: "kv not configured" }), { status: 503, headers });
      const body = await request.json().catch(() => null);
      if (!body?.subscription?.endpoint) return new Response(JSON.stringify({ error: "bad request" }), { status: 400, headers });
      const id = await sha256hex(body.subscription.endpoint);
      await env.WATCH_KV.delete("watch:" + id);
      await env.WATCH_KV.delete("msg:" + id);
      return new Response(JSON.stringify({ ok: true }), { headers });
    }
    if (url.pathname === "/push-message") {
      const id = url.searchParams.get("id") || "";
      const msg = env.WATCH_KV ? await env.WATCH_KV.get("msg:" + id, "json") : null;
      return new Response(JSON.stringify(msg || { title: "お得情報", body: "見守り中の商品を確認してください", url: "https://kaidoki-lab.pages.dev/search.html" }), { headers });
    }
    if (url.pathname === "/suggest") {
      const sq = normalizeQuery(url.searchParams.get("q") || "").slice(0, 80);
      if (!sq) return new Response(JSON.stringify({ suggestions: [] }), { headers });
      const suggestions = [];
      // 文字入れ替え候補（例: mx6→xm6）: 隣り合う英字を入れ替えた形を実際に検索して、
      // ヒットするものだけを候補として出す。自動では検索結果に置き換えない。
      try {
        const chars = sq.split("");
        const cands = new Set();
        for (let i = 0; i + 1 < chars.length && cands.size < 12; i++) {
          if (/[a-zA-Z]/.test(chars[i]) && /[a-zA-Z]/.test(chars[i + 1]) && chars[i].toLowerCase() !== chars[i + 1].toLowerCase()) {
            const c = chars.slice(); [c[i], c[i + 1]] = [c[i + 1], c[i]];
            cands.add(c.join(""));
          }
        }
        for (const cand of cands) {
          if (suggestions.length >= 3) break;
          try {
            const dj = await yahooSearch(env, { query: cand, results: "20", condition: "new" });
            if (matchHits(dj.hits || [], cand).length) suggestions.push(cand);
          } catch (e) { /* 候補確認が失敗しても他の候補を続ける */ }
        }
      } catch (e) { /* 入れ替え候補が取れなくてもGoogle候補へ進む */ }
      try {
        const gr = await fetch("https://suggestqueries.google.com/complete/search?client=firefox&hl=ja&q=" + encodeURIComponent(sq),
          { signal: AbortSignal.timeout(5000) });
        const gj = await gr.json();
        for (const x of (Array.isArray(gj) && Array.isArray(gj[1]) ? gj[1] : [])) {
          if (typeof x === "string" && x.toLowerCase() !== sq.toLowerCase() && !suggestions.includes(x)) suggestions.push(x);
        }
      } catch (e) { /* Google候補が取れなくても入れ替え候補は返す */ }
      return new Response(JSON.stringify({ suggestions: suggestions.slice(0, 6) }), { headers });
    }
    if (url.pathname === "/pv") {
      // アクセス集計（個人情報なし、日単位カウントのみ）
      try {
        const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
        const path = (url.searchParams.get("path") || "/").slice(0, 80);
        const key = "pv:" + day + ":" + path;
        const cur = Number(await env.WATCH_KV.get(key)) || 0;
        await env.WATCH_KV.put(key, String(cur + 1), { expirationTtl: 86400 * 400 });
      } catch (e) {}
      return new Response(null, { status: 204, headers });
    }
    if (url.pathname === "/history") {
      const jan = url.searchParams.get("jan") || "";
      if (!validJan(jan)) return new Response(JSON.stringify({ error: "bad jan" }), { status: 400, headers });
      if (!(await ensurePriceSchema(env).catch(() => false)))
        return new Response(JSON.stringify({ jan, rows: [] }), { headers });
      const res = await env.PRICE_DB.prepare(
        `SELECT date, min_price_free, min_price_all, min_effective, median_price, store_count, is_5day, bonus_rate
         FROM price_history WHERE jan=?1 ORDER BY date DESC LIMIT 365`).bind(jan).all().catch(() => null);
      return new Response(JSON.stringify({ jan, rows: ((res && res.results) || []).reverse() }), { headers });
    }
    if (url.pathname === "/stats") {
      if (!env.STATS_KEY || url.searchParams.get("key") !== env.STATS_KEY)
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers });
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 30));
      const since = new Date(Date.now() + 9 * 3600 * 1000 - (days - 1) * 86400000).toISOString().slice(0, 10);
      const agg = async (prefix) => {
        const byDay = {}, byItem = {}; let cursor;
        do {
          const list = await env.WATCH_KV.list({ prefix, cursor, limit: 1000 });
          for (const k of list.keys) {
            const rest = k.name.slice(prefix.length); const day = rest.slice(0, 10), item = rest.slice(11);
            if (day < since) continue;
            const n = Number(await env.WATCH_KV.get(k.name)) || 0;
            byDay[day] = (byDay[day] || 0) + n; byItem[item] = (byItem[item] || 0) + n;
          }
          cursor = list.list_complete ? null : list.cursor;
        } while (cursor);
        return { byDay, top: Object.entries(byItem).sort((a, b) => b[1] - a[1]).slice(0, 50) };
      };
      const [pv, sq] = await Promise.all([agg("pv:"), agg("sq:")]);
      return new Response(JSON.stringify({ since, days, pv, searches: sq }), { headers });
    }
    if (url.pathname === "/health") return new Response(JSON.stringify({ ok: true }), { headers });
    if (url.pathname !== "/search") return new Response("not found", { status: 404 });
    const q = normalizeQuery(url.searchParams.get("q") || "");
    if (!q) return new Response(JSON.stringify({ rows: [] }), { headers });
    if (env.WATCH_KV && ctx && ctx.waitUntil) ctx.waitUntil((async () => {
      try {
        const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
        const key = "sq:" + day + ":" + q.slice(0, 60);
        const cur = Number(await env.WATCH_KV.get(key)) || 0;
        await env.WATCH_KV.put(key, String(cur + 1), { expirationTtl: 86400 * 400 });
      } catch (e) {}
    })());

    const isJan = /^\d{13}$/.test(q);
    let hits;
    let relatedHits = [];
    let matchedSearch = false;
    if (isJan) {
      const data = await yahooSearch(env, { jan_code: q, results: "50", condition: "new", sort: "+price" });
      hits = (data.hits || []).filter(h => h.janCode === q);
    } else {
      const data = await yahooSearch(env, { query: q, results: "100", condition: "new" });
      const allHits = data.hits || [];
      // AND検索対応: 「WF 1000 XM6」のような空白区切りはYahoo側で本体が埋もれるため、
      // 英数字トークンを結合した形（WF1000XM6）でも検索して統合する。一致判定は全トークン必須（AND）のまま。
      const toks = tokensOf(q);
      if (toks.some(t => /\d/.test(t)) && (toks.length >= 2 || !matchHits(allHits, q).length)) {
        // 結合形（WF1000XM6）と、型番のハイフン入り形（WF-1000XM6）でも検索して統合する。
        // 検索語自体は書き換えず、一致判定は全トークン必須（AND）のまま。
        const variants = new Set();
        if (toks.length >= 2) variants.add(toks.join(""));
        variants.add(toks.map(t => t.replace(/^([a-z]+)(\d)/i, "$1-$2")).join(" "));
        variants.delete(q.toLowerCase());
        for (const v of variants) {
          if (matchHits(allHits, q).length) break; // 一致が取れたら追加検索しない（API混雑対策）
          try {
            const dj = await yahooSearch(env, { query: v, results: "100", condition: "new" });
            const seenJ = new Set(allHits.map(h => h.url));
            for (const h of (dj.hits || [])) if (!seenJ.has(h.url)) { seenJ.add(h.url); allHits.push(h); }
          } catch (e) { /* 変形検索が取れなくても通常検索は返す */ }
        }
      }
      // 本体が高額な商品は関連度順100件にアクセサリばかり入るため、価格の高い順でも取得して混ぜる
      try {
        const dataHigh = await yahooSearch(env, { query: q, results: "50", condition: "new", sort: "-price" });
        const seenUrls = new Set(allHits.map(h => h.url));
        for (const h of (dataHigh.hits || [])) if (!seenUrls.has(h.url)) { seenUrls.add(h.url); allHits.push(h); }
      } catch (e) { /* 高価格側が取れなくても検索本体は返す */ }
      const matched = matchHits(allHits, q);
      matchedSearch = matched.length > 0;
      // 関連商品（広告枠）: 一致しなかった同系統商品から、JAN重複を除いて最大8件
      const matchedUrls = new Set(matched.map(h => h.url));
      const seenJan = new Set();
      relatedHits = allHits.filter(h => !matchedUrls.has(h.url) && h.price > 0 && !(h.name || "").includes("互換")
        && !EXCLUDE.some(x => (h.name || "").includes(x)))
        .filter(h => { const k = h.janCode || h.name; if (seenJan.has(k)) return false; seenJan.add(k); return true; })
        .slice(0, 8);
      if (relatedHits.length < 8) {
        // 型番トークンを除いた広い検索語で同系統商品を補う
        const broad = q.split(/\s+/).map(t => t.replace(/[0-9].*$/, "")).filter(t => t.length >= 2).join(" ") || q;
        if (broad && broad !== q) {
          try {
            const data3 = await yahooSearch(env, { query: broad, results: "50", condition: "new" });
            const matchedJan = new Set(matched.map(h => h.janCode).filter(Boolean));
            for (const h of (data3.hits || [])) {
              if (relatedHits.length >= 8) break;
              if (!(h.price > 0) || matchedUrls.has(h.url)) continue;
              if (h.janCode && matchedJan.has(h.janCode)) continue;
              if ((h.name || "").includes("互換") || EXCLUDE.some(x => (h.name || "").includes(x))) continue;
              const k = h.janCode || h.name;
              if (seenJan.has(k)) continue;
              seenJan.add(k); relatedHits.push(h);
            }
          } catch (e) { /* 関連商品は取れなくても検索本体は返す */ }
        }
      }
      // 一致する商品が1件でもあれば、一致しない商品は出さない。
      hits = matched.length ? matched : allHits;
      const counts = {};
      for (const h of hits) if (h.janCode) counts[h.janCode] = (counts[h.janCode] || 0) + 1;
      const topJan = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
      const hasModelToken = tokensOf(q).some(t => /\d/.test(t));
      if (topJan && matched.length && hasModelToken) {
        try {
          const data2 = await yahooSearch(env, { jan_code: topJan, results: "50", condition: "new", sort: "+price" });
          const janHits = matchHits((data2.hits || []).filter(h => h.janCode === topJan), q);
          if (janHits.length) {
            const seen = new Set(janHits.map(h => h.url));
            hits = janHits.concat(hits.filter(h => !seen.has(h.url)));
          }
        } catch (e) { /* JAN補完が失敗しても通常結果を返す */ }
      }
    }

    let rows = hits
      .filter(h => !EXCLUDE.some(x => (h.name || "").includes(x)))
      .map(h => {
        const price = h.price || 0;
        const point = h.point?.lyLimitedBonusAmount || 0;
        const ship = h.shipping?.code;
        return { seller: h.seller?.name || "-", sellerId: (h.seller?.sellerId || "").toLowerCase() || null, price, point, ship, name: h.name || "",
          pointTimes: h.point?.lyLimitedBonusTimes || 0,
          premiumPoint: h.point?.lyLimitedPremiumBonusAmount || 0,
          premiumPrice: h.premiumPriceStatus ? h.premiumPrice : null,
          discountedPrice: h.priceLabel?.discountedPrice || null,
          effective: price - point, shippingFree: ship === 2, url: h.url, janCode: h.janCode || null, image: h.image?.medium || h.image?.small || null };
      })
      .filter(r => r.price > 0);
    rows = [...new Map(rows.map(r => [r.url, r])).values()];
    const pick = (list, key) => list.length ? list.reduce((a, b) => (b[key] < a[key] ? b : a)) : null;
    const free = rows.filter(r => r.shippingFree);
    const paid = rows.filter(r => !r.shippingFree);
    const freePoint = pick(free, "effective");
    const freeNoPoint = pick(free, "price");
    const paidPoint = pick(paid, "effective");
    const paidNoPoint = pick(paid, "price");
    const patterns = {
      freePoint,
      freeNoPoint,
      paidPoint: paidPoint && (!freePoint || paidPoint.effective < freePoint.effective) ? paidPoint : null,
      paidNoPoint: paidNoPoint && (!freeNoPoint || paidNoPoint.price < freeNoPoint.price) ? paidNoPoint : null
    };
    // 安い順100件だけだとアクセサリで埋まり本体が落ちる検索がある（例: 型番+色名）。
    // 安い側70件＋高い側30件を残し、本体価格帯が必ず含まれるようにする。
    rows = rows.sort((a, b) => a.effective - b.effective);
    if (rows.length > 100) {
      const keep = new Set([...rows.slice(0, 70), ...rows.slice(-30)].map(r => r.url));
      rows = rows.filter(r => keep.has(r.url));
    }

    const amazonUrl = env.AMAZON_TAG
      ? `https://www.amazon.co.jp/s?k=${encodeURIComponent(q)}&tag=${env.AMAZON_TAG}` : null;
    const bonusData = await loadBonusStores(env).catch(() => null);
    annotateBonus(rows, bonusData);
    const festCheck = await annotateFestItems(env, rows).catch(() => null);
    const related = relatedHits.map(h => { const price = h.price || 0; const point = h.point?.lyLimitedBonusAmount || 0;
      return { name: h.name || "", seller: h.seller?.name || "-", price, point, effective: price - point,
        shippingFree: h.shipping?.code === 2, url: h.url, image: h.image?.medium || h.image?.small || null }; });
    // 価格履歴: JANで同定できた商品だけ記録する。記録失敗で検索を落とさない。
    let priceHistory = null;
    try {
      const groups = identifyPriceGroups(q, rows, matchedSearch, jstDateKey());
      if (groups.length) {
        priceHistory = await priceHistorySummary(env, groups[0]).catch(() => null);
        const recording = recordPriceGroups(env, groups, q, true).catch(() => {});
        if (ctx && ctx.waitUntil) ctx.waitUntil(recording); else await recording;
      }
    } catch (e) { /* 履歴なしで検索結果は返す */ }
    return new Response(JSON.stringify({ rows, patterns, amazonUrl, related, priceHistory, fetchedAt: new Date().toISOString(), campaign: campaignAdvice(rows),
      bonusStore: bonusData ? { date: bonusData.date, fetchedAt: bonusData.fetchedAt, counts: bonusData.counts, sourceUrl: bonusData.sourceUrl } : null,
      festCheck }), { headers });
}

export default {
  async fetch(request, env, ctx) {
    try { return await handleRequest(request, env, ctx); }
    catch (e) {
      // 例外時もCORS付きJSONで返し、フロントが理由を表示できるようにする
      return new Response(JSON.stringify({ error: "server error", detail: String(e && e.message || e).slice(0, 200) }),
        { status: 500, headers: { "content-type": "application/json; charset=utf-8",
          "access-control-allow-origin": "https://kuro921617.github.io", "cache-control": "no-store" } });
    }
  },
  async scheduled(event, env, ctx) {
    // "0 15 * * *" = 日本時間0時: キャンペーン詳細・対象店舗確認のみ（見守り通知は送らない）
    // "0 0 * * *" = 日本時間9時: 見守り通知＋キャンペーン確認
    if (event.cron === "0 15 * * *") { ctx.waitUntil(Promise.allSettled([refreshBonusStores(env), loadFestStores(env)])); }
    else { ctx.waitUntil(Promise.allSettled([checkWatches(env), refreshBonusStores(env), loadFestStores(env), refreshPriceHistory(env)])); }
  }
};
