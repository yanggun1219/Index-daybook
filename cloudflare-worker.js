import { WorkerEntrypoint } from "cloudflare:workers";
const KIS_BASE = 'https://openapi.koreainvestment.com:9443';
const KB_BASE = 'https://developer.kbsec.com:32484';
const ALLOWED_ORIGINS = [
  'https://yanggun1219.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000'
];

const POS_WORDS = ['rally', 'surge', 'gain', 'rise', 'jump', 'beat', 'cut', 'dovish', 'cooling', 'growth', 'record', 'up', 'rebound', 'bull', 'soar', 'boost', '상승', '반등', '호조', '강세', '완화', '최고', '급등', '돌파', '기대', '순매수'];
const NEG_WORDS = ['drop', 'fall', 'plunge', 'slump', 'crash', 'fear', 'inflation', 'hawkish', 'tariff', 'war', 'risk', 'down', 'selloff', 'bear', 'sink', 'tumble', '하락', '급락', '우려', '약세', '관세', '충격', '폭락', '위기', '경계', '순매도', '긴축'];

function isKrCode(s) {
  return /^(?=[0-9A-Z]{6}$)(?=.*\d)[0-9A-Z]{6}$/i.test(String(s || '').trim());
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : 'https://yanggun1219.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Holdings-Pin',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function getKstNow() {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mi = String(kst.getUTCMinutes()).padStart(2, '0');
  const ss = String(kst.getUTCSeconds()).padStart(2, '0');
  return { nowMs: now.getTime(), date: `${yyyy}-${mm}-${dd}`, stamp: `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} KST`, year: yyyy, month: Number(mm), day: Number(dd) };
}

function formatAgeKo(pubMs, nowMs) {
  if (!Number.isFinite(pubMs) || pubMs <= 0) return '';
  const diffMin = Math.max(0, Math.floor((nowMs - pubMs) / 60000));
  if (diffMin < 2) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return `${Math.floor(diffHr / 24)}일 전`;
}

let memKisToken = null;
let memKisTokenExpMs = 0;
let tokenFetchInFlight = null;

async function getKisToken(env) {
  const now = Date.now();
  // 1순위: 워커 인메모리 캐시 (동일 인스턴스 KV 읽기 절약)
  if (memKisToken && now < memKisTokenExpMs) {
    return memKisToken;
  }

  // 2순위: Cloudflare KV 영구 저장소 (전 세계 엣지 공유 + 재배포해도 20시간 유지)
  if (env.KIS_TOKEN_KV) {
    try {
      const kvVal = await env.KIS_TOKEN_KV.get('kis_access_token', 'json');
      if (kvVal && kvVal.access_token && (!kvVal.expMs || now < kvVal.expMs)) {
        memKisToken = kvVal.access_token;
        memKisTokenExpMs = kvVal.expMs || (now + 18 * 3600 * 1000);
        return memKisToken;
      }
    } catch (_) {}
  }

  // 3순위: 기존 Edge 임시 캐시 폴백 (KV 미연결 상태 대비)
  const cache = caches.default;
  const cacheKey = new Request('https://kis-token-cache.internal/v1/token');
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const data = await cached.json();
      if (data && data.access_token) {
        memKisToken = data.access_token;
        memKisTokenExpMs = now + 6 * 3600 * 1000;
        return data.access_token;
      }
    } catch (_) {}
  }

  // 동시 요청 중복 발급 방지 락
  if (tokenFetchInFlight) return tokenFetchInFlight;

  tokenFetchInFlight = (async () => {
    try {
      const res = await fetch(`${KIS_BASE}/oauth2/tokenP`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({
          grant_type: 'client_credentials',
          appkey: env.KIS_APP_KEY,
          appsecret: env.KIS_APP_SECRET
        })
      });
      if (!res.ok) throw new Error(`KIS token HTTP ${res.status}`);
      const data = await res.json();
      if (!data.access_token) throw new Error('KIS access_token missing');

      const ttlSec = 72000; // 20시간 (KIS 24시간 만료 전 안전 갱신)
      const expMs = Date.now() + ttlSec * 1000;
      memKisToken = data.access_token;
      memKisTokenExpMs = expMs;

      if (env.KIS_TOKEN_KV) {
        try {
          await env.KIS_TOKEN_KV.put(
            'kis_access_token',
            JSON.stringify({ access_token: data.access_token, expMs }),
            { expirationTtl: ttlSec }
          );
        } catch (_) {}
      }

      await cache.put(
        cacheKey,
        new Response(JSON.stringify({ access_token: data.access_token }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttlSec}` }
        })
      );
      return data.access_token;
    } finally {
      tokenFetchInFlight = null;
    }
  })();

  return tokenFetchInFlight;
}

function buildFuturesCandidates(env, kst) {
  const cands = [];
  if (env.KIS_FUTURES_CODE) cands.push(String(env.KIS_FUTURES_CODE).trim());
  const qMonths = [3, 6, 9, 12];
  const nextQs = [];
  for (const qm of qMonths) {
    if (qm > kst.month || (qm === kst.month && kst.day <= 14)) nextQs.push([kst.year, qm]);
  }
  nextQs.push([kst.year + 1, 3]);
  const monthHex = { 3: '3', 6: '6', 9: '9', 12: 'C' };
  const yearOld = { 2025: 'W', 2026: 'X', 2027: 'Y', 2028: 'Z' };
  for (const [qy, qm] of nextQs.slice(0, 2)) {
    const y1 = String(qy).slice(-1);
    const mm = String(qm).padStart(2, '0');
    cands.push(`A01${y1}${monthHex[qm]}`, `A01${y1}${mm}`);
    if (yearOld[qy]) cands.push(`101${yearOld[qy]}${mm}`);
  }
  return [...new Set(cands)];
}

async function fetchKisIndex(token, env, code) {
  const url = `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-index-price?FID_COND_MRKT_DIV_CODE=U&FID_INPUT_ISCD=${code}`;
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      authorization: `Bearer ${token}`,
      appkey: env.KIS_APP_KEY,
      appsecret: env.KIS_APP_SECRET,
      tr_id: 'FHPUP02100000',
      custtype: 'P'
    }
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (json.rt_cd !== '0' || !json.output) return null;
  const price = Number(json.output.bstp_nmix_prpr);
  const pct = Number(json.output.bstp_nmix_prdy_ctrt);
  const open = Number(json.output.bstp_nmix_oprc);
  const high = Number(json.output.bstp_nmix_hgpr);
  const low = Number(json.output.bstp_nmix_lwpr);
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    close: Number(price.toFixed(2)),
    pct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
    open: Number.isFinite(open) && open > 0 ? Number(open.toFixed(2)) : null,
    high: Number.isFinite(high) && high > 0 ? Number(high.toFixed(2)) : null,
    low: Number.isFinite(low) && low > 0 ? Number(low.toFixed(2)) : null
  };
}

async function fetchKisFutures(token, env, kst) {
  const cands = buildFuturesCandidates(env, kst);
  for (const code of cands) {
    const url = `${KIS_BASE}/uapi/domestic-futureoption/v1/quotations/inquire-price?FID_COND_MRKT_DIV_CODE=F&FID_INPUT_ISCD=${code}`;
    try {
      const res = await fetch(url, {
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          authorization: `Bearer ${token}`,
          appkey: env.KIS_APP_KEY,
          appsecret: env.KIS_APP_SECRET,
          tr_id: 'FHMIF10000000',
          custtype: 'P'
        }
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (json.rt_cd !== '0' || !json.output1) continue;
      const out1 = json.output1;
      const price = Number(out1.futs_prpr || out1.stck_prpr);
      if (!Number.isFinite(price) || price <= 0) continue;
      const pct = Number(out1.futs_prdy_ctrt || 0);
      const basisRaw = out1.mrkt_basis ?? out1.basis ?? (json.output3 && json.output3.mrkt_basis);
      const basis = basisRaw !== undefined && basisRaw !== '' && Number.isFinite(Number(basisRaw))
        ? Number(Number(basisRaw).toFixed(2))
        : null;
      return {
        K200: Number(price.toFixed(2)),
        K200_pct: Number(pct.toFixed(2)),
        K200_basis: basis,
        K200_code: code,
        K200_name: (out1.hts_kor_isnm || `코스피200 선물 (${code})`).trim()
      };
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function fetchYahooQuoteWithSeries(symbol) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const json = await res.json();
    const r0 = json?.chart?.result?.[0];
    const meta = r0?.meta;
    if (!meta || !Number.isFinite(meta.regularMarketPrice)) return null;
    const price = Number(meta.regularMarketPrice);
    const prev = Number(meta.chartPreviousClose || meta.previousClose || price);
    const ts = r0?.timestamp || [];
    const q0 = r0?.indicators?.quote?.[0] || {};
    const opens = q0.open || [];
    const highs = q0.high || [];
    const lows = q0.low || [];
    const closes = q0.close || [];
    const series = [];
    const ohlc = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (!Number.isFinite(c)) continue;
      const d = new Date(ts[i] * 1000).toISOString().slice(5, 10);
      const o = Number.isFinite(opens[i]) ? Number(opens[i].toFixed(2)) : Number(c.toFixed(2));
      const h = Number.isFinite(highs[i]) ? Number(highs[i].toFixed(2)) : Math.max(o, Number(c.toFixed(2)));
      const l = Number.isFinite(lows[i]) ? Number(lows[i].toFixed(2)) : Math.min(o, Number(c.toFixed(2)));
      const cv = Number(c.toFixed(2));
      series.push([d, cv]);
      ohlc.push([d, o, h, l, cv]);
    }
    const lastPrev = series.length >= 2 ? series[series.length - 2][1] : prev;
    const pct = lastPrev > 0 ? ((price / lastPrev) - 1) * 100 : 0;
    const latestOpen = ohlc.length ? ohlc[ohlc.length - 1][1] : Number(price.toFixed(2));
    return {
      price: Number(price.toFixed(2)),
      open: latestOpen,
      pct: Number(pct.toFixed(2)),
      series: series.slice(-20),
      ohlc: ohlc.slice(-20)
    };
  } catch (_) {
    return null;
  }
}


async function fetchYahooUsExtendedQuote(symbol) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1m&includePrePost=true`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const json = await res.json();
    const r0 = json?.chart?.result?.[0];
    const meta = r0?.meta || {};
    const regPrice = Number(meta.regularMarketPrice);
    const prevClose = Number(meta.chartPreviousClose || meta.previousClose || regPrice);
    const closes = r0?.indicators?.quote?.[0]?.close || [];
    let lastPrice = NaN;
    for (let i = closes.length - 1; i >= 0; i--) {
      if (Number.isFinite(closes[i]) && closes[i] > 0) {
        lastPrice = Number(closes[i]);
        break;
      }
    }
    if (!Number.isFinite(lastPrice) || lastPrice <= 0) return null;
    // 정규장 종가와 다르면 프리마켓/애프터마켓 실시간 체결가로 간주
    const isExtended = Number.isFinite(regPrice) && regPrice > 0 && Math.abs(lastPrice - regPrice) / regPrice >= 0.0005;
    const baseRef = isExtended ? regPrice : prevClose;
    const pct = baseRef > 0 ? Number((((lastPrice / baseRef) - 1) * 100).toFixed(2)) : 0;
    const utcH = new Date().getUTCHours();
    // 대략적인 미국 장외 세션 라벨 (프리마켓: UTC 08~14 / 애프터마켓: UTC 20~01)
    const extLabel = isExtended ? ((utcH >= 8 && utcH < 15) ? '미국 프리장' : '미국 애프터장') : '';
    return {
      price: Number(lastPrice.toFixed(2)),
      pct,
      regPrice: Number.isFinite(regPrice) ? Number(regPrice.toFixed(2)) : null,
      isExtended,
      extLabel
    };
  } catch (_) {
    return null;
  }
}

async function fetchYahooIntradayPcts(symbol, limit = 10) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2d&interval=30m`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const json = await res.json();
    const r0 = json?.chart?.result?.[0];
    const meta = r0?.meta || {};
    const prev = Number(meta.chartPreviousClose || meta.previousClose);
    const closes = r0?.indicators?.quote?.[0]?.close || [];
    if (!Number.isFinite(prev) || prev <= 0) return [];
    const out = [];
    for (let i = 0; i < closes.length; i++) {
      const c = closes[i];
      if (!Number.isFinite(c) || c <= 0) continue;
      out.push(Number((((c / prev) - 1) * 100).toFixed(2)));
    }
    return out.slice(-limit);
  } catch (_) {
    return [];
  }
}

function isCmeWeekendKst(nowMs) {
  const kst = new Date(nowMs + 9 * 3600 * 1000);
  const dow = kst.getUTCDay(); // 0=일, 1=월, 6=토
  const hh = kst.getUTCHours();
  // CME Globex 휴장: 토 06:00 KST ~ 월 08:00 KST
  return (dow === 6 && hh >= 6) || dow === 0 || (dow === 1 && hh < 8);
}

async function fetchHyperliquidXyzMap() {
  const cache = caches.default;
  const cKey = new Request('https://kis-hl-xyz-cache.internal/v1111/xyz');
  const hit = await cache.match(cKey);
  if (hit) {
    try { return await hit.json(); } catch (_) {}
  }
  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: 'xyz' })
    });
    if (!res.ok) return {};
    const data = await res.json();
    const uni = data?.[0]?.universe || [];
    const ctxs = data?.[1] || [];
    const map = {};
    for (let k = 0; k < Math.min(uni.length, ctxs.length); k++) {
      const rawName = String(uni[k]?.name || '').trim();
      const ctx = ctxs[k] || {};
      const mark = Number(ctx.markPx ?? ctx.midPx ?? ctx.oraclePx);
      const prev = Number(ctx.prevDayPx);
      const fund = Number(ctx.funding);
      if (!rawName || !Number.isFinite(mark) || mark <= 0) continue;
      const pct = Number.isFinite(prev) && prev > 0 ? Number((((mark / prev) - 1) * 100).toFixed(2)) : 0;
      const funding = Number.isFinite(fund) ? Number((fund * 100).toFixed(4)) : null;
      const shortKey = rawName.includes(':') ? rawName.split(':').pop().toUpperCase() : rawName.toUpperCase();
      const entry = { symbol: rawName, price: Number(mark.toFixed(2)), pct, funding, venue: 'Hyperliquid' };
      map[shortKey] = entry;
      map[rawName.toUpperCase()] = entry;
    }
    await cache.put(cKey, new Response(JSON.stringify(map), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=30' } }));
    return map;
  } catch (_) {
    return {};
  }
}

async function fetchOkxPerpQuote(instId) {
  try {
    const [tRes, fRes] = await Promise.all([
      fetch(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch(`https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(instId)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    ]);
    if (!tRes.ok) return null;
    const tj = await tRes.json();
    const row = tj?.data?.[0];
    const price = Number(row?.last);
    const open24 = Number(row?.open24h);
    if (!Number.isFinite(price) || price <= 0) return null;
    const pct = Number.isFinite(open24) && open24 > 0 ? Number((((price / open24) - 1) * 100).toFixed(2)) : 0;
    let funding = null;
    if (fRes.ok) {
      const fj = await fRes.json();
      const r = Number(fj?.data?.[0]?.fundingRate);
      if (Number.isFinite(r)) funding = Number((r * 100).toFixed(4));
    }
    return { symbol: instId.replace('-USDT-SWAP', 'USDT'), price: Number(price.toFixed(2)), pct, funding, venue: 'OKX' };
  } catch (_) {
    return null;
  }
}

async function fetchTradFiPerpQuote(candidates) {
  // 1순위: Hyperliquid HIP-3 xyz (지역 차단 없음 — CL, GOLD, SKHX, NVDA, TSLA 등)
  const hlMap = await fetchHyperliquidXyzMap();
  for (const item of candidates) {
    const hlSym = (item.hl || '').toUpperCase();
    if (hlSym && hlMap[hlSym]) {
      const hit = hlMap[hlSym];
      return {
        symbol: `${hit.symbol} (HL)`,
        price: hit.price,
        pct: hit.pct,
        funding: hit.funding,
        isSectorProxy: Boolean(item.isSectorProxy),
        proxyLabel: item.proxyLabel || `${hit.symbol} (Hyperliquid)`
      };
    }
  }
  // 2순위: OKX TradFi 무기한 선물 (XAU-USDT-SWAP, NVDA-USDT-SWAP, TSLA-USDT-SWAP 등)
  for (const item of candidates) {
    if (!item.okx) continue;
    const okxHit = await fetchOkxPerpQuote(item.okx);
    if (okxHit) {
      return {
        symbol: `${okxHit.symbol} (OKX)`,
        price: okxHit.price,
        pct: okxHit.pct,
        funding: okxHit.funding,
        isSectorProxy: Boolean(item.isSectorProxy),
        proxyLabel: item.proxyLabel || `${okxHit.symbol} (OKX)`
      };
    }
  }
  // 3순위: Binance Futures (비차단 엣지 폴백)
  for (const item of candidates) {
    if (!item.bin) continue;
    try {
      const [tRes, fRes] = await Promise.all([
        fetch(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(item.bin)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }),
        fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(item.bin)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } })
      ]);
      if (!tRes.ok) continue;
      const t = await tRes.json();
      const price = Number(t.lastPrice);
      const pct = Number(t.priceChangePercent);
      if (!Number.isFinite(price) || price <= 0) continue;
      let funding = null;
      if (fRes.ok) {
        const f = await fRes.json();
        const r = Number(f.lastFundingRate);
        if (Number.isFinite(r)) funding = Number((r * 100).toFixed(4));
      }
      return {
        symbol: item.bin,
        price: Number(price.toFixed(2)),
        pct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
        funding,
        isSectorProxy: Boolean(item.isSectorProxy),
        proxyLabel: item.proxyLabel || item.bin
      };
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function fetchHyperliquidKlines(coin, tf, limit) {
  const interval = tf === '15m' ? '15m' : tf === '1h' ? '1h' : '1d';
  const stepMs = tf === '15m' ? 15 * 60 * 1000 : tf === '1h' ? 3600 * 1000 : 86400 * 1000;
  const endTime = Date.now();
  const startTime = endTime - stepMs * (limit + 6);
  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval, startTime, endTime } })
    });
    if (!res.ok) return [];
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length < 5) return [];
    return rows.slice(-limit).map(r => {
      const kst = new Date(Number(r.t) + 9 * 3600 * 1000);
      const lbl = tf === '1d'
        ? kst.toISOString().slice(5, 10)
        : `${kst.toISOString().slice(5, 10)} ${kst.toISOString().slice(11, 16)}`;
      return [lbl, Number(Number(r.c).toFixed(2)), Number(Number(r.h).toFixed(2)), Number(Number(r.l).toFixed(2))];
    });
  } catch (_) {
    return [];
  }
}

function getStockPerpCandidates(symbol, sectorKey) {
  const map = {
    '000660.KS': [
      { hl: 'SKHX', bin: 'SKHYNIXUSDT' },
      { bin: 'SKHYUSDT' },
      { hl: 'NVDA', okx: 'NVDA-USDT-SWAP', bin: 'SOXXUSDT', isSectorProxy: true, proxyLabel: '반도체 무기한 대리(NVDA/SOXX)' }
    ],
    '005930.KS': [
      { hl: 'SSNLF', bin: 'SAMSUNGUSDT' },
      { hl: 'NVDA', okx: 'NVDA-USDT-SWAP', bin: 'SOXXUSDT', isSectorProxy: true, proxyLabel: '반도체 무기한 대리(NVDA/SOXX)' }
    ],
    'NVDA': [{ hl: 'NVDA', okx: 'NVDA-USDT-SWAP', bin: 'NVDAUSDT' }],
    'TSLA': [{ hl: 'TSLA', okx: 'TSLA-USDT-SWAP', bin: 'TSLAUSDT' }],
    'META': [{ hl: 'META', okx: 'META-USDT-SWAP', bin: 'METAUSDT' }],
    'GOOGL': [{ hl: 'GOOGL', okx: 'GOOGL-USDT-SWAP', bin: 'GOOGLUSDT' }],
    'AAPL': [{ hl: 'AAPL', okx: 'AAPL-USDT-SWAP', bin: 'AAPLUSDT' }],
    'MSFT': [{ hl: 'MSFT', okx: 'MSFT-USDT-SWAP', bin: 'MSFTUSDT' }],
    'AMZN': [{ hl: 'AMZN', okx: 'AMZN-USDT-SWAP', bin: 'AMZNUSDT' }],
    'MU': [{ hl: 'MU', okx: 'MU-USDT-SWAP', bin: 'MUUSDT' }],
    'PLTR': [{ hl: 'PLTR', okx: 'PLTR-USDT-SWAP', bin: 'PLTRUSDT' }]
  };
  if (map[symbol]) return map[symbol];
  if (sectorKey === 'semi' || sectorKey === 'us_semi') {
    return [{ hl: 'NVDA', okx: 'NVDA-USDT-SWAP', bin: 'SOXXUSDT', isSectorProxy: true, proxyLabel: '반도체 무기한 대리(NVDA)' }];
  }
  if (sectorKey === 'battery' || sectorKey === 'us_ev') {
    return [{ hl: 'TSLA', okx: 'TSLA-USDT-SWAP', bin: 'TSLAUSDT', isSectorProxy: true, proxyLabel: '테슬라 무기한 대리(TSLA)' }];
  }
  return [];
}

async function fetchBtcPerp() {
  const ySeries = await fetchYahooQuoteWithSeries('BTC-USD');
  const series = ySeries ? ySeries.series : [];

  try {
    const [tRes, fRes] = await Promise.all([
      fetch('https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=BTCUSDT', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', { headers: { 'User-Agent': 'Mozilla/5.0' } })
    ]);
    if (tRes.ok) {
      const t = await tRes.json();
      const price = Number(t.lastPrice);
      const pct = Number(t.priceChangePercent);
      let funding = null;
      if (fRes.ok) {
        const f = await fRes.json();
        const r = Number(f.lastFundingRate);
        if (Number.isFinite(r)) funding = Number((r * 100).toFixed(4));
      }
      if (Number.isFinite(price) && price > 0) {
        return { BTC: Math.round(price), BTC_pct: Number(pct.toFixed(2)), BTC_funding: funding, BTC_src: 'Binance', series };
      }
    }
  } catch (_) {}

  try {
    const [tRes, fRes] = await Promise.all([
      fetch('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT-SWAP', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP', { headers: { 'User-Agent': 'Mozilla/5.0' } })
    ]);
    if (tRes.ok) {
      const tj = await tRes.json();
      const row = tj?.data?.[0];
      const price = Number(row?.last);
      const open24 = Number(row?.open24h);
      const pct = open24 > 0 ? ((price / open24) - 1) * 100 : 0;
      let funding = null;
      if (fRes.ok) {
        const fj = await fRes.json();
        const r = Number(fj?.data?.[0]?.fundingRate);
        if (Number.isFinite(r)) funding = Number((r * 100).toFixed(4));
      }
      if (Number.isFinite(price) && price > 0) {
        return { BTC: Math.round(price), BTC_pct: Number(pct.toFixed(2)), BTC_funding: funding, BTC_src: 'OKX', series };
      }
    }
  } catch (_) {}

  if (ySeries) return { BTC: Math.round(ySeries.price), BTC_pct: ySeries.pct, BTC_funding: null, BTC_src: 'Yahoo', series };
  return null;
}

function cleanXmlText(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#0*(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&middot;/g, '·')
    .replace(/&hellip;/g, '…')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchRssPool(source, url, isGoogleNews = false) {
  const out = [];
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return out;
    const xml = await res.text();
    const blocks = (xml.match(/<item\b[\s\S]*?<\/item>/gi) || []).slice(0, 12);
    for (const blk of blocks) {
      const tm = blk.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      const lm = blk.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
      const dm = blk.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
      const pm = blk.match(/<(?:pubDate|dc:date|updated)\b[^>]*>([\s\S]*?)<\/(?:pubDate|dc:date|updated)>/i);
      const sm = isGoogleNews ? blk.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i) : null;

      let title = cleanXmlText(tm ? tm[1] : '');
      const link = cleanXmlText(lm ? lm[1] : '');
      let pubSource = sm ? cleanXmlText(sm[1]) : source;
      if (isGoogleNews && pubSource && title.endsWith(` - ${pubSource}`)) {
        title = title.slice(0, -(` - ${pubSource}`).length).trim();
      }
      let summary = isGoogleNews ? '' : cleanXmlText(dm ? dm[1] : '');
      if (summary.length > 96) summary = summary.slice(0, 95) + '…';
      let rawDate = pm ? cleanXmlText(pm[1]) : '';
      if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(rawDate)) rawDate = rawDate.replace(' ', 'T') + '+09:00';
      const pubMs = rawDate ? Date.parse(rawDate) : 0;
      if (!title) continue;
      out.push({ title, summary, url: link, source: pubSource || source, pubMs: Number.isFinite(pubMs) ? pubMs : 0 });
    }
  } catch (_) {}
  return out;
}

async function scoreNewsWithAi(items, env) {
  if (!env || !env.GEMINI_API_KEY || !Array.isArray(items) || !items.length) return null;
  const now = Date.now();
  const fp = items.slice(0, 5).map(x => String(x.title || '').slice(0, 18)).join('|');
  const kvKey = 'ai_news_sentiment_v1';

  // 1) KV 스마트 캐시: 기본 20분 유지, 단 상위 헤드라인이 바뀌면 최소 5분 경과 후 즉시 재채점
  if (env.KIS_TOKEN_KV) {
    try {
      const raw = await env.KIS_TOKEN_KV.get(kvKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && Number.isFinite(c.score) && Number.isFinite(c.ts)) {
          const ageMs = now - c.ts;
          if (ageMs < 20 * 60 * 1000 && (c.fp === fp || ageMs < 5 * 60 * 1000)) {
            return { score: c.score, reason: c.reason || '', model: c.model || '', cached: true };
          }
        }
      }
    } catch (_) {}
  }

  const lines = items.slice(0, 12).map((it, i) => {
    const sum = it.summary ? ` — ${String(it.summary).slice(0, 90)}` : '';
    return `${i + 1}. ${it.title}${sum}`;
  }).join('\n');

  const prompt = [
    '당신은 한국(코스피·코스닥)과 미국(나스닥) 증시 뉴스 심리 채점기입니다.',
    '아래 최신 증시 속보를 종합해 단기 지수 방향성에 미치는 영향력을 -100(극단적 악재/패닉) ~ 0(중립/혼재) ~ +100(강한 호재/랠리) 정수로 채점하세요.',
    '채점 규칙:',
    '1) 한국 증시(특히 삼성전자·SK하이닉스 등 반도체·수출주)와 미국 빅테크·매크로에 직결되는 대형 이슈(트럼프/미 의회 대중 반도체 수출 규제·관세, 연준 금리, 환율, AI/반도체 실적, 외국인 수급)에 가장 높은 가중치를 두세요.',
    '2) 지수 영향이 미미한 소형 개별주·홍보성·단순 시황 중계 기사는 비중을 낮추세요.',
    '3) 반전 문맥을 정확히 구분하세요. 예: "관세 우려 완화"는 플러스(+), "반등 기대 무산"은 마이너스(-).',
    '4) 반드시 아래 JSON 형식으로만 답하세요: {"score": 정수, "reason": "핵심 근거 1줄(38자 이내 한국어)"}',
    '',
    '[최신 증시 속보]',
    lines
  ].join('\n');

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 160,
            responseMimeType: 'application/json'
          }
        }),
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) {
        if (res.status === 429 || res.status === 404 || res.status >= 500) continue;
        break;
      }
      const json = await res.json().catch(() => ({}));
      const rawTxt = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      const cleaned = rawTxt.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      const rawScore = Number(parsed && parsed.score);
      if (!Number.isFinite(rawScore)) continue;
      const score = Math.max(-100, Math.min(100, Math.round(rawScore)));
      const reason = String((parsed && parsed.reason) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (env.KIS_TOKEN_KV) {
        try {
          await env.KIS_TOKEN_KV.put(kvKey, JSON.stringify({ ts: now, fp, score, reason, model }), { expirationTtl: 3600 });
        } catch (_) {}
      }
      return { score, reason, model, cached: false };
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function scoreStockNewsRiskWithAi(symbol, stockName, items, env) {
  if (!env || !env.GEMINI_API_KEY || !Array.isArray(items) || !items.length) return null;
  const now = Date.now();
  const fp = items.slice(0, 4).map(x => String(x.title || '').slice(0, 18)).join('|');
  const safeSym = String(symbol || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 24);
  const kvKey = `ai_stock_risk_v1_${safeSym}`;

  if (env.KIS_TOKEN_KV && safeSym) {
    try {
      const raw = await env.KIS_TOKEN_KV.get(kvKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && Number.isFinite(c.score) && Number.isFinite(c.ts)) {
          const ageMs = now - c.ts;
          if (ageMs < 30 * 60 * 1000 && (c.fp === fp || ageMs < 8 * 60 * 1000)) {
            return { score: c.score, riskLevel: c.riskLevel || 'none', reason: c.reason || '', model: c.model || '', cached: true };
          }
        }
      }
    } catch (_) {}
  }

  const lines = items.slice(0, 5).map((it, i) => `${i + 1}. ${it.title}`).join('\n');
  const prompt = [
    `당신은 개별 종목(${stockName}, ${symbol})의 최신 뉴스 리스크 심사기입니다.`,
    '아래 기사들 중 주가에 치명적인 개별 악재(유상증자, 전환사채/BW, 실적 어닝쇼크, 임상 실패/중단, 거래정지/관리종목, 횡령/배임, 대규모 블록딜/오너 매도, 수주 취소, 대형 리콜/화재)나 강한 개별 호재(대형 수주, 실적 서프라이즈, FDA 승인)가 있는지 판정하세요.',
    '규칙:',
    '1) 단순 시황 중계·일반 테마 언급·이미 지나간 가벼운 기사는 score를 -15~+15, riskLevel은 "none"으로 두세요.',
    '2) 치명적 개별 악재가 확실할 때만 riskLevel을 "high"(score -60~-100), 경계할 악재면 "medium"(score -30~-59)로 지정하세요.',
    '3) 반드시 아래 JSON으로만 답하세요: {"score": 정수(-100~100), "riskLevel": "high"|"medium"|"none", "reason": "1줄 요약(36자 이내 한국어)"}',
    '',
    '[종목 최신 기사]',
    lines
  ].join('\n');

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 140,
            responseMimeType: 'application/json'
          }
        }),
        signal: AbortSignal.timeout(4200)
      });
      if (!res.ok) {
        if (res.status === 429 || res.status === 404 || res.status >= 500) continue;
        break;
      }
      const json = await res.json().catch(() => ({}));
      const rawTxt = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      const cleaned = rawTxt.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      const rawScore = Number(parsed && parsed.score);
      if (!Number.isFinite(rawScore)) continue;
      const score = Math.max(-100, Math.min(100, Math.round(rawScore)));
      const rlRaw = String((parsed && parsed.riskLevel) || 'none').toLowerCase();
      const riskLevel = (rlRaw === 'high' || rlRaw === 'medium') ? rlRaw : (score <= -60 ? 'high' : score <= -30 ? 'medium' : 'none');
      const reason = String((parsed && parsed.reason) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (env.KIS_TOKEN_KV && safeSym) {
        try {
          await env.KIS_TOKEN_KV.put(kvKey, JSON.stringify({ ts: now, fp, score, riskLevel, reason, model }), { expirationTtl: 3600 });
        } catch (_) {}
      }
      return { score, riskLevel, reason, model, cached: false };
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function fetchKrBadDisclosure(krCode) {
  const codeUp = String(krCode || '').trim().toUpperCase();
  if (!isKrCode(codeUp)) return { hasBad: false };
  krCode = codeUp;
  const badRe = /(유상증자결정|주주배정|제3자배정유상증자|전환사채권발행결정|신주인수권부사채권발행결정|교환사채권발행결정|감자결정|단일판매.*공급계약해지|공급계약\s*해지|매매거래정지|관리종목지정|상장폐지|횡령|배임|회생절차개시|파산신청|영업정지|임상.*중단|임상.*실패|불성실공시법인)/i;
  const fpRe = /(\(종속회사|\(자회사|종속회사의|발행가액확정|발행가액\s*확정|청약결과|납입완료|매매거래정지해제|거래정지\s*해제|관리종목지정해제|지정예고해제|불성실공시법인미지정|발행결정철회|유상증자결정철회|전환사채.*철회)/i;
  try {
    const res = await fetch(`https://m.stock.naver.com/api/stock/${encodeURIComponent(krCode)}/disclosure?page=1&pageSize=8`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://m.stock.naver.com/' },
      signal: AbortSignal.timeout(2800)
    });
    if (!res.ok) return { hasBad: false };
    const arr = await res.json();
    if (!Array.isArray(arr)) return { hasBad: false };
    const cutoffMs = Date.now() - 4 * 24 * 3600 * 1000;
    for (const it of arr) {
      const title = String((it && it.title) || '').trim();
      if (!title || fpRe.test(title) || !badRe.test(title)) continue;
      const dtStr = String((it && it.datetime) || '').trim();
      if (dtStr.length >= 10) {
        const ms = Date.parse(dtStr.length >= 16 ? `${dtStr.slice(0, 16)}:00+09:00` : `${dtStr.slice(0, 10)}T09:00:00+09:00`);
        if (Number.isFinite(ms) && ms < cutoffMs) continue;
      }
      return {
        hasBad: true,
        title,
        datetime: dtStr.slice(0, 16).replace('T', ' '),
        author: String((it && it.author) || 'KRX/DART')
      };
    }
  } catch (_) {}
  return { hasBad: false };
}

function matchSentimentWord(text, w) {
  if (/^[a-z]+$/.test(w)) {
    return new RegExp(`\\b${w}\\b`, 'i').test(text);
  }
  return text.includes(w);
}

async function fetchLiveNews(kst, env) {
  const [sed, nws, fnn, yna, hk, mk, ed, cho, her, mt, prm, gnKr, gnUs] = await Promise.all([
    fetchRssPool('서울경제', 'https://www.sedaily.com/rss/newsall'),
    fetchRssPool('뉴시스', 'https://www.newsis.com/RSS/economy.xml'),
    fetchRssPool('파이낸셜뉴스', 'https://www.fnnews.com/rss/r20/fn_realnews_stock.xml'),
    fetchRssPool('연합뉴스', 'https://www.yna.co.kr/rss/economy.xml'),
    fetchRssPool('한국경제', 'https://www.hankyung.com/feed/finance'),
    fetchRssPool('매일경제', 'https://www.mk.co.kr/rss/50200011/'),
    fetchRssPool('이데일리', 'https://rss.edaily.co.kr/economy_news.xml'),
    fetchRssPool('조선일보', 'https://www.chosun.com/arc/outboundfeeds/rss/category/economy/?outputType=xml'),
    fetchRssPool('헤럴드경제', 'https://biz.heraldcorp.com/rss/google/newsAll'),
    fetchRssPool('머니투데이', 'http://rss.mt.co.kr/mt_news.xml'),
    fetchRssPool('프라임경제', 'https://www.newsprime.co.kr/data/rss/news.xml'),
    fetchRssPool('구글뉴스', 'https://news.google.com/rss/search?q=%EC%BD%94%EC%8A%A4%ED%94%BC+OR+%EC%BD%94%EC%8A%A4%EB%8B%A5+OR+%EC%A6%9D%EC%8B%9C+when:1d&hl=ko&gl=KR&ceid=KR:ko', true),
    fetchRssPool('구글뉴스', 'https://news.google.com/rss/search?q=%EB%82%98%EC%8A%A4%EB%8B%A5+OR+%EB%AF%B8%EA%B5%AD%EC%A6%9D%EC%8B%9C+OR+%EC%97%B0%EC%A4%80+OR+%EB%89%B4%EC%9A%95%EC%A6%9D%EC%8B%9C+when:1d&hl=ko&gl=KR&ceid=KR:ko', true)
  ]);

  // 증시·거시·기업실적 전용 필터 (생활·건강·지자체·부동산 분양·연예·스포츠 등 비증시 잡뉴스 차단)
  const stockRe = /코스피|코스닥|나스닥|S&P|다우|뉴욕증시|월가|증시|주가|주식|시초가|종가|상한가|하한가|급등|급락|강세|약세|반등|조정|선물|옵션|외국인|기관|순매수|순매도|공매도|자사주|배당|유상증자|무상증자|액면분할|상장|IPO|공모주|실적|영업이익|매출|어닝|목표가|투자의견|증권|ETF|ETN|펀드|채권|국채|금리|한은|연준|FOMC|파월|CPI|PCE|환율|원달러|유가|WTI|금값|비트코인|이더리움|반도체|HBM|파운드리|2차전지|배터리|바이오|신약|방산|조선|원전|전력기기|데이터센터|관세|엔비디아|테슬라|애플|마이크로소프트|알파벳|아마존|메타|마이크론|TSMC|삼성전자|하이닉스|현대차|기아|네이버|카카오|셀트리온|한화에어로|두산에너빌|LG에너지|포스코|에코프로|알테오젠|시총|수급|변동성|서킷브레이커|사이드카|NXT|넥스트레이드|KRX|밸류업|주총|주주|M&A|인수합병|철강값|구리값|원자재/;
  const hardStockRe = /코스피|코스닥|나스닥|증시|주가|상한가|하한가|급등|급락|실적|영업이익|공모주|ETF|금리|환율|연준|FOMC|공매도|자사주|선물/;
  const noiseRe = /해녀|인공관절|무릎|수술|질병|병원|다이어트|레시피|맛집|카페|여행|관광|축제|공연|전시회|콘서트|영화|드라마|예능|아이돌|열애|결혼|이혼|부고|별세|인사\]|\[인사|\[부고|\[동정|\[포토|\[카드뉴스|프로야구|KBO|축구|손흥민|골프|배구|농구|올림픽|날씨|태풍|미세먼지|폭염|한파|로또|운세|띠별|구청|군청|시청|지자체|공공기여|도시재생|재개발|재건축|청약|전세|월세|임대주택|행복주택|분양가|입주자|어린이집|유치원|수능|입시/;
  const keepMarket = (it, dedicated) => {
    const t = it && it.title ? it.title : '';
    if (!t) return false;
    if (noiseRe.test(t) && !hardStockRe.test(t)) return false;
    if (dedicated) return true;
    return stockRe.test(t);
  };
  const all = [
    ...fnn.filter(it => keepMarket(it, true)),
    ...hk.filter(it => keepMarket(it, true)),
    ...mk.filter(it => keepMarket(it, true)),
    ...gnKr.filter(it => keepMarket(it, true)),
    ...gnUs.filter(it => keepMarket(it, true)),
    ...sed.filter(it => keepMarket(it, false)),
    ...nws.filter(it => keepMarket(it, false)),
    ...yna.filter(it => keepMarket(it, false)),
    ...ed.filter(it => keepMarket(it, false)),
    ...cho.filter(it => keepMarket(it, false)),
    ...her.filter(it => keepMarket(it, false)),
    ...mt.filter(it => keepMarket(it, false)),
    ...prm.filter(it => keepMarket(it, false))
  ].sort((a, b) => b.pubMs - a.pubMs);

  const picked = [];
  const seen = new Set();
  // 국내 언론사 통합 순수 최신 속보순 상위 15건 선별 (중복 제목 정규화 제거)
  for (const item of all) {
    const normKey = item.title.replace(/[\s"'‘’“”·….,!?\[\]()]/g, '').slice(0, 22);
    if (!normKey || seen.has(normKey)) continue;
    seen.add(normKey);
    picked.push(item);
    if (picked.length >= 15) break;
  }

  const items = picked.map(it => {
    const age = formatAgeKo(it.pubMs, kst.nowMs);
    const srcLabel = age ? `${it.source} · ${age}` : it.source;
    return {
      title: it.title,
      summary: it.summary,
      url: it.url,
      source: srcLabel,
      translated: false
    };
  });

  // 키워드 기반 기본 점수 (AI 실패 시 자동 폴백 + 비교용)
  let pos = 0;
  let neg = 0;
  for (const it of items.slice(0, 8)) {
    const text = `${it.title} ${it.summary || ''}`.toLowerCase();
    for (const w of POS_WORDS) if (matchSentimentWord(text, w)) pos++;
    for (const w of NEG_WORDS) if (matchSentimentWord(text, w)) neg++;
  }
  const total = pos + neg;
  const keywordSentiment = total ? Math.round(((pos - neg) / total) * 100) : 0;

  const ai = await scoreNewsWithAi(items, env);
  const sentiment = ai ? ai.score : keywordSentiment;
  return {
    updatedKst: kst.stamp,
    sentiment,
    sentimentSource: ai ? 'ai' : 'keyword',
    sentimentReason: ai ? ai.reason : '',
    keywordSentiment,
    items
  };
}


async function fetchDetailedChart(key, tf) {
  const tfMap = {
    '15m': { range: '5d', interval: '15m', binInt: '15m', limit: 64 },
    '1h':  { range: '1mo', interval: '60m', binInt: '1h', limit: 72 },
    '1d':  { range: '3mo', interval: '1d', binInt: '1d',  limit: 60 }
  };
  const cfg = tfMap[tf] || tfMap['15m'];

  // BTC: Binance Futures klines -> OKX candles -> Yahoo fallback
  if (key === 'BTC') {
    try {
      const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=${cfg.binInt}&limit=${cfg.limit}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length) {
          return rows.map(r => {
            const kst = new Date(Number(r[0]) + 9 * 3600 * 1000);
            const lbl = tf === '1d'
              ? kst.toISOString().slice(5, 10)
              : `${kst.toISOString().slice(5, 10)} ${kst.toISOString().slice(11, 16)}`;
            return [lbl, Math.round(Number(r[4])), Math.round(Number(r[2])), Math.round(Number(r[3]))];
          });
        }
      }
    } catch (_) {}
  }
  if ((key === 'CL' || key === 'GC') && isCmeWeekendKst(Date.now())) {
    const hlCoin = key === 'CL' ? 'xyz:CL' : 'xyz:GOLD';
    const hlPts = await fetchHyperliquidKlines(hlCoin, tf, cfg.limit);
    if (hlPts.length >= 5) return hlPts;
  }

  const symListMap = { NQ: ['NQ=F'], ES: ['ES=F'], CL: ['CL=F'], GC: ['GC=F'], BTC: ['BTC-USD'], K200: ['^KS200', '^KS11'] };
  const syms = symListMap[key] || [];
  for (const sym of syms) {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${cfg.range}&interval=${cfg.interval}`;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const json = await res.json();
      const r0 = json?.chart?.result?.[0];
      const ts = r0?.timestamp || [];
      const q = r0?.indicators?.quote?.[0] || {};
      const closes = q.close || [];
      const highs = q.high || [];
      const lows = q.low || [];
      const out = [];
      for (let i = 0; i < ts.length; i++) {
        const c = closes[i];
        if (!Number.isFinite(c)) continue;
        const kst = new Date(ts[i] * 1000 + 9 * 3600 * 1000);
        const lbl = tf === '1d'
          ? kst.toISOString().slice(5, 10)
          : `${kst.toISOString().slice(5, 10)} ${kst.toISOString().slice(11, 16)}`;
        const h = Number.isFinite(highs[i]) ? Number(highs[i].toFixed(2)) : Number(c.toFixed(2));
        const l = Number.isFinite(lows[i]) ? Number(lows[i].toFixed(2)) : Number(c.toFixed(2));
        out.push([lbl, Number(c.toFixed(2)), h, l]);
      }
      if (out.length >= 5) return out.slice(-cfg.limit);
    } catch (_) {
      continue;
    }
  }
  return [];
}


const SECTOR_PROFILES = {
  semi: {
    label: '반도체',
    peers: [
      { sym: '^SOX', label: '필라델피아 반도체' },
      { sym: 'NVDA', label: '엔비디아 (NVDA)' },
      { sym: 'MU', label: '마이크론 (MU)' },
      { sym: 'KRW=X', label: '원/달러 환율' }
    ]
  },
  battery: {
    label: '2차전지',
    peers: [
      { sym: 'TSLA', label: '테슬라 (TSLA)' },
      { sym: 'LIT', label: '리튬·배터리 ETF (LIT)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: 'KRW=X', label: '원/달러 환율' }
    ]
  },
  auto: {
    label: '자동차·수출',
    peers: [
      { sym: 'KRW=X', label: '원/달러 환율' },
      { sym: '^GSPC', label: 'S&P500 지수' },
      { sym: 'CL=F', label: 'WTI 국제유가' },
      { sym: '^IXIC', label: '나스닥 종합' }
    ]
  },
  ship: {
    label: '조선·방산',
    peers: [
      { sym: 'CL=F', label: 'WTI 국제유가' },
      { sym: 'KRW=X', label: '원/달러 환율' },
      { sym: 'XLI', label: '미 산업재 ETF (XLI)' },
      { sym: '^GSPC', label: 'S&P500 지수' }
    ]
  },
  bio: {
    label: '바이오·제약',
    peers: [
      { sym: 'XBI', label: '미 바이오 ETF (XBI)' },
      { sym: '^IXIC', label: '나스닥 종합' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  fin: {
    label: '금융·은행',
    peers: [
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: 'XLF', label: '미 금융 ETF (XLF)' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' },
      { sym: '^KS11', label: '코스피 지수' }
    ]
  },
  tech: {
    label: '인터넷·AI',
    peers: [
      { sym: 'QQQ', label: '나스닥100 (QQQ)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' },
      { sym: '^KS11', label: '코스피 지수' }
    ]
  },
  power_nuclear: {
    label: '전력·원전',
    peers: [
      { sym: 'URA', label: '글로벌 우라늄·원전 (URA)' },
      { sym: 'CEG', label: '컨스텔레이션 에너지 (CEG)' },
      { sym: 'ETN', label: '이튼 전력기기 (ETN)' },
      { sym: 'XLU', label: '미 유틸리티 ETF (XLU)' }
    ]
  },
  robotics: {
    label: '로봇·자동화',
    peers: [
      { sym: 'BOTZ', label: '글로벌 로봇·AI ETF (BOTZ)' },
      { sym: 'TSLA', label: '테슬라 휴머노이드 (TSLA)' },
      { sym: 'NVDA', label: '엔비디아 피지컬AI (NVDA)' },
      { sym: 'QQQ', label: '나스닥100 (QQQ)' }
    ]
  },
  defense_space: {
    label: '방산·우주항공',
    peers: [
      { sym: 'ITA', label: '미 방산 ETF (ITA)' },
      { sym: 'LMT', label: '록히드마틴 (LMT)' },
      { sym: 'RKLB', label: '로켓랩 우주 (RKLB)' },
      { sym: 'KRW=X', label: '원/달러 환율' }
    ]
  },
  commodity_oil: {
    label: '원유·천연가스',
    peers: [
      { sym: 'CL=F', label: 'WTI 원유 선물' },
      { sym: 'BZ=F', label: '브렌트유 선물' },
      { sym: 'NG=F', label: '천연가스 선물' },
      { sym: 'XLE', label: '미 에너지 ETF (XLE)' }
    ]
  },
  commodity_metal: {
    label: '금·은·구리·원자재',
    peers: [
      { sym: 'GC=F', label: '금 선물 (Gold)' },
      { sym: 'SI=F', label: '은 선물 (Silver)' },
      { sym: 'HG=F', label: '구리 선물 (Copper)' },
      { sym: 'DX-Y.NYB', label: '달러 인덱스 (DXY)' }
    ]
  },
  fx_currency: {
    label: '엔화·달러·통화',
    peers: [
      { sym: 'JPY=X', label: '달러/엔 환율 (USD/JPY)' },
      { sym: 'KRW=X', label: '원/달러 환율' },
      { sym: 'DX-Y.NYB', label: '달러 인덱스 (DXY)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' }
    ]
  },
  us_semi: {
    label: '미국 반도체·AI',
    peers: [
      { sym: '^SOX', label: '필라델피아 반도체' },
      { sym: 'SMH', label: '반도체 ETF (SMH)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_tech: {
    label: '미국 빅테크·SW',
    peers: [
      { sym: 'QQQ', label: '나스닥100 (QQQ)' },
      { sym: 'IGV', label: '소프트웨어 ETF (IGV)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_ev: {
    label: '미국 전기차·우주',
    peers: [
      { sym: '^IXIC', label: '나스닥 종합' },
      { sym: 'LIT', label: '리튬·배터리 ETF (LIT)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_crypto: {
    label: '미국 크립토·핀테크',
    peers: [
      { sym: 'BTC-USD', label: '비트코인 (BTC)' },
      { sym: '^IXIC', label: '나스닥 종합' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_fin: {
    label: '미국 금융·은행',
    peers: [
      { sym: 'XLF', label: '미 금융 ETF (XLF)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: 'DX-Y.NYB', label: '달러 인덱스 (DXY)' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_bio: {
    label: '미국 바이오·헬스케어',
    peers: [
      { sym: 'XBI', label: '미 바이오 ETF (XBI)' },
      { sym: 'XLV', label: '헬스케어 ETF (XLV)' },
      { sym: '^TNX', label: '미 국채 10년 금리', isLevel: true, unit: '%' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_energy: {
    label: '미국 에너지·원유',
    peers: [
      { sym: 'CL=F', label: 'WTI 국제유가' },
      { sym: 'XLE', label: '에너지 ETF (XLE)' },
      { sym: 'DX-Y.NYB', label: '달러 인덱스 (DXY)' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  us_ind: {
    label: '미국 방산·산업재',
    peers: [
      { sym: 'XLI', label: '산업재 ETF (XLI)' },
      { sym: '^GSPC', label: 'S&P500 지수' },
      { sym: 'CL=F', label: 'WTI 국제유가' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  },
  general: {
    label: '일반 대형주',
    peers: [
      { sym: '^IXIC', label: '나스닥 종합' },
      { sym: '^GSPC', label: 'S&P500 지수' },
      { sym: 'KRW=X', label: '원/달러 환율' },
      { sym: '^VIX', label: 'VIX 변동성 지수', isLevel: true, unit: 'pt' }
    ]
  }
};

const KR_STOCK_DICT = {
  'SK하이닉스': { sym: '000660.KS', code: '000660', name: 'SK하이닉스', sector: 'semi' },
  '하이닉스': { sym: '000660.KS', code: '000660', name: 'SK하이닉스', sector: 'semi' },
  '삼성전자': { sym: '005930.KS', code: '005930', name: '삼성전자', sector: 'semi' },
  'LG에너지솔루션': { sym: '373220.KS', code: '373220', name: 'LG에너지솔루션', sector: 'battery' },
  '엔솔': { sym: '373220.KS', code: '373220', name: 'LG에너지솔루션', sector: 'battery' },
  '에코프로': { sym: '086520.KQ', code: '086520', name: '에코프로', sector: 'battery' },
  '에코프로비엠': { sym: '247540.KQ', code: '247540', name: '에코프로비엠', sector: 'battery' },
  '삼성SDI': { sym: '006400.KS', code: '006400', name: '삼성SDI', sector: 'battery' },
  '포스코홀딩스': { sym: '005490.KS', code: '005490', name: 'POSCO홀딩스', sector: 'battery' },
  '현대차': { sym: '005380.KS', code: '005380', name: '현대차', sector: 'auto' },
  '기아': { sym: '000270.KS', code: '000270', name: '기아', sector: 'auto' },
  'HD현대중공업': { sym: '329180.KS', code: '329180', name: 'HD현대중공업', sector: 'ship' },
  '한화에어로스페이스': { sym: '012450.KS', code: '012450', name: '한화에어로스페이스', sector: 'ship' },
  '한화오션': { sym: '042660.KS', code: '042660', name: '한화오션', sector: 'ship' },
  '두산에너빌리티': { sym: '034020.KS', code: '034020', name: '두산에너빌리티', sector: 'ship' },
  '셀트리온': { sym: '068270.KS', code: '068270', name: '셀트리온', sector: 'bio' },
  '삼성바이오로직스': { sym: '207940.KS', code: '207940', name: '삼성바이오로직스', sector: 'bio' },
  '알테오젠': { sym: '196170.KQ', code: '196170', name: '알테오젠', sector: 'bio' },
  'KB금융': { sym: '105560.KS', code: '105560', name: 'KB금융', sector: 'fin' },
  '신한지주': { sym: '055550.KS', code: '055550', name: '신한지주', sector: 'fin' },
  '하나금융지주': { sym: '086790.KS', code: '086790', name: '하나금융지주', sector: 'fin' },
  'NAVER': { sym: '035420.KS', code: '035420', name: 'NAVER', sector: 'tech' },
  '네이버': { sym: '035420.KS', code: '035420', name: 'NAVER', sector: 'tech' },
  '카카오': { sym: '035720.KS', code: '035720', name: '카카오', sector: 'tech' },
  '카카오뱅크': { sym: '323410.KS', code: '323410', name: '카카오뱅크', sector: 'fin' },
  '엔비디아': { sym: 'NVDA', code: '', name: 'NVIDIA (NVDA)', sector: 'us_semi' },
  '마이크론': { sym: 'MU', code: '', name: 'Micron (MU)', sector: 'us_semi' },
  '테슬라': { sym: 'TSLA', code: '', name: 'Tesla (TSLA)', sector: 'us_ev' },
  '애플': { sym: 'AAPL', code: '', name: 'Apple (AAPL)', sector: 'us_tech' },
  '마이크로소프트': { sym: 'MSFT', code: '', name: 'Microsoft (MSFT)', sector: 'us_tech' },
  '알파벳': { sym: 'GOOGL', code: '', name: 'Alphabet (GOOGL)', sector: 'us_tech' },
  '구글': { sym: 'GOOGL', code: '', name: 'Alphabet (GOOGL)', sector: 'us_tech' },
  '메타': { sym: 'META', code: '', name: 'Meta (META)', sector: 'us_tech' },
  '아마존': { sym: 'AMZN', code: '', name: 'Amazon (AMZN)', sector: 'us_tech' },
  '팔란티어': { sym: 'PLTR', code: '', name: 'Palantir (PLTR)', sector: 'us_tech' },
  '코인베이스': { sym: 'COIN', code: '', name: 'Coinbase (COIN)', sector: 'us_crypto' },
  '일라이릴리': { sym: 'LLY', code: '', name: 'Eli Lilly (LLY)', sector: 'us_bio' },
  '엑슨모빌': { sym: 'XOM', code: '', name: 'Exxon Mobil (XOM)', sector: 'us_energy' }
};

const US_SECTOR_MAP = {
  NVDA: 'us_semi', MU: 'us_semi', AMD: 'us_semi', AVGO: 'us_semi', TSM: 'us_semi',
  INTC: 'us_semi', QCOM: 'us_semi', ASML: 'us_semi', ARM: 'us_semi', SKHY: 'us_semi',
  SOXL: 'us_semi', SOXX: 'us_semi', SMH: 'us_semi',
  AAPL: 'us_tech', MSFT: 'us_tech', GOOGL: 'us_tech', GOOG: 'us_tech', META: 'us_tech',
  AMZN: 'us_tech', PLTR: 'us_tech', NFLX: 'us_tech', ORCL: 'us_tech', CRM: 'us_tech',
  QQQ: 'us_tech', ANT: 'us_tech',
  TSLA: 'us_ev', RIVN: 'us_ev', LCID: 'us_ev', SPCX: 'us_ev',
  COIN: 'us_crypto', MSTR: 'us_crypto', HOOD: 'us_crypto', MARA: 'us_crypto', RIOT: 'us_crypto',
  JPM: 'us_fin', BAC: 'us_fin', GS: 'us_fin', MS: 'us_fin', WFC: 'us_fin', V: 'us_fin', MA: 'us_fin', 'BRK-B': 'us_fin',
  LLY: 'us_bio', UNH: 'us_bio', NVO: 'us_bio', JNJ: 'us_bio', MRNA: 'us_bio', PFE: 'us_bio', ABBV: 'us_bio',
  XOM: 'us_energy', CVX: 'us_energy', OXY: 'us_energy', SLB: 'us_energy', COP: 'us_energy',
  LMT: 'us_ind', RTX: 'us_ind', BA: 'us_ind', GE: 'us_ind', CAT: 'us_ind', NOC: 'us_ind'
};

function classifyUsSectorFromYahoo(qObj) {
  const sec = String(qObj?.sector || qObj?.sectorDisp || '').toLowerCase();
  const ind = String(qObj?.industry || qObj?.industryDisp || '').toLowerCase();
  if (/semiconductor/.test(ind)) return 'us_semi';
  if (/auto|electric vehicle|aerospace|space/.test(ind)) return 'us_ev';
  if (/crypto|bitcoin|blockchain/.test(ind)) return 'us_crypto';
  if (/energy|oil|gas/.test(sec) || /oil|gas|energy/.test(ind)) return 'us_energy';
  if (/financial/.test(sec) || /bank|insurance|capital market/.test(ind)) return 'us_fin';
  if (/healthcare|health/.test(sec) || /biotech|pharma|medical/.test(ind)) return 'us_bio';
  if (/industrial/.test(sec) || /defense|machinery|airline/.test(ind)) return 'us_ind';
  if (/technology|communication/.test(sec)) return 'us_tech';
  return 'us_tech';
}

async function fetchYahooDaily(symbol, rangeStr = '5y', minRows = 30) {
  const cache = caches.default;
  const cKey = new Request(`https://kis-y5y-cache.internal/v11292/${rangeStr}/${minRows}/${encodeURIComponent(symbol)}`);
  const hit = await cache.match(cKey);
  if (hit) {
    try { return await hit.json(); } catch (_) {}
  }
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${rangeStr}&interval=1d`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const json = await res.json();
    const r0 = json?.chart?.result?.[0];
    const meta = r0?.meta || {};
    const ts = r0?.timestamp || [];
    const q0 = r0?.indicators?.quote?.[0] || {};
    const opens = q0.open || [];
    const highs = q0.high || [];
    const lows = q0.low || [];
    const closes = q0.close || [];
    const isKrSym = symbol.endsWith('.KS') || symbol.endsWith('.KQ') || symbol === '^KS11' || symbol === '^KQ11';
    const tzOffsetMs = isKrSym ? 9 * 3600 * 1000 : -5 * 3600 * 1000;
    const rows = [];
    let prevClose = null;
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (!Number.isFinite(c) || c <= 0) continue;
      const d = new Date(ts[i] * 1000 + tzOffsetMs).toISOString().slice(0, 10);
      const pct = prevClose ? Number((((c / prevClose) - 1) * 100).toFixed(2)) : 0;
      const o = Number.isFinite(opens[i]) && opens[i] > 0 ? Number(opens[i].toFixed(2)) : Number(c.toFixed(2));
      const h = Number.isFinite(highs[i]) && highs[i] > 0 ? Number(highs[i].toFixed(2)) : Math.max(o, Number(c.toFixed(2)));
      const l = Number.isFinite(lows[i]) && lows[i] > 0 ? Number(lows[i].toFixed(2)) : Math.min(o, Number(c.toFixed(2)));
      const row = [d, Number(c.toFixed(2)), pct, o, h, l];
      if (rows.length && rows[rows.length - 1][0] === d) {
        rows[rows.length - 1] = row;
      } else {
        rows.push(row);
      }
      prevClose = c;
    }
    if (rows.length < minRows) return null;
    const out = {
      symbol: meta.symbol || symbol,
      name: meta.shortName || meta.longName || symbol,
      currency: meta.currency || (isKrSym ? 'KRW' : 'USD'),
      rows
    };
    await cache.put(cKey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=900' } }));
    return out;
  } catch (_) {
    return null;
  }
}

function fetchYahooDaily2Y(symbol) { return fetchYahooDaily(symbol, '5y'); }
function fetchYahooDaily1Y(symbol) { return fetchYahooDaily(symbol, '1y'); }

async function fetchKisStockPrice(token, env, code) {
  const codeUp = String(code || '').trim().toUpperCase();
  if (!isKrCode(codeUp)) return null;
  code = codeUp;
  // UN: KRX+NXT 통합시세 (평일 08:00~20:00 프리/애프터마켓 포함), 미지원 시 J(KRX) 폴백
  for (const mktCode of ['UN', 'J']) {
    try {
      const url = `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-price?FID_COND_MRKT_DIV_CODE=${mktCode}&FID_INPUT_ISCD=${code}`;
      const res = await fetch(url, {
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          authorization: `Bearer ${token}`,
          appkey: env.KIS_APP_KEY,
          appsecret: env.KIS_APP_SECRET,
          tr_id: 'FHKST01010100',
          custtype: 'P'
        },
        signal: AbortSignal.timeout(2500)
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (json.rt_cd !== '0' || !json.output) continue;
      const price = Number(json.output.stck_prpr);
      const pct = Number(json.output.prdy_ctrt);
      const open = Number(json.output.stck_oprc);
      const high = Number(json.output.stck_hgpr);
      const low = Number(json.output.stck_lwpr);
      if (!Number.isFinite(price) || price <= 0) continue;
      return {
        close: price,
        pct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
        open: Number.isFinite(open) && open > 0 ? open : null,
        high: Number.isFinite(high) && high > 0 ? high : null,
        low: Number.isFinite(low) && low > 0 ? low : null,
        marketDiv: mktCode
      };
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function fetchKisStrengthOrderbook(token, env, code) {
  const codeUp = String(code || '').trim().toUpperCase();
  if (!token || !isKrCode(codeUp)) return null;
  code = codeUp;
  const baseHdrs = {
    'Content-Type': 'application/json; charset=UTF-8',
    authorization: `Bearer ${token}`,
    appkey: env.KIS_APP_KEY,
    appsecret: env.KIS_APP_SECRET,
    custtype: 'P'
  };
  let strength = null;
  let totalAsk = 0;
  let totalBid = 0;
  let bidRatio = null;
  await Promise.all([
    (async () => {
      try {
        const res = await fetch(`${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-ccnl?FID_COND_MRKT_DIV_CODE=J&FID_INPUT_ISCD=${code}`, {
          headers: { ...baseHdrs, tr_id: 'FHKST01010300' },
          signal: AbortSignal.timeout(2200)
        });
        if (!res.ok) return;
        const j = await res.json();
        const row = Array.isArray(j && j.output) ? j.output[0] : null;
        const v = Number(row && row.tday_rltv);
        if (j && j.rt_cd === '0' && Number.isFinite(v) && v > 0) strength = Number(v.toFixed(1));
      } catch (_) {}
    })(),
    (async () => {
      try {
        const res = await fetch(`${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-asking-price-exp-ccn?FID_COND_MRKT_DIV_CODE=J&FID_INPUT_ISCD=${code}`, {
          headers: { ...baseHdrs, tr_id: 'FHKST01010200' },
          signal: AbortSignal.timeout(2200)
        });
        if (!res.ok) return;
        const j = await res.json();
        const o1 = j && j.output1 ? j.output1 : null;
        if (j && j.rt_cd === '0' && o1) {
          const ask = Number(o1.total_askp_rsqn) || 0;
          const bid = Number(o1.total_bidp_rsqn) || 0;
          totalAsk = Math.round(ask);
          totalBid = Math.round(bid);
          if (ask + bid > 0) bidRatio = Number(((bid / (ask + bid)) * 100).toFixed(1));
        }
      } catch (_) {}
    })()
  ]);
  if (strength === null && bidRatio === null) return null;
  return { strength, bidRatio, totalBid, totalAsk };
}

async function fetchKisMarketInvestor(token, env, upjongCode, mktStr, ymd) {
  const parseRow = (row) => {
    if (!row) return null;
    const rawF = Number(row.frgn_ntby_tr_pbmn);
    const rawO = Number(row.orgn_ntby_tr_pbmn);
    const rawP = Number(row.prsn_ntby_tr_pbmn);
    const hasAny = [rawF, rawO, rawP].some(v => Number.isFinite(v) && v !== 0);
    if (!hasAny) return null;
    // 단위 자동 판별: 백만원 단위면(|max| >= 50000) /100으로 억원 환산, 이미 억원 단위면 그대로 사용
    const maxAbs = Math.max(Math.abs(rawF || 0), Math.abs(rawO || 0), Math.abs(rawP || 0));
    const div = maxAbs >= 50000 ? 100 : 1;
    const norm = (v) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.round(n / div) : null;
    };
    return {
      frgn: norm(row.frgn_ntby_tr_pbmn) ?? 0,
      orgn: norm(row.orgn_ntby_tr_pbmn) ?? 0,
      prsn: norm(row.prsn_ntby_tr_pbmn) ?? 0,
      fund: norm(row.fund_ntby_tr_pbmn),
      scrt: norm(row.scrt_ntby_tr_pbmn),
      ivtr: norm(row.ivtr_ntby_tr_pbmn),
      insr: norm(row.insr_ntby_tr_pbmn),
      etc: norm(row.etc_ntby_tr_pbmn),
      unit: '억원'
    };
  };

  // 1순위: 시장별 투자자매매동향(시세) FHPTJ04030000 (FID_INPUT_ISCD=KSP/KSQ, FID_INPUT_ISCD_2=0001/1001)
  const attempts = [
    {
      url: `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-investor-time-by-market?FID_INPUT_ISCD=${mktStr}&FID_INPUT_ISCD_2=${upjongCode}`,
      trId: 'FHPTJ04030000'
    },
    {
      url: `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-investor-daily-by-market?FID_COND_MRKT_DIV_CODE=U&FID_INPUT_ISCD=${upjongCode}&FID_INPUT_DATE_1=${ymd}&FID_INPUT_ISCD_1=${mktStr}&FID_INPUT_DATE_2=${ymd}&FID_INPUT_ISCD_2=${upjongCode}`,
      trId: 'FHPTJ04040000'
    }
  ];

  for (const att of attempts) {
    try {
      const res = await fetch(att.url, {
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          authorization: `Bearer ${token}`,
          appkey: env.KIS_APP_KEY,
          appsecret: env.KIS_APP_SECRET,
          tr_id: att.trId,
          custtype: 'P'
        }
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (json.rt_cd !== '0') continue;
      const row = Array.isArray(json.output) ? json.output[0] : json.output;
      const parsed = parseRow(row);
      if (parsed) return parsed;
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function fetchKisStockInvestor(token, env, code) {
  const codeUp = String(code || '').trim().toUpperCase();
  if (!isKrCode(codeUp)) return null;
  code = codeUp;
  // 종목별 외인기관 추정가집계 (HHPTJ04160200)
  try {
    const url = `${KIS_BASE}/uapi/domestic-stock/v1/quotations/investor-trend-estimate?MKSC_SHRN_ISCD=${code}`;
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        authorization: `Bearer ${token}`,
        appkey: env.KIS_APP_KEY,
        appsecret: env.KIS_APP_SECRET,
        tr_id: 'HHPTJ04160200',
        custtype: 'P'
      },
      signal: AbortSignal.timeout(2500)
    });
    if (res.ok) {
      const json = await res.json();
      const row = Array.isArray(json.output2) ? json.output2[0] : (Array.isArray(json.output) ? json.output[0] : json.output);
      if (json.rt_cd === '0' && row) {
        const frgnQty = Number(row.frgn_fake_ntby_qty ?? row.frgn_ntby_qty);
        const orgnQty = Number(row.orgn_fake_ntby_qty ?? row.orgn_ntby_qty);
        if (Number.isFinite(frgnQty) || Number.isFinite(orgnQty)) {
          return {
            frgnQty: Number.isFinite(frgnQty) ? Math.round(frgnQty) : 0,
            orgnQty: Number.isFinite(orgnQty) ? Math.round(orgnQty) : 0,
            isEstimate: true,
            unit: '주'
          };
        }
      }
    }
  } catch (_) {}
  return null;
}


async function resolveKoreanStockFromNaver(q) {
  const endpoints = [
    `https://m.stock.naver.com/front-api/search/autoComplete?query=${encodeURIComponent(q)}&target=stock`,
    `https://ac.stock.naver.com/ac?q=${encodeURIComponent(q)}&q_enc=utf-8&target=stock`
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://m.stock.naver.com/' },
        signal: AbortSignal.timeout(2500)
      });
      if (!res.ok) continue;
      const j = await res.json();
      const rawItems = Array.isArray(j?.result?.items) ? j.result.items : (Array.isArray(j?.items) ? j.items : []);
      const flat = [];
      for (const it of rawItems) {
        if (it && typeof it === 'object' && !Array.isArray(it)) flat.push(it);
      }
      // 6자리 국내 종목코드 우선 (숫자 6자리 + 영문 포함 신형 KRX 코드, 정확 일치 -> 부분 일치 순)
      const krItems = flat.filter(it => isKrCode(it.code));
      if (krItems.length) {
        const qNorm = q.replace(/\s+/g, '').toLowerCase();
        const pick = krItems.find(it => String(it.name || '').replace(/\s+/g, '').toLowerCase() === qNorm) || krItems[0];
        const code = String(pick.code).trim().toUpperCase();
        const typeStr = String(pick.typeName || pick.typeCode || '').toUpperCase();
        const isKq = typeStr.includes('코스닥') || typeStr.includes('KOSDAQ');
        const sym = isKq ? `${code}.KQ` : `${code}.KS`;
        const altSym = isKq ? `${code}.KS` : `${code}.KQ`;
        const byDict = Object.values(KR_STOCK_DICT).find(v => v.code === code);
        return {
          sym,
          altSym,
          code,
          name: String(pick.name || q).trim(),
          sector: byDict ? byDict.sector : 'general'
        };
      }
      // 미국 종목 한글명(예: 팔란티어, 브로드컴 등)도 네이버 자동완성으로 영문 티커 지원
      const usItem = flat.find(it => /^[A-Z][A-Z0-9.-]{0,6}$/.test(String(it.code || '').trim()));
      if (usItem) {
        const sym = String(usItem.code).trim().toUpperCase();
        return {
          sym,
          code: '',
          name: `${usItem.name || sym} (${sym})`,
          sector: US_SECTOR_MAP[sym] || 'us_tech'
        };
      }
    } catch (_) {}
  }
  return null;
}

async function resolveKrStockMetaByCode(code) {
  const codeUp = String(code || '').trim().toUpperCase();
  if (!isKrCode(codeUp)) return null;
  code = codeUp;
  const cache = caches.default;
  const cKey = new Request(`https://kr-name-cache.internal/v1/${code}`);
  try {
    const hit = await cache.match(cKey);
    if (hit) return await hit.json();
  } catch (_) {}

  // 1) 네이버 모바일 기본 API (국내 전종목·ETF·ETN 정확한 한글명 + 시장 구분)
  try {
    const res = await fetch(`https://m.stock.naver.com/api/stock/${code}/basic`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://m.stock.naver.com/' },
      signal: AbortSignal.timeout(2200)
    });
    if (res.ok) {
      const j = await res.json();
      const nm = String(j?.stockName || '').trim();
      if (nm) {
        const ex = String(j?.stockExchangeType?.name || j?.stockExchangeName || '').toUpperCase();
        const isKq = ex.includes('KOSDAQ') || ex.includes('코스닥');
        const out = { name: nm, isKq };
        try {
          await cache.put(cKey, new Response(JSON.stringify(out), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' }
          }));
        } catch (_) {}
        return out;
      }
    }
  } catch (_) {}

  // 2) 폴백: 네이버 자동완성
  try {
    const nmRes = await resolveKoreanStockFromNaver(code);
    if (nmRes && nmRes.name && nmRes.name !== code) {
      const out = { name: nmRes.name, isKq: String(nmRes.sym || '').endsWith('.KQ') };
      try {
        await cache.put(cKey, new Response(JSON.stringify(out), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' }
        }));
      } catch (_) {}
      return out;
    }
  } catch (_) {}
  return null;
}

async function resolveStockTarget(rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q) return null;
  const direct = KR_STOCK_DICT[q] || KR_STOCK_DICT[q.toUpperCase()];
  if (direct) return direct;

  // 6자리 국내 종목코드 직접 입력 (숫자 6자리 + 영문 포함 신형 KRX 코드)
  const qUp = q.toUpperCase();
  if (isKrCode(qUp)) {
    const byCode = Object.values(KR_STOCK_DICT).find(v => v.code === qUp);
    if (byCode) return byCode;
    const meta = await resolveKrStockMetaByCode(qUp);
    if (meta && meta.name) {
      const sym = meta.isKq ? `${qUp}.KQ` : `${qUp}.KS`;
      const altSym = meta.isKq ? `${qUp}.KS` : `${qUp}.KQ`;
      return { sym, altSym, code: qUp, name: meta.name, sector: 'general' };
    }
    return { sym: `${qUp}.KS`, altSym: `${qUp}.KQ`, code: qUp, name: qUp, sector: 'general' };
  }
  // 이미 .KS / .KQ 또는 영문 티커
  if (/^[A-Za-z0-9.-]{1,12}$/.test(q)) {
    const up = q.toUpperCase();
    const isKr = up.endsWith('.KS') || up.endsWith('.KQ');
    const code = isKr ? up.split('.')[0] : '';
    const bySym = Object.values(KR_STOCK_DICT).find(v => v.sym === up);
    if (bySym) return bySym;
    if (!isKr && US_SECTOR_MAP[up]) {
      return { sym: up, code: '', name: up, sector: US_SECTOR_MAP[up] };
    }
    if (!isKr) {
      try {
        const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(up)}&quotesCount=3&newsCount=0`, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(3000)
        });
        if (res.ok) {
          const j = await res.json();
          const m = (j.quotes || []).find(it => String(it.symbol || '').toUpperCase() === up) || (j.quotes || [])[0];
          if (m) {
            return { sym: up, code: '', name: m.shortname || m.longname || up, sector: classifyUsSectorFromYahoo(m) };
          }
        }
      } catch (_) {}
      return { sym: up, code: '', name: up, sector: 'us_tech' };
    }
    if (isKr && isKrCode(code)) {
      const meta = await resolveKrStockMetaByCode(code);
      if (meta && meta.name) {
        return { sym: up, altSym: up.endsWith('.KQ') ? `${code}.KS` : `${code}.KQ`, code, name: meta.name, sector: 'general' };
      }
    }
    return { sym: up, code, name: up, sector: 'general' };
  }
  // 그 외 종목명은 Yahoo Search로 티커 조회
  // 한글 종목명(코스피·코스닥 전종목 및 미국주 한글명) 네이버 자동완성 우선 검색
  if (/[가-힣]/.test(q)) {
    const naverMatch = await resolveKoreanStockFromNaver(q);
    if (naverMatch) return naverMatch;
  }
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=5&newsCount=0`, {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (res.ok) {
      const j = await res.json();
      const match = (j.quotes || []).find(it => it.symbol && (it.quoteType === 'EQUITY' || it.quoteType === 'ETF'));
      if (match) {
        const isKr = match.symbol.endsWith('.KS') || match.symbol.endsWith('.KQ');
        return {
          sym: match.symbol,
          code: isKr ? match.symbol.split('.')[0] : '',
          name: match.shortname || match.longname || q,
          sector: isKr ? 'general' : (US_SECTOR_MAP[match.symbol.toUpperCase()] || classifyUsSectorFromYahoo(match))
        };
      }
    }
  } catch (_) {}
  return null;
}


function isEtfEtnName(name) {
  const n = String(name || '').trim();
  if (!n) return false;
  if (/^(KODEX|TIGER|RISE|ACE|SOL|HANARO|PLUS|KIWOOM|TIMEFOLIO|TIME|WON|1Q|KoAct|KBSTAR|KOSEF|ARIRANG|KINDEX|FOCUS|TREX|MASTER|HK|BISTAR|SMART|마이티|히어로즈|파워|에셋플러스|TRUSTON|UNICORN|VITA)\b/i.test(n)) return true;
  if (/\b(ETF|ETN)\b|ETN(\(H\))?$|인버스|곱버스|레버리지|2X\b|선물(\(H\))?/i.test(n)) return true;
  return false;
}

function inferKrSectorAndFlags(name, currentSector) {
  const n = String(name || '');
  const isInverse = /인버스|곱버스|숏|inverse|short/i.test(n);
  const isLeverage = /레버리지|2X|2배|블룸버그\s*2X|울트라/i.test(n);
  const isEtf = isEtfEtnName(n) || isInverse || isLeverage;
  let sec = currentSector || 'general';
  if (sec === 'general' || isInverse || isLeverage) {
    if (/원유|WTI|브렌트|천연가스|에너지|석유|가솔린/i.test(n)) sec = 'commodity_oil';
    else if (/금선물|골드|은선물|실버|구리|팔라듐|백금|금속|원자재|곡물|농산물/i.test(n)) sec = 'commodity_metal';
    else if (/엔선물|엔화|달러선물|미국달러|유로선물|환율|통화/i.test(n)) sec = 'fx_currency';
    else if (/반도체|HBM|하이닉스|삼성전자|한미반도|원익|테크윙|이수페타|리노공업|주성엔지|피에스케이|가온칩스/i.test(n)) sec = 'semi';
    else if (/일렉트릭|전력|변압기|원전|에너빌|효성중공업|산일전기|한전기술|우리기술|비에이치아이|전선/i.test(n)) sec = 'power_nuclear';
    else if (/로봇|로보|뉴로메카|에스피지|삼현|레인보우|유진로봇|티로보틱스|하이젠알앤엠/i.test(n)) sec = 'robotics';
    else if (/방산|에어로|로템|넥스원|항공우주|스피어|풍산|한화시스템|LIG/i.test(n)) sec = 'defense_space';
    else if (/2차전지|배터리|에코프로|포스코퓨처|엘앤에프|삼성SDI|LG에너지|엔켐/i.test(n)) sec = 'battery';
    else if (/바이오|제약|셀트리온|알테오젠|유한양행|리가켐|HLB|한미약품|펩트론/i.test(n)) sec = 'bio';
    else if (/조선|HD한국조선|HD현대중공|한화오션|삼성중공업|해운|HMM/i.test(n)) sec = 'ship';
    else if (/금융|은행|지주|증권|보험|KB|신한|하나금융|우리금융|메리츠/i.test(n)) sec = 'fin';
    else if (/현대차|기아|모비스|타이어|자동차/i.test(n)) sec = 'auto';
    else if (/네이버|카카오|씨엔에스|CNS|소프트|AI|클라우드|데이터/i.test(n)) sec = 'tech';
  }
  return { sector: SECTOR_PROFILES[sec] ? sec : 'general', isInverse, isLeverage, isEtf };
}

async function handleStockRequest(url, env, headers) {
  const q = (url.searchParams.get('q') || '').trim();
  const reqSector = (url.searchParams.get('sector') || '').trim();
  const target = await resolveStockTarget(q);
  if (!target) {
    return new Response(JSON.stringify({ error: '종목을 찾을 수 없습니다. 종목명, 6자리 코드(예: 000660) 또는 미국 티커(예: NVDA)를 입력해 주세요.' }), { status: 404, headers });
  }

  const inferred0 = inferKrSectorAndFlags(target.name, target.sector);
  const sectorKey = SECTOR_PROFILES[reqSector] ? reqSector : (SECTOR_PROFILES[inferred0.sector] ? inferred0.sector : 'general');
  const profile = SECTOR_PROFILES[sectorKey];
  const cache = caches.default;
  const cKey = new Request(`https://kis-stock-cache.internal/v11292/${encodeURIComponent(target.sym)}/${sectorKey}`);
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  let mainData = await fetchYahooDaily(target.sym, '2y', 1);
  if (!mainData && target.altSym) {
    mainData = await fetchYahooDaily(target.altSym, '2y', 1);
  }
  if (!mainData) {
    return new Response(JSON.stringify({ error: `시세 데이터를 불러오지 못했습니다 (${target.sym}).` }), { status: 502, headers });
  }

  const kst = getKstNow();
  const kstNowObj = new Date(kst.nowMs + 9 * 3600 * 1000);
  const kstDow = kstNowObj.getUTCDay();
  const kstMins = kstNowObj.getUTCHours() * 60 + kstNowObj.getUTCMinutes();
  const isKrLiveHours = kstDow >= 1 && kstDow <= 5 && kstMins >= 480 && kstMins < 1205;
  const isKrRegHours = kstDow >= 1 && kstDow <= 5 && kstMins >= 540 && kstMins < 935;
  const isKr = mainData.symbol.endsWith('.KS') || mainData.symbol.endsWith('.KQ');
  const krCode = target.code || (isKr ? mainData.symbol.split('.')[0] : '');

  // 6자리 코드 직접 입력 시에도 Yahoo/Naver 실제 종목명으로 업종·인버스·레버리지 자동 추론
  const resolvedName = target.name !== target.code ? target.name : (mainData.name || target.name);
  const inferred = inferKrSectorAndFlags(resolvedName, sectorKey);
  const finalSectorKey = SECTOR_PROFILES[reqSector] ? reqSector : inferred.sector;
  const finalProfile = SECTOR_PROFILES[finalSectorKey] || profile;

  // CPU 10ms 한도 보호: 피어는 1y로 가볍게 최대 4개 조회
  const peerPromises = finalProfile.peers.slice(0, 4).map(async p => {
    const d = await fetchYahooDaily(p.sym, '1y');
    return d ? { sym: p.sym, label: p.label, isLevel: Boolean(p.isLevel), unit: p.unit || '%', rows: d.rows } : null;
  });

  // 야간(20:00 이후)/주말에는 불필요한 KIS API 호출을 생략해 종목 전환 속도를 극대화
  const SINGLE_LEV_MAP = {
    '005930': { code: '0193W0', name: 'KODEX 삼성전자 2X' },
    '000660': { code: '0193T0', name: 'KODEX SK하이닉스 2X' }
  };
  const levMeta = isKr ? SINGLE_LEV_MAP[krCode] || null : null;

  const kiwoomFlowPromise = (isKr && krCode && env.ORACLE_RELAY_URL) ? fetchOracleKiwoomFlow(env, krCode) : Promise.resolve(null);

  const kisPromise = (async () => {
    if (isKr && isKrLiveHours && krCode && env.KIS_APP_KEY && env.KIS_APP_SECRET) {
      try {
        const token = await getKisToken(env);
        const [priceObj, invObj, levPriceObj, obFlow] = await Promise.all([
          fetchKisStockPrice(token, env, krCode),
          isKrRegHours ? fetchKisStockInvestor(token, env, krCode) : Promise.resolve(null),
          levMeta ? fetchKisStockPrice(token, env, levMeta.code) : Promise.resolve(null),
          (isKrRegHours && !inferred.isEtf && !inferred.isInverse && !inferred.isLeverage) ? fetchKisStrengthOrderbook(token, env, krCode) : Promise.resolve(null)
        ]);
        return { priceObj, invObj, levPriceObj, obFlow };
      } catch (_) {}
    }
    return { priceObj: null, invObj: null, levPriceObj: null, obFlow: null };
  })();

  // 종목 전용 뉴스: 국내는 네이버 증권 종목 API, 미국은 Yahoo Finance 뉴스 API 우선 (+ 구글뉴스 보조)
  const kwRaw = resolvedName.split(' ')[0].replace(/\(.*\)/g, '').trim();
  const kwAlt = kwRaw.replace(/^SK/i, '').replace(/^LG/i, '').replace(/^HD/i, '').trim();
  const directStockNewsPromise = (async () => {
    try {
      if (isKr && krCode) {
        const res = await fetch(`https://m.stock.naver.com/api/news/stock/${encodeURIComponent(krCode)}?pageSize=6&page=1`, {
          headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://m.stock.naver.com/' },
          signal: AbortSignal.timeout(3000)
        });
        if (res.ok) {
          const arr = await res.json();
          const out = [];
          if (Array.isArray(arr)) {
            for (const grp of arr) {
              for (const it of (grp && Array.isArray(grp.items) ? grp.items : [])) {
                const title = cleanXmlText(it.titleFull || it.title || '');
                if (!title) continue;
                const dt = String(it.datetime || '');
                let pubMs = 0;
                if (/^\d{12}/.test(dt)) {
                  pubMs = Date.parse(`${dt.slice(0,4)}-${dt.slice(4,6)}-${dt.slice(6,8)}T${dt.slice(8,10)}:${dt.slice(10,12)}:00+09:00`) || 0;
                }
                const url = it.mobileNewsUrl || (it.officeId && it.articleId ? `https://n.news.naver.com/mnews/article/${it.officeId}/${it.articleId}` : '#');
                out.push({ title, summary: cleanXmlText(it.body || '').slice(0, 90), url, source: it.officeName || '네이버증권', pubMs });
              }
            }
          }
          if (out.length) return out;
        }
      } else if (!isKr && mainData.symbol) {
        const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(mainData.symbol)}&newsCount=6&quotesCount=0`, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(3000)
        });
        if (res.ok) {
          const j = await res.json();
          const out = [];
          for (const it of (Array.isArray(j && j.news) ? j.news : [])) {
            const title = cleanXmlText(it.title || '');
            if (!title) continue;
            const pubMs = Number.isFinite(it.providerPublishTime) ? it.providerPublishTime * 1000 : 0;
            out.push({ title, summary: '', url: it.link || '#', source: it.publisher || 'Yahoo Finance', pubMs });
          }
          if (out.length) return out;
        }
      }
    } catch (_) {}
    return [];
  })();
  const newsPromises = Promise.all([
    fetchRssPool('구글뉴스', `https://news.google.com/rss/search?q=${encodeURIComponent(kwRaw + ' 주가 OR 실적')}&hl=ko&gl=KR&ceid=KR:ko`, true),
    directStockNewsPromise
  ]);

  const perpCands = getStockPerpCandidates(mainData.symbol, sectorKey);
  const perpPromise = perpCands.length ? fetchTradFiPerpQuote(perpCands) : Promise.resolve(null);
  const usExtPromise = !isKr ? fetchYahooUsExtendedQuote(mainData.symbol) : Promise.resolve(null);

  const [peerResults, kisLive, newsPools, perpLive, usExtLive] = await Promise.all([
    Promise.all(peerPromises),
    kisPromise,
    newsPromises,
    perpPromise,
    usExtPromise
  ]);

  const kisPrice = kisLive ? kisLive.priceObj : null;
  const stockInvestor = kisLive ? kisLive.invObj : null;
  let leverageEtf = null;
  if (levMeta && kisLive && kisLive.levPriceObj && Number.isFinite(kisLive.levPriceObj.close)) {
    const lp = kisLive.levPriceObj;
    const basePct = kisPrice && Number.isFinite(kisPrice.pct) ? kisPrice.pct : (rows.length ? Number(rows[rows.length - 1][2]) : 0);
    const disparityPct = Number((lp.pct - basePct * 2).toFixed(2));
    const isLateRebal = kstDow >= 1 && kstDow <= 5 && kstMins >= 840 && kstMins < 935;
    let rebalLabel = '안정';
    let scoreDelta = 0;
    if (isLateRebal && Math.abs(basePct) >= 2.0) {
      rebalLabel = basePct > 0 ? '장막판 2X 매수 쏠림 주의' : '장막판 2X 매도 쏠림 주의';
      scoreDelta = basePct > 0 ? 0.14 : -0.14;
    } else if (Math.abs(disparityPct) >= 0.8) {
      rebalLabel = disparityPct > 0 ? '2X 프리미엄 과열' : '2X 디스카운트 투매';
      scoreDelta = Math.max(-0.18, Math.min(0.18, disparityPct * 0.08));
    }
    leverageEtf = {
      code: levMeta.code,
      name: levMeta.name,
      price: lp.close,
      pct: lp.pct,
      disparityPct,
      rebalLabel,
      scoreDelta: Number(scoreDelta.toFixed(3))
    };
  }
  const rows = mainData.rows.slice();
  let isLiveIntraday = false;
  let sessionTag = '';
  if (kisPrice && Number.isFinite(kisPrice.close) && rows.length) {
    const kstDateObj = new Date(kst.nowMs + 9 * 3600 * 1000);
    const dow = kstDateObj.getUTCDay(); // 0=일, 6=토
    const mins = kstDateObj.getUTCHours() * 60 + kstDateObj.getUTCMinutes();
    const isNxtPre = dow >= 1 && dow <= 5 && mins >= 480 && mins < 540;
    const isReg = dow >= 1 && dow <= 5 && mins >= 540 && mins < 930;
    const isNxtAfter = dow >= 1 && dow <= 5 && mins >= 930 && mins < 1200;
    const isMarketDayOpen = isNxtPre || isReg || isNxtAfter;
    if (isNxtPre) sessionTag = 'NXT 프리장';
    else if (isReg) sessionTag = '정규장';
    else if (isNxtAfter) sessionTag = 'NXT 애프터장';
    const kisLive = kisPrice;
    const last = rows[rows.length - 1];
    const oVal = kisLive.open || last[3] || kisLive.close;
    const hVal = kisLive.high || Math.max(oVal, kisLive.close);
    const lVal = kisLive.low || Math.min(oVal, kisLive.close);
    if (last[0] === kst.date) {
      rows[rows.length - 1] = [kst.date, kisLive.close, kisLive.pct, oVal, hVal, lVal];
      isLiveIntraday = true;
    } else if (isMarketDayOpen && kst.date > last[0]) {
      rows.push([kst.date, kisLive.close, kisLive.pct, oVal, hVal, lVal]);
      isLiveIntraday = true;
    } else {
      rows[rows.length - 1] = [last[0], kisLive.close, kisLive.pct, last[3] || oVal, last[4] || hVal, last[5] || lVal];
    }
  }

  let effectivePerp = perpLive;
  if (!isKr && usExtLive && usExtLive.isExtended && rows.length) {
    sessionTag = usExtLive.extLabel || '미국 프리장';
    const last = rows[rows.length - 1];
    rows[rows.length - 1] = [last[0], usExtLive.price, usExtLive.pct, last[3] || usExtLive.regPrice || usExtLive.price, Math.max(last[4] || usExtLive.price, usExtLive.price), Math.min(last[5] || usExtLive.price, usExtLive.price)];
    // 미국 프리장/애프터장 실제 체결 등락률을 최우선 실시간 선행신호(perp)로 반영
    effectivePerp = {
      symbol: `${mainData.symbol} (${sessionTag})`,
      price: usExtLive.price,
      pct: usExtLive.pct,
      funding: null,
      isSectorProxy: false,
      proxyLabel: sessionTag
    };
  }

  const [gnStock, directStockItems] = newsPools;
  const mergedNews = [...(Array.isArray(directStockItems) ? directStockItems : []), ...(Array.isArray(gnStock) ? gnStock : [])].sort((a, b) => b.pubMs - a.pubMs);
  const seenNews = new Set();
  const news = [];
  for (const it of mergedNews) {
    const nk = it.title.replace(/[\s"'‘’“”·….,!?\[\]()]/g, '').slice(0, 22);
    if (!nk || seenNews.has(nk)) continue;
    seenNews.add(nk);
    const age = formatAgeKo(it.pubMs, kst.nowMs);
    news.push({
      title: it.title,
      url: it.url,
      source: age ? `${it.source} · ${age}` : it.source
    });
    if (news.length >= 5) break;
  }

  const isEtfResolved = Boolean(inferred.isEtf || inferred.isInverse || inferred.isLeverage);
  const [kiwoomFlow, stockNewsAi, badDisclosure] = await Promise.all([
    kiwoomFlowPromise,
    (!isEtfResolved && news.length > 0) ? scoreStockNewsRiskWithAi(mainData.symbol, resolvedName, news, env) : Promise.resolve(null),
    (isKr && !isEtfResolved && krCode) ? fetchKrBadDisclosure(krCode) : Promise.resolve({ hasBad: false })
  ]);

  const body = JSON.stringify({
    symbol: mainData.symbol,
    name: resolvedName,
    isInverse: Boolean(inferred.isInverse),
    isLeverage: Boolean(inferred.isLeverage),
    isEtf: Boolean(inferred.isEtf),
    currency: mainData.currency,
    isKr,
    isLiveIntraday,
    updatedKst: kst.stamp,
    sector: finalSectorKey,
    sectorLabel: finalProfile.label,
    rows,
    peers: peerResults.filter(Boolean),
    perp: effectivePerp,
    investor: stockInvestor,
    kiwoomFlow,
    orderbookFlow: kisLive ? (kisLive.obFlow || null) : null,
    leverageEtf,
    sessionTag,
    news,
    stockNewsAi,
    badDisclosure
  });

  await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=120' } }));
  return new Response(body, { status: 200, headers });
}


function fitFastRidge(X, y, weights, lambda) {
  const n = X.length;
  const d = X[0].length;
  const mean = new Float64Array(d);
  const invStd = new Float64Array(d);
  let wSum = 0;
  let ySum = 0;
  for (let i = 0; i < n; i++) {
    wSum += weights[i];
    ySum += weights[i] * y[i];
  }
  const invW = 1 / (wSum || 1);
  const baseRate = ySum * invW;
  for (let j = 0; j < d; j++) {
    let m = 0;
    for (let i = 0; i < n; i++) m += weights[i] * X[i][j];
    mean[j] = m * invW;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const diff = X[i][j] - mean[j];
      v += weights[i] * diff * diff;
    }
    const s = Math.sqrt(v * invW);
    invStd[j] = s > 1e-9 ? 1 / s : 1;
  }
  const A = Array.from({ length: d }, () => new Float64Array(d + 1));
  const zRow = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const wi = weights[i];
    const yi = y[i] - baseRate;
    const row = X[i];
    for (let j = 0; j < d; j++) zRow[j] = (row[j] - mean[j]) * invStd[j];
    for (let j = 0; j < d; j++) {
      const wj = wi * zRow[j];
      A[j][d] += wj * yi;
      for (let k = j; k < d; k++) A[j][k] += wj * zRow[k];
    }
  }
  for (let j = 0; j < d; j++) {
    A[j][j] += lambda;
    for (let k = 0; k < j; k++) A[j][k] = A[k][j];
  }
  for (let i = 0; i < d; i++) {
    const piv = A[i][i] || 1;
    for (let k = i; k <= d; k++) A[i][k] /= piv;
    for (let r = 0; r < d; r++) {
      if (r === i) continue;
      const f = A[r][i];
      for (let k = i; k <= d; k++) A[r][k] -= f * A[i][k];
    }
  }
  const w = new Float64Array(d);
  for (let j = 0; j < d; j++) w[j] = A[j][d];
  return { baseRate, w, mean, invStd };
}

function lookupPeerLatest(peerRows, targetDate, isLevel) {
  if (!Array.isArray(peerRows) || !peerRows.length) return null;
  let lo = 0, hi = peerRows.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (peerRows[mid][0] <= targetDate) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? (isLevel ? peerRows[ans][1] : peerRows[ans][2]) : null;
}

function quickPredictNextDay(rows, peers, shrink) {
  if (!Array.isArray(rows) || rows.length < 60) return null;
  // Cloudflare Free Plan 10ms CPU 한도 준수를 위해 최근 260거래일(약 1년) 고속 1-pass 릿지 학습
  const startIdx = Math.max(10, rows.length - 260);
  const samples = [];
  for (let i = startIdx; i < rows.length; i++) {
    const d = rows[i][0];
    const ret1 = rows[i][2];
    const ret5 = rows[i - 5][1] > 0 ? ((rows[i][1] / rows[i - 5][1]) - 1) * 100 : 0;
    let s = 0;
    for (let k = i - 9; k <= i; k++) s += rows[k][2];
    const meanR = s / 10;
    let v = 0;
    for (let k = i - 9; k <= i; k++) v += (rows[k][2] - meanR) ** 2;
    const vol10 = Math.sqrt(v / 10) || 1;
    const feat = [ret1, ret5, vol10];
    let ok = true;
    for (const pr of peers) {
      const pv = lookupPeerLatest(pr.rows, d, pr.isLevel);
      if (!Number.isFinite(pv)) { ok = false; break; }
      feat.push(pv);
    }
    if (!ok) continue;
    const nextRet = i + 1 < rows.length && rows[i][1] > 0 ? ((rows[i + 1][1] / rows[i][1]) - 1) * 100 : null;
    samples.push({ close: rows[i][1], ret1, feat, nextRet });
  }
  const train = samples.filter(x => x.nextRet !== null);
  if (train.length < 40) return null;
  const X = train.map(x => x.feat);
  const y = train.map(x => (x.nextRet > 0 ? 1 : 0));
  const w = train.map((_, k) => Math.pow(0.5, (train.length - 1 - k) / 180));
  const m = fitFastRidge(X, y, w, 65);
  const latest = samples[samples.length - 1];
  let pred = m.baseRate;
  for (let j = 0; j < latest.feat.length; j++) {
    pred += m.w[j] * ((latest.feat[j] - m.mean[j]) * m.invStd[j]);
  }
  const rawP = Math.max(0.08, Math.min(0.92, pred));
  const p = 0.5 + shrink * (rawP - 0.5);
  return { p, close: latest.close, ret1: latest.ret1 };
}

async function handleWidgetRequest(env, headers) {
  const cache = caches.default;
  const cKey = new Request('https://kis-widget-cache.internal/v1111/widget');
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  const kst = getKstNow();
  const weekendMode = isCmeWeekendKst(kst.nowMs);

  const kisPromise = (async () => {
    if (!env.KIS_APP_KEY || !env.KIS_APP_SECRET) return {};
    try {
      const token = await getKisToken(env);
      const [kospi, k200] = await Promise.all([
        fetchKisIndex(token, env, '0001'),
        fetchKisFutures(token, env, kst)
      ]);
      return { kospi, k200 };
    } catch (_) {
      return {};
    }
  })();

  const [kis, ksRows, ixicRows, soxRows, vixRows, krwRows, tnxRows, nqLive, clWk] = await Promise.all([
    kisPromise,
    fetchYahooDaily1Y('^KS11'),
    fetchYahooDaily1Y('^IXIC'),
    fetchYahooDaily1Y('^SOX'),
    fetchYahooDaily1Y('^VIX'),
    fetchYahooDaily1Y('KRW=X'),
    fetchYahooDaily1Y('^TNX'),
    fetchYahooQuoteWithSeries('NQ=F'),
    weekendMode ? fetchTradFiPerpQuote([{ hl: 'CL', bin: 'CLUSDT' }]) : Promise.resolve(null)
  ]);

  const mergeKis = (baseData, liveObj) => {
    if (!baseData || !baseData.rows) return [];
    const rows = baseData.rows.slice();
    if (liveObj && Number.isFinite(liveObj.close) && rows.length) {
      const kstD = new Date(kst.nowMs + 9 * 3600 * 1000);
      const dow = kstD.getUTCDay();
      const hh = kstD.getUTCHours();
      const isOpen = dow >= 1 && dow <= 5 && hh >= 9;
      const last = rows[rows.length - 1];
      if (last[0] === kst.date) rows[rows.length - 1] = [kst.date, liveObj.close, liveObj.pct];
      else if (isOpen && kst.date > last[0]) rows.push([kst.date, liveObj.close, liveObj.pct]);
      else rows[rows.length - 1] = [last[0], liveObj.close, liveObj.pct];
    }
    return rows;
  };

  const ksPeers = [
    ixicRows ? { rows: ixicRows.rows, isLevel: false } : null,
    soxRows ? { rows: soxRows.rows, isLevel: false } : null,
    vixRows ? { rows: vixRows.rows, isLevel: true } : null,
    krwRows ? { rows: krwRows.rows, isLevel: false } : null
  ].filter(Boolean);

  const nqPeers = [
    soxRows ? { rows: soxRows.rows, isLevel: false } : null,
    vixRows ? { rows: vixRows.rows, isLevel: true } : null,
    tnxRows ? { rows: tnxRows.rows, isLevel: true } : null
  ].filter(Boolean);

  let rKs = quickPredictNextDay(mergeKis(ksRows, kis.kospi), ksPeers, 0.85);
  if (rKs) {
    let p = rKs.p;
    if (kis.k200 && Number.isFinite(kis.k200.K200_pct)) {
      p = Math.max(0.05, Math.min(0.95, p + Math.max(-0.06, Math.min(0.06, kis.k200.K200_pct * 0.012))));
    }
    if (weekendMode && clWk && Math.abs(clWk.pct) >= 1.0) {
      p = Math.max(0.05, Math.min(0.95, p + Math.max(-0.035, Math.min(0.035, -clWk.pct * 0.0045))));
    }
    rKs = { ...rKs, p };
  }

  let rNq = quickPredictNextDay(ixicRows ? ixicRows.rows : [], nqPeers, 0.85);
  if (rNq) {
    let p = rNq.p;
    if (nqLive && Number.isFinite(nqLive.pct)) {
      p = Math.max(0.05, Math.min(0.95, p + Math.max(-0.07, Math.min(0.07, nqLive.pct * 0.015))));
    }
    if (weekendMode && clWk && Math.abs(clWk.pct) >= 1.0) {
      p = Math.max(0.05, Math.min(0.95, p + Math.max(-0.035, Math.min(0.035, -clWk.pct * 0.0045))));
    }
    rNq = { ...rNq, p };
  }

  const fmtSignal = (name, res) => {
    if (!res) return { name, dir: 'flat', badge: '대기', p: 50.0, ret: 0, price: '-' };
    const pPct = Number((res.p * 100).toFixed(1));
    const dir = pPct >= 58 ? 'up' : pPct <= 42 ? 'down' : 'flat';
    const badge = dir === 'up' ? '상승 우위' : dir === 'down' ? '하락 경계' : '관망';
    const price = Number(res.close.toFixed(2)).toLocaleString('ko-KR') + ' pt';
    return { name, dir, badge, p: pPct, ret: Number(res.ret1.toFixed(2)), price };
  };

  const body = JSON.stringify({
    updatedKst: kst.stamp.slice(5, 16) + ' KST',
    items: [
      fmtSignal('코스피', rKs),
      fmtSignal('나스닥', rNq)
    ]
  });

  await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=180' } }));
  return new Response(body, { status: 200, headers });
}

async function handleTickRequest(url, env, headers) {
  const target = (url.searchParams.get('target') || url.searchParams.get('sym') || 'KOSPI').trim().toUpperCase();
  const kst = getKstNow();
  const isKrIdx = target === 'KOSPI' || target === 'KOSDAQ';
  const isKrCodeTarget = isKrCode(target);

  if (isKrIdx || isKrCodeTarget) {
    if (!env.KIS_APP_KEY || !env.KIS_APP_SECRET) {
      return new Response(JSON.stringify({ error: 'KIS 미설정' }), { status: 503, headers });
    }
    try {
      const token = await getKisToken(env);
      const q = isKrIdx
        ? await fetchKisIndex(token, env, target === 'KOSPI' ? '0001' : '1001')
        : await fetchKisStockPrice(token, env, target);
      if (!q) return new Response(JSON.stringify({ error: '시세 없음' }), { status: 502, headers });
      return new Response(JSON.stringify({
        target,
        close: q.close,
        price: q.close,
        pct: q.pct,
        open: q.open || null,
        high: q.high || null,
        low: q.low || null,
        updatedKst: kst.stamp
      }), { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), { status: 502, headers });
    }
  }

  // US index or US stock (4-second edge cache to protect Yahoo rate limit)
  const sym = target === 'NASDAQ' ? '^IXIC' : target;
  const cache = caches.default;
  const cKey = new Request(`https://kis-tick-cache.internal/v1124/${encodeURIComponent(sym)}`);
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  const [yq, usExt] = await Promise.all([
    fetchYahooQuoteWithSeries(sym),
    sym !== '^IXIC' ? fetchYahooUsExtendedQuote(sym) : Promise.resolve(null)
  ]);
  if (!yq && !usExt) return new Response(JSON.stringify({ error: 'Yahoo 시세 없음' }), { status: 502, headers });
  const useExt = usExt && usExt.isExtended;
  const px = useExt ? usExt.price : yq.price;
  const body = JSON.stringify({
    target,
    close: px,
    price: px,
    pct: useExt ? usExt.pct : yq.pct,
    open: yq ? (yq.open || null) : null,
    high: yq ? (yq.high || null) : null,
    low: yq ? (yq.low || null) : null,
    updatedKst: kst.stamp
  });
  await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=4' } }));
  return new Response(body, { status: 200, headers });
}

async function fetchSlowLiveBundle(kst, weekendMode, env) {
  const cache = caches.default;
  const cKey = new Request('https://kis-slow-bundle.internal/v11250/slow');
  const hit = await cache.match(cKey);
  if (hit) {
    try { return await hit.json(); } catch (_) {}
  }
  const [news, ksY, kqY, ixY, nq30, ewy30, ks30, tnx, vix, jpy, cny, si, hg, sox] = await Promise.all([
    fetchLiveNews(kst, env),
    fetchYahooQuoteWithSeries('^KS11'),
    fetchYahooQuoteWithSeries('^KQ11'),
    fetchYahooQuoteWithSeries('^IXIC'),
    fetchYahooIntradayPcts('NQ=F', 10),
    fetchYahooIntradayPcts('EWY', 10),
    fetchYahooIntradayPcts('^KS11', 10),
    fetchYahooQuoteWithSeries('^TNX'),
    fetchYahooQuoteWithSeries('^VIX'),
    fetchYahooQuoteWithSeries('JPY=X'),
    fetchYahooQuoteWithSeries('CNY=X'),
    fetchYahooQuoteWithSeries('SI=F'),
    fetchYahooQuoteWithSeries('HG=F'),
    fetchYahooQuoteWithSeries('^SOX')
  ]);
  const out = { news, ksY, kqY, ixY, nq30, ewy30, ks30, tnx, vix, jpy, cny, si, hg, sox };
  await cache.put(cKey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=120' } }));
  return out;
}


async function handleAiBriefRequest(request, env, headers) {
  if (!env.GEMINI_API_KEY) {
    return new Response(JSON.stringify({
      error: 'Cloudflare Workers 설정(Variables and Secrets)에 GEMINI_API_KEY를 먼저 등록해 주세요.'
    }), { status: 400, headers });
  }
  let payload = {};
  try {
    payload = await request.json();
  } catch (_) {
    return new Response(JSON.stringify({ error: '잘못된 요청 형식입니다.' }), { status: 400, headers });
  }

  const kst = getKstNow();
  const kstDate = new Date(kst.nowMs + 9 * 3600 * 1000);
  const hh = kstDate.getUTCHours();
  const mm = kstDate.getUTCMinutes();
  const mins = hh * 60 + mm;

  let timeContext = '야간 · 다음 거래일 시초가 준비 구간';
  if (mins >= 480 && mins < 540) timeContext = '장전 NXT 프리장 구간 (08:00~09:00)';
  else if (mins >= 540 && mins < 720) timeContext = '오전장 진행 구간 (09:00~12:00) — 오전에 왜 오르거나 빠지는지 중심';
  else if (mins >= 720 && mins < 870) timeContext = '정오·오후장 구간 (12:00~14:30) — 오전 흐름 원인 요약 및 오후 진입 손익비 중심';
  else if (mins >= 870 && mins < 935) timeContext = '장 마감 구간 (14:30~15:30) — 오늘 왜 오르고 빠졌는지 마감 요약 및 종가베팅 판단 중심';
  else if (mins >= 935 && mins < 1200) timeContext = 'NXT 애프터장 구간 (15:30~20:00) — 오늘 장 마감 원인 요약 및 개별종목 20시 종가베팅 판단 중심';

  const isAuditMode = payload.mode === 'audit';
  const isScoutMode = payload.mode === 'github_scout';
  const isSecMode = payload.mode === 'sec_brief';
  const maxNews = isScoutMode ? 20 : 7;
  const newsLines = Array.isArray(payload.news) && payload.news.length
    ? payload.news.slice(0, maxNews).map((n, i) => `${i + 1}. ${n.title} (${n.source || ''})`).join('\n')
    : '전달된 최신 뉴스 없음';

  const prompt = isSecMode ? [
    `당신은 미국 주식 장기보유 투자자를 돕는 SEC 공시 전문 애널리스트입니다.`,
    `아래 미국 SEC 공시 정보와 원문 발췌만 근거로 삼아, 사실에 없는 내용은 절대 지어내지 말고 비전문가도 이해하기 쉽게 간결한 한국어 요약을 작성하세요.`,
    ``,
    `[종목 및 보유 정보] ${payload.name || '-'}`,
    `[공시 개요] ${payload.contextLine || '-'}`,
    `[공시 원문 발췌]`,
    newsLines,
    ``,
    `아래 3개 항목만 각각 1~2문장으로 간결하게 답하세요 (서론·인사말·면책문구 생략, 마크다운 별표 남용 금지):`,
    `• 판정: [▲ 호재 / ▼ 악재·주의 / — 중립] 핵심 이유 한 줄`,
    `• 핵심 내용: 이번 공시에서 투자자가 알아야 할 핵심 팩트 1~2문장`,
    `• 장기보유 대응: [홀딩 유지 / 추이 관찰 / 비중 축소·위험 점검] 중 하나와 구체적 이유`
  ].join('\n') : isScoutMode ? [
    `당신은 한국/미국 주식 자동 분석 웹앱·텔레그램 알림 시스템 '지수 관측소'의 수석 아키텍트입니다.`,
    `아래 GitHub 오픈소스 후보 목록만 근거로 삼아, 현재 시스템과 중복되지 않고 **가볍게 부품처럼 붙여서 바로 효용을 낼 수 있는 TOP 3(쓸만한 게 적으면 1~2개만)**를 엄선해 한국어 월간 리포트를 작성하세요. 목록에 없는 저장소나 URL은 절대 지어내지 마세요.`,
    `[엄격한 제외 기준] 무거운 대형 백테스팅/자동주문 봇 프레임워크, C++/엔진 교체형, 코인·암호화폐 중심 도구, 중국 A주 전용, 단순 강의·튜토리얼은 절대 추천하지 마세요.`,
    `[우대 기준] 무료 데이터(SEC 공시·내부자매매·13F·실적·한국증시), 정밀 지표·포트폴리오 리스크 진단, 뉴스·감성 분석, 웹앱 차트·UI 부품처럼 오라클 Python 봇이나 HTML/JS 웹앱에 부담 없이 덧붙일 수 있는 실용 도구.`,
    ``,
    `[현재 지수 관측소 보유 기능 (중복 추천 금지)]`,
    `${payload.contextLine || '-'}`,
    ``,
    `[GitHub 오픈소스 후보 목록]`,
    newsLines,
    ``,
    `아래 형식으로 간결하게 작성하세요 (서론·인사말·면책문구 생략, 마크다운 별표 남용 금지):`,
    `1) 저장소명 (★별점) · URL`,
    `• 요약: 어떤 도구/아이디어인지 비개발자도 이해하게 1~2문장`,
    `• 적용 시 효용: 지수 관측소에 붙였을 때 알림 정확도·수익성·리스크 방어·편의성 중 무엇이 어떻게 좋아지는지 구체적 1~2문장`,
    `• 난이도·비용: [낮음/보통/높음] · 무료 여부 및 서버 부담도 한 줄`
  ].join('\n') : isAuditMode ? [
    `당신은 '지수 관측소' 자동매매 보조 시스템의 신뢰성 검수 엔지니어입니다. 아래 일일 점검 데이터만 근거로 삼아 과장·추측 없이 간결한 한국어 시스템 점검 요약을 작성하세요.`,
    ``,
    `[점검 시각] ${kst.stamp} KST`,
    `[시스템 상태] ${payload.contextLine || '-'}`,
    `[세부 체크] ${(payload.checks || []).join(' / ') || '-'}`,
    `[주의·로그 항목]`,
    newsLines,
    ``,
    `아래 3개 항목만 각각 1~2문장으로 아주 간결하게 답하세요 (서론/인사말 생략):`,
    `• **시스템 정상 여부**: 서비스·알림·스캔 갱신 상태 한 줄 판정`,
    `• **오늘 특이사항**: 중복/오류/승률 저하 등 주목할 점 (없으면 정상 명시)`,
    `• **권장 점검 조치**: 내일 장전 확인하거나 수정 검토할 항목 1가지`
  ].join('\n') : [
    `당신은 'TradingAgents' 방식의 한국/미국 증시 멀티관점 투자 위원회(강세 애널리스트 · 약세 애널리스트 · 리스크 매니저)입니다. 아래 '지수 관측소' 실시간 데이터와 뉴스만 근거로 삼아 확증편향 없이 간결한 한국어 토론 브리핑을 작성하세요. 전달되지 않은 사실이나 뉴스는 절대 지어내지 마세요.`,
    ``,
    `[현재 시각 및 구간] ${kst.stamp} KST / ${timeContext}`,
    `[종목/지수] ${payload.name || '-'} (${payload.symbol || '-'}) / 장세: ${payload.regime || '-'} (20일 ${payload.ret20 ?? '-'}%)`,
    `[시세] 현재가 ${payload.priceStr || '-'} (${payload.retStr || '-'}) / 시초가 참고: ${payload.openLine || '-'}`,
    `[예측] ${payload.phaseLabel || '-'} | 방향: ${payload.dirLabel || '-'} (${payload.score ?? '-'}점) | 예상가: ${payload.expectedPrice || '-'}`,
    `[단타 체크] ${payload.verdict || '-'} | 체크 항목: ${(payload.checks || []).join(' / ')}`,
    `[수급·선물] ${payload.contextLine || '-'}`,
    `[최신 뉴스 헤드라인]`,
    newsLines,
    ``,
    `아래 4개 항목만 각각 1~2문장으로 아주 간결하게 답하세요 (색깔 표현 대신 ▲/▼/★/⚖/🛡 기호와 글자 사용, 서론/인사말/면책문구 생략):`,
    `• **▲ 강세 근거 (Bull)**: 뉴스·프로그램 수급·공매도 돌파·선물 등 상승을 지지하는 핵심 팩트`,
    `• **▼ 약세·함정 경계 (Bear)**: 과열·저항벽·선물 역풍·수급 이탈·악재 등 진입 시 주의할 반대 논리`,
    `• **⚖ 최종 판정 (Risk)**: 강세 vs 약세를 저울질해 지금 현재가 기준 [추격 진입 / 눌림 대기 / 분할 익절 / 관망·패스] 중 하나를 명확히 판정`,
    `• **🛡 핵심 대응선**: 지켜야 할 구체적 손절가·방어 조건 또는 익절 기준`
  ].join('\n');

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
  let lastErr = '제미나이 응답을 받지 못했습니다.';
  for (const model of models) {
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: isScoutMode ? 1200 : 640
          }
        }),
        signal: AbortSignal.timeout((isScoutMode || isSecMode) ? 22000 : 12000)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastErr = json?.error?.message || `HTTP ${res.status}`;
        if (res.status === 429 || res.status === 404 || res.status >= 500) continue;
        break;
      }
      const text = (json?.candidates?.[0]?.content?.parts || [])
        .map(p => p.text || '')
        .join('')
        .trim();
      if (text) {
        return new Response(JSON.stringify({
          brief: text,
          model,
          updatedKst: kst.stamp
        }), { status: 200, headers });
      }
    } catch (e) {
      lastErr = e && e.message ? e.message : '요청 시간 초과';
    }
  }
  return new Response(JSON.stringify({ error: `AI 브리핑 실패: ${lastErr}` }), { status: 502, headers });
}


async function fetchKisVolumeRank(token, env) {
  try {
    const params = new URLSearchParams({
      FID_COND_MRKT_DIV_CODE: 'J',
      FID_COND_SCR_DIV_CODE: '20171',
      FID_INPUT_ISCD: '0000',
      FID_DIV_CLS_CODE: '1',
      FID_BLNG_CLS_CODE: '3',
      FID_TRGT_CLS_CODE: '111111111',
      FID_TRGT_EXLS_CLS_CODE: '1111110000',
      FID_INPUT_PRICE_1: '1000',
      FID_INPUT_PRICE_2: '',
      FID_VOL_CNT: '',
      FID_INPUT_DATE_1: ''
    });
    const url = `${KIS_BASE}/uapi/domestic-stock/v1/quotations/volume-rank?${params.toString()}`;
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        authorization: `Bearer ${token}`,
        appkey: env.KIS_APP_KEY,
        appsecret: env.KIS_APP_SECRET,
        tr_id: 'FHPST01710000',
        custtype: 'P'
      },
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return [];
    const j = await res.json();
    if (j.rt_cd !== '0' || !Array.isArray(j.output)) return [];
    const skipRe = /스팩|SPAC|리츠|CD금리|KOFR|머니마켓|단기통안채|초단기채|파킹|우$|우B$|우C$/i;
    const out = [];
    for (const r of j.output) {
      const code = String(r.mksc_shrn_iscd || '').trim().toUpperCase();
      const name = String(r.hts_kor_isnm || '').trim();
      const price = Number(r.stck_prpr);
      const pct = Number(r.prdy_ctrt);
      const trVal = Number(r.acml_tr_pbmn || 0);
      const volInrt = Number(r.vol_inrt || 0);
      const isEtfItem = isEtfEtnName(name);
      const minPrice = isEtfItem ? 50 : 1000;
      if (!/^[0-9A-Z]{6}$/.test(code) || !/\d/.test(code) || !name || skipRe.test(name) || !Number.isFinite(price) || price < minPrice) continue;
      out.push({ code, name, price, pct: Number.isFinite(pct) ? pct : 0, trVal, volInrt: Number.isFinite(volInrt) ? volInrt : 0, isFav: false, isEtf: isEtfItem });
      if (out.length >= 30) break;
    }
    return out;
  } catch (_) {
    return [];
  }
}

async function handleScanRequest(url, env, headers) {
  if (!env.KIS_APP_KEY || !env.KIS_APP_SECRET) {
    return new Response(JSON.stringify({ error: '한투 API 키가 설정되어 있지 않습니다.' }), { status: 400, headers });
  }
  const favParam = (url.searchParams.get('favs') || '').trim();
  const favNames = favParam ? favParam.split(',').map(s => s.trim()).filter(Boolean).slice(0, 8) : [];

  const cache = caches.default;
  const cKey = new Request(`https://kis-scan-cache.internal/v11282/${encodeURIComponent(favNames.join('|'))}`);
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  // 단타·종베 적합 ETF 분류: 국내 지수 2배수(레버리지/인버스) + 아시아 동시간대 장중 ETF만 허용 (미국·유럽·채권·금리·배당·커버드콜 제외)
  const CORE_KR_LEV_CODES = new Set(['122630', '233740', '252670', '251340']);
  const BAD_ETF_RE = /미국|S&P|나스닥|필라델피아|다우|유로|독일|채권|국채|국고채|회사채|금리|KOFR|CD|SOFR|MMF|머니마켓|파킹|단기채|단기통안|초단기|배당|커버드콜|리츠|월배당/i;
  const ASIA_ETF_RE = /차이나|항셍|중국|CSI|홍콩|일본|니케이|Nikkei|TOPIX|인도|니프티|Nifty|대만/i;
  const KR_INDEX_ETF_RE = /(코스피|200|코스닥|150).*(레버리지|인버스|2X|2배)|^(KODEX|TIGER|RISE|ACE|SOL|HANARO|PLUS)\s+(레버리지|인버스|200선물인버스|코스닥150)/i;
  const isTradeableIntradayEtf = (code, name, trVal = 0) => {
    const nm = String(name || '');
    if (CORE_KR_LEV_CODES.has(code)) return { ok: true, isAsia: false };
    if (BAD_ETF_RE.test(nm)) return { ok: false, isAsia: false };
    if (KR_INDEX_ETF_RE.test(nm)) return { ok: true, isAsia: false };
    if (ASIA_ETF_RE.test(nm)) {
      // 아시아 ETF는 거래대금 10억 이상 또는 기본 감시 대상(trVal === -1)만 허용해 호가 얇은 레버리지 배제
      return { ok: trVal < 0 || trVal >= 1e9, isAsia: true };
    }
    return { ok: false, isAsia: false };
  };

  const kst = getKstNow();
  const kstDate = new Date(kst.nowMs + 9 * 3600 * 1000);
  const dow = kstDate.getUTCDay();
  const mins = kstDate.getUTCHours() * 60 + kstDate.getUTCMinutes();
  const isReg = dow >= 1 && dow <= 5 && mins >= 540 && mins < 935;
  const isNxt = dow >= 1 && dow <= 5 && ((mins >= 480 && mins < 540) || (mins >= 935 && mins < 1200));
  const modeLabel = isReg ? '장중 초입 스캔 (과열 제외)' : isNxt ? 'NXT 초입 스캔' : '직전 장 초입 스캔';

  let token = '';
  try {
    token = await getKisToken(env);
  } catch (e) {
    return new Response(JSON.stringify({ error: `토큰 조회 실패: ${e.message}` }), { status: 502, headers });
  }

  // 1) 실시간 거래대금 상위 + 전날 18시 추천 종목(picks.json) + 내 관심종목 합산
  const [ranked, dailyPicks] = await Promise.all([
    fetchKisVolumeRank(token, env),
    fetchDailyPicksKr()
  ]);
  const pickMap = new Map(dailyPicks.map(p => [p.code, p]));
  const usedCodes = new Set();
  const pool = [];

  for (const fn of favNames) {
    const d = KR_STOCK_DICT[fn] || KR_STOCK_DICT[fn.toUpperCase()];
    const fnUp = String(fn || '').trim().toUpperCase();
    const code = d ? d.code : (isKrCode(fnUp) ? fnUp : '');
    const name = d ? d.name : fn;
    if (code && !usedCodes.has(code)) {
      usedCodes.add(code);
      const fromRank = ranked.find(r => r.code === code);
      const pk = pickMap.get(code);
      pool.push(fromRank
        ? { ...fromRank, isFav: true, isPick: Boolean(pk), pickConcept: pk ? pk.pickConcept : '' }
        : { code, name, price: NaN, pct: NaN, trVal: 0, volInrt: 0, isFav: true, isPick: Boolean(pk), pickConcept: pk ? pk.pickConcept : '' });
    }
  }
  for (const pk of dailyPicks) {
    if (!usedCodes.has(pk.code)) {
      usedCodes.add(pk.code);
      const fromRank = ranked.find(r => r.code === pk.code);
      pool.push(fromRank
        ? { ...fromRank, isFav: false, isPick: true, pickConcept: pk.pickConcept }
        : { code: pk.code, name: pk.name, price: NaN, pct: NaN, trVal: 0, volInrt: 0, isFav: false, isPick: true, pickConcept: pk.pickConcept });
    }
    if (pool.length >= 10) break;
  }
  let stockCnt = pool.filter(x => !isEtfEtnName(x.name)).length;
  let etfCnt = pool.filter(x => isEtfEtnName(x.name)).length;
  for (const r of ranked) {
    if (usedCodes.has(r.code)) continue;
    const isE = isEtfEtnName(r.name);
    if (isE) {
      if (etfCnt >= 8) continue;
      const etfChk = isTradeableIntradayEtf(r.code, r.name, r.trVal || 0);
      if (!etfChk.ok) continue;
      usedCodes.add(r.code);
      const pk = pickMap.get(r.code);
      pool.push({ ...r, isEtf: true, isAsiaEtf: etfChk.isAsia, isFav: false, isPick: Boolean(pk), pickConcept: pk ? pk.pickConcept : '' });
      etfCnt++;
    } else {
      if (stockCnt >= 14) continue;
      usedCodes.add(r.code);
      const pk = pickMap.get(r.code);
      pool.push({ ...r, isEtf: false, isAsiaEtf: false, isFav: false, isPick: Boolean(pk), pickConcept: pk ? pk.pickConcept : '' });
      stockCnt++;
    }
    if (stockCnt >= 14 && etfCnt >= 8) break;
  }

  // 국내 지수 2배수 4종 + 아시아 장중 핵심 2종은 거래대금 순위 밖이어도 기본 ETF 감시 풀에 보장
  const coreEtfs = [
    { code: '122630', name: 'KODEX 레버리지', isAsia: false },
    { code: '233740', name: 'KODEX 코스닥150레버리지', isAsia: false },
    { code: '252670', name: 'KODEX 200선물인버스2X', isAsia: false },
    { code: '251340', name: 'KODEX 코스닥150선물인버스', isAsia: false },
    { code: '371160', name: 'TIGER 차이나항셍테크', isAsia: true },
    { code: '241180', name: 'TIGER 일본니케이225', isAsia: true },
  ];
  for (const ce of coreEtfs) {
    if (etfCnt >= 8) break;
    if (usedCodes.has(ce.code)) continue;
    usedCodes.add(ce.code);
    pool.push({ code: ce.code, name: ce.name, price: NaN, pct: NaN, trVal: 0, volInrt: 0, isEtf: true, isAsiaEtf: ce.isAsia, isFav: false, isPick: false, pickConcept: '' });
    etfCnt++;
  }

  if (stockCnt < 5) {
    const fallbackNames = ['SK하이닉스', '삼성전자', '현대차', '한화에어로스페이스', 'HD현대중공업', 'LG에너지솔루션', '셀트리온', 'KB금융', 'NAVER', '두산에너빌리티'];
    for (const fn of fallbackNames) {
      const d = KR_STOCK_DICT[fn];
      if (d && !usedCodes.has(d.code)) {
        usedCodes.add(d.code);
        pool.push({ code: d.code, name: d.name, price: NaN, pct: NaN, trVal: 0, volInrt: 0, isEtf: false, isAsiaEtf: false, isFav: false, isPick: false, pickConcept: '' });
        stockCnt++;
      }
      if (stockCnt >= 8) break;
    }
  }

  const targetPool = pool.slice(0, 22);
  const scoredList = await Promise.all(targetPool.map(async (item) => {
    try {
      const itemFlags = inferKrSectorAndFlags(item.name, 'general');
      const isEtfItem = Boolean(item.isEtf || itemFlags.isEtf);
      const [pObj, invObj] = await Promise.all([
        fetchKisStockPrice(token, env, item.code),
        (isReg && !isEtfItem) ? fetchKisStockInvestor(token, env, item.code) : Promise.resolve(null)
      ]);
      const price = pObj && Number.isFinite(pObj.close) ? pObj.close : item.price;
      const pct = pObj && Number.isFinite(pObj.pct) ? pObj.pct : item.pct;
      const open = pObj && Number.isFinite(pObj.open) && pObj.open > 0 ? pObj.open : NaN;
      const high = pObj && Number.isFinite(pObj.high) && pObj.high > 0 ? pObj.high : NaN;
      const low = pObj && Number.isFinite(pObj.low) && pObj.low > 0 ? pObj.low : NaN;
      if (!Number.isFinite(price) || price <= 0) return null;

      // 이미 +8.5% 이상 급등한 종목은 장 초반 추격 매수 방지를 위해 제외 (관심종목·2X레버리지 제외)
      const chaseLimit = itemFlags.isLeverage ? 12.0 : 8.5;
      if (!item.isFav && Number.isFinite(pct) && pct > chaseLimit) return null;

      const openDiff = Number.isFinite(open) ? ((price / open) - 1) * 100 : (Number.isFinite(pct) ? pct * 0.5 : 0);
      const rangePos = (Number.isFinite(high) && Number.isFinite(low) && high > low)
        ? ((price - low) / (high - low))
        : 0.5;
      const dayRangePct = (Number.isFinite(high) && Number.isFinite(low) && high > low && price > 0)
        ? ((high - low) / price) * 100
        : 0;
      // ETF·ETN은 LP(기관) 착시 방지를 위해 기관 수급 점수 제외
      const netFlow = (!isEtfItem && invObj) ? ((Number(invObj.frgnQty) || 0) + (Number(invObj.orgnQty) || 0)) : 0;

      // 초입 스윗스팟 채점 (-100 ~ +100): 적정 상승(+0.8~+5.5%) + 시가 돌파 초입 + 건강한 위치 + 18시 추천 합류
      let raw = 0;
      if (Number.isFinite(pct)) {
        if (pct >= 0.8 && pct <= 5.5) raw += 20;
        else if (pct > 5.5 && pct <= 8.5) raw += Math.round(14 - (pct - 5.5) * 4);
        else if (pct >= -0.5 && pct < 0.8) raw += 6;
        else if (pct > 8.5) raw -= Math.min(28, (pct - 8.5) * 3.5);
        else raw += Math.max(-24, pct * 4);
      }
      if (openDiff >= 0.2 && openDiff <= 3.2) raw += 12 + openDiff * 5;
      else if (openDiff > 3.2 && openDiff <= 5.0) raw += Math.max(4, 24 - (openDiff - 3.2) * 8);
      else if (openDiff > 5.0) raw -= Math.min(20, (openDiff - 5.0) * 5);
      else raw += Math.max(-28, openDiff * 8);

      // 고점 끝자락(>0.96)보다 건강한 상승·눌림 회복 구간(0.45~0.88) 우대
      if (rangePos >= 0.45 && rangePos <= 0.88) raw += 14;
      else if (rangePos > 0.88) raw += 6;
      else raw -= (0.45 - rangePos) * 26;

      if (netFlow > 0) raw += Math.min(22, Math.log10(netFlow + 10) * 4.5);
      else if (netFlow < 0) raw -= Math.min(22, Math.log10(Math.abs(netFlow) + 10) * 4.5);

      if (isEtfItem) {
        // ETF·ETN 전용: LP 수급 대신 일중 시가돌파·고점유지·거래량 급증에 가중치
        if (openDiff >= 0.3 && rangePos >= 0.55) raw += 14;
        if (item.volInrt >= 150 && Number.isFinite(pct) && pct >= 0.5) raw += 12;
      } else {
        if (item.volInrt >= 180 && Number.isFinite(pct) && pct >= 0.5 && pct <= 5.5) raw += 12;
      }
      if (item.isPick && openDiff >= -0.3 && Number.isFinite(pct) && pct >= 0.5 && pct <= 6.0) raw += 14;

      const score = Math.max(-100, Math.min(100, Math.round(raw)));
      const reasons = [];
      if (item.isPick) reasons.push(`18시추천(${item.pickConcept || '추세'})`);
      if (isEtfItem && openDiff >= 0.3 && rangePos >= 0.55) reasons.push('시가돌파·상단유지');
      else if (Number.isFinite(pct) && pct >= 0.8 && pct <= 5.5) reasons.push('초입 스윗스팟');
      if (Number.isFinite(open)) reasons.push(`시가대비 ${openDiff >= 0 ? '+' : ''}${openDiff.toFixed(1)}%`);
      if (!isEtfItem && netFlow > 0) reasons.push('외인·기관 순매수');
      if (item.volInrt >= 150) reasons.push(`거래량 ${Math.round(item.volInrt)}%`);
      if (!reasons.length) reasons.push(item.isFav ? '내 관심종목' : '거래대금 상위');

      return {
        code: item.code,
        name: item.name,
        price,
        pct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
        open: Number.isFinite(open) ? open : null,
        high: Number.isFinite(high) ? high : null,
        low: Number.isFinite(low) ? low : null,
        openDiff: Number.isFinite(openDiff) ? Number(openDiff.toFixed(2)) : null,
        rangePos: Number.isFinite(rangePos) ? Number(rangePos.toFixed(3)) : null,
        dayRangePct: Number.isFinite(dayRangePct) ? Number(dayRangePct.toFixed(2)) : null,
        score,
        isEtf: isEtfItem,
        isAsiaEtf: Boolean(item.isAsiaEtf || (isEtfItem && ASIA_ETF_RE.test(item.name))),
        isInverse: Boolean(itemFlags.isInverse),
        isLeverage: Boolean(itemFlags.isLeverage),
        isFav: item.isFav,
        isPick: Boolean(item.isPick),
        pickConcept: item.pickConcept || '',
        reasons,
        reason: reasons.slice(0, 3).join(' · ')
      };
    } catch (_) {
      return null;
    }
  }));

  const valid = scoredList.filter(Boolean).sort((a, b) => b.score - a.score);

  // 오라클·키움 중계 서버가 연결돼 있으면 일반 종목 상위 6개에만 실시간 프로그램 순매수 가산점 반영 (ETF·ETN 제외)
  if (env.ORACLE_RELAY_URL && valid.length) {
    const top6Stocks = valid.filter(x => !x.isEtf).slice(0, 6);
    await Promise.all(top6Stocks.map(async (it) => {
      const kf = await fetchOracleKiwoomFlow(env, it.code);
      if (kf && kf.program && Number.isFinite(kf.program.netAmtEok)) {
        const netEok = kf.program.netAmtEok;
        it.progNetEok = netEok;
        if (netEok >= 30) it.score = Math.min(100, it.score + 12);
        else if (netEok > 0) it.score = Math.min(100, it.score + 6);
        else if (netEok <= -50) it.score = Math.max(-100, it.score - 10);
        it.reasons.unshift(`프로그램 ${netEok >= 0 ? '+' : ''}${netEok}억`);
        it.reason = it.reasons.slice(0, 3).join(' · ');
      }
    }));
    valid.sort((a, b) => b.score - a.score);
  }

  const cleanedStocks = valid.filter(x => !x.isEtf).slice(0, 5).map(({ reasons, ...rest }) => rest);
  const watchCandidates = valid.filter(x => !x.isEtf).slice(0, 15).map(({ reasons, ...rest }) => rest);
  const cleanedEtfs = valid
    .filter(x => x.isEtf && isTradeableIntradayEtf(x.code, x.name, -1).ok)
    .slice(0, 6)
    .map(({ reasons, ...rest }) => rest);
  const body = JSON.stringify({
    updatedKst: kst.stamp,
    modeLabel,
    scannedCount: valid.length,
    topPicks: cleanedStocks,
    watchCandidates,
    etfTopPicks: cleanedEtfs
  });
  await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=20' } }));
  return new Response(body, { status: 200, headers });
}


function parseKiwoomNum(v) {
  if (v === null || v === undefined) return NaN;
  const s = String(v).trim().replace(/^--/, '-').replace(/^\+\+/, '+').replace(/,/g, '');
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

async function fetchOracleKiwoomFlow(env, code) {
  const codeUp = String(code || '').trim().toUpperCase();
  if (!env.ORACLE_RELAY_URL || !isKrCode(codeUp)) return null;
  code = codeUp;
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const hdrs = {};
    if (env.ORACLE_RELAY_SECRET) hdrs['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const resp = await fetch(`${base}/kiwoom/flow?code=${encodeURIComponent(code)}`, {
      headers: hdrs,
      signal: ctrl.signal
    });
    if (!resp.ok) return null;
    const d = await resp.json();
    if (!d || !d.ok) return null;

    let program = null;
    const pRows = d.program && d.program.ok && d.program.data && Array.isArray(d.program.data.stk_tm_prm_trde_trnsn)
      ? d.program.data.stk_tm_prm_trde_trnsn : [];
    if (pRows.length) {
      const p0 = pRows[0];
      const tmRaw = String(p0.tm || '').padStart(6, '0');
      const netM = parseKiwoomNum(p0.prm_netprps_amt);
      const diffM = parseKiwoomNum(p0.prm_netprps_amt_irds);
      const buyM = parseKiwoomNum(p0.prm_buy_amt);
      const sellM = parseKiwoomNum(p0.prm_sell_amt);
      program = {
        tm: tmRaw.length === 6 ? `${tmRaw.slice(0,2)}:${tmRaw.slice(2,4)}:${tmRaw.slice(4,6)}` : tmRaw,
        netAmtEok: Number.isFinite(netM) ? Number((netM / 100).toFixed(1)) : null,
        netDiffEok: Number.isFinite(diffM) ? Number((diffM / 100).toFixed(1)) : null,
        buyAmtEok: Number.isFinite(buyM) ? Number((buyM / 100).toFixed(1)) : null,
        sellAmtEok: Number.isFinite(sellM) ? Number((sellM / 100).toFixed(1)) : null,
        netQty: parseKiwoomNum(p0.prm_netprps_qty),
        stexTp: p0.stex_tp || 'KRX'
      };
    }

    let short = null;
    const sRows = d.short && d.short.ok && d.short.data && Array.isArray(d.short.data.shrts_trnsn)
      ? d.short.data.shrts_trnsn : [];
    if (sRows.length) {
      const s0 = sRows[0];
      const s1 = sRows[1] || null;
      const dtRaw = String(s0.dt || '');
      short = {
        dt: dtRaw.length === 8 ? `${dtRaw.slice(0,4)}-${dtRaw.slice(4,6)}-${dtRaw.slice(6,8)}` : dtRaw,
        qty: parseKiwoomNum(s0.shrts_qty),
        ovrQty: parseKiwoomNum(s0.ovr_shrts_qty),
        weightPct: parseKiwoomNum(s0.trde_wght),
        prevWeightPct: s1 ? parseKiwoomNum(s1.trde_wght) : null,
        avgPrice: parseKiwoomNum(s0.shrts_avg_pric)
      };
    }

    let lending = null;
    const lData = d.lending && d.lending.ok && d.lending.data ? d.lending.data : null;
    const lRows = lData ? (lData.dbrt_trde_trnsn || lData.slb_trnsn || Object.values(lData).find(v => Array.isArray(v)) || []) : [];
    if (lRows.length) {
      const l0 = lRows[0];
      lending = {
        dt: String(l0.dt || '').trim(),
        repayQty: parseKiwoomNum(l0.rpy_qty || l0.dbrt_trde_rpy_qty),
        lendQty: parseKiwoomNum(l0.cntg_qty || l0.dbrt_trde_cntg_qty),
        balQty: parseKiwoomNum(l0.rmnd_qty || l0.dbrt_trde_rmnd_qty)
      };
    }

    if (!program && !short) return null;
    return { updatedKst: d.timeKst || getKstNow().stamp, program, short, lending };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDailyPicksKr() {
  const cache = caches.default;
  const cKey = new Request('https://kis-daily-picks-cache.internal/v1111/picks');
  try {
    const hit = await cache.match(cKey);
    if (hit) return await hit.json();
  } catch (_) {}
  try {
    const resp = await fetch('https://yanggun1219.github.io/Index-daybook/picks.json');
    if (!resp.ok) return [];
    const data = await resp.json();
    const out = [];
    const seen = new Set();
    const directPicks = Array.isArray(data && data.picks) ? data.picks : [];
    for (const it of directPicks) {
      const code = String(it.code || it.ticker || '').replace(/\D/g, '').slice(0, 6);
      const name = String(it.name || '').trim();
      const cLabel = String(it.concept || it.pickConcept || '18시추천').trim();
      if (code.length === 6 && !seen.has(code)) {
        seen.add(code);
        out.push({ code, name: name || code, pickConcept: cLabel });
      }
    }
    const groups = Array.isArray(data && data.concepts) ? data.concepts : [];
    for (const g of groups) {
      const cLabel = g.name || g.label || g.title || '18시추천';
      const items = Array.isArray(g.stocks) ? g.stocks : (Array.isArray(g.picks) ? g.picks : []);
      for (const it of items.slice(0, 3)) {
        const code = String(it.code || it.ticker || '').replace(/\D/g, '').slice(0, 6);
        const name = String(it.name || '').trim();
        if (code.length === 6 && !seen.has(code)) {
          seen.add(code);
          out.push({ code, name: name || code, pickConcept: cLabel });
        }
      }
    }
    const trimmed = out.slice(0, 10);
    await cache.put(cKey, new Response(JSON.stringify(trimmed), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' }
    }));
    return trimmed;
  } catch (_) {
    return [];
  }
}


async function fetchOracleNightFutures(env) {
  if (!env.ORACLE_RELAY_URL) return null;
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const hdrs = {};
    if (env.ORACLE_RELAY_SECRET) hdrs['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const resp = await fetch(`${base}/kis/night-futures`, { headers: hdrs, signal: ctrl.signal });
    if (!resp.ok) return null;
    const d = await resp.json();
    if (!d || !d.ok || !Number.isFinite(Number(d.price))) return null;
    return {
      symbol: d.symbol || d.trKey || '',
      time: d.time || '',
      price: Number(d.price),
      change: Number.isFinite(Number(d.change)) ? Number(d.change) : null,
      pct: Number.isFinite(Number(d.pct)) ? Number(d.pct) : null,
      open: Number.isFinite(Number(d.open)) ? Number(d.open) : null,
      high: Number.isFinite(Number(d.high)) ? Number(d.high) : null,
      low: Number.isFinite(Number(d.low)) ? Number(d.low) : null,
      volume: Number.isFinite(Number(d.volume)) ? Number(d.volume) : null,
      updatedKst: d.updatedKst || '',
      connected: Boolean(d.connected)
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}


async function handleStatsRequest(env, headers) {
  const cache = caches.default;
  const cKey = new Request('https://kis-oracle-stats-cache.internal/v1111/stats');
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  if (!env.ORACLE_RELAY_URL) {
    return new Response(JSON.stringify({ ok: false, total: { n: 0 } }), { status: 200, headers });
  }
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const hdrs = {};
    if (env.ORACLE_RELAY_SECRET) hdrs['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const resp = await fetch(`${base}/stats`, { headers: hdrs, signal: ctrl.signal });
    if (!resp.ok) {
      return new Response(JSON.stringify({ ok: false, status: resp.status, total: { n: 0 } }), { status: 200, headers });
    }
    const text = await resp.text();
    await cache.put(cKey, new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' } }));
    return new Response(text, { status: 200, headers });
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, total: { n: 0 } }), { status: 200, headers });
  } finally {
    clearTimeout(timer);
  }
}

async function handleAlertsRequest(url, env, headers) {
  const force = url.searchParams.get('refresh') === '1';
  const cache = caches.default;
  const cKey = new Request('https://kis-oracle-alerts-cache.internal/v1123/alerts');
  if (!force) {
    const hit = await cache.match(cKey);
    if (hit) return new Response(await hit.text(), { status: 200, headers });
  }
  if (!env.ORACLE_RELAY_URL) {
    return new Response(JSON.stringify({ ok: false, alerts: [] }), { status: 200, headers });
  }
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const hdrs = {};
    if (env.ORACLE_RELAY_SECRET) hdrs['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const resp = await fetch(`${base}/alerts?limit=50`, { headers: hdrs, signal: ctrl.signal });
    if (!resp.ok) {
      return new Response(JSON.stringify({ ok: false, status: resp.status, alerts: [] }), { status: 200, headers });
    }
    const text = await resp.text();
    await cache.put(cKey, new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=15' } }));
    return new Response(text, { status: 200, headers });
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, alerts: [] }), { status: 200, headers });
  } finally {
    clearTimeout(timer);
  }
}

async function handlePushRequest(request, url, env, headers) {
  if (!env.ORACLE_RELAY_URL) {
    return new Response(JSON.stringify({ ok: false, error: 'ORACLE_RELAY_URL 미설정' }), { status: 503, headers });
  }
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const path = url.pathname;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const fwdHeaders = { 'Content-Type': 'application/json' };
    if (env.ORACLE_RELAY_SECRET) fwdHeaders['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const init = {
      method: path === '/push/vapid-key' ? 'GET' : 'POST',
      headers: fwdHeaders,
      signal: ctrl.signal
    };
    if (init.method === 'POST') {
      init.body = await request.text();
    }
    const resp = await fetch(`${base}${path}`, init);
    const text = await resp.text();
    return new Response(text, { status: resp.status, headers });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e && e.message ? e.message : 'push relay error' }), { status: 502, headers });
  } finally {
    clearTimeout(timer);
  }
}

async function handleNightTestRequest(env, headers) {
  const nf = await fetchOracleNightFutures(env);
  return new Response(JSON.stringify({
    ok: Boolean(nf),
    relayConfigured: Boolean(env.ORACLE_RELAY_URL),
    nightFutures: nf
  }, null, 2), { status: 200, headers });
}

async function handleKiwoomTestRequest(url, env, headers) {
  const code = (url.searchParams.get('code') || '005930').replace(/\D/g, '').slice(0, 6) || '005930';
  if (!env.ORACLE_RELAY_URL) {
    return new Response(JSON.stringify({
      ok: false,
      message: 'Cloudflare Worker Secrets에 ORACLE_RELAY_URL(http://<ORACLE_RELAY_HOST>:8787)과 ORACLE_RELAY_SECRET를 먼저 저장해 주세요.'
    }, null, 2), { status: 200, headers });
  }
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  let diag = {};
  try {
    const hdrs = {};
    if (env.ORACLE_RELAY_SECRET) hdrs['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;
    const r = await fetch(`${base}/kiwoom/flow?code=${encodeURIComponent(code)}`, { headers: hdrs });
    const txt = await r.text();
    diag = { httpStatus: r.status, rawHead: txt.slice(0, 220) };
  } catch (e) {
    diag = { fetchError: String(e && e.message ? e.message : e) };
  }
  const flow = await fetchOracleKiwoomFlow(env, code);
  return new Response(JSON.stringify({
    ok: Boolean(flow),
    code,
    relayConfigured: true,
    hasSecret: Boolean(env.ORACLE_RELAY_SECRET),
    diag,
    kiwoomFlow: flow
  }, null, 2), { status: 200, headers });
}

let kbTokenMem = null;

async function getKbToken(env, forceRefresh = false) {
  if (!env.KB_APP_KEY || !env.KB_APP_SECRET) {
    return { ok: false, error: 'KB_APP_KEY 또는 KB_APP_SECRET 환경변수가 설정되지 않았습니다.' };
  }
  const now = Date.now();
  if (!forceRefresh && kbTokenMem && kbTokenMem.expiresAt > now + 300000) {
    return { ok: true, token: kbTokenMem.token, cached: 'mem' };
  }
  if (!forceRefresh && env.KIS_TOKEN_KV) {
    try {
      const kvVal = await env.KIS_TOKEN_KV.get('kb_access_token', 'json');
      if (kvVal && kvVal.token && kvVal.expiresAt > now + 300000) {
        kbTokenMem = kvVal;
        return { ok: true, token: kvVal.token, cached: 'kv' };
      }
    } catch (_) {}
  }
  try {
    const resp = await fetch(`${KB_BASE}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataHeader: { ipAddr: '', macAddr: '' },
        dataBody: {
          appKey: env.KB_APP_KEY,
          appSecret: env.KB_APP_SECRET,
          grantType: 'client_credentials'
        }
      })
    });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: `HTTP ${resp.status}`, rawSnippet: text.slice(0, 300) };
    }
    const db = (json && json.dataBody) || json || {};
    const token = db.access_token || db.accessToken;
    if (!token) {
      return { ok: false, status: resp.status, error: '토큰 필드 없음', rawSnippet: text.slice(0, 300) };
    }
    const expiresSec = Number(db.expires_in || db.expiresIn || 82800);
    const expiresAt = now + Math.max(3600, Math.min(expiresSec, 82800)) * 1000;
    kbTokenMem = { token, expiresAt };
    if (env.KIS_TOKEN_KV) {
      try {
        await env.KIS_TOKEN_KV.put('kb_access_token', JSON.stringify(kbTokenMem), {
          expirationTtl: Math.max(3600, Math.min(expiresSec - 600, 82000))
        });
      } catch (_) {}
    }
    return { ok: true, token, cached: 'fresh' };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

async function callKbTr(env, token, endpoint, dataBody) {
  try {
    const resp = await fetch(`${KB_BASE}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        appKey: env.KB_APP_KEY,
        Authorization: `bearer ${token}`
      },
      body: JSON.stringify({
        dataHeader: { ipAddr: '', macAddr: '' },
        dataBody: dataBody || {}
      })
    });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    if (!resp.ok) {
      return { ok: false, status: resp.status, rawSnippet: text.slice(0, 260) };
    }
    return { ok: true, status: resp.status, data: json };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

async function handleKbTestRequest(request, url, env, headers) {
  const kst = getKstNow();
  const code = (url.searchParams.get('code') || '005930').replace(/[^0-9A-Za-z]/g, '').slice(0, 6) || '005930';
  const forceRefresh = url.searchParams.get('refresh') === '1';
  const cfColo = (request.cf && request.cf.colo) || 'unknown';
  const cfCountry = (request.cf && request.cf.country) || 'unknown';

  const hasKeys = Boolean(env.KB_APP_KEY && env.KB_APP_SECRET);
  if (!hasKeys) {
    return new Response(JSON.stringify({
      ok: false,
      updatedKst: kst.stamp,
      cfColo,
      cfCountry,
      hasKeys: false,
      message: 'Cloudflare Worker Secrets에 KB_APP_KEY, KB_APP_SECRET를 먼저 저장하고 Deploy 해주세요.'
    }, null, 2), { status: 200, headers });
  }

  const tok = await getKbToken(env, forceRefresh);
  if (!tok.ok) {
    return new Response(JSON.stringify({
      ok: false,
      stage: 'token',
      updatedKst: kst.stamp,
      cfColo,
      cfCountry,
      hasKeys: true,
      tokenResult: tok,
      hint: 'HTTP 403/타임아웃/연결거부라면 KB증권 해외 IP 차단 또는 Cloudflare 포트(32484) 제한일 수 있습니다.'
    }, null, 2), { status: 200, headers });
  }

  const [programTrend, foreignBrokers, marketFunds] = await Promise.all([
    callKbTr(env, tok.token, '/api/v1/ivu10450', {
      excg_clsf: '1',
      is_cd: code,
      amt_q_clsf: '1',
      prd_clsf: '1',
      inq_cnt: '5'
    }),
    callKbTr(env, tok.token, '/api/v1/ivu10420', {
      excg_clsf: '1',
      is_cd: code
    }),
    callKbTr(env, tok.token, '/api/v1/iva10370', {})
  ]);

  return new Response(JSON.stringify({
    ok: Boolean(programTrend.ok || foreignBrokers.ok || marketFunds.ok),
    updatedKst: kst.stamp,
    cfColo,
    cfCountry,
    code,
    tokenCached: tok.cached,
    checks: {
      programTrendOk: programTrend.ok,
      foreignBrokersOk: foreignBrokers.ok,
      marketFundsOk: marketFunds.ok
    },
    samples: {
      programTrend: programTrend.ok ? programTrend.data : programTrend,
      foreignBrokers: foreignBrokers.ok ? foreignBrokers.data : foreignBrokers,
      marketFunds: marketFunds.ok ? marketFunds.data : marketFunds
    }
  }, null, 2), { status: 200, headers });
}

async function handleKbFlowRequest(url, env, headers) {
  const code = (url.searchParams.get('code') || '005930').replace(/[^0-9A-Za-z]/g, '').slice(0, 6) || '005930';
  const cache = caches.default;
  const cKey = new Request(`https://kis-kb-flow-cache.internal/v1111/${code}`);
  const hit = await cache.match(cKey);
  if (hit) return new Response(await hit.text(), { status: 200, headers });

  const tok = await getKbToken(env, false);
  if (!tok.ok) {
    return new Response(JSON.stringify({ ok: false, error: tok.error || 'KB token failed' }), { status: 200, headers });
  }

  const [programTrend, foreignBrokers, programTop, marketFunds] = await Promise.all([
    callKbTr(env, tok.token, '/api/v1/ivu10450', {
      excg_clsf: '1',
      is_cd: code,
      amt_q_clsf: '1',
      prd_clsf: '1',
      inq_cnt: '10'
    }),
    callKbTr(env, tok.token, '/api/v1/ivu10420', {
      excg_clsf: '1',
      is_cd: code
    }),
    callKbTr(env, tok.token, '/api/v1/ivs10920', { inq_cnt: '10' }),
    callKbTr(env, tok.token, '/api/v1/iva10370', {})
  ]);

  const body = JSON.stringify({
    ok: Boolean(programTrend.ok || foreignBrokers.ok || programTop.ok || marketFunds.ok),
    updatedKst: getKstNow().stamp,
    code,
    programTrend: programTrend.ok ? programTrend.data : null,
    foreignBrokers: foreignBrokers.ok ? foreignBrokers.data : null,
    programTop: programTop.ok ? programTop.data : null,
    marketFunds: marketFunds.ok ? marketFunds.data : null
  });
  await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' } }));
  return new Response(body, { status: 200, headers });
}

async function handleHoldingsRequest(request, url, env, headers) {
  if (!env.ORACLE_RELAY_URL) {
    return new Response(JSON.stringify({ ok: false, error: 'ORACLE_RELAY_URL 미설정' }), { status: 503, headers });
  }
  const base = String(env.ORACLE_RELAY_URL).replace(/\/+$/, '');
  const targetPath = url.pathname === '/holdings/meta' ? '/holdings/meta' : '/holdings';
  const pin = request.headers.get('X-Holdings-Pin') || '';
  const fwdHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Holdings-Pin': pin
  };
  if (env.ORACLE_RELAY_SECRET) fwdHeaders['X-Relay-Secret'] = env.ORACLE_RELAY_SECRET;

  const init = { method: request.method, headers: fwdHeaders };
  if (request.method === 'POST') {
    init.body = await request.text();
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const resp = await fetch(`${base}${targetPath}`, { ...init, signal: ctrl.signal });
    const text = await resp.text();
    return new Response(text, { status: resp.status, headers });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: '오라클 서버 연결 실패: ' + String(err.message || err) }), { status: 502, headers });
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname === '/holdings' || url.pathname === '/holdings/meta') {
      return handleHoldingsRequest(request, url, env, headers);
    }
    if (url.pathname === '/stats') {
      return handleStatsRequest(env, headers);
    }
    if (url.pathname === '/alerts') {
      return handleAlertsRequest(url, env, headers);
    }
    if (url.pathname === '/push/vapid-key' || url.pathname === '/push/subscribe' || url.pathname === '/push/unsubscribe' || url.pathname === '/push/test') {
      return handlePushRequest(request, url, env, headers);
    }
    if (url.pathname === '/night-test') {
      return handleNightTestRequest(env, headers);
    }
    if (url.pathname === '/kiwoom-test') {
      return handleKiwoomTestRequest(url, env, headers);
    }
    if (url.pathname === '/kb-test') {
      return handleKbTestRequest(request, url, env, headers);
    }
    if (url.pathname === '/kb-flow') {
      return handleKbFlowRequest(url, env, headers);
    }
    if (url.pathname === '/scan') {
      return handleScanRequest(url, env, headers);
    }
    if (url.pathname === '/ai-brief' && request.method === 'POST') {
      return handleAiBriefRequest(request, env, headers);
    }
    if (url.pathname === '/tick') {
      return handleTickRequest(url, env, headers);
    }
    if (url.pathname === '/widget') {
      return handleWidgetRequest(env, headers);
    }
    if (url.pathname === '/stock') {
      return handleStockRequest(url, env, headers);
    }
    if (url.pathname === '/chart') {
      const key = (url.searchParams.get('key') || '').toUpperCase();
      const tf = url.searchParams.get('tf') || '15m';
      const cache = caches.default;
      const cKey = new Request(`https://kis-chart-cache.internal/v1111/${key}/${tf}`);
      const hit = await cache.match(cKey);
      if (hit) return new Response(await hit.text(), { status: 200, headers });
      const points = await fetchDetailedChart(key, tf);
      const body = JSON.stringify({ key, tf, points });
      await cache.put(cKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' } }));
      return new Response(body, { status: 200, headers });
    }
    if (url.pathname !== '/live' && url.pathname !== '/') {
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404, headers });
    }

    const cache = caches.default;
    const respCacheKey = new Request('https://kis-live-cache.internal/v11250/live');
    const cachedResp = await cache.match(respCacheKey);
    if (cachedResp) {
      const body = await cachedResp.text();
      return new Response(body, { status: 200, headers });
    }

    const kst = getKstNow();
    const indices = {};
    const investors = {};
    const futures = { updatedKst: kst.stamp, series: {} };
    const warnings = [];

    const kisPromise = (async () => {
      if (env.KIS_APP_KEY && env.KIS_APP_SECRET) {
        try {
          const token = await getKisToken(env);
          const ymdNow = kst.date.replace(/-/g, '');
          const [kospi, kosdaq, k200, invKs, invKq, invFut] = await Promise.all([
            fetchKisIndex(token, env, '0001'),
            fetchKisIndex(token, env, '1001'),
            fetchKisFutures(token, env, kst),
            fetchKisMarketInvestor(token, env, '0001', 'KSP', ymdNow),
            fetchKisMarketInvestor(token, env, '1001', 'KSQ', ymdNow),
            fetchKisMarketInvestor(token, env, '0001', 'K2I', ymdNow)
          ]);
          if (kospi) indices.KOSPI = kospi;
          if (kosdaq) indices.KOSDAQ = kosdaq;
          if (k200) Object.assign(futures, k200);
          if (invKs) investors.KOSPI = invKs;
          if (invKq) investors.KOSDAQ = invKq;
          if (invFut) investors.FUTURES = invFut;
        } catch (err) {
          warnings.push(`KIS 조회 지연: ${err.message}`);
        }
      } else {
        warnings.push('KIS Secret 미설정');
      }
    })();

    const weekendMode = isCmeWeekendKst(kst.nowMs);
    const [_, nq, es, cl, gc, krw, btc, slowBundle, clWk, gcWk, ewy] = await Promise.all([
      kisPromise,
      fetchYahooQuoteWithSeries('NQ=F'),
      fetchYahooQuoteWithSeries('ES=F'),
      fetchYahooQuoteWithSeries('CL=F'),
      fetchYahooQuoteWithSeries('GC=F'),
      fetchYahooQuoteWithSeries('KRW=X'),
      fetchBtcPerp(),
      fetchSlowLiveBundle(kst, weekendMode, env),
      weekendMode ? fetchTradFiPerpQuote([{ hl: 'CL', bin: 'CLUSDT' }]) : Promise.resolve(null),
      weekendMode ? fetchTradFiPerpQuote([{ hl: 'GOLD', okx: 'XAU-USDT-SWAP', bin: 'XAUUSDT' }]) : Promise.resolve(null),
      fetchYahooQuoteWithSeries('EWY')
    ]);
    const { news, ksY, kqY, ixY, nq30, ewy30, ks30, tnx, vix, jpy, cny, si, hg, sox } = slowBundle || {};

    if (nq) { futures.NQ = nq.price; futures.NQ_pct = nq.pct; futures.series.NQ = nq.series; }
    if (es) { futures.ES = es.price; futures.ES_pct = es.pct; futures.series.ES = es.series; }
    if (cl) { futures.CL = cl.price; futures.CL_pct = cl.pct; futures.series.CL = cl.series; }
    if (gc) { futures.GC = gc.price; futures.GC_pct = gc.pct; futures.series.GC = gc.series; }
    if (weekendMode && clWk) {
      futures.CL = clWk.price;
      futures.CL_pct = clWk.pct;
      futures.CL_weekend = true;
      futures.CL_funding = clWk.funding;
      futures.CL_src = 'Binance CLUSDT';
    }
    if (weekendMode && gcWk) {
      futures.GC = gcWk.price;
      futures.GC_pct = gcWk.pct;
      futures.GC_weekend = true;
      futures.GC_funding = gcWk.funding;
      futures.GC_src = 'Binance XAUUSDT';
    }
    if (btc) {
      futures.BTC = btc.BTC;
      futures.BTC_pct = btc.BTC_pct;
      futures.BTC_funding = btc.BTC_funding;
      futures.BTC_src = btc.BTC_src;
      futures.series.BTC = btc.series;
    }
    if (krw) indices.USDKRW = krw.price;
    if (ewy) {
      futures.EWY = ewy.price;
      futures.EWY_pct = ewy.pct;
      futures.series.EWY = ewy.series;
    }
    const krxNight = await fetchOracleNightFutures(env);
    if (krxNight) {
      futures.KRX_NIGHT = krxNight.price;
      futures.KRX_NIGHT_pct = krxNight.pct;
      futures.KRX_NIGHT_change = krxNight.change;
      futures.KRX_NIGHT_time = krxNight.time;
      futures.KRX_NIGHT_symbol = krxNight.symbol;
      futures.KRX_NIGHT_vol = krxNight.volume;
    }
    if (tnx) { futures.TNX = tnx.price; futures.TNX_pct = tnx.pct; }
    if (vix) { futures.VIX = vix.price; futures.VIX_pct = vix.pct; }
    if (jpy) { futures.JPY = jpy.price; futures.JPY_pct = jpy.pct; }
    if (cny) { futures.CNY = cny.price; futures.CNY_pct = cny.pct; }
    if (si)  { futures.SI  = si.price;  futures.SI_pct  = si.pct;  }
    if (hg)  { futures.HG  = hg.price;  futures.HG_pct  = hg.pct;  }
    if (sox) { futures.SOX = sox.price; futures.SOX_pct = sox.pct; }
    if (ixY) {
      indices.NASDAQ = { close: ixY.price, pct: ixY.pct, open: ixY.open };
    }
    if (!indices.KOSPI && ksY) indices.KOSPI = { close: ksY.price, pct: ksY.pct, open: ksY.open };
    if (!indices.KOSDAQ && kqY) indices.KOSDAQ = { close: kqY.price, pct: kqY.pct, open: kqY.open };
    const candles = {
      KOSPI: ksY ? ksY.ohlc : [],
      KOSDAQ: kqY ? kqY.ohlc : [],
      NASDAQ: ixY ? ixY.ohlc : []
    };

    const payload = JSON.stringify({
      dateKst: kst.date,
      updatedKst: kst.stamp,
      indices,
      investors,
      futures,
      candles,
      intradayTrail: { NQ: nq30, EWY: ewy30, KOSPI: ks30 },
      news,
      warnings
    });

    await cache.put(
      respCacheKey,
      new Response(payload, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=15' } })
    );

    return new Response(payload, { status: 200, headers });
  }
};
// === BEGIN STORY-BRANCH-WRITER RPC RELAY ===
export class StoryGeminiRelay extends WorkerEntrypoint {
  async hasKey() {
    return Boolean(this.env?.GEMINI_API_KEY && String(this.env.GEMINI_API_KEY).trim());
  }

  async suggest(req) {
    const apiKey = String(this.env?.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return { ok: false, reason: "API_KEY_MISSING", error: "GEMINI_API_KEY가 설정되어 있지 않습니다." };
    }

    const unitGuidelines = {
      sentence: "각 카드는 정확히 1문장(한국어 35~75자 내외)으로 간결하고 인상 깊게 작성하세요.",
      short: "각 카드는 자연스럽게 이어지는 2~3문장(한국어 110~200자 내외)으로 작성하세요.",
      paragraph: "각 카드는 밀도 있는 1문단(4~5문장, 한국어 240~360자 내외)으로 작성하세요.",
    };
    const unit = req?.unit === "sentence" || req?.unit === "paragraph" ? req.unit : "short";
    const paragraphs = Array.isArray(req?.paragraphs) ? req.paragraphs : [];
    const recent = paragraphs.slice(-8);
    const storySoFar =
      recent.length === 0
        ? "(아직 작성된 본문이 없습니다. 이야기의 첫 시작을 여는 매력적인 도입부 3가지를 제안해 주세요.)"
        : recent
            .map((p, idx) => `[문단 ${paragraphs.length - recent.length + idx + 1}]\n${p}`)
            .join("\n\n");

    const promptLines = [
      "당신은 한국어 소설·에세이 공동 집필 파트너입니다.",
      "사용자가 이어 쓰고 있는 글의 문체와 분위기를 해치지 않으면서, 바로 다음에 붙일 수 있는 서로 성격이 뚜렷하게 다른 3가지 선택지(A, B, C)를 제안하세요.",
      "",
      "[미니 설정집]",
      `- 제목: ${String(req?.title || "").trim() || "미정"}`,
      `- 장르·분위기: ${String(req?.settings?.genreMood || "").trim() || "자유 (자연스러운 문학 톤)"}`,
      `- 등장인물 메모: ${String(req?.settings?.characters || "").trim() || "미정"}`,
      `- 줄거리 메모: ${String(req?.settings?.plotNotes || "").trim() || "미정"}`,
      "",
      "[지금까지의 원고]",
      storySoFar,
      "",
      "[생성 규칙]",
      `- 분량: ${unitGuidelines[unit]}`,
      "- 3가지 카드는 반드시 아래 역할을 뚜렷하게 구분해야 합니다:",
      '  1) type: "A", label: "전개/사건" — 이야기를 앞으로 밀어주는 새로운 행동이나 사건',
      '  2) type: "B", label: "심리/묘사" — 인물의 감정, 내면, 공간의 분위기를 깊게 묘사',
      '  3) type: "C", label: "변수/반전" — 예상치 못한 대사, 갈등, 흐름의 전환',
      "- 각 카드의 summary는 20자 이내의 한국어 한 줄 요약으로 작성하세요.",
      "- 각 카드의 text에는 번호, 따옴표 감싸기, 메타 설명 없이 바로 원고에 들어갈 본문 문장만 작성하세요.",
    ];

    if (String(req?.hint || "").trim()) {
      promptLines.push(`- 사용자의 방향 힌트(반드시 자연스럽게 반영): "${String(req.hint).trim()}"`);
    }
    if (Number(req?.variation || 0) > 0) {
      promptLines.push(`- 재생성 요청(#${Number(req.variation)}): 직전과 겹치지 않는 새로운 전개·표현·관점으로 제안하세요.`);
    }

    const payload = {
      contents: [{ role: "user", parts: [{ text: promptLines.join("\n") }] }],
      generationConfig: {
        temperature: Number(req?.variation || 0) > 0 ? 1.0 : 0.85,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            cards: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  type: { type: "STRING", enum: ["A", "B", "C"] },
                  label: { type: "STRING" },
                  summary: { type: "STRING" },
                  text: { type: "STRING" },
                },
                required: ["type", "label", "summary", "text"],
              },
            },
          },
          required: ["cards"],
        },
      },
    };

    const models = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
    const defaultLabels = { A: "전개/사건", B: "심리/묘사", C: "변수/반전" };
    let lastError = "Gemini API 호출 실패";

    for (const model of models) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          lastError = `Gemini API 오류 (${model}, ${res.status}): ${errText.slice(0, 180)}`;
          continue;
        }
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!raw) {
          lastError = `Gemini 응답이 비어 있습니다 (${model})`;
          continue;
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed?.cards) || parsed.cards.length < 3) {
          lastError = `Gemini 응답에서 3개 카드를 파싱하지 못했습니다 (${model})`;
          continue;
        }
        const ordered = ["A", "B", "C"].map((t, idx) => {
          const found = parsed.cards.find((c) => c.type === t) || parsed.cards[idx];
          return {
            type: t,
            label: defaultLabels[t],
            summary: String(found?.summary || "").trim() || defaultLabels[t],
            text: String(found?.text || "").trim(),
          };
        });
        return { ok: true, model, cards: ordered };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return { ok: false, reason: "GEMINI_ERROR", error: lastError };
  }
}
// === END STORY-BRANCH-WRITER RPC RELAY ===