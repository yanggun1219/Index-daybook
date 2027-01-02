// 지수 관측소 v8.0 — 소프트 파스텔 미니멀 UI + 시간대별 시초가/종가 전용 예측 + 봉 차트 + 상세 서랍

const DEFAULT_WORKER_URL = 'https://index-daybook-live.yanggun1219.workers.dev';
const MARKET_LABELS = { KOSPI: '코스피', KOSDAQ: '코스닥', NASDAQ: '나스닥 종합' };


const RECENT_STOCKS_KEY = 'daybook_v10_recent';

function loadRecentStocks() {
  try {
    const arr = JSON.parse(safeRead(RECENT_STOCKS_KEY, '[]'));
    return Array.isArray(arr) ? arr.filter(x => x && (x.name || x.query)) : [];
  } catch (_) {
    return [];
  }
}

function saveRecentStocks(arr) {
  safeWrite(RECENT_STOCKS_KEY, JSON.stringify((arr || []).slice(0, 15)));
}

function recordRecentStock(name, query, code) {
  const nm = String(name || query || '').trim();
  const q = String(code || query || name || '').trim();
  if (!nm || !q) return;
  const list = loadRecentStocks().filter(x => x.name !== nm && x.query !== q);
  list.unshift({ name: nm, query: q, code: String(code || '').trim() });
  saveRecentStocks(list);
}

function removeRecentStock(name) {
  const list = loadRecentStocks().filter(x => x.name !== name && x.query !== name);
  saveRecentStocks(list);
  renderAll();
}

const FAV_STOCKS_KEY = 'daybook_v10_favs';

function loadFavStocks() {
  try {
    const arr = JSON.parse(safeRead(FAV_STOCKS_KEY, '[]'));
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch (_) {
    return [];
  }
}

function saveFavStocks(arr) {
  const uniq = [];
  for (const s of (arr || [])) {
    const t = String(s || '').trim();
    if (t && !uniq.includes(t)) uniq.push(t);
  }
  safeWrite(FAV_STOCKS_KEY, JSON.stringify(uniq.slice(0, 20)));
}

function toggleFavStock(name) {
  const target = String(name || '').trim();
  if (!target) return;
  const favs = loadFavStocks();
  const idx = favs.indexOf(target);
  if (idx >= 0) {
    favs.splice(idx, 1);
    saveFavStocks(favs);
    showToast(`관심종목에서 '${target}' 제외`);
  } else {
    favs.unshift(target);
    saveFavStocks(favs);
    showToast(`관심종목에 '${target}' 추가`);
  }
  if (loadFavStocks().length < 2) state.favReorderMode = false;
  renderAll();
}

function moveFavStock(name, delta) {
  const favs = loadFavStocks();
  const idx = favs.indexOf(name);
  if (idx < 0) return;
  const next = idx + delta;
  if (next < 0 || next >= favs.length) return;
  const [item] = favs.splice(idx, 1);
  favs.splice(next, 0, item);
  saveFavStocks(favs);
  renderAll();
}

function reorderFavStock(fromName, toName) {
  if (!fromName || !toName || fromName === toName) return;
  const favs = loadFavStocks();
  const fromIdx = favs.indexOf(fromName);
  const toIdx = favs.indexOf(toName);
  if (fromIdx < 0 || toIdx < 0) return;
  const [item] = favs.splice(fromIdx, 1);
  favs.splice(toIdx, 0, item);
  saveFavStocks(favs);
  renderAll();
}

const STOCK_PRESETS = [
  'SK하이닉스', '삼성전자', 'LG에너지솔루션', '현대차',
  'HD현대중공업', '셀트리온', 'KB금융', 'NAVER', '엔비디아', '테슬라'
];

function safeRead(key, fallback) {
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(key);
      if (v !== null && v !== '') return v;
    }
  } catch (_) {}
  return fallback;
}

function safeWrite(key, val) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch (_) {}
}

const state = {
  marketsData: typeof markets !== 'undefined' ? JSON.parse(JSON.stringify(markets)) : { KOSPI: [], KOSDAQ: [], NASDAQ: [] },
  tab: 'KOSPI', // KOSPI | KOSDAQ | NASDAQ | STOCK
  dark: safeRead('daybook_v8_theme', 'light') === 'dark',
  chartType: safeRead('daybook_v8_chart', 'candle'), // candle | line
  chartRange: safeRead('daybook_v11_chart_range', '3M'), // 3M | 6M | 1Y | ALL
  phaseOverride: null, // null (auto) | 'preopen' | 'intraday'
  drawerOpen: false,
  drawerTab: 'metrics', // metrics | news | sim | verify
  workerUrl: safeRead('daybook_worker_url', DEFAULT_WORKER_URL),
  liveUpdatedKst: '',
  liveIndices: {},
  liveInvestors: {},
  liveCandles: {},
  intradayTrail: {},
  currentForecast: null,
  currentPhaseResult: null,
  simValues: [],
  historyCache: {},
  // Stock observatory state
  stockQuery: safeRead('daybook_v8_stock', 'SK하이닉스'),
  stockLoading: false,
  stockReqSeq: 0,
  stockAbortCtrl: null,
  stockError: '',
  stockPayload: null,
  stockAnalysis: null,
  stockPhaseResult: null,
  scoreDeltas: {},
  lastTrendHist: {},
  aiBriefLoading: false,
  aiBriefCache: {},
  aiBriefError: '',
  quickEntrySide: null,
  favReorderMode: false,
  scanLoading: false,
  scanData: null,
  scanError: '',
  stockListTab: 'preset', // 'preset' | 'recent'
  picksMarket: 'KR',
  picksFilter: 'ALL', // 'KR' | 'US'
  statsSort: 'winRate', // 'winRate' | 'avgRet' | 'n'
  statsExpanded: false,
  lastDayTab: 'KOSPI',
  swingSubTab: 'SCORE',
  swingMarket: 'ALL',
  swingFilter: 'ALL',
  swingSearch: '',
  swingData: null,
  swingUsData: null,
  swingLoading: false,
  swingError: '',
  eventsData: null,
  eventFormOpen: false,
  eventShowPast: false,
  holdingsFilter: 'ALL',
  picksData: null,
  picksUsData: null,
  picksLoading: false,
  picksError: '',
  autoLive: safeRead('daybook_v9_autolive', '1') === '1',
  lastTickPrice: null,
  holdingsPin: safeRead('daybook_v11_holdings_pin', ''),
  holdingsData: null,
  holdingsLoading: false,
  holdingsError: '',
  holdingsSimOpen: {},
  holdingsSimAmt: {},
  holdingsLiveProfiles: {},
  holdingsLiveSwing: {},
  holdingsLiveSwingFetching: {},
  holdingsLiveBusy: false,
  holdingsLiveTs: 0,
  alertsOpen: false,
  alertsFilter: 'ALL',
  alertsList: [],
  alertsLoading: false,
  alertsUpdatedKst: '',
  alertsError: '',
  alertsLastSeenTs: Number(safeRead('daybook_v1122_alerts_seen', '0')) || 0,
  alertsLatestKnownId: '',
  pushSupported: false,
  pushSubscribed: false,
  pushBusy: false,
  pushNote: ''
};

function getScoreHistory(scoreKey) {
  try {
    const raw = safeRead('daybook_v8_score_hist', '{}');
    const store = JSON.parse(raw) || {};
    return Array.isArray(store[scoreKey]) ? store[scoreKey] : [];
  } catch (_) { return []; }
}

function recordScoreDelta(scoreKey, newScore) {
  if (!Number.isFinite(newScore)) return null;
  let store = {};
  try {
    const raw = safeRead('daybook_v8_prev_scores', '{}');
    store = JSON.parse(raw) || {};
  } catch (_) { store = {}; }
  const prev = Number.isFinite(Number(store[scoreKey])) ? Number(store[scoreKey]) : null;
  const delta = prev !== null ? newScore - prev : null;
  if (delta !== null && delta !== 0) {
    state.scoreDeltas[scoreKey] = delta;
  } else if (state.scoreDeltas[scoreKey] === undefined) {
    state.scoreDeltas[scoreKey] = delta;
  }
  store[scoreKey] = newScore;
  try { safeWrite('daybook_v8_prev_scores', JSON.stringify(store)); } catch (_) {}

  // Append to recent 10-point score history (dedup if unchanged within 10 min)
  try {
    const rawH = safeRead('daybook_v8_score_hist', '{}');
    const hStore = JSON.parse(rawH) || {};
    const list = Array.isArray(hStore[scoreKey]) ? hStore[scoreKey] : [];
    const now = Date.now();
    const last = list.length ? list[list.length - 1] : null;
    if (!last || last.s !== newScore || (now - (last.t || 0)) >= 10 * 60 * 1000) {
      list.push({ t: now, s: newScore });
      hStore[scoreKey] = list.slice(-10);
      safeWrite('daybook_v8_score_hist', JSON.stringify(hStore));
    }
  } catch (_) {}
  return state.scoreDeltas[scoreKey];
}

function renderScoreTrend(scoreKey, currentScore, c) {
  const row = document.getElementById('score-trend-row');
  const lbl = document.getElementById('score-trend-label');
  const svg = document.getElementById('score-trend-svg');
  if (!row || !lbl || !svg) return;
  row.style.borderColor = state.dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)';

  // 1순위: 서버 30분봉(최근 5시간) 실제 시세 궤적으로 방향 점수 흐름 재현
  let hist = [];
  const trail = state.intradayTrail || {};
  const isStock = state.tab === 'STOCK';
  const baseP = isStock
    ? (state.stockAnalysis ? state.stockAnalysis.p : 0.5)
    : (state.currentForecast ? state.currentForecast.p : 0.5);
  const pr = isStock ? state.stockPhaseResult : state.currentPhaseResult;
  const phase = pr ? pr.phase : 'preopen';
  const isUs = isStock ? (state.stockPayload && !state.stockPayload.isKr) : (state.tab === 'NASDAQ');

  if (phase === 'preopen') {
    const nqArr = Array.isArray(trail.NQ) ? trail.NQ : [];
    const ewyArr = Array.isArray(trail.EWY) ? trail.EWY : [];
    const len = isUs ? nqArr.length : Math.max(nqArr.length, ewyArr.length);
    if (len >= 2 && typeof computePhaseForecast === 'function') {
      for (let k = 0; k < len; k++) {
        const nqV = nqArr.length ? nqArr[Math.min(nqArr.length - 1, Math.floor((k / len) * nqArr.length))] : NaN;
        const ewyV = ewyArr.length ? ewyArr[Math.min(ewyArr.length - 1, Math.floor((k / len) * ewyArr.length))] : NaN;
        const sim = computePhaseForecast(baseP, {
          phase: 'preopen',
          isUs,
          isStock,
          sector: isStock && state.stockPayload ? state.stockPayload.sector : undefined,
          marketKey: isUs ? 'NASDAQ' : 'KOSPI',
          nqPct: nqV,
          ewyPct: ewyV
        });
        hist.push(sim.dirScore);
      }
      if (Number.isFinite(currentScore)) hist[hist.length - 1] = currentScore;
    }
  } else {
    const ksArr = Array.isArray(trail.KOSPI) ? trail.KOSPI : [];
    if (!isUs && !isStock && ksArr.length >= 2) {
      const firstV = ksArr[0];
      for (let k = 0; k < ksArr.length; k++) {
        const rel = ksArr[k] - firstV;
        const prog = 0.1 + 0.8 * (k / Math.max(1, ksArr.length - 1));
        const pOpen = sigmoid((rel / 1.2) * 1.35);
        const pMix = (0.35 + 0.55 * prog) * pOpen + (1 - (0.35 + 0.55 * prog)) * baseP;
        hist.push(Math.max(-100, Math.min(100, Math.round((pMix - 0.5) * 200))));
      }
      if (Number.isFinite(currentScore)) hist[hist.length - 1] = currentScore;
    }
  }

  // 2순위 폴백: 로컬 스냅샷 누적 기록
  if (hist.length < 2) {
    hist = getScoreHistory(scoreKey).map(x => Number(x.s)).filter(Number.isFinite);
    if (!hist.length && Number.isFinite(currentScore)) hist.push(currentScore);
  }
  hist = hist.slice(-10);
  if (hist.length) state.lastTrendHist[scoreKey] = hist.slice();
  if (!hist.length) {
    lbl.textContent = '기록 대기';
    lbl.style.color = c.muted;
    svg.innerHTML = '';
    return;
  }

  // Compute trend label from recent movement
  let trendText = '첫 기록 저장됨';
  let trendCol = c.muted;
  if (hist.length >= 2) {
    const first = hist[Math.max(0, hist.length - 4)];
    const last = hist[hist.length - 1];
    const diff = last - first;
    if (diff >= 6) { trendText = '상승 힘 강화 ↗'; trendCol = c.up; }
    else if (diff > 0) { trendText = '완만히 상승 ↗'; trendCol = c.up; }
    else if (diff <= -6) { trendText = '하락 압력 확대 ↘'; trendCol = c.down; }
    else if (diff < 0) { trendText = '완만히 하락 ↘'; trendCol = c.down; }
    else { trendText = '흐름 유지 →'; trendCol = c.flat; }
  }
  lbl.textContent = trendText;
  lbl.style.color = trendCol;

  // Draw 0-centered mini bars (up to 10 slots, right-aligned so latest is always rightmost)
  const W = 210, H = 36, midY = 18;
  const slots = 10;
  const step = W / slots;
  const barW = 12;
  const baseCol = state.dark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.16)';
  let html = `<line x1="0" y1="${midY}" x2="${W}" y2="${midY}" stroke="${baseCol}" stroke-width="1" stroke-dasharray="3 3" />`;

  const offset = slots - hist.length;
  hist.forEach((sc, idx) => {
    const slotIdx = offset + idx;
    const x = slotIdx * step + (step - barW) / 2;
    const mag = Math.max(3, (Math.abs(sc) / 100) * (midY - 3));
    const y = sc >= 0 ? midY - mag : midY;
    const isLatest = idx === hist.length - 1;
    const col = sc > 0 ? c.up : sc < 0 ? c.down : c.flat;
    const op = isLatest ? '1' : (0.38 + 0.45 * (idx / Math.max(1, hist.length - 1))).toFixed(2);
    html += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${mag.toFixed(1)}" rx="3" fill="${col}" opacity="${op}" />`;
    if (isLatest) {
      const dotY = sc >= 0 ? y - 1 : y + mag + 1;
      html += `<circle cx="${(x + barW / 2).toFixed(1)}" cy="${Math.max(3, Math.min(H - 3, dotY)).toFixed(1)}" r="2.8" fill="${col}" />`;
    }
  });
  svg.innerHTML = html;
}

let toastTimer = null;
function showToast(msg, isErr) {
  const el = document.getElementById('toast-box');
  if (!el) return;
  el.textContent = msg;
  el.style.backgroundColor = isErr ? '#E11D48' : (state.dark ? '#F8FAFC' : '#111827');
  el.style.color = isErr ? '#FFFFFF' : (state.dark ? '#0F172A' : '#FFFFFF');
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function getColors() {
  const d = state.dark;
  return {
    up: d ? '#FF5A6E' : '#E11D48',
    down: d ? '#4DA3FF' : '#2563EB',
    flat: d ? '#94A3B8' : '#64748B',
    bg: d ? '#11141B' : '#F4F6F8',
    card: d ? '#191D26' : '#FFFFFF',
    tile: d ? '#222734' : '#F8FAFC',
    border: d ? '#262C3A' : '#E5E7EB',
    text: d ? '#F8FAFC' : '#111827',
    muted: d ? '#94A3B8' : '#64748B'
  };
}

function getBrandSvg() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none">
    <rect x="4" y="10" width="4" height="10" rx="1.5" fill="#FFFFFF" opacity="0.55"/>
    <rect x="10" y="6" width="4" height="14" rx="1.5" fill="#FFFFFF" opacity="0.8"/>
    <rect x="16" y="3" width="4" height="17" rx="1.5" fill="#FFFFFF"/>
  </svg>`;
}

function getSignalSvg(dir, color) {
  if (dir === 'up') {
    return `<svg width="26" height="26" viewBox="0 0 24 24" fill="none">
      <path d="M5 16L10.5 10.5L14 14L19.5 7.5" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M14.5 7.5H19.5V12.5" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  if (dir === 'down') {
    return `<svg width="26" height="26" viewBox="0 0 24 24" fill="none">
      <path d="M5 8L10.5 13.5L14 10L19.5 16.5" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M14.5 16.5H19.5V11.5" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  return `<svg width="26" height="26" viewBox="0 0 24 24" fill="none">
    <path d="M4.5 12H19.5" stroke="${color}" stroke-width="2.8" stroke-linecap="round"/>
    <circle cx="12" cy="12" r="3.5" fill="${color}"/>
  </svg>`;
}

function fmtEok(v) {
  if (!Number.isFinite(v)) return '대기';
  return (v > 0 ? '+' : '') + fmtNum(v, 0) + '억';
}
function fmtQty(v) {
  if (!Number.isFinite(v)) return '대기';
  const a = Math.abs(v);
  if (a >= 10000) return (v > 0 ? '+' : '-') + (a / 10000).toFixed(1) + '만주';
  return (v > 0 ? '+' : '') + fmtNum(v, 0) + '주';
}

function fmtNum(v, decimals) {
  if (!Number.isFinite(v)) return '-';
  return v.toLocaleString('ko-KR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtSigned(v, suffix) {
  if (!Number.isFinite(v)) return '-';
  return (v > 0 ? '+' : '') + v.toFixed(2) + (suffix || '%');
}

function computeActiveIndex() {
  const key = state.tab;
  const rows = state.marketsData[key] || [];
  let lv = -1;
  for (let i = 24; i < rows.length; i++) {
    if (adjacent(rows[i - 1], rows[i])) lv = i;
  }
  if (lv < 0) {
    state.currentForecast = null;
    state.currentPhaseResult = null;
    return;
  }

  let f = forecastSingleDay(rows, lv, key, state.marketsData, 1);
  const newsObj = state.marketsData.NEWS || {};
  const futObj = state.marketsData.FUTURES || {};
  const newsScore = Number.isFinite(newsObj.sentiment) ? newsObj.sentiment : 0;
  const krFut = Number.isFinite(futObj.K200_pct) ? futObj.K200_pct : 0;
  const krBasis = Number.isFinite(futObj.K200_basis) ? futObj.K200_basis : 0;
  f = applyNewsOverlay(f, newsScore, key, true);
  const k200Fresh = typeof isK200DaySessionKst === 'function' ? isK200DaySessionKst(Date.now()) : true;
  f = applyKrFuturesOverlay(f, krFut, krBasis, key, k200Fresh);
  if (typeof applyWeekendOilOverlay === 'function') {
    f = applyWeekendOilOverlay(f, futObj.CL_pct, Boolean(futObj.CL_weekend), true);
  }
  state.currentForecast = f;
  state.simValues = f && f.rawFeats ? f.rawFeats.slice() : [];

  const autoInfo = detectSessionPhase(key, Date.now());
  const activePhase = state.phaseOverride || autoInfo.phase;
  const curRow = rows[lv];
  const liveIdx = state.liveIndices[key] || {};
  const curPrice = Number.isFinite(liveIdx.close) ? liveIdx.close : curRow[1];
  const todayOpen = Number.isFinite(liveIdx.open)
    ? liveIdx.open
    : (state.liveCandles[key] && state.liveCandles[key].length ? state.liveCandles[key][state.liveCandles[key].length - 1][1] : null);

  const liveNasdaqPct = state.liveIndices.NASDAQ && Number.isFinite(state.liveIndices.NASDAQ.pct) ? state.liveIndices.NASDAQ.pct : NaN;
  const fxNow = state.liveIndices && Number.isFinite(state.liveIndices.USDKRW) ? state.liveIndices.USDKRW : NaN;
  const prevFx = curRow && Number.isFinite(curRow[3]) && curRow[3] > 0 ? curRow[3] : NaN;
  const fxPct = Number.isFinite(fxNow) && Number.isFinite(prevFx) ? ((fxNow / prevFx) - 1) * 100 : NaN;
  state.currentPhaseResult = computePhaseForecast(f ? f.p : 0.5, {
    phase: activePhase,
    isUs: key === 'NASDAQ',
    marketKey: key,
    progress: autoInfo.progress,
    vol: f ? f.vol : 1.3,
    curPrice,
    todayOpen,
    krxNightPct: futObj.KRX_NIGHT_pct,
    ewyPct: futObj.EWY_pct,
    nqPct: futObj.NQ_pct,
    ixicPct: liveNasdaqPct,
    esPct: futObj.ES_pct,
    fxPct,
    tnxPct: futObj.TNX_pct,
    btcPct: futObj.BTC_pct,
    jpyPct: futObj.JPY_pct,
    cnyPct: futObj.CNY_pct,
    siPct: futObj.SI_pct,
    hgPct: futObj.HG_pct,
    soxPct: futObj.SOX_pct,
    vix: futObj.VIX,
    aiNewsScore: (newsObj.sentimentSource === 'ai' && Number.isFinite(newsObj.sentiment)) ? newsObj.sentiment : NaN,
    k200Pct: futObj.K200_pct,
    investor: state.liveInvestors[key] || null,
    futFrgnEok: (key === 'KOSPI' && state.liveInvestors.FUTURES && Number.isFinite(state.liveInvestors.FUTURES.frgn)) ? state.liveInvestors.FUTURES.frgn : NaN
  });
}

function getCandlesForView() {
  if (state.tab === 'STOCK') {
    const p = state.stockPayload;
    if (!p || !Array.isArray(p.rows) || !p.rows.length) return [];
    return p.rows.slice(-18).map((r, idx, arr) => {
      const prevC = idx > 0 ? arr[idx - 1][1] : r[1];
      const o = Number.isFinite(r[3]) ? r[3] : prevC;
      const cl = r[1];
      const h = Number.isFinite(r[4]) ? r[4] : Math.max(o, cl) * 1.004;
      const l = Number.isFinite(r[5]) ? r[5] : Math.min(o, cl) * 0.996;
      return [r[0].slice(5), o, h, l, cl];
    });
  }
  const key = state.tab;
  if (Array.isArray(state.liveCandles[key]) && state.liveCandles[key].length >= 5) {
    return state.liveCandles[key].slice(-18);
  }
  const rows = state.marketsData[key] || [];
  return rows.slice(-18).map((r, idx, arr) => {
    const prevC = idx > 0 ? arr[idx - 1][1] : r[1];
    const o = prevC;
    const cl = r[1];
    const spread = Math.max(Math.abs(cl - o) * 0.35, cl * 0.003);
    return [r[0].slice(5), o, Math.max(o, cl) + spread, Math.min(o, cl) - spread, cl];
  });
}

function getNxtPrePct(data) {
  if (!data || !data.isKr || data.sessionTag !== 'NXT 프리장') return NaN;
  const last = data.rows && data.rows.length ? data.rows[data.rows.length - 1] : null;
  return last && Number.isFinite(last[2]) ? last[2] : NaN;
}

function buildForecastCandle(candles, todayOpen, isIntraday, displayPrice) {
  if (!candles.length) return null;
  const isStock = state.tab === 'STOCK';
  const pr = isStock ? state.stockPhaseResult : state.currentPhaseResult;
  if (!pr) return null;
  const lastClose = candles[candles.length - 1][4];
  const liveIdxClose = (!isStock && state.liveIndices[state.tab] && Number.isFinite(state.liveIndices[state.tab].close) && state.liveIndices[state.tab].close > 0)
    ? state.liveIndices[state.tab].close
    : NaN;
  const effectiveClose = (Number.isFinite(displayPrice) && displayPrice > 0)
    ? displayPrice
    : (Number.isFinite(liveIdxClose) ? liveIdxClose : lastClose);
  const isNxtPreStock = isStock && !isIntraday && state.stockPayload && state.stockPayload.isKr && state.stockPayload.sessionTag === 'NXT 프리장';
  let basePrice = (isIntraday && Number.isFinite(todayOpen) && todayOpen > 0) ? todayOpen : effectiveClose;
  if (isNxtPreStock) {
    // NXT 프리장(08:00~08:59)에는 마지막 봉이 이미 NXT 실시간가이므로, 09:00 KRX 시초가 갭 이중 반영 방지를 위해 전일 종가 기준 사용
    if (candles.length >= 2 && Number.isFinite(candles[candles.length - 2][4]) && candles[candles.length - 2][4] > 0) {
      basePrice = candles[candles.length - 2][4];
    } else {
      const nxtPct = getNxtPrePct(state.stockPayload);
      if (Number.isFinite(nxtPct) && nxtPct > -99) basePrice = lastClose / (1 + nxtPct / 100);
    }
  }
  if (!Number.isFinite(basePrice) || basePrice <= 0) return null;

  let lowPct = -1.8;
  let highPct = 1.8;
  if (!isStock && state.currentForecast) {
    if (Number.isFinite(state.currentForecast.low)) lowPct = state.currentForecast.low;
    if (Number.isFinite(state.currentForecast.high)) highPct = state.currentForecast.high;
  } else if (isStock && state.stockAnalysis) {
    if (Number.isFinite(state.stockAnalysis.low)) lowPct = state.stockAnalysis.low;
    if (Number.isFinite(state.stockAnalysis.high)) highPct = state.stockAnalysis.high;
    else if (Number.isFinite(state.stockAnalysis.vol10)) {
      lowPct = -1.28 * state.stockAnalysis.vol10;
      highPct = 1.28 * state.stockAnalysis.vol10;
    }
  }
  const sc = Number.isFinite(pr.dirScore) ? pr.dirScore : Math.round((pr.p - 0.5) * 200);
  const shiftPct = Number.isFinite(pr.expectedShiftPct) ? pr.expectedShiftPct : 0;
  const span = Math.max(Math.abs(lowPct), Math.abs(highPct), isStock ? 2.5 : 1.2);
  // 장전 야간 갭/NXT 이동폭(shiftPct)을 중심에 반영해 실제 예상 범위가 현실적으로 따라오도록 보정
  const adjLowPct = Math.min(lowPct + shiftPct * 0.75, shiftPct - span * 0.35);
  const adjHighPct = Math.max(highPct + shiftPct * 0.75, shiftPct + span * 0.35);
  let expPct = shiftPct + (sc / 100) * span * (isNxtPreStock ? 0.14 : 0.35);
  // 방향(상승/하락)과 예상 가격 부호 일치 보장 (하락 예정인데 기준가보다 높게 나오는 모순 방지)
  if (pr.dir === 'down' && expPct >= -0.05) expPct = -Math.max(0.15, Math.abs(sc) / 100 * span * 0.25);
  if (pr.dir === 'up' && expPct <= 0.05) expPct = Math.max(0.15, Math.abs(sc) / 100 * span * 0.25);
  const predLow = basePrice * (1 + Math.min(adjLowPct, expPct) / 100);
  const predHigh = basePrice * (1 + Math.max(adjHighPct, expPct) / 100);
  const predClose = basePrice * (1 + expPct / 100);
  return {
    open: basePrice,
    high: predHigh,
    low: predLow,
    close: predClose,
    lowPct: Number(adjLowPct.toFixed(2)),
    highPct: Number(adjHighPct.toFixed(2)),
    dir: pr.dir
  };
}

let _tvChartInst = null;
let _tvChartRo = null;

function getTvBarsForView() {
  const map = new Map();
  const pushRow = (dStr, o, h, l, c, hasRealOhlc = false) => {
    const s = String(dStr || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return;
    const cv = Number(c);
    if (!Number.isFinite(cv) || cv <= 0) return;
    const sane = (v) => Number.isFinite(Number(v)) && Number(v) > cv * 0.45 && Number(v) < cv * 1.85;
    const ov = sane(o) ? Number(o) : cv;
    const hv = sane(h) ? Math.max(Number(h), ov, cv) : Math.max(ov, cv);
    const lv = sane(l) ? Math.min(Number(l), ov, cv) : Math.min(ov, cv);
    map.set(s, { time: s, open: ov, high: hv, low: lv, close: cv, _realOhlc: hasRealOhlc });
  };
  if (state.tab === 'STOCK') {
    // 개별 종목 rows: [date, close, pct, open, high, low] (최대 500거래일 = 약 2년)
    const rows = (state.stockPayload && Array.isArray(state.stockPayload.rows)) ? state.stockPayload.rows.slice(-500) : [];
    rows.forEach((r, idx) => {
      const prevC = idx > 0 ? Number(rows[idx - 1][1]) : Number(r[1]);
      const hasOhlc = Number.isFinite(Number(r[3])) && Number(r[3]) > 0 && Number.isFinite(Number(r[4])) && Number.isFinite(Number(r[5]));
      pushRow(r[0], r[3] || prevC, r[4] || r[1], r[5] || r[1], r[1], hasOhlc);
    });
  } else {
    // 지수(KOSPI/KOSDAQ/NASDAQ) rows: [date, close, pct, fx(환율), breadth, flow(수급)]
    // r[3]은 환율, r[5]는 외인수급이므로 절대 OHLC로 읽지 않고 전일종가->당일종가 정상 봉으로 구성
    const rows = Array.isArray(state.marketsData[state.tab]) ? state.marketsData[state.tab].slice(-500) : [];
    rows.forEach((r, idx) => {
      const cl = Number(r[1]);
      const prevC = idx > 0 && Number(rows[idx - 1][1]) > 0 ? Number(rows[idx - 1][1]) : cl;
      pushRow(r[0], prevC, Math.max(prevC, cl), Math.min(prevC, cl), cl, false);
    });
    const lvIdx = state.liveIndices && state.liveIndices[state.tab];
    if (lvIdx && Number.isFinite(Number(lvIdx.close)) && Number(lvIdx.close) > 0) {
      const dtToday = (state.liveUpdatedKst || '').slice(0, 10) || new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dtToday)) {
        const hasLiveOhlc = Number.isFinite(Number(lvIdx.open)) && Number(lvIdx.open) > 0 && Number.isFinite(Number(lvIdx.high)) && Number.isFinite(Number(lvIdx.low));
        pushRow(dtToday, lvIdx.open || lvIdx.close, lvIdx.high || lvIdx.close, lvIdx.low || lvIdx.close, lvIdx.close, hasLiveOhlc);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.time.localeCompare(b.time));
}

// KB 보유종목 조회 + 스윙/장기 익절·방어선 공통 계산기 (트레이딩뷰 차트 ↔ 보유 카드 100% 일치)
function findKbHoldingForCode(cd) {
  const hd = state.holdingsData;
  if (!hd) return null;
  const key = String(cd || '').trim().toUpperCase();
  if (!key) return null;
  const ltSet = new Set(Array.isArray(hd.meta && hd.meta.long_term) ? hd.meta.long_term.map(x => String(x).trim().toUpperCase()) : []);
  const krHit = (Array.isArray(hd.holdings) ? hd.holdings : []).find(h => String(h.code || '').trim().toUpperCase() === key);
  if (krHit) {
    return {
      avgPrice: Number(krHit.avg_price || 0),
      curPrice: Number(krHit.cur_price || krHit.avg_price || 0),
      isUs: false,
      isLongTerm: ltSet.has(key),
    };
  }
  const usHit = (Array.isArray(hd.us_holdings) ? hd.us_holdings : []).find(h => String(h.code || '').trim().toUpperCase() === key);
  if (usHit) {
    return {
      avgPrice: Number(usHit.avg_price || 0),
      curPrice: Number(usHit.cur_price || usHit.avg_price || 0),
      isUs: true,
      isLongTerm: true,
    };
  }
  return null;
}

function computeSwingActionPlan(sw, avgP = 0, liveCurP = 0, isUs = false, isLongTerm = false, isDark = false, inEventSellWindow = false) {
  const mt = (sw && sw.metrics) || {};
  const curPx = liveCurP > 0 ? liveCurP : Number((sw && sw.price) || 0);
  const ma20 = Number(mt.ma20 || 0);
  const ma10 = Number(mt.ma10 || 0) || (curPx > 0 && ma20 > 0 ? (curPx + ma20) / 2 : 0);
  const ma60 = Number(mt.ma60 || 0);
  const ma120 = Number(mt.ma120 || 0);
  const atr14 = Math.max(1.2, Math.min(6.5, Number(mt.atr14_pct || 2.8)));
  const tsDropPct = Number(Math.max(3.5, Math.min(8.0, atr14 * 1.8)).toFixed(1));
  const disp20 = Number(mt.disp20_pct || 0);
  const pocPx = Number((sw && sw.poc_price) || mt.poc_price || 0);
  const scoreVal = Number(sw && sw.score);
  const scoreDelta = Number((sw && sw.score_delta) || 0);
  const fmtR = (v, mode) => isUs ? Number(v.toFixed(2)) : roundKrxJs(v, mode);
  const overheatPct = Math.max(11.0, Math.min(17.0, atr14 * 4.5));
  const overheat20 = ma20 > 0 ? fmtR(ma20 * (1 + overheatPct / 100), 'down') : 0;
  const pnlCur = (avgP > 0 && curPx > 0) ? ((curPx / avgP) - 1) * 100 : 0;

  const below120 = ma120 > 0 && curPx > 0 && curPx < ma120;
  const below60 = ma60 > 0 && curPx > 0 && curPx < ma60;
  const scoreDrop = Number.isFinite(scoreDelta) && scoreDelta <= -15;
  const scoreWeak = Number.isFinite(scoreVal) && scoreVal > 0 && scoreVal < 40;
  const severeDanger = (below120 && below60) || scoreDrop || scoreWeak;

  let effStatus = sw.status;
  let effStatusLbl = sw.status_label;
  let effExtra = sw.exit_reason ? ` · ${sw.exit_reason}` : '';
  if (isLongTerm && effStatus === 'EXIT' && !severeDanger) {
    effStatus = 'HOLD';
    effStatusLbl = '● 단기 조정';
    effExtra = ma120 > 0 ? ' · 120일선 지지' : ' · 추세 관찰';
  } else if (isLongTerm && severeDanger) {
    effStatus = 'EXIT';
    effStatusLbl = '⚠ 위험 신호';
    effExtra = below120 ? ' · 120일 장기선 이탈' : (scoreDrop ? ' · 점수 급락' : ' · 추세 약화');
  }

  const stop60 = Number(sw.stop_ma60 || 0);
  let tp1Px = Number(sw.tp1_price || 0);
  let tp1Note = String(sw.tp1_note || '').replace('손익비 2R', '위험대비 2배(2R)');
  if (!(tp1Px > curPx) && curPx > 0) {
    const riskP = (stop60 > 0 && stop60 < curPx) ? Math.max(4.5, Math.min(14.0, ((curPx - stop60) / curPx) * 100)) : Math.max(5.0, atr14 * 2.5);
    const tp2r = curPx * (1 + Math.max(9.0, Math.min(28.0, riskP * 2)) / 100);
    const dd52 = Number(mt.dd52_pct);
    const hi52 = (Number.isFinite(dd52) && dd52 > -90) ? (curPx / (1 + dd52 / 100)) : 0;
    if (hi52 >= curPx * 1.07 && hi52 <= tp2r * 1.03) {
      tp1Px = fmtR(hi52, 'down');
      tp1Note = '52주 고점';
    } else {
      tp1Px = fmtR(tp2r, 'up');
      tp1Note = '위험대비 2배(2R)';
    }
  }

  let tpTitle = '1차 익절(50%)';
  let tpShort = '1차익절';
  let isModestExit = false;
  if (isLongTerm && avgP > 0 && (!(tp1Px > avgP * 1.02))) {
    const minGainPct = Math.min(9.0, Math.max(3.0, atr14 * 1.5));
    const baseTarget = Math.max(ma20 > avgP * 1.02 ? ma20 : 0, avgP * (1 + minGainPct / 100));
    tp1Px = fmtR(baseTarget, 'up');
    tp1Note = '본전+약수익';
    tpTitle = '약수익 탈출';
    tpShort = '약수익탈출';
    isModestExit = true;
  }

  const pctFromAvg = (px) => {
    if (!(avgP > 0 && px > 0)) return '';
    const p = ((px / avgP) - 1) * 100;
    return `평단 ${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
  };

  const inPeakZone = isLongTerm && !severeDanger && curPx > 0
    && ((overheat20 > 0 && curPx >= overheat20 && pnlCur >= 8.0) || (pnlCur >= 18.0 && disp20 >= 11.0));

  let tpPnlTxt = (avgP > 0 && tp1Px > 0) ? pctFromAvg(tp1Px) : (tp1Note || '50% 익절');
  // 장기·미국 보유(소수정예 전량 관리 기준):
  // 1) 위험 신호 구간 → 50% 분할 대신 현실적 반등 목표가에서 '반등 전량 탈출'
  // 2) 안전·수익 구간 → 데이터 기반 '고점 경계선' (과열 진입 시 '🔥 고점 경계 진입')
  if (isLongTerm && severeDanger) {
    const floorExit = Math.max(avgP > 0 ? avgP * 1.03 : 0, curPx > 0 ? curPx * 1.03 : 0);
    const capRebound = avgP > 0 ? fmtR(avgP * (1 + Math.max(6.0, Math.min(12.0, atr14 * 2.5)) / 100), 'up') : tp1Px;
    const reboundCands = [
      tp1Px > 0 ? tp1Px : 0,
      (ma60 > 0 && (avgP <= 0 || ma60 >= avgP * 1.02) && ma60 >= curPx * 1.02) ? fmtR(ma60, 'down') : 0,
      capRebound > 0 ? capRebound : 0,
    ].filter(v => v > 0);
    if (reboundCands.length) {
      tp1Px = fmtR(Math.max(floorExit, Math.min(...reboundCands)), 'up');
    }
    tpTitle = '반등 전량 탈출';
    tpShort = '반등탈출';
    tp1Note = '위험구간 교체';
    tpPnlTxt = (avgP > 0 && tp1Px > 0) ? `${pctFromAvg(tp1Px)} · 전량교체` : '반등 시 전량교체';
  } else if (isLongTerm && !severeDanger && !isModestExit) {
    if (inEventSellWindow) {
      tpTitle = '전량 익절 목표';
      tpShort = '전량익절';
      tp1Note = '이벤트 창구';
      tpPnlTxt = (avgP > 0 && tp1Px > 0) ? `${pctFromAvg(tp1Px)} · 이벤트 창구` : '이벤트 창구';
    } else if (inPeakZone) {
      tpTitle = '🔥 고점 경계 진입';
      tpShort = '고점경계';
      tp1Px = fmtR(Math.max(curPx, overheat20), 'down');
      tp1Note = '고점 과열 주의';
      tpPnlTxt = (avgP > 0 && tp1Px > 0) ? `${pctFromAvg(tp1Px)} · 매도 검토` : '과열 구간 매도검토';
    } else {
      const peakFloor = Math.max(curPx * 1.03, avgP > 0 ? avgP * 1.08 : 0);
      const peakCands = [tp1Px];
      if (overheat20 >= peakFloor) peakCands.push(overheat20);
      const chosenPeak = Math.min(...peakCands.filter(v => v > 0));
      if (chosenPeak > 0) tp1Px = chosenPeak;
      tpTitle = '고점 경계선';
      tpShort = '고점경계';
      tp1Note = (overheat20 > 0 && tp1Px === overheat20) ? '이격·고점 경계' : (tp1Note || '이격·고점 경계');
      tpPnlTxt = (avgP > 0 && tp1Px > 0) ? `${pctFromAvg(tp1Px)} · 넘으면 매도검토` : '넘으면 매도검토';
    }
  }

  let slTitle = '60일선 손절';
  let slShort = '60일손절';
  let slPx = stop60;
  let slColor = isDark ? '#60A5FA' : '#2563EB';
  let slSub = '종가 이탈';

  // 단계별 방어선: 고점권 10일선(🔥 고점 지킴선) → 60일선(수익 지킴선) → 120일선(안심 기준선) / 위험 시 손절 기준선
  if (isLongTerm && !severeDanger && avgP > 0 && (inPeakZone || pnlCur >= 15.0) && ma10 > avgP * 1.03 && curPx > ma10) {
    slTitle = '🔥 고점 지킴선';
    slShort = '고점지킴';
    slPx = fmtR(ma10, 'down');
    slColor = isDark ? '#FB923C' : '#EA580C';
    slSub = `${pctFromAvg(slPx)} · 10일선 이탈매도`;
  } else if (avgP > 0 && curPx > stop60 && stop60 > avgP * 1.005) {
    slTitle = '수익 지킴선';
    slShort = '수익지킴';
    slPx = stop60;
    slColor = isDark ? '#FBBF24' : '#D97706';
    slSub = `${pctFromAvg(slPx)} · 60일선`;
  } else if (isLongTerm && !severeDanger) {
    const ltBuf = Math.min(6.5, Math.max(1.8, atr14 * 0.9));
    const refCap = (avgP > 0 && curPx > 0) ? Math.min(avgP, curPx) : (avgP || curPx);
    const ma120Sup = ma120 > 0 ? fmtR(ma120 * (1 - ltBuf / 100), 'down') : 0;
    const pocSup = (pocPx > 0 && refCap > 0 && pocPx < refCap && pocPx >= refCap * 0.78)
      ? fmtR(pocPx * (1 - Math.min(3.5, atr14 * 0.5) / 100), 'down') : 0;
    const atrFloor = refCap > 0 ? fmtR(refCap * (1 - Math.min(15.0, Math.max(4.5, atr14 * 2.3)) / 100), 'down') : 0;
    slTitle = '안심 기준선';
    slShort = '안심기준';
    let basisLbl = '120일선';
    if (ma120Sup > 0 && (refCap <= 0 || ma120Sup < refCap)) {
      slPx = ma120Sup;
      basisLbl = '120일선';
    } else if (pocSup > 0) {
      slPx = pocSup;
      basisLbl = '매물대';
    } else if (atrFloor > 0) {
      slPx = atrFloor;
      basisLbl = '변동성';
    }
    slColor = isDark ? '#93C5FD' : '#3B82F6';
    slSub = avgP > 0 ? `${pctFromAvg(slPx)} · ${basisLbl}` : `${basisLbl} 지지`;
  } else if (isLongTerm && severeDanger) {
    const refPx = (curPx > 0 && avgP > 0) ? Math.min(curPx, avgP) : (curPx || avgP);
    const dangerBuf = Math.min(10.0, Math.max(3.5, atr14 * 1.6));
    slPx = refPx > 0 ? fmtR(refPx * (1 - dangerBuf / 100), 'down') : stop60;
    slTitle = '⚠ 손절 기준선';
    slShort = '손절기준';
    slColor = isDark ? '#FCA5A5' : '#DC2626';
    slSub = avgP > 0 ? `${pctFromAvg(slPx)} · 종가이탈` : '종가 이탈';
  } else {
    if (curPx > 0 && (!(slPx > 0) || slPx >= curPx)) {
      const refS = avgP > 0 ? Math.min(curPx, avgP) : curPx;
      slPx = fmtR(refS * (1 - Math.min(9.0, Math.max(3.0, atr14 * 1.5)) / 100), 'down');
      slTitle = '손절 기준선';
      slShort = '손절기준';
    }
    slSub = avgP > 0 ? pctFromAvg(slPx) : '종가 이탈';
  }

  return {
    effStatus, effStatusLbl, effExtra, severeDanger,
    tp1Px, tp1Note, tpTitle, tpShort, tpPnlTxt, tsDropPct,
    slPx, slTitle, slShort, slColor, slSub, pocPx,
  };
}

function renderTradingViewChart(todayOpen, isIntraday, curPrice) {
  const wrap = document.getElementById('tv-chart-wrap');
  const svg = document.getElementById('main-chart-svg');
  const legendEl = document.getElementById('tv-chart-legend');
  if (!wrap || typeof window.LightweightCharts === 'undefined') return false;

  const bars = getTvBarsForView();
  if (bars.length < 2) return false;

  wrap.classList.remove('hidden');
  if (svg) svg.classList.add('hidden');

  if (_tvChartRo) { try { _tvChartRo.disconnect(); } catch (_) {} _tvChartRo = null; }
  if (_tvChartInst) { try { _tvChartInst.remove(); } catch (_) {} _tvChartInst = null; }
  wrap.innerHTML = '';

  const c = getColors();
  const d = state.dark;
  const dec = state.tab === 'STOCK' && state.stockPayload && state.stockPayload.currency === 'KRW' ? 0 : 2;
  const chart = window.LightweightCharts.createChart(wrap, {
    width: Math.max(260, wrap.clientWidth || 340),
    height: wrap.clientHeight || 224,
    layout: {
      background: { type: 'solid', color: 'transparent' },
      textColor: d ? '#94A3B8' : '#475569',
      fontSize: 10,
    },
    grid: {
      vertLines: { color: d ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)' },
      horzLines: { color: d ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)' },
    },
    rightPriceScale: {
      borderColor: d ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.1)',
      scaleMargins: { top: 0.12, bottom: 0.12 },
    },
    timeScale: {
      borderColor: d ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.1)',
      timeVisible: false,
      rightOffset: 3,
    },
    crosshair: { mode: window.LightweightCharts.CrosshairMode.Normal },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
  });
  _tvChartInst = chart;

  const priceFmt = { type: 'price', precision: dec, minMove: dec === 0 ? 1 : 0.01 };
  let mainSeries;
  if (state.chartType === 'candle') {
    mainSeries = chart.addCandlestickSeries({
      upColor: c.up,
      downColor: c.down,
      borderVisible: false,
      wickUpColor: c.up,
      wickDownColor: c.down,
      priceFormat: priceFmt,
    });
    mainSeries.setData(bars);
  } else {
    const isUpAll = bars[bars.length - 1].close >= bars[0].close;
    const lc = isUpAll ? c.up : c.down;
    mainSeries = chart.addAreaSeries({
      lineColor: lc,
      topColor: lc + '33',
      bottomColor: lc + '04',
      lineWidth: 2,
      priceFormat: priceFmt,
    });
    mainSeries.setData(bars.map(b => ({ time: b.time, value: b.close })));
  }

  const legendItems = [];
  // 20일선 · 60일선 오버레이
  const makeMa = (n) => {
    const out = [];
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i >= n - 1) out.push({ time: bars[i].time, value: Number((sum / n).toFixed(dec)) });
    }
    return out;
  };
  const ma20Data = makeMa(20);
  if (ma20Data.length >= 2) {
    const s20 = chart.addLineSeries({ color: '#F59E0B', lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    s20.setData(ma20Data);
    legendItems.push(`<span style="color:#F59E0B">━ 20일선</span>`);
  }
  const ma60Data = makeMa(60);
  if (ma60Data.length >= 2) {
    const s60 = chart.addLineSeries({ color: '#818CF8', lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    s60.setData(ma60Data);
    legendItems.push(`<span style="color:#818CF8">━ 60일선</span>`);
  }

  const addLine = (price, color, title, style = 2) => {
    if (!Number.isFinite(price) || price <= 0) return;
    mainSeries.createPriceLine({ price, color, lineWidth: 1.2, lineStyle: style, axisLabelVisible: true, title });
  };

  if (isIntraday && Number.isFinite(todayOpen) && todayOpen > 0) {
    addLine(todayOpen, d ? '#94A3B8' : '#64748B', '시가', 2);
  }
  const snapChart = getCurrentAssetSnapshot();
  const openPosChart = getOpenPositionSummary(snapChart.key, Number.isFinite(curPrice) ? curPrice : snapChart.price);
  let drawnAvgPrice = 0;
  if (openPosChart && Number.isFinite(openPosChart.avgPrice) && openPosChart.avgPrice > 0) {
    drawnAvgPrice = openPosChart.avgPrice;
    addLine(drawnAvgPrice, '#F59E0B', '내 평단', 2);
    legendItems.push(`<span style="color:#F59E0B">┄ 내 평단</span>`);
  }
  // 보유 카드와 동일한 공식(computeSwingActionPlan)으로 평단·익절·손절/안심선·매물대 표시
  if (state.tab === 'STOCK' && state.stockPayload) {
    const cd = String(state.stockPayload.symbol || '').split('.')[0].toUpperCase();
    const isUsStock = state.stockPayload.currency && state.stockPayload.currency !== 'KRW';
    const kbHold = findKbHoldingForCode(cd);
    const effAvg = (kbHold && kbHold.avgPrice > 0) ? kbHold.avgPrice : drawnAvgPrice;
    if (kbHold && kbHold.avgPrice > 0 && !(drawnAvgPrice > 0)) {
      addLine(kbHold.avgPrice, '#F59E0B', '내 평단', 2);
      legendItems.push(`<span style="color:#F59E0B">┄ 내 평단 ${fmtNum(kbHold.avgPrice, dec)}</span>`);
    }
    const sw = (state.swingData && state.swingData.by_code && state.swingData.by_code[cd])
      || (state.swingUsData && state.swingUsData.by_code && state.swingUsData.by_code[cd])
      || (state.holdingsLiveSwing && state.holdingsLiveSwing[cd] && !state.holdingsLiveSwing[cd].unavailable ? state.holdingsLiveSwing[cd] : null);
    if (sw) {
      const refLiveP = (kbHold && kbHold.curPrice > 0) ? kbHold.curPrice : (Number.isFinite(curPrice) && curPrice > 0 ? curPrice : Number(sw.price || 0));
      const plan = computeSwingActionPlan(sw, effAvg, refLiveP, isUsStock, Boolean(kbHold && kbHold.isLongTerm), d);
      if (plan.tp1Px > 0) {
        addLine(plan.tp1Px, c.up, plan.tpShort, 2);
        legendItems.push(`<span style="color:${c.up}">┄ ${plan.tpShort} ${fmtNum(plan.tp1Px, dec)}</span>`);
      }
      if (plan.slPx > 0) {
        addLine(plan.slPx, plan.slColor, plan.slShort, 2);
        legendItems.push(`<span style="color:${plan.slColor}">┄ ${plan.slShort} ${fmtNum(plan.slPx, dec)}</span>`);
      }
      if (plan.pocPx > 0) {
        addLine(plan.pocPx, '#10B981', `매물대(${sw.poc_role || 'POC'})`, 3);
        legendItems.push(`<span style="color:#10B981">┈ 매물대 ${fmtNum(plan.pocPx, dec)}</span>`);
      }
    }
  }

  // 기간 버튼(3M/6M/1Y/ALL)에 맞춰 뷰 범위 설정 (핀치/드래그/+-버튼으로 전체 2년 구간 자유 탐색 가능)
  _tvChartInst._barsLen = bars.length;
  const rangeMap = { '3M': 65, '6M': 130, '1Y': 250 };
  const targetBars = rangeMap[state.chartRange];
  if (targetBars && bars.length > targetBars) {
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - targetBars, to: bars.length + 3 });
  } else {
    chart.timeScale().fitContent();
  }

  const barByTime = new Map(bars.map((b, i) => [b.time, { bar: b, prev: i > 0 ? bars[i - 1] : null }]));
  const readoutEl = document.getElementById('chart-readout');
  const lastB = bars[bars.length - 1];
  if (readoutEl && lastB) {
    readoutEl.textContent = `${lastB.time} · 종가 ${fmtNum(lastB.close, dec)} (드래그·확대 가능)`;
  }
  chart.subscribeCrosshairMove(param => {
    if (!readoutEl) return;
    if (!param || !param.time || !param.seriesData) return;
    const dpt = param.seriesData.get(mainSeries);
    if (!dpt) return;
    const meta = barByTime.get(String(param.time));
    if (dpt.open !== undefined && meta && meta.bar._realOhlc) {
      readoutEl.textContent = `${param.time} · 시 ${fmtNum(dpt.open, dec)} 고 ${fmtNum(dpt.high, dec)} 저 ${fmtNum(dpt.low, dec)} 종 ${fmtNum(dpt.close, dec)}`;
    } else {
      const v = dpt.close !== undefined ? dpt.close : dpt.value;
      const pClose = meta && meta.prev ? meta.prev.close : 0;
      const pctTxt = pClose > 0 ? ` (${(((v / pClose) - 1) * 100) >= 0 ? '+' : ''}${(((v / pClose) - 1) * 100).toFixed(2)}%)` : '';
      readoutEl.textContent = `${param.time} · 종가 ${fmtNum(v, dec)}${pctTxt}`;
    }
  });

  if (legendEl) {
    legendEl.innerHTML = legendItems.join('') || '<span class="opacity-65">드래그·확대해 과거 흐름과 가격선을 확인하세요</span>';
  }
  if (typeof ResizeObserver !== 'undefined') {
    _tvChartRo = new ResizeObserver(() => {
      if (_tvChartInst && wrap.clientWidth > 0) {
        _tvChartInst.applyOptions({ width: wrap.clientWidth });
      }
    });
    _tvChartRo.observe(wrap);
  }
  return true;
}

function zoomTvChart(mode) {
  if (!_tvChartInst) return;
  const ts = _tvChartInst.timeScale();
  const totalLen = Number(_tvChartInst._barsLen || 0);
  if (mode === 'reset') {
    const rangeMap = { '3M': 65, '6M': 130, '1Y': 250 };
    const targetBars = rangeMap[state.chartRange];
    if (targetBars && totalLen > targetBars) {
      ts.setVisibleLogicalRange({ from: totalLen - targetBars, to: totalLen + 3 });
    } else {
      ts.fitContent();
    }
    return;
  }
  const lr = ts.getVisibleLogicalRange();
  if (!lr || !Number.isFinite(lr.from) || !Number.isFinite(lr.to)) return;
  const curSpan = Math.max(8, lr.to - lr.from);
  const maxSpan = Math.max(totalLen + 8, 60);
  const nextSpan = mode === 'in'
    ? Math.max(12, curSpan * 0.72)
    : Math.min(maxSpan, curSpan * 1.38);
  const anchorTo = lr.to;
  const nextFrom = Math.max(-5, anchorTo - nextSpan);
  ts.setVisibleLogicalRange({ from: nextFrom, to: anchorTo });
}

function scrollViewToTop(smooth = false) {
  try {
    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
  } catch (_) {
    window.scrollTo(0, 0);
  }
}

function renderCandlestickChart(todayOpen, isIntraday, curPrice) {
  if (renderTradingViewChart(todayOpen, isIntraday, curPrice)) return;
  const tvWrap = document.getElementById('tv-chart-wrap');
  const svg = document.getElementById('main-chart-svg');
  if (tvWrap) tvWrap.classList.add('hidden');
  if (svg) svg.classList.remove('hidden');
  const candles = getCandlesForView().slice(-15);
  const c = getColors();
  const gridCol = state.dark ? '#252B38' : '#E5E7EB';
  const openCol = state.dark ? '#64748B' : '#94A3B8';

  if (!candles.length) {
    svg.innerHTML = `<text x="180" y="95" text-anchor="middle" fill="${c.muted}" font-size="12" font-weight="700">차트 데이터를 불러오는 중입니다</text>`;
    return;
  }

  const fCandle = buildForecastCandle(candles, todayOpen, isIntraday, curPrice);

  let minV = Infinity;
  let maxV = -Infinity;
  for (const row of candles) {
    if (row[3] < minV) minV = row[3];
    if (row[2] > maxV) maxV = row[2];
  }
  if (fCandle) {
    if (fCandle.low < minV) minV = fCandle.low;
    if (fCandle.high > maxV) maxV = fCandle.high;
  }
  if (isIntraday && Number.isFinite(todayOpen)) {
    if (todayOpen < minV) minV = todayOpen;
    if (todayOpen > maxV) maxV = todayOpen;
  }
  const snapChart = getCurrentAssetSnapshot();
  const openPosChart = getOpenPositionSummary(snapChart.key, Number.isFinite(curPrice) ? curPrice : snapChart.price);
  const showAvgLine = Boolean(openPosChart && Number.isFinite(openPosChart.avgPrice) && openPosChart.avgPrice > 0 && openPosChart.avgPrice >= minV * 0.72 && openPosChart.avgPrice <= maxV * 1.28);
  if (showAvgLine) {
    if (openPosChart.avgPrice < minV) minV = openPosChart.avgPrice;
    if (openPosChart.avgPrice > maxV) maxV = openPosChart.avgPrice;
  }
  const pad = (maxV - minV) * 0.12 || 1;
  minV -= pad;
  maxV += pad;

  const W = 360, H = 190, topP = 14, botP = 22, leftP = 8, rightP = 8;
  const plotW = W - leftP - rightP;
  const plotH = H - topP - botP;
  const yOf = v => topP + (1 - (v - minV) / (maxV - minV)) * plotH;

  let html = '';
  for (let g = 0; g < 3; g++) {
    const gy = topP + (plotH * g) / 2;
    html += `<line x1="${leftP}" y1="${gy.toFixed(1)}" x2="${W - rightP}" y2="${gy.toFixed(1)}" stroke="${gridCol}" stroke-width="1" />`;
  }

  if (isIntraday && Number.isFinite(todayOpen)) {
    const oy = yOf(todayOpen);
    html += `<line x1="${leftP}" y1="${oy.toFixed(1)}" x2="${W - rightP}" y2="${oy.toFixed(1)}" stroke="${openCol}" stroke-width="1.2" stroke-dasharray="4 3" />`;
  }
  if (showAvgLine) {
    const ay = yOf(openPosChart.avgPrice);
    const avgCol = '#F59E0B';
    const pctTag = Number.isFinite(openPosChart.evalPct) ? ` (${fmtSigned(openPosChart.evalPct, '%')})` : '';
    const avgTxt = `내 평단 ${openPosChart.pfx}${fmtNum(openPosChart.avgPrice, openPosChart.dec)}${openPosChart.ufx}${pctTag}`;
    const txtY = ay > topP + 16 ? ay - 4 : ay + 12;
    html += `<line x1="${leftP}" y1="${ay.toFixed(1)}" x2="${W - rightP}" y2="${ay.toFixed(1)}" stroke="${avgCol}" stroke-width="1.6" stroke-dasharray="5 3" />`;
    html += `<text x="${leftP + 2}" y="${txtY.toFixed(1)}" fill="${avgCol}" font-size="9.5" font-weight="800">${avgTxt}</text>`;
  }

  const totalSlots = candles.length + (fCandle ? 1.4 : 0);
  const step = plotW / totalSlots;
  const bodyW = Math.max(6, step * 0.56);

  if (state.chartType === 'candle') {
    candles.forEach((row, idx) => {
      const [, o, h, l, cl] = row;
      const cx = leftP + idx * step + step / 2;
      const isUp = cl >= o;
      const col = isUp ? c.up : c.down;
      const yH = yOf(h);
      const yL = yOf(l);
      const yTop = yOf(Math.max(o, cl));
      const yBot = yOf(Math.min(o, cl));
      const bh = Math.max(2.5, yBot - yTop);
      html += `<g class="candle-hit" data-idx="${idx}">
        <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/>
        <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${col}"/>
      </g>`;
    });
  } else {
    const pts = candles.map((row, idx) => {
      const cx = leftP + idx * step + step / 2;
      return `${cx.toFixed(1)},${yOf(row[4]).toFixed(1)}`;
    }).join(' ');
    const last = candles[candles.length - 1];
    const first = candles[0];
    const lineCol = last[4] >= first[4] ? c.up : c.down;
    html += `<polyline fill="none" stroke="${lineCol}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />`;
    const lx = leftP + (candles.length - 1) * step + step / 2;
    html += `<circle cx="${lx.toFixed(1)}" cy="${yOf(last[4]).toFixed(1)}" r="4" fill="${lineCol}" />`;
  }

  // Rightmost Forecast Candle (80% min~max whiskers + translucent dashed body)
  if (fCandle) {
    const divX = leftP + candles.length * step + step * 0.12;
    const fCx = leftP + (candles.length + 0.72) * step;
    const fCol = fCandle.dir === 'up' ? c.up : fCandle.dir === 'down' ? c.down : c.flat;
    const yH = yOf(fCandle.high);
    const yL = yOf(fCandle.low);
    const yTop = yOf(Math.max(fCandle.open, fCandle.close));
    const yBot = yOf(Math.min(fCandle.open, fCandle.close));
    const bh = Math.max(5, yBot - yTop);

    html += `<line x1="${divX.toFixed(1)}" y1="${topP}" x2="${divX.toFixed(1)}" y2="${H - botP + 2}" stroke="${gridCol}" stroke-width="1.2" stroke-dasharray="3 3" />`;
    html += `<g class="candle-hit" id="forecast-candle-hit">
      <line x1="${fCx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${fCx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${fCol}" stroke-width="1.8" stroke-dasharray="2.5 2.5" stroke-linecap="round" />
      <line x1="${(fCx - 4.5).toFixed(1)}" y1="${yH.toFixed(1)}" x2="${(fCx + 4.5).toFixed(1)}" y2="${yH.toFixed(1)}" stroke="${fCol}" stroke-width="1.8" stroke-linecap="round" />
      <line x1="${(fCx - 4.5).toFixed(1)}" y1="${yL.toFixed(1)}" x2="${(fCx + 4.5).toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${fCol}" stroke-width="1.8" stroke-linecap="round" />
      <rect x="${(fCx - bodyW / 2 - 1).toFixed(1)}" y="${yTop.toFixed(1)}" width="${(bodyW + 2).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${fCol}" fill-opacity="0.22" stroke="${fCol}" stroke-width="1.8" stroke-dasharray="3 2" />
      <text x="${fCx.toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="${fCol}" font-size="10" font-weight="800">예측</text>
    </g>`;
  }

  svg.innerHTML = html;
  const dec = state.tab === 'STOCK' && state.stockPayload && state.stockPayload.currency === 'KRW' ? 0 : 2;
  svg.querySelectorAll('.candle-hit').forEach(el => {
    if (el.id === 'forecast-candle-hit' && fCandle) {
      el.addEventListener('click', () => {
        document.getElementById('chart-readout').textContent =
          `예상 ${fmtNum(fCandle.low, dec)} ~ ${fmtNum(fCandle.high, dec)} (${fmtSigned(fCandle.lowPct, '%')} ~ ${fmtSigned(fCandle.highPct, '%')})`;
      });
      return;
    }
    el.addEventListener('click', () => {
      const row = candles[Number(el.dataset.idx)];
      if (!row) return;
      document.getElementById('chart-readout').textContent =
        `${row[0]} · 시가 ${fmtNum(row[1], dec)} · 종가 ${fmtNum(row[4], dec)}`;
    });
  });
}

function renderContextPanel() {
  const box = document.getElementById('context-panel');
  if (!box) return;
  const c = getColors();
  box.style.backgroundColor = c.card;
  box.style.border = `1px solid ${c.border}`;
  const tileStyle = `background-color:${c.tile};`;

  const fmtEok = (v) => {
    if (!Number.isFinite(v)) return '-';
    return (v > 0 ? '+' : '') + v.toLocaleString('ko-KR') + '억';
  };
  const fmtQty = (v) => {
    if (!Number.isFinite(v)) return '-';
    return (v > 0 ? '+' : '') + v.toLocaleString('ko-KR') + '주';
  };

  if (state.tab === 'NASDAQ') {
    const fut = state.marketsData.FUTURES || {};
    const fx = state.liveIndices && Number.isFinite(state.liveIndices.USDKRW) ? state.liveIndices.USDKRW : null;
    const cards = [
      ...(Number.isFinite(fut.KRX_NIGHT_pct) ? [{ label: '🌙 KRX 야간선물', val: fmtSigned(fut.KRX_NIGHT_pct, '%'), sub: `${fmtNum(fut.KRX_NIGHT, 2)}${fut.KRX_NIGHT_time ? ' · ' + fut.KRX_NIGHT_time.slice(0,5) : ''}`, col: fut.KRX_NIGHT_pct >= 0 ? c.up : c.down }] : []),
      { label: '야간 한국(EWY)', val: fmtSigned(fut.EWY_pct, '%'), sub: fut.EWY ? '$' + fmtNum(fut.EWY, 2) : '야간 대리지표', col: Number.isFinite(fut.EWY_pct) ? (fut.EWY_pct >= 0 ? c.up : c.down) : c.muted },
      { label: '코스피200 선물', val: fmtSigned(fut.K200_pct, '%'), sub: fut.K200 ? fmtNum(fut.K200, 2) : '주간 기준', col: Number.isFinite(fut.K200_pct) ? (fut.K200_pct >= 0 ? c.up : c.down) : c.muted },
      { label: '원/달러 환율', val: fx ? fmtNum(fx, 1) + '원' : '-', sub: '야간 외환', col: c.text }
    ];
    box.innerHTML = `<div class="flex items-center justify-between mb-2.5">
        <span class="text-xs font-extrabold">한국장 야간 동향 (EWY · 선물 · 환율)</span>
        <span class="text-[10px] font-bold opacity-55">야간선물 대리</span>
      </div>
      <div class="grid grid-cols-3 gap-2 text-center">${cards.map(it =>
        `<div class="p-2.5 rounded-2xl" style="${tileStyle}">
          <div class="text-[10px] font-bold opacity-65 truncate">${it.label}</div>
          <div class="text-sm font-black tabular mt-0.5" style="color:${it.col}">${it.val}</div>
          <div class="text-[10px] font-semibold opacity-55 tabular mt-0.5">${it.sub}</div>
        </div>`
      ).join('')}</div>`;
    return;
  }

  if (state.tab === 'STOCK') {
    const sp = state.stockPayload;
    if (!sp || !sp.isKr) {
      const perp = sp && sp.perp;
      box.innerHTML = `<div class="flex items-center justify-between mb-2">
          <span class="text-xs font-extrabold">미국 종목 실시간 보조 지표</span>
          <span class="text-[10px] font-bold opacity-55">24H 무기한</span>
        </div>
        <div class="p-3 rounded-2xl flex items-center justify-between text-xs" style="${tileStyle}">
          <span class="font-bold opacity-75">${perp ? perp.symbol : '24H 무기한 선물'}</span>
          <span class="font-black tabular" style="color:${perp ? (perp.pct >= 0 ? c.up : c.down) : c.muted}">${perp ? '$' + fmtNum(perp.price, 2) + ' (' + fmtSigned(perp.pct, '%') + ')' : '조회 대기'}</span>
        </div>`;
      return;
    }
    const kf = sp.kiwoomFlow || null;
    const kp = kf && kf.program ? kf.program : null;
    const ks = kf && kf.short ? kf.short : null;
    const kl = kf && kf.lending ? kf.lending : null;
    const snapCur = getCurrentAssetSnapshot().price;
    const pNet = kp && Number.isFinite(kp.netAmtEok) ? kp.netAmtEok : null;
    const pCol = pNet === null ? c.muted : (pNet > 0 ? c.up : pNet < 0 ? c.down : c.flat);
    const pArrow = pNet === null ? '' : (pNet > 0 ? '▲ ' : pNet < 0 ? '▼ ' : '— ');
    const pSub = (kp && Number.isFinite(kp.netDiffEok))
      ? `직전 ${kp.netDiffEok >= 0 ? '+' : ''}${kp.netDiffEok}억${kp.tm ? ' · ' + kp.tm.slice(0,5) : ''}`
      : (kp && kp.tm ? kp.tm.slice(0,5) + ' 기준' : '실시간 체결');
    const sAvg = ks && Number.isFinite(ks.avgPrice) && ks.avgPrice > 0 ? ks.avgPrice : null;
    const aboveShort = sAvg && Number.isFinite(snapCur) && snapCur > sAvg;
    const sCol = sAvg ? (aboveShort ? c.up : c.muted) : c.muted;
    const lRepay = kl && Number.isFinite(kl.repayQty) ? kl.repayQty : null;
    const lBal = kl && Number.isFinite(kl.balQty) ? kl.balQty : null;
    const thirdTitle = lRepay !== null ? '대차 상환 · 잔고' : '프로그램 매수 / 매도';
    const thirdVal = lRepay !== null
      ? `상환 ${fmtNum(lRepay, 0)}주`
      : (kp && Number.isFinite(kp.buyAmtEok) ? `${kp.buyAmtEok}억 / ${kp.sellAmtEok}억` : '집계 대기');
    const thirdSub = lBal !== null
      ? `잔고 ${fmtNum(lBal, 0)}주${kl.dt ? ' (' + kl.dt.slice(4,6) + '/' + kl.dt.slice(6,8) + ')' : ''}`
      : (sp.sessionTag || 'KRX 실시간');
    const badDisc = (sp.badDisclosure && sp.badDisclosure.hasBad) ? sp.badDisclosure : null;
    const badDiscHtml = badDisc ? `<div class="mb-2.5 p-2.5 rounded-2xl text-[11px] font-bold" style="background:${state.dark ? 'rgba(244,63,94,0.16)' : '#FFF1F2'}; border:1px solid ${c.down}; color:${c.down};">
      <div>🚨 최근 공식 악재 공시 감지 (${badDisc.datetime || badDisc.author || 'KRX/DART'})</div>
      <div class="text-[10.5px] font-semibold mt-0.5 break-keep" style="color:${c.text};">${badDisc.title || ''}</div>
    </div>` : '';
    box.innerHTML = badDiscHtml + `<div class="flex items-center justify-between mb-2.5">
        <span class="text-xs font-extrabold">⚡ 키움 실시간 수급</span>
        <span class="text-[10px] font-bold opacity-55">${sp.sessionTag || 'KRX·NXT 통합'}</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
        <div class="p-2.5 rounded-2xl" style="${tileStyle}">
          <div class="text-[10px] font-bold opacity-65">프로그램 순매수</div>
          <div class="text-sm font-black tabular mt-0.5" style="color:${pCol}">${pNet !== null ? `${pArrow}${pNet >= 0 ? '+' : ''}${pNet}억` : '집계 대기'}</div>
          <div class="text-[9.5px] font-bold opacity-55 mt-0.5">${pSub}</div>
        </div>
        <div class="p-2.5 rounded-2xl" style="${tileStyle}">
          <div class="text-[10px] font-bold opacity-65">공매도 비중 · 평균가</div>
          <div class="text-sm font-black tabular mt-0.5" style="color:${sCol}">${ks && Number.isFinite(ks.weightPct) ? ks.weightPct.toFixed(2) + '%' : '대기'}${sAvg ? ' · ' + fmtNum(sAvg, 0) : ''}</div>
          <div class="text-[9.5px] font-bold opacity-65 mt-0.5">${sAvg ? (aboveShort ? '★ 평균가 돌파(숏커버)' : '· 평균가 하회') : (ks && ks.dt ? ks.dt.slice(5) : '-')}</div>
        </div>
        <div class="p-2.5 rounded-2xl" style="${tileStyle}">
          <div class="text-[10px] font-bold opacity-65">${thirdTitle}</div>
          <div class="text-xs font-black tabular mt-1">${thirdVal}</div>
          <div class="text-[9.5px] font-bold opacity-55 mt-0.5">${thirdSub}</div>
        </div>
      </div>` + (sp.orderbookFlow && (Number.isFinite(sp.orderbookFlow.strength) || Number.isFinite(sp.orderbookFlow.bidRatio)) ? (() => {
        const ob = sp.orderbookFlow;
        const stV = Number.isFinite(ob.strength) ? ob.strength : null;
        const brV = Number.isFinite(ob.bidRatio) ? ob.bidRatio : null;
        const stCol = stV === null ? c.muted : (stV >= 115 ? c.up : stV < 92 ? c.down : c.text);
        const stTag = stV === null ? '집계 대기' : (stV >= 115 ? `⚡ ${stV.toFixed(0)}% (강세)` : stV < 92 ? `⚠ ${stV.toFixed(0)}% (약세)` : `${stV.toFixed(0)}%`);
        const brCol = brV === null ? c.muted : (brV >= 55 ? c.up : brV <= 40 ? c.down : c.text);
        const volSub = (ob.totalBid > 0 || ob.totalAsk > 0) ? `매수 ${fmtNum(ob.totalBid, 0)} / 매도 ${fmtNum(ob.totalAsk, 0)}` : '총 호가잔량';
        return `<div class="mt-2 p-2.5 rounded-2xl flex items-center justify-between gap-2 text-[11px] tabular" style="${tileStyle}">
          <div class="flex items-center gap-1.5">
            <span class="font-bold opacity-70">체결강도</span>
            <span class="font-black" style="color:${stCol}">${stTag}</span>
          </div>
          <div class="text-right">
            <span class="font-bold opacity-70">매수호가 </span>
            <span class="font-black" style="color:${brCol}">${brV !== null ? brV.toFixed(0) + '%' : '-'}</span>
            <span class="text-[9.5px] font-semibold opacity-55 ml-1 hidden sm:inline">(${volSub})</span>
          </div>
        </div>`;
      })() : '') + (sp.leverageEtf ? (() => {
        const le = sp.leverageEtf;
        const lCol = le.pct >= 0 ? c.up : c.down;
        const dCol = Math.abs(le.disparityPct) >= 0.8 ? (le.disparityPct > 0 ? c.up : c.down) : c.muted;
        return `<div class="mt-2 p-2.5 rounded-2xl flex items-center justify-between gap-2 text-[11px]" style="${tileStyle}">
          <div class="min-w-0">
            <div class="font-extrabold truncate">${le.name} (${le.code})</div>
            <div class="text-[10px] font-bold opacity-65">${le.rebalLabel} · 괴리 <span style="color:${dCol}">${fmtSigned(le.disparityPct, '%')}</span></div>
          </div>
          <div class="text-right shrink-0 tabular">
            <div class="font-black" style="color:${lCol}">${fmtNum(le.price, 0)}원</div>
            <div class="text-[10px] font-extrabold" style="color:${lCol}">${fmtSigned(le.pct, '%')}</div>
          </div>
        </div>`;
      })() : '');
    return;
  }

  // KOSPI / KOSDAQ Investor Breakdown (외국인·기관·개인 + 연기금·금융투자·투신)
  const inv = state.liveInvestors[state.tab];
  const topRow = [
    { label: '외국인', val: inv ? inv.frgn : NaN },
    { label: '기관 합계', val: inv ? inv.orgn : NaN },
    { label: '개인', val: inv ? inv.prsn : NaN }
  ];
  const subRow = [
    { label: '연기금', val: inv ? inv.fund : NaN },
    { label: '금융투자', val: inv ? inv.scrt : NaN },
    { label: '투신', val: inv ? inv.ivtr : NaN }
  ];
  const mkTile = (it) => {
    const col = Number.isFinite(it.val) ? (it.val > 0 ? c.up : it.val < 0 ? c.down : c.flat) : c.muted;
    return `<div class="p-2.5 rounded-2xl text-center" style="${tileStyle}">
      <div class="text-[10px] font-bold opacity-65">${it.label}</div>
      <div class="text-xs sm:text-sm font-black tabular mt-0.5" style="color:${col}">${fmtEok(it.val)}</div>
    </div>`;
  };
  box.innerHTML = `<div class="flex items-center justify-between mb-2.5">
      <span class="text-xs font-extrabold">${MARKET_LABELS[state.tab]} 수급 주체별 동향</span>
      <span class="text-[10px] font-bold opacity-55">${inv ? '실시간 (억원)' : '장중 집계 대기'}</span>
    </div>
    <div class="grid grid-cols-3 gap-2">${topRow.map(mkTile).join('')}</div>
    <div class="grid grid-cols-3 gap-2 mt-2">${subRow.map(mkTile).join('')}</div>` + (state.tab === 'KOSPI' && state.liveInvestors.FUTURES ? (() => {
      const fi = state.liveInvestors.FUTURES;
      const ffCol = fi.frgn >= 0 ? c.up : c.down;
      const foCol = fi.orgn >= 0 ? c.up : c.down;
      return `<div class="mt-2 p-2.5 rounded-2xl flex items-center justify-between text-[11px] tabular" style="${tileStyle}">
        <span class="font-extrabold opacity-75">코스피200 선물 수급</span>
        <span>외국인 <b style="color:${ffCol}">${fmtEok(fi.frgn)}</b> · 기관 <b style="color:${foCol}">${fmtEok(fi.orgn)}</b></span>
      </div>`;
    })() : '');
}


// =========================================================================
// 단타 진입 체크 (장중 / 정규장 종베 / 개별종목 NXT 20시 종베) + 매매 기록장
// =========================================================================
const JOURNAL_KEY = 'daybook_v9_journal';

function loadJournal() {
  try {
    const raw = safeRead(JOURNAL_KEY, '[]');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveJournal(arr) {
  safeWrite(JOURNAL_KEY, JSON.stringify((arr || []).slice(0, 80)));
}


function getOpenPositionSummary(assetKey, curPrice) {
  const openList = loadJournal().filter(x => !Number.isFinite(x.retPct) && x.key === assetKey && Number.isFinite(x.entryPrice) && x.entryPrice > 0);
  if (!openList.length) return null;
  const side = openList[0].side || 'buy';
  const sameSide = openList.filter(x => (x.side || 'buy') === side);
  let totalQty = 0;
  let totalCost = 0;
  for (const it of sameSide) {
    const q = Number(it.qty) > 0 ? Number(it.qty) : 1;
    totalQty += q;
    totalCost += it.entryPrice * q;
  }
  if (totalQty <= 0) return null;
  const avgPrice = totalCost / totalQty;
  const refP = Number.isFinite(curPrice) && curPrice > 0 ? curPrice : NaN;
  const evalPct = Number.isFinite(refP)
    ? Number((((refP / avgPrice) - 1) * 100 * (side === 'buy' ? 1 : -1)).toFixed(2))
    : NaN;
  return {
    side,
    totalQty,
    avgPrice,
    evalPct,
    count: sameSide.length,
    dec: sameSide[0].dec ?? 0,
    pfx: sameSide[0].pfx || '',
    ufx: sameSide[0].ufx || ''
  };
}

function getCurrentAssetSnapshot() {
  const isStock = state.tab === 'STOCK';
  if (isStock && state.stockPayload && state.stockPayload.rows && state.stockPayload.rows.length) {
    const sp = state.stockPayload;
    const last = sp.rows[sp.rows.length - 1];
    return {
      key: sp.symbol,
      name: sp.name || sp.symbol,
      price: last[1],
      isKr: Boolean(sp.isKr),
      isStock: true,
      dec: sp.currency === 'KRW' ? 0 : 2,
      pfx: sp.currency === 'KRW' ? '' : '$',
      ufx: sp.currency === 'KRW' ? '원' : ''
    };
  }
  const rows = state.marketsData[state.tab] || [];
  const last = rows.length ? rows[rows.length - 1] : null;
  const lv = state.liveIndices[state.tab];
  const price = (lv && Number.isFinite(lv.close)) ? lv.close : (last ? last[1] : NaN);
  return {
    key: state.tab,
    name: MARKET_LABELS[state.tab] || state.tab,
    price,
    isKr: state.tab !== 'NASDAQ',
    isStock: false,
    dec: 2,
    pfx: '',
    ufx: ''
  };
}


function classifyMarketRegime(rows) {
  if (!Array.isArray(rows) || rows.length < 15) return null;
  const closes = rows.map(r => Number(r[1])).filter(v => Number.isFinite(v) && v > 0);
  if (closes.length < 15) return null;
  const n = closes.length;
  const cur = closes[n - 1];
  const avg = (arr) => arr.reduce((s, x) => s + x, 0) / arr.length;
  const ma20 = avg(closes.slice(-Math.min(20, n)));
  const ma60 = avg(closes.slice(-Math.min(60, n)));
  const ref20 = closes[Math.max(0, n - 21)];
  const ret20 = ref20 > 0 ? ((cur / ref20) - 1) * 100 : 0;
  const hi60 = Math.max(...closes.slice(-Math.min(60, n)));
  const dd60 = hi60 > 0 ? ((cur / hi60) - 1) * 100 : 0;
  const maGap = ma60 > 0 ? ((ma20 / ma60) - 1) * 100 : 0;
  const dist60 = ma60 > 0 ? ((cur / ma60) - 1) * 100 : 0;

  let label = '횡보장';
  let tone = 'flat';
  let guide = '박스권 짧은 단타';

  if (cur > ma20 && ma20 > ma60 && ret20 >= 3) {
    label = '강세장';
    tone = 'up';
    guide = '비중 늘려 추세 타기';
  } else if ((cur < ma20 && ma20 < ma60 && ret20 <= -5) || (cur < ma60 && dd60 <= -10)) {
    label = '하락장';
    tone = 'down';
    guide = '짧게 치고 빠지기 (종베 주의)';
  } else if (Math.abs(maGap) <= 2.5 && Math.abs(ret20) < 3.5 && Math.abs(dist60) <= 3.0) {
    label = '횡보장';
    tone = 'flat';
    guide = '박스권 짧은 단타';
  } else if (cur >= ma60 && (ma20 >= ma60 || ret20 > 0)) {
    label = '완만 상승';
    tone = 'up_soft';
    guide = '눌릴 때 나눠 담기';
  } else {
    label = '약세장';
    tone = 'down_soft';
    guide = '비중 줄여 짧게 대응';
  }

  return {
    label,
    tone,
    guide,
    ret20: Number(ret20.toFixed(1)),
    dd60: Number(dd60.toFixed(1))
  };
}

function getActiveRegime() {
  const isStock = state.tab === 'STOCK';
  const rows = isStock
    ? (state.stockPayload && Array.isArray(state.stockPayload.rows) ? state.stockPayload.rows : [])
    : (state.marketsData[state.tab] || []);
  return classifyMarketRegime(rows);
}

function evaluateScalpCheck(nowMs) {
  const ms = Number.isFinite(nowMs) ? nowMs : Date.now();
  const kst = new Date(ms + 9 * 3600 * 1000);
  const dow = kst.getUTCDay();
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const isWeekday = dow >= 1 && dow <= 5;

  const isStock = state.tab === 'STOCK';
  const sp = isStock ? state.stockPayload : null;
  const isKr = isStock ? (sp ? Boolean(sp.isKr) : true) : (state.tab !== 'NASDAQ');
  const pr = isStock ? state.stockPhaseResult : state.currentPhaseResult;
  if (!pr) return null;

  const sc = Number.isFinite(pr.dirScore) ? pr.dirScore : Math.round((pr.p - 0.5) * 200);
  const absSc = Math.abs(sc);
  const dir = sc >= 10 ? 'up' : sc <= -10 ? 'down' : 'flat';

  // 창구 판별 (한국 개별종목은 15:30~20:00 NXT 애프터장 종가베팅 포함)
  let windowCode = 'overnight_wait';
  let windowLabel = '다음 거래일 시초가 준비';
  let strategyTag = '종가베팅';
  let minScore = 30;

  if (isKr && isWeekday) {
    if (mins >= 480 && mins < 540) {
      windowCode = 'nxt_pre';
      windowLabel = isStock ? 'NXT 프리장 점검 (08:00~09:00)' : '개장 전 시초가 점검';
      strategyTag = '프리장 대응';
      minScore = 30;
    } else if (mins >= 540 && mins < 555) {
      windowCode = 'open_noise';
      windowLabel = '개장 초반 변동 구간 (09:15 이후 권장)';
      strategyTag = '장중 단타';
      minScore = 40;
    } else if (mins >= 555 && mins < 915) {
      windowCode = 'intraday';
      windowLabel = '장중 단타 창구 (오늘 종가 예측)';
      strategyTag = '장중 단타';
      minScore = 35;
    } else if (mins >= 915 && mins < 930) {
      windowCode = 'krx_close_bet';
      windowLabel = '정규장 종가베팅 창구 (15:15~15:30)';
      strategyTag = '정규장 종베';
      minScore = 30;
    } else if (mins >= 930 && mins < 1200 && isStock) {
      windowCode = 'nxt_after_bet';
      windowLabel = mins >= 1170
        ? 'NXT 20시 종가베팅 마감 직전 (19:30~20:00)'
        : 'NXT 애프터장 종가베팅 가능 (~20:00)';
      strategyTag = 'NXT 20시 종베';
      minScore = 30;
    } else if (mins >= 930 && mins < 1200 && !isStock) {
      windowCode = 'overnight_wait';
      windowLabel = '장 마감 · 야간 시초가 관찰 (개별종목은 NXT ~20:00)';
      strategyTag = '종가베팅';
      minScore = 30;
    }
  } else if (!isKr) {
    if (pr.phase === 'intraday') {
      windowCode = 'intraday';
      windowLabel = '미국 장중 단타 창구 (오늘 종가 예측)';
      strategyTag = '미국 장중';
      minScore = 35;
    } else {
      windowCode = 'overnight_wait';
      windowLabel = '미국 프리/애프터장 · 시초가 준비';
      strategyTag = '미국 장전';
      minScore = 30;
    }
  }

  // 1) 장세별 동적 점수 강도 체크 (하락장 매수는 +45점, 강세장 매수는 +28점)
  const rgNow = getActiveRegime();
  const effBuyMin = (rgNow && rgNow.tone === 'down') ? Math.max(minScore, 45) : (rgNow && rgNow.tone === 'up' ? Math.max(28, minScore - 5) : minScore);
  const effMin = dir === 'up' ? effBuyMin : minScore;
  const c1Pass = dir === 'up' ? (sc >= effBuyMin) : (dir === 'down' ? (absSc >= minScore) : false);
  const c1Val = c1Pass
    ? `충분함 (${sc > 0 ? '+' : ''}${sc}점)`
    : (dir === 'flat' ? `방향 약함 (${sc > 0 ? '+' : ''}${sc}점)` : `아직 약함 (${sc > 0 ? '+' : ''}${sc}/${dir === 'up' ? '+' + effBuyMin : '-' + minScore})`);

  // 2) 30분 흐름 / 선행지표 일치 체크
  const sKey = (isStock && sp ? sp.symbol : state.tab) + ':' + pr.phase;
  const hist = (state.lastTrendHist && Array.isArray(state.lastTrendHist[sKey])) ? state.lastTrendHist[sKey] : [];
  let c2Pass = false;
  let c2Title = '30분 흐름·선행지표';
  let c2Val = '데이터 누적 중';

  const isEtfProduct = Boolean(isStock && sp && (sp.isEtf || sp.isInverse || sp.isLeverage));
  const isInvProduct = Boolean(isStock && sp && sp.isInverse);

  if (pr.phase === 'intraday') {
    c2Title = '최근 분위기';
    if (hist.length >= 2) {
      const diff = hist[hist.length - 1] - hist[Math.max(0, hist.length - 4)];
      c2Pass = (dir === 'up' && diff >= 0) || (dir === 'down' && diff <= 0);
      c2Val = diff > 3 ? '점점 강해짐' : diff < -3 ? '점점 약해짐' : '분위기 유지';
    } else {
      c2Pass = absSc >= minScore;
      c2Val = '초기 구간';
    }
  } else {
    c2Title = isEtfProduct ? (isInvProduct ? '기초자산 역방향' : '기초자산·선물') : '미국·선물 분위기';
    const fut = state.marketsData.FUTURES || {};
    const leadVals = [];
    if (isEtfProduct && sp && Array.isArray(sp.peers) && sp.peers.length) {
      const pAvg = computeLatestPeerAvgPct(sp.peers);
      if (Number.isFinite(pAvg)) leadVals.push(isInvProduct ? -pAvg : pAvg);
    }
    if (Number.isFinite(fut.NQ_pct)) leadVals.push(isInvProduct ? -fut.NQ_pct : fut.NQ_pct);
    if (isStock && sp && sp.sessionTag === 'NXT 프리장') {
      const np = getNxtPrePct(sp);
      if (Number.isFinite(np)) leadVals.push(np);
    }
    if (isStock && sp && sp.perp && Number.isFinite(sp.perp.pct)) leadVals.push(isInvProduct ? -sp.perp.pct : sp.perp.pct);
    if (leadVals.length) {
      const avgLead = leadVals.reduce((x, y) => x + y, 0) / leadVals.length;
      c2Pass = (dir === 'up' && avgLead > 0.15) || (dir === 'down' && avgLead < -0.15);
      c2Val = `${avgLead > 0.15 ? '좋음' : avgLead < -0.15 ? '약함' : '보합'} (${fmtSigned(avgLead, '%')})`;
    } else {
      c2Val = '선물 대기';
    }
  }

  // 3) 수급 일치 (일반 종목 장중) / 시가·일중흐름 (ETF·ETN 장중, LP 착시 제거) / 참고 손절선 (장전·종베)
  let c3Pass = false;
  let c3Title = isEtfProduct ? '시가·일중흐름' : '외인·기관';
  let c3Val = '집계 대기';

  if (pr.phase === 'intraday' && isKr) {
    if (isEtfProduct && sp && Array.isArray(sp.rows) && sp.rows.length) {
      c3Title = '시가·일중흐름';
      const lastR = sp.rows[sp.rows.length - 1];
      const curP = Number(lastR[1]);
      const openP = Number(lastR[3]);
      const highP = Number(lastR[4]);
      const lowP = Number(lastR[5]);
      if (Number.isFinite(curP) && Number.isFinite(openP) && openP > 0) {
        const openDiff = ((curP / openP) - 1) * 100;
        const rangePos = (Number.isFinite(highP) && Number.isFinite(lowP) && highP > lowP)
          ? ((curP - lowP) / (highP - lowP))
          : 0.5;
        const posPct = Math.round(rangePos * 100);
        if (dir === 'up') {
          c3Pass = openDiff >= 0.2 && rangePos >= 0.50;
          c3Val = c3Pass ? `시가위 ${fmtSigned(openDiff, '%')} (${posPct}%)` : `시가 ${fmtSigned(openDiff, '%')} (${posPct}%)`;
        } else if (dir === 'down') {
          c3Pass = openDiff <= -0.2 && rangePos <= 0.50;
          c3Val = c3Pass ? `시가아래 ${fmtSigned(openDiff, '%')} (${posPct}%)` : `시가 ${fmtSigned(openDiff, '%')} (${posPct}%)`;
        } else {
          c3Val = `시가 ${fmtSigned(openDiff, '%')} (${posPct}%)`;
        }
      } else {
        c3Val = '일중 시세 대기';
      }
    } else if (isStock && sp && sp.kiwoomFlow && sp.kiwoomFlow.program && Number.isFinite(sp.kiwoomFlow.program.netAmtEok)) {
      const pNet = sp.kiwoomFlow.program.netAmtEok;
      c3Title = '키움 프로그램';
      c3Pass = (dir === 'up' && pNet > 0) || (dir === 'down' && pNet < 0);
      c3Val = pNet > 0 ? `유입 (+${pNet}억)` : pNet < 0 ? `매도 (${pNet}억)` : '보합 (0억)';
    } else if (isStock && sp && sp.investor) {
      const net = (Number(sp.investor.frgnQty) || 0) + (Number(sp.investor.orgnQty) || 0);
      c3Pass = (dir === 'up' && net > 0) || (dir === 'down' && net < 0);
      c3Val = net > 0 ? '같이 사는 중(가집계)' : net < 0 ? '같이 파는 중(가집계)' : '눈치 보기';
    } else if (!isStock && state.liveInvestors[state.tab]) {
      const inv = state.liveInvestors[state.tab];
      const net = (Number(inv.frgn) || 0) + (Number(inv.orgn) || 0);
      c3Pass = (dir === 'up' && net > 0) || (dir === 'down' && net < 0);
      c3Val = `${net > 0 ? '사는 중' : net < 0 ? '파는 중' : '보합'} (${fmtEok(net)})`;
    }
  } else {
    c3Title = '이 가격 깨면 주의';
    const snap = getCurrentAssetSnapshot();
    const candles = getCandlesForView().slice(-15);
    const fc = buildForecastCandle(candles, NaN, pr.phase === 'intraday', snap.price);
    if (fc && Number.isFinite(fc.low) && Number.isFinite(fc.high)) {
      const stopPrice = dir === 'down' ? fc.high : fc.low;
      c3Pass = c1Pass && dir !== 'flat';
      c3Val = `${snap.pfx}${fmtNum(stopPrice, snap.dec)}${snap.ufx}`;
    } else {
      c3Val = '밴드 계산 중';
    }
  }

  const snapNow = getCurrentAssetSnapshot();
  const candlesNow2 = getCandlesForView().slice(-15);
  let openForGate = NaN;
  if (pr.phase === 'intraday') {
    if (isStock && sp && sp.rows && sp.rows.length && Number.isFinite(sp.rows[sp.rows.length - 1][3])) {
      openForGate = sp.rows[sp.rows.length - 1][3];
    } else if (!isStock && state.liveIndices[state.tab] && Number.isFinite(state.liveIndices[state.tab].open)) {
      openForGate = state.liveIndices[state.tab].open;
    }
  }
  const fcGate = buildForecastCandle(candlesNow2, openForGate, pr.phase === 'intraday', snapNow.price);
  const upsideLeftPct = (pr.phase === 'intraday' && fcGate && Number.isFinite(fcGate.close) && Number.isFinite(snapNow.price) && snapNow.price > 0)
    ? ((fcGate.close / snapNow.price) - 1) * 100
    : NaN;
  const chaseRisk = (pr.phase === 'intraday' && dir === 'up' && Number.isFinite(upsideLeftPct) && upsideLeftPct < 0.55);

  const openPos = getOpenPositionSummary(snapNow.key, snapNow.price);
  let posAlert = '';
  let posAlertTone = 'down';
  if (openPos) {
    const stopPrice = fcGate ? (openPos.side === 'buy' ? fcGate.low : fcGate.high) : NaN;
    const scoreFlipped = (openPos.side === 'buy' && sc <= -10) || (openPos.side === 'sell' && sc >= 10);
    const stopBroken = Number.isFinite(stopPrice) && Number.isFinite(snapNow.price) && (
      (openPos.side === 'buy' && snapNow.price < stopPrice) || (openPos.side === 'sell' && snapNow.price > stopPrice)
    );
    if (scoreFlipped || stopBroken) {
      const sideNm = openPos.side === 'buy' ? '보유 매수' : '보유 매도';
      if (Number.isFinite(openPos.evalPct)) {
        if (openPos.evalPct >= 0) {
          posAlert = `${sideNm} · 익절 검토 (${fmtSigned(openPos.evalPct, '%')})`;
          posAlertTone = 'up';
        } else {
          posAlert = `${sideNm} · 손절 검토 (${fmtSigned(openPos.evalPct, '%')})`;
          posAlertTone = 'down';
        }
      } else {
        posAlert = `${sideNm} · 청산 검토`;
      }
    }
  }

  const passCount = (c1Pass ? 1 : 0) + (c2Pass ? 1 : 0) + (c3Pass ? 1 : 0);
  let verdict = '지금은 쉬어가는 구간이에요';
  let verdictSub = `조건 ${passCount}/3 충족 · 확실한 신호 대기`;
  let verdictTone = 'flat';
  if (posAlert) {
    verdict = posAlert.includes('익절')
      ? `들고 있는 물량, 수익 챙길 타이밍 (${fmtSigned(openPos.evalPct, '%')})`
      : posAlert.includes('손절')
        ? `들고 있는 물량, 손절 고민할 자리 (${fmtSigned(openPos.evalPct, '%')})`
        : '들고 있는 물량, 정리 고민할 자리';
    verdictSub = '흐름이 반대로 꺾이거나 주의 가격을 이탈했어요';
    verdictTone = posAlertTone;
  } else if (windowCode === 'open_noise' && passCount < 3) {
    verdict = '개장 초반이라 09:15까지 대기해요';
    verdictSub = '장 시작 직후 흔들림 구간';
    verdictTone = 'flat';
  } else if (c1Pass && passCount >= 2 && dir === 'up') {
    if (chaseRisk) {
      verdict = '이미 많이 올라서 눌림목 대기해요';
      verdictSub = `예상가까지 남은 여력 +${upsideLeftPct.toFixed(2)}% (추격 주의)`;
      verdictTone = 'flat';
    } else {
      verdict = windowCode === 'nxt_pre'
        ? '상승 흐름 유지 중 · 들고 가볼 만해요'
        : (passCount === 3 ? '매수 타이밍 좋아요' : '조금씩 나눠 사볼 만해요');
      verdictSub = `핵심 조건 ${passCount}/3 충족 · ${windowLabel}`;
      verdictTone = 'up';
    }
  } else if (c1Pass && passCount >= 2 && dir === 'down') {
    verdict = windowCode === 'nxt_pre'
      ? '분위기가 꺾였어요 · 프리장 정리 검토'
      : (passCount === 3 ? '하락 압력이 강해요 (매수 주의)' : '약세 흐름 · 보수적으로 대응해요');
    verdictSub = `하락 조건 ${passCount}/3 충족 · ${windowLabel}`;
    verdictTone = 'down';
  } else if (dir === 'up' && !c1Pass && rgNow && rgNow.tone === 'down' && sc >= minScore) {
    verdict = '조금 더 기다려요';
    verdictSub = `하락장이라 +${effBuyMin}점 넘을 때만 추천 (현재 +${sc}점)`;
    verdictTone = 'flat';
  }

  return {
    windowCode,
    windowLabel,
    strategyTag,
    verdict,
    verdictSub,
    dir,
    verdictTone,
    passCount,
    isEtfProduct,
    checks: [
      { title: dir === 'down' ? '하락 힘' : '상승 힘', val: c1Val, pass: c1Pass },
      { title: c2Title, val: c2Val, pass: c2Pass },
      { title: c3Title, val: c3Val, pass: c3Pass }
    ],
    score: sc,
    openPos
  };
}

function addJournalEntry(side, opts) {
  const o = opts || {};
  const snap = getCurrentAssetSnapshot();
  const entryP = (Number.isFinite(Number(o.price)) && Number(o.price) > 0) ? Number(o.price) : snap.price;
  if (!Number.isFinite(entryP) || entryP <= 0) {
    showToast('현재가를 불러온 뒤 기록해 주세요');
    return;
  }
  const qty = (Number.isFinite(Number(o.qty)) && Number(o.qty) > 0) ? Number(o.qty) : 1;
  const chk = evaluateScalpCheck(Date.now());
  const rg = getActiveRegime();
  const list = loadJournal();
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const stamp = `${String(now.getUTCMonth() + 1).padStart(2, '0')}/${String(now.getUTCDate()).padStart(2, '0')} ${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const feeRate = (snap.isStock && snap.isKr) ? 0.0018 : 0.0003;
  list.unshift({
    id: String(Date.now()),
    key: snap.key,
    name: snap.name,
    side,
    entryPrice: entryP,
    qty,
    feeRate,
    exitPrice: null,
    retPct: null,
    netPnl: null,
    score: chk ? chk.score : 0,
    regime: rg ? rg.label : '-',
    strategy: String(o.strategy || (chk ? chk.strategyTag : '단타')).trim(),
    memo: String(o.memo || '').trim().slice(0, 80),
    dec: snap.dec,
    pfx: snap.pfx,
    ufx: snap.ufx,
    entryTime: stamp,
    exitTime: ''
  });
  saveJournal(list);
  state.quickEntrySide = null;
  showToast(`${snap.name} ${side === 'buy' ? '매수' : '매도'} ${qty}주 일지 저장`);
  renderAll();
}

function closeJournalEntry(id, customPrice) {
  const list = loadJournal();
  const it = list.find(x => x.id === id);
  if (!it) return;
  let exitP = Number(customPrice);
  if (!Number.isFinite(exitP) || exitP <= 0) {
    const snap = getCurrentAssetSnapshot();
    if (snap.key === it.key && Number.isFinite(snap.price) && snap.price > 0) {
      exitP = snap.price;
    } else {
      const typed = typeof prompt === 'function' ? prompt(`${it.name} 청산 가격을 입력하세요`, String(it.entryPrice)) : null;
      exitP = Number(String(typed || '').replace(/,/g, ''));
    }
  }
  if (!Number.isFinite(exitP) || exitP <= 0) return;
  const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
  const feeRate = Number.isFinite(it.feeRate) ? it.feeRate : 0.0018;
  const rawPct = ((exitP / it.entryPrice) - 1) * 100;
  const signedPct = (it.side === 'buy' ? rawPct : -rawPct) - feeRate * 100;
  const grossPnl = (it.side === 'buy' ? (exitP - it.entryPrice) : (it.entryPrice - exitP)) * qty;
  const netPnl = grossPnl - (exitP * qty * feeRate);
  it.exitPrice = exitP;
  it.retPct = Number(signedPct.toFixed(2));
  it.netPnl = Math.round(netPnl);
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  it.exitTime = `${String(now.getUTCMonth() + 1).padStart(2, '0')}/${String(now.getUTCDate()).padStart(2, '0')} ${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  saveJournal(list);
  showToast(`${it.name} 청산 (${fmtSigned(it.retPct, '%')} · 세후)`);
  renderAll();
}

function deleteJournalEntry(id) {
  const list = loadJournal().filter(x => x.id !== id);
  saveJournal(list);
  renderScalpCard();
  if (state.drawerOpen && state.drawerTab === 'journal') renderDrawer();
}


function formatBriefHtml(rawText) {
  const esc = String(rawText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return esc
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');
}

async function requestAiBrief() {
  if (!state.workerUrl) {
    showToast('하단 설정에서 서버 주소를 먼저 입력해 주세요');
    return;
  }
  if (state.aiBriefLoading) return;
  const snap = getCurrentAssetSnapshot();
  const chk = evaluateScalpCheck(Date.now());
  const rg = getActiveRegime();
  const isStock = state.tab === 'STOCK';
  const sp = isStock ? state.stockPayload : null;
  const pr = isStock ? state.stockPhaseResult : state.currentPhaseResult;
  const fut = state.marketsData.FUTURES || {};

  const newsItems = (isStock && sp && Array.isArray(sp.news) && sp.news.length)
    ? sp.news
    : ((state.marketsData.NEWS && Array.isArray(state.marketsData.NEWS.items)) ? state.marketsData.NEWS.items : []);

  const ctxParts = [];
  if (Number.isFinite(fut.NQ_pct)) ctxParts.push(`나스닥선물 ${fmtSigned(fut.NQ_pct, '%')}`);
  if (Number.isFinite(fut.KRX_NIGHT_pct)) ctxParts.push(`KRX야간선물 ${fmtNum(fut.KRX_NIGHT, 2)}(${fmtSigned(fut.KRX_NIGHT_pct, '%')})`);
  if (Number.isFinite(fut.EWY_pct)) ctxParts.push(`EWY ${fmtSigned(fut.EWY_pct, '%')}`);
  if (isStock && sp && sp.kiwoomFlow) {
    const kp = sp.kiwoomFlow.program;
    const ks = sp.kiwoomFlow.short;
    if (kp && Number.isFinite(kp.netAmtEok)) ctxParts.push(`키움프로그램 ${kp.netAmtEok >= 0 ? '+' : ''}${kp.netAmtEok}억`);
    if (ks && Number.isFinite(ks.avgPrice)) ctxParts.push(`공매도평균가 ${fmtNum(ks.avgPrice, 0)}원(비중 ${ks.weightPct}%)`);
  }

  if (Number.isFinite(fut.K200_pct)) ctxParts.push(`코스피200선물 ${fmtSigned(fut.K200_pct, '%')}`);
  if (Number.isFinite(fut.TNX)) ctxParts.push(`미10년금리 ${fmtNum(fut.TNX, 2)}%(${fmtSigned(fut.TNX_pct, '%')})`);
  if (Number.isFinite(fut.HG_pct)) ctxParts.push(`구리 ${fmtSigned(fut.HG_pct, '%')}`);
  if (Number.isFinite(fut.JPY_pct)) ctxParts.push(`엔/달러 ${fmtSigned(fut.JPY_pct, '%')}`);
  if (Number.isFinite(fut.CNY_pct)) ctxParts.push(`위안/달러 ${fmtSigned(fut.CNY_pct, '%')}`);
  if (state.liveInvestors.FUTURES && Number.isFinite(state.liveInvestors.FUTURES.frgn)) ctxParts.push(`코스피200 외인선물 ${fmtEok(state.liveInvestors.FUTURES.frgn)}`);
  if (isStock && sp && sp.leverageEtf) ctxParts.push(`${sp.leverageEtf.name} ${fmtSigned(sp.leverageEtf.pct, '%')} (괴리 ${fmtSigned(sp.leverageEtf.disparityPct, '%')}, ${sp.leverageEtf.rebalLabel})`);
  if (!isStock && state.liveInvestors[state.tab]) {
    const iv = state.liveInvestors[state.tab];
    ctxParts.push(`외국인 ${fmtEok(iv.frgn)}, 기관 ${fmtEok(iv.orgn)}, 개인 ${fmtEok(iv.prsn)}`);
  } else if (isStock && sp && sp.investor) {
    ctxParts.push(`종목 외인 ${fmtQty(sp.investor.frgnQty)}, 기관 ${fmtQty(sp.investor.orgnQty)}`);
  }

  const body = {
    symbol: snap.key,
    name: snap.name,
    regime: rg ? rg.label : '-',
    ret20: rg ? rg.ret20 : '-',
    priceStr: (document.getElementById('hero-price')?.textContent || '-'),
    retStr: (document.getElementById('hero-ret')?.textContent || '-'),
    openLine: (document.getElementById('hero-open-line')?.textContent || '-'),
    phaseLabel: (document.getElementById('phase-pill')?.textContent || '-'),
    dirLabel: pr ? (pr.dir === 'up' ? '상승 우위' : pr.dir === 'down' ? '하락 우위' : '관망') : '-',
    score: chk ? chk.score : 0,
    expectedPrice: (document.getElementById('forecast-score')?.textContent || '-'),
    verdict: chk ? `${chk.verdict} (${chk.passCount}/3)` : '-',
    checks: chk ? chk.checks.map(c => `${c.title}: ${c.val}`) : [],
    contextLine: ctxParts.join(' · ') || '수급/선물 대기',
    news: newsItems.slice(0, 7).map(it => ({ title: it.title, source: it.source }))
  };

  state.aiBriefLoading = true;
  state.aiBriefError = '';
  renderScalpCard();
  try {
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/ai-brief`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `오류 (${res.status})`);
    state.aiBriefCache[snap.key] = {
      brief: j.brief,
      model: j.model || 'Gemini',
      updatedKst: j.updatedKst || ''
    };
  } catch (err) {
    state.aiBriefError = err.message || 'AI 브리핑 요청 실패';
  } finally {
    state.aiBriefLoading = false;
    renderScalpCard();
  }
}


async function runMarketScan() {
  if (!state.workerUrl) {
    showToast('하단 설정에서 서버 주소를 먼저 입력해 주세요');
    return;
  }
  if (state.scanLoading) return;
  state.scanLoading = true;
  state.scanError = '';
  renderScanBox();
  try {
    const favs = loadFavStocks();
    const url = `${state.workerUrl.replace(/\/+$/, '')}/scan?favs=${encodeURIComponent(favs.join(','))}`;
    const res = await fetch(url);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `스캔 실패 (${res.status})`);
    state.scanData = j;
  } catch (err) {
    state.scanError = err.message || '스캔 요청 실패';
  } finally {
    state.scanLoading = false;
    renderScanBox();
  }
}


async function fetchDailyPicks(force = false) {
  if (state.picksLoading) return;
  const isUs = state.picksMarket === 'US';
  const existing = isUs ? state.picksUsData : state.picksData;
  if (existing && !force) {
    renderPicksView();
    return;
  }
  state.picksLoading = true;
  state.picksError = '';
  renderPicksView();
  try {
    const file = isUs ? 'picks-us.json' : 'picks.json';
    const res = await fetch(`${file}?t=${Date.now()}`);
    if (!res.ok) throw new Error(`${file} 파일이 아직 생성되지 않았습니다. GitHub Actions를 한 번 실행해 주세요.`);
    const j = await res.json();
    if (isUs) state.picksUsData = j;
    else state.picksData = j;
  } catch (err) {
    state.picksError = err.message || '오늘의 추천 종목을 불러오지 못했습니다.';
  } finally {
    state.picksLoading = false;
    renderPicksView();
  }
}

async function fetchOracleStats(force = false) {
  if (!state.workerUrl) return;
  if (state.oracleStatsLoading) return;
  if (!force && state.oracleStats && (Date.now() - (state.oracleStatsAt || 0)) < 60000) return;
  state.oracleStatsLoading = true;
  try {
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/stats`, { cache: 'no-store' });
    if (res.ok) {
      state.oracleStats = await res.json();
      state.oracleStatsAt = Date.now();
    }
  } catch (_) {} finally {
    state.oracleStatsLoading = false;
    if (state.tab === 'PICKS') renderPicksView();
  }
}

function renderUsSecBadgeHtml(sec, d) {
  if (!sec || !sec.badge) return '';
  const st = String(sec.status || '').toUpperCase();
  if (st === 'CLEAN') return '';
  let bg = d ? 'rgba(148,163,184,0.16)' : '#F1F5F9';
  let fg = d ? '#CBD5E1' : '#475569';
  let icon = '🏛 ';
  if (st === 'POSITIVE') {
    bg = d ? 'rgba(16,185,129,0.18)' : '#ECFDF5';
    fg = d ? '#6EE7B7' : '#047857';
  } else if (st === 'CAUTION') {
    bg = d ? 'rgba(245,158,11,0.18)' : '#FFFBEB';
    fg = d ? '#FCD34D' : '#B45309';
    icon = '⚠ ';
  } else if (st === 'DANGER') {
    bg = d ? 'rgba(244,63,94,0.20)' : '#FFF1F2';
    fg = d ? '#FDA4AF' : '#BE123C';
    icon = '🚨 ';
  }
  const inner = `${icon}${escHoldHtml(sec.badge)}`;
  const url = String(sec.filing_url || '');
  if (url && /^https:\/\/www\.sec\.gov\//i.test(url)) {
    return `<a href="${escHoldHtml(url)}" target="_blank" rel="noopener noreferrer" class="px-2 py-0.5 rounded-full text-[10px] font-black no-underline hover:opacity-80" style="background-color:${bg}; color:${fg};" title="SEC EDGAR 공식 공시 보기">${inner}</a>`;
  }
  return `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${bg}; color:${fg};">${inner}</span>`;
}

function renderUsSecStripHtml(sec, d, fallbackStyle = '') {
  if (!sec || !sec.summary) return '';
  const st = String(sec.status || '').toUpperCase();
  if (st === 'CLEAN') return '';
  let bg = d ? 'rgba(148,163,184,0.10)' : '#F8FAFC';
  let bd = d ? 'rgba(148,163,184,0.22)' : '#E2E8F0';
  let fg = d ? '#CBD5E1' : '#475569';
  let icon = '🏛';
  if (st === 'POSITIVE') {
    bg = d ? 'rgba(16,185,129,0.12)' : '#ECFDF5';
    bd = d ? 'rgba(16,185,129,0.28)' : '#A7F3D0';
    fg = d ? '#6EE7B7' : '#047857';
  } else if (st === 'CAUTION') {
    bg = d ? 'rgba(245,158,11,0.12)' : '#FFFBEB';
    bd = d ? 'rgba(245,158,11,0.28)' : '#FDE68A';
    fg = d ? '#FCD34D' : '#B45309';
    icon = '⚠';
  } else if (st === 'DANGER') {
    bg = d ? 'rgba(244,63,94,0.14)' : '#FFF1F2';
    bd = d ? 'rgba(244,63,94,0.34)' : '#FECDD3';
    fg = d ? '#FDA4AF' : '#BE123C';
    icon = '🚨';
  }
  const url = String(sec.filing_url || '');
  const linkHtml = (url && /^https:\/\/www\.sec\.gov\//i.test(url))
    ? `<a href="${escHoldHtml(url)}" target="_blank" rel="noopener noreferrer" class="shrink-0 font-black underline opacity-80 hover:opacity-100" style="color:${fg};">원문 →</a>`
    : '';
  return `<div class="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[10.5px] font-bold leading-snug" style="background:${bg}; border:1px solid ${bd}; color:${fg}; ${fallbackStyle}">
    <span class="min-w-0 truncate">${icon} SEC 공식 · ${escHoldHtml(sec.summary)}</span>
    ${linkHtml}
  </div>`;
}

function renderPicksView() {
  const box = document.getElementById('picks-view');
  if (!box) return;
  const isPicks = state.tab === 'PICKS';
  box.classList.toggle('hidden', !isPicks);
  if (!isPicks) return;

  const c = getColors();
  const d = state.dark;
  const isUs = state.picksMarket === 'US';
  const cardStyle = `background-color:${c.card}; border:1px solid ${c.border};`;
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;
  const accentCol = d ? '#A5B4FC' : '#4338CA';
  const accentBg = d ? 'rgba(99,102,241,0.18)' : '#EEF2FF';

  const switchBar = `<div class="flex items-center justify-between gap-2">
    <div class="inline-flex items-center gap-1 p-1 rounded-2xl" style="${cardStyle}">
      <button id="btn-picks-kr" type="button" class="px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors" style="background-color:${!isUs ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${!isUs ? (d ? '#111827' : '#FFFFFF') : c.muted};">🇰🇷 국내 전종목</button>
      <button id="btn-picks-us" type="button" class="px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors" style="background-color:${isUs ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${isUs ? (d ? '#111827' : '#FFFFFF') : c.muted};">🇺🇸 미국 숏스퀴즈·강세</button>
    </div>
    <button id="btn-picks-refresh" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold shrink-0" style="${cardStyle}">↻ 새로고침</button>
  </div>`;

  const bindSwitch = () => {
    const bKr = document.getElementById('btn-picks-kr');
    const bUs = document.getElementById('btn-picks-us');
    const rBtn = document.getElementById('btn-picks-refresh');
    if (bKr) bKr.onclick = () => { state.picksMarket = 'KR'; state.picksError = ''; fetchDailyPicks(false); };
    if (bUs) bUs.onclick = () => { state.picksMarket = 'US'; state.picksError = ''; fetchDailyPicks(false); };
    if (rBtn) rBtn.onclick = () => fetchDailyPicks(true);
  };

  if (state.picksLoading) {
    box.innerHTML = switchBar + `<div class="rounded-[24px] p-5 text-center text-xs font-bold opacity-70" style="${cardStyle}">${isUs ? '미국' : '국내'} 추천 종목을 불러오는 중입니다...</div>`;
    bindSwitch();
    return;
  }

  const pd = isUs ? state.picksUsData : state.picksData;
  if (state.picksError || !pd) {
    box.innerHTML = switchBar + `<div class="rounded-[24px] p-5 space-y-2.5 text-center" style="${cardStyle}">
      <div class="text-xs font-extrabold" style="color:${c.down};">${state.picksError || '추천 데이터가 아직 없습니다.'}</div>
      <div class="text-[11px] opacity-65">GitHub Actions에서 <b>${isUs ? 'Daily US Stock Picks' : 'Daily KR Stock Picks'}</b>를 한 번 실행하면 매일 자동 갱신됩니다.</div>
      <button id="btn-picks-retry" type="button" class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold" style="background-color:${accentBg}; color:${accentCol};">다시 불러오기</button>
    </div>`;
    bindSwitch();
    const rb = document.getElementById('btn-picks-retry');
    if (rb) rb.onclick = () => fetchDailyPicks(true);
    return;
  }

  const picks = Array.isArray(pd.picks) ? pd.picks : [];
  const etfPicks = (!isUs && Array.isArray(pd.etf_picks)) ? pd.etf_picks : [];
  const pFilter = isUs ? 'STOCK' : (state.picksFilter || 'ALL');
  const hist = Array.isArray(pd.history) ? pd.history : [];
  const avgHist = hist.length ? (hist.reduce((s, x) => s + (Number(x.ret_pct) || 0), 0) / hist.length) : NaN;
  const avgCol = Number.isFinite(avgHist) ? (avgHist >= 0 ? c.up : c.down) : c.muted;

  if (!isUs && !state.oracleStats && !state.oracleStatsLoading && state.workerUrl) {
    fetchOracleStats(false);
  }
  const osdTop = !isUs ? state.oracleStats : null;
  const topGrp = (osdTop && osdTop.groups && osdTop.groups.picks && Number(osdTop.groups.picks.total && osdTop.groups.picks.total.n || 0) > 0)
    ? osdTop.groups.picks
    : osdTop;
  const topByC = (topGrp && Array.isArray(topGrp.byConcept)) ? topGrp.byConcept.filter(r => r && Number(r.n || 0) > 0) : [];
  const topBestC = topByC.length
    ? topByC.slice().sort((a, b) => (Number(b.winRate) - Number(a.winRate)) || (Number(b.avgRet) - Number(a.avgRet)))[0]
    : null;
  const topAllN = (osdTop && osdTop.total) ? Number(osdTop.total.n || 0) : 0;

  let html = switchBar + `<div class="rounded-[24px] p-4 space-y-3" style="${cardStyle}">
    <div class="min-w-0">
      <div class="text-sm font-black tracking-tight">${isUs ? `미국장 추천 종목 TOP ${picks.length}` : `국내 추천 · 일반 ${picks.length} + ETF·ETN ${etfPicks.length}`}</div>
      <div class="text-[10.5px] font-bold opacity-60 truncate mt-0.5">${pd.is_sample ? pd.updated_kst : `${pd.updated_kst} · ${isUs ? '22:40 프리장 확인용 1~3일 스윙' : '아침 프리장 전 1~2일 스윙'}`}</div>
    </div>
    ${!isUs ? `<div class="flex items-center gap-1.5 flex-wrap">
      ${[
        ['ALL', `전체 (${picks.length + etfPicks.length})`],
        ['STOCK', `📈 일반 (${picks.length})`],
        ['ETF', `📦 ETF (${etfPicks.length})`],
        ['STATS', `📊 갈래 성적${topAllN > 0 ? ` (${topAllN})` : ''}`],
      ].map(([k, lbl]) => {
        const active = pFilter === k;
        return `<button type="button" data-picks-filter="${k}" class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition-colors" style="background-color:${active ? (d ? '#F8FAFC' : '#111827') : c.tile}; color:${active ? (d ? '#111827' : '#FFFFFF') : c.muted}; border:1px solid ${c.border};">${lbl}</button>`;
      }).join('')}
    </div>` : ''}
    <div class="grid grid-cols-3 gap-2 text-center tabular">
      <div class="p-2 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-60">${isUs ? '미국 스캔' : '전종목 스캔'}</div>
        <div class="text-xs font-black mt-0.5">${fmtNum(pd.universe_count || 0, 0)}개</div>
      </div>
      <div class="p-2 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-60">조건 통과</div>
        <div class="text-xs font-black mt-0.5">${fmtNum(pd.qualified_count || 0, 0)}개</div>
      </div>
      <div ${!isUs ? 'data-picks-filter="STATS" role="button"' : ''} class="p-2 rounded-2xl ${!isUs ? 'cursor-pointer' : ''}" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-60">직전 평균${!isUs ? ' ›' : ''}</div>
        <div class="text-xs font-black mt-0.5" style="color:${avgCol}">${Number.isFinite(avgHist) ? fmtSigned(Number(avgHist.toFixed(2)), '%') : '누적 대기'}</div>
      </div>
    </div>
    ${(!isUs && pFilter !== 'STATS') ? `
    <button type="button" data-picks-filter="STATS" class="w-full px-3 py-2 rounded-2xl flex items-center justify-between gap-2 text-left transition-colors" style="${tileStyle}">
      <span class="text-[11px] font-bold truncate">
        ${topBestC
          ? `📊 강세 갈래 · <b>${topBestC.concept}</b> <span class="opacity-75 tabular">(${Number(topBestC.winRate).toFixed(0)}% · ${fmtSigned(Number(topBestC.avgRet || 0), '%')})</span>`
          : `📊 갈래별 누적 성적${topAllN > 0 ? ` (${topAllN}건 집계)` : ' 보기'}`}
      </span>
      <span class="text-[10.5px] font-black shrink-0 opacity-75">성적표 →</span>
    </button>` : ''}
  </div>`;

  const renderPickCard = (p, idx, isEtfCard) => {
    const pCol = Number(p.pct) >= 0 ? c.up : c.down;
    const isUsd = isUs || p.currency === 'USD';
    const fmtP = (v) => isUsd ? ('$' + fmtNum(v, 2)) : (fmtNum(v, 0) + '원');
    const metaTxt = isUsd
      ? `${p.short_pct > 0 ? `공매도 ${p.short_pct}% · ` : ''}거래대금 $${fmtNum(p.tr_mil || 0, 0)}M · 거래량 ${p.vol_ratio}배`
      : `거래대금 ${fmtNum(p.tr_eok || 0, 0)}억 · 거래량 ${p.vol_ratio}배`;
    const prodBadge = p.is_inverse
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${c.down}1A; color:${c.down};">인버스</span>`
      : p.is_leverage
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${c.up}1A; color:${c.up};">레버리지</span>`
        : (isEtfCard ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${accentBg}; color:${accentCol};">${p.market || 'ETF'}</span>` : '');

    const secBadgeHtml = isUsd ? renderUsSecBadgeHtml(p.sec, d) : '';

    return `<div class="rounded-[24px] p-4 space-y-2.5" style="${cardStyle}">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-1 flex-wrap mb-1">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${accentBg}; color:${accentCol};">${idx + 1}위</span>
            ${prodBadge}
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold opacity-75" style="${tileStyle}">${p.sector || '기타'}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background-color:${c.up}18; color:${c.up};">${p.concept || '추천'}</span>
            ${secBadgeHtml}
          </div>
          <div class="flex items-baseline gap-1.5">
            <span class="text-base font-black tracking-tight">${p.name}</span>
            <span class="text-[11px] font-bold opacity-55 tabular">${p.code}</span>
          </div>
        </div>
        <div class="text-right shrink-0 tabular">
          <div class="text-sm font-black" style="color:${accentCol};">${p.score}점</div>
          <div class="text-[11.5px] font-extrabold mt-0.5" style="color:${pCol};">${fmtP(p.price)} (${fmtSigned(p.pct, '%')})</div>
        </div>
      </div>
      <div class="p-3 rounded-2xl space-y-1 text-[11.5px] font-semibold leading-snug break-keep" style="${tileStyle}">
        ${(p.reasons || []).map(r => `<div>• ${r}</div>`).join('')}
      </div>
      <div class="grid grid-cols-3 gap-1.5 text-center tabular">
        <div class="p-2 rounded-2xl" style="${tileStyle}">
          <div class="text-[9.5px] font-bold opacity-60">진입 기준</div>
          <div class="text-[11.5px] font-black mt-0.5">${fmtP(p.entry_price)}</div>
        </div>
        <div class="p-2 rounded-2xl" style="${tileStyle}">
          <div class="text-[9.5px] font-bold opacity-60">${isUsd ? '1~3일 목표' : '1~2일 목표'}</div>
          <div class="text-[11.5px] font-black mt-0.5" style="color:${c.up};">${fmtP(p.target_price)}</div>
        </div>
        <div class="p-2 rounded-2xl" style="${tileStyle}">
          <div class="text-[9.5px] font-bold opacity-60">비상 손절</div>
          <div class="text-[11.5px] font-black mt-0.5" style="color:${c.down};">${fmtP(p.stop_price)}</div>
        </div>
      </div>
      <div class="flex items-center justify-between gap-2 pt-0.5">
        <span class="text-[10.5px] font-bold opacity-60 tabular truncate">${metaTxt}</span>
        <button type="button" data-pick-open="${p.code}" data-pick-name="${p.name}" class="px-3 py-1.5 rounded-xl text-[11px] font-black shrink-0" style="background-color:${accentBg}; color:${accentCol};">종목 관측으로 보기 →</button>
      </div>
    </div>`;
  };

  if (pFilter === 'ALL' || pFilter === 'STOCK') {
    if (!isUs) html += `<div class="px-1 pt-1 text-xs font-black opacity-80">📈 일반 종목 추천 TOP ${picks.length}</div>`;
    picks.forEach((p, i) => { html += renderPickCard(p, i, false); });
  }
  if (!isUs && (pFilter === 'ALL' || pFilter === 'ETF')) {
    html += `<div class="px-1 pt-2 text-xs font-black opacity-80">📦 ETF·ETN 추천 TOP ${etfPicks.length}</div>`;
    if (etfPicks.length) {
      etfPicks.forEach((p, i) => { html += renderPickCard(p, i, true); });
    } else {
      html += `<div class="rounded-[24px] p-4 text-center text-xs font-bold opacity-60" style="${cardStyle}">다음 18:05 스캔 실행 후 ETF·ETN 추천이 자동으로 채워집니다.</div>`;
    }
  }

  if (!isUs && pFilter === 'STATS') {
    if (!state.oracleStats && !state.oracleStatsLoading && state.workerUrl) {
      fetchOracleStats(false);
    }
    const osd = state.oracleStats;
    const grpKey = state.statsGroup || 'picks';
    const grpMap = (osd && osd.groups) ? osd.groups : null;
    const curGrp = (grpKey === 'picks' && grpMap && grpMap.picks)
      ? grpMap.picks
      : ((grpKey === 'alerts' && grpMap && grpMap.alerts) ? grpMap.alerts : osd);
    const tot = curGrp && curGrp.total ? curGrp.total : null;
    const nTot = tot ? Number(tot.n || 0) : 0;
    const nAll = (osd && osd.total) ? Number(osd.total.n || 0) : nTot;
    const nPicks = (grpMap && grpMap.picks && grpMap.picks.total) ? Number(grpMap.picks.total.n || 0) : 0;
    const nAlerts = (grpMap && grpMap.alerts && grpMap.alerts.total) ? Number(grpMap.alerts.total.n || 0) : 0;
    const sortKey = state.statsSort || 'winRate';
    const isExp = Boolean(state.statsExpanded);
    const chipBase = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold transition-colors cursor-pointer';
    const chipOn = `background:${c.up};color:#fff;`;
    const chipOff = `background:${d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'};color:${c.text};opacity:0.75;`;

    html += `<div class="rounded-[24px] p-4 space-y-3" style="${cardStyle}">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="text-xs font-black tracking-tight">📊 갈래별 누적 성적 <span class="text-[10px] font-bold opacity-55">(${nTot}건)</span></div>
        <div class="flex items-center gap-1">
          ${nTot > 0 ? `
          <button type="button" data-stats-sort="winRate" class="${chipBase}" style="${sortKey === 'winRate' ? chipOn : chipOff}">승률순</button>
          <button type="button" data-stats-sort="avgRet" class="${chipBase}" style="${sortKey === 'avgRet' ? chipOn : chipOff}">수익순</button>
          <button type="button" data-stats-sort="n" class="${chipBase}" style="${sortKey === 'n' ? chipOn : chipOff}">건수순</button>
          ` : ''}
          <button id="btn-refresh-stats" type="button" class="text-[11px] font-bold opacity-65 px-1.5" aria-label="성적 갱신">↻</button>
        </div>
      </div>
      ${grpMap ? `
      <div class="grid grid-cols-3 gap-1.5">
        ${[
          ['picks', `📈 추천종목 (${nPicks})`],
          ['alerts', `⚡ 실시간 알림 (${nAlerts})`],
          ['all', `전체 (${nAll})`],
        ].map(([gk, glbl]) => {
          const on = grpKey === gk;
          return `<button type="button" data-stats-group="${gk}" class="py-1.5 px-2 rounded-xl text-[10.5px] font-black transition-colors cursor-pointer tabular" style="background:${on ? (d ? '#F8FAFC' : '#111827') : (d ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)')}; color:${on ? (d ? '#0F172A' : '#FFFFFF') : c.muted};">${glbl}</button>`;
        }).join('')}
      </div>` : ''}`;

    if (nTot > 0) {
      const byC_raw = Array.isArray(curGrp.byConcept) ? curGrp.byConcept.slice() : [];
      const byG = Array.isArray(curGrp.byGap) ? curGrp.byGap.slice() : [];
      const rec = Array.isArray(curGrp.recent) ? curGrp.recent.slice() : [];

      // 정렬 (표본 1건 이상 우선)
      const byC = byC_raw.sort((a, b) => {
        if (sortKey === 'avgRet') return (Number(b.avgRet) - Number(a.avgRet)) || (Number(b.winRate) - Number(a.winRate));
        if (sortKey === 'n') return (Number(b.n) - Number(a.n)) || (Number(b.winRate) - Number(a.winRate));
        return (Number(b.winRate) - Number(a.winRate)) || (Number(b.avgRet) - Number(a.avgRet));
      });

      // 1) 핵심 요약: 갈래별 순위표 (승률 + 미니 막대 + 평균 수익)
      if (byC.length) {
        html += `<div class="space-y-1.5">`;
        byC.forEach((r, idx) => {
          const wr = Number(r.winRate || 0);
          const avg = Number(r.avgRet || 0);
          const tp25 = Number(r.tp25Rate || 0);
          const rc = avg > 0 ? c.up : (avg < 0 ? c.down : c.muted);
          const wrCol = wr >= 50 ? c.up : c.down;
          const ar = avg > 0 ? '▲' : (avg < 0 ? '▼' : '—');
          const rankMark = idx === 0 ? '★ 1위' : `${idx + 1}위`;
          const barW = Math.max(4, Math.min(100, Math.round(wr)));
          html += `<div class="px-3 py-2.5 rounded-2xl space-y-1.5 tabular" style="${tileStyle}">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="${idx === 0 ? `background:${c.up}26;color:${c.up};` : `background:${d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'};opacity:0.8;`}">${rankMark}</span>
                <span class="text-[11.5px] font-black truncate">${r.concept}</span>
                <span class="text-[10px] font-bold opacity-55 shrink-0">${r.n}건</span>
              </div>
              <div class="flex items-center gap-2 shrink-0 text-[11px]">
                <span class="font-black" style="color:${wrCol}">승률 ${wr.toFixed(0)}%</span>
                <span class="font-black" style="color:${rc}">${ar} ${fmtSigned(avg, '%')}</span>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <div class="flex-1 h-1.5 rounded-full overflow-hidden" style="background:${d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'}">
                <div class="h-full rounded-full" style="width:${barW}%;background:${wrCol};"></div>
              </div>
              <span class="text-[9.5px] font-bold opacity-60 shrink-0">장중+2.5% ${tp25.toFixed(0)}%</span>
            </div>
          </div>`;
        });
        html += `</div>`;
      }

      // 2) 부수 인사이트: 언제 사서 언제 팔면 승률이 좋은지 자동 진단
      const insightLines = [];
      if (byG.length) {
        const gQual = byG.filter(x => Number(x.n || 0) >= 2);
        const gPool = gQual.length ? gQual : byG;
        const bestG = gPool.slice().sort((a, b) => (Number(b.winRate) - Number(a.winRate)) || (Number(b.avgRet) - Number(a.avgRet)))[0];
        if (bestG) {
          insightLines.push(`• <b>추천 진입(언제 살까)</b>: <b>${bestG.gapBucket}</b> 출발 시 승률 <b>${Number(bestG.winRate).toFixed(0)}%</b> · 평균 ${fmtSigned(bestG.avgRet, '%')} (${bestG.n}건)`);
        }
      }
      const totWr = Number(tot.winRate || 0);
      const totTp = Number(tot.tp25Rate || 0);
      const totSl = Number(tot.sl35Rate || 0);
      if (totTp >= totWr + 10) {
        insightLines.push(`• <b>추천 청산(언제 팔까)</b>: 장중 +2.5% 도달(<b>${totTp.toFixed(0)}%</b>)이 종가 승률(<b>${totWr.toFixed(0)}%</b>)보다 높음 → <b>장중 분할익절·트레일링 유리</b>`);
      } else if (totWr >= 55 && Number(tot.avgRet || 0) > 0) {
        insightLines.push(`• <b>추천 청산(언제 팔까)</b>: 종가 승률(<b>${totWr.toFixed(0)}%</b>)이 탄탄함 → <b>15:20 종가·익일 갭 보유 유리</b> (손절 터치 ${totSl.toFixed(0)}%)`);
      } else {
        insightLines.push(`• <b>추천 청산(언제 팔까)</b>: 장중 +2.5% 도달 <b>${totTp.toFixed(0)}%</b> / 손절(-3.5%) 터치 <b>${totSl.toFixed(0)}%</b> → <b>짧은 목표가 익절 권장</b>`);
      }
      if (byC.length >= 2) {
        const bestC = byC_raw.slice().sort((a, b) => (Number(b.winRate) - Number(a.winRate)) || (Number(b.avgRet) - Number(a.avgRet)))[0];
        const worstC = byC_raw.filter(x => Number(x.n || 0) >= 2).sort((a, b) => Number(a.avgRet) - Number(b.avgRet))[0];
        if (bestC) {
          const warnTxt = (worstC && worstC.concept !== bestC.concept && Number(worstC.avgRet) < 0)
            ? ` · 주의: <b>${worstC.concept}</b>(${fmtSigned(worstC.avgRet, '%')})`
            : '';
          insightLines.push(`• <b>현재 강세 갈래</b>: <b>${bestC.concept}</b> (${Number(bestC.winRate).toFixed(0)}% / ${fmtSigned(bestC.avgRet, '%')})${warnTxt}`);
        }
      }
      const tuneList = Array.isArray(osd.tuning) ? osd.tuning.filter(t => t && Number(t.n || 0) > 0) : [];
      if (tuneList.length) {
        const tSummary = tuneList.slice(0, 4).map(t => `<b>${t.label}</b>: ${t.note}`).join(' · ');
        insightLines.push(`• <b>🤖 자가 보정</b>: ${tSummary}`);
      }
      if (nTot < 10) {
        insightLines.push(`• <span class="opacity-65">표본 ${nTot}건 — 20건 이상 쌓이면 통계 신뢰도가 올라갑니다.</span>`);
      }

      if (insightLines.length) {
        html += `<div class="p-3 rounded-2xl space-y-1 text-[10.5px] font-semibold leading-relaxed" style="${tileStyle}">
          <div class="text-[10.5px] font-black opacity-85">💡 매매 타이밍 인사이트</div>
          ${insightLines.map(ln => `<div>${ln}</div>`).join('')}
        </div>`;
      }

      // 3) 기존 상세 데이터는 아코디언에 숨김 → 누르면 펼쳐짐
      html += `<button id="btn-toggle-stats-detail" type="button" class="w-full py-2 px-3 rounded-xl text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer" style="${tileStyle}">
        <span>${isExp ? '▲ 상세 데이터 접기' : `▼ 상세 데이터 보기 (전체지표 · 갭별 · 최근 ${Math.min(rec.length, 8)}건)`}</span>
      </button>`;

      if (isExp) {
        const wrCol = totWr >= 50 ? c.up : c.down;
        html += `<div class="space-y-3 pt-1">
          <div class="grid grid-cols-3 gap-2 text-center tabular">
            <div class="p-2.5 rounded-2xl" style="${tileStyle}">
              <div class="text-[10px] font-bold opacity-60">종가 승률 (${nTot}건)</div>
              <div class="text-sm font-black mt-0.5" style="color:${wrCol}">${totWr.toFixed(1)}%</div>
              <div class="text-[9.5px] font-bold opacity-60">평균 ${fmtSigned(tot.avgRet, '%')}</div>
            </div>
            <div class="p-2.5 rounded-2xl" style="${tileStyle}">
              <div class="text-[10px] font-bold opacity-60">장중 +2.5% 도달</div>
              <div class="text-sm font-black mt-0.5" style="color:${c.up}">▲ ${totTp.toFixed(1)}%</div>
              <div class="text-[9.5px] font-bold opacity-60">트레일링 기회</div>
            </div>
            <div class="p-2.5 rounded-2xl" style="${tileStyle}">
              <div class="text-[10px] font-bold opacity-60">손절(-3.5%) 터치</div>
              <div class="text-sm font-black mt-0.5" style="color:${c.down}">▼ ${totSl.toFixed(1)}%</div>
              <div class="text-[9.5px] font-bold opacity-60">위험 빈도</div>
            </div>
          </div>`;

        if (byG.length) {
          html += `<div class="space-y-1.5">
            <div class="text-[10.5px] font-extrabold opacity-70">아침 출발 갭별 성적</div>
            ${byG.map(r => {
              const rc = r.avgRet >= 0 ? c.up : c.down;
              const ar = r.avgRet > 0 ? '▲' : (r.avgRet < 0 ? '▼' : '—');
              return `<div class="px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-[11px] font-bold tabular" style="${tileStyle}">
                <span class="truncate"><b>${r.gapBucket}</b> <span class="opacity-60">(${r.n}건 · 승률 ${Number(r.winRate).toFixed(0)}%)</span></span>
                <span class="font-black shrink-0" style="color:${rc}">${ar} ${fmtSigned(r.avgRet, '%')}</span>
              </div>`;
            }).join('')}
          </div>`;
        }

        if (rec.length) {
          html += `<div class="space-y-1.5">
            <div class="text-[10.5px] font-extrabold opacity-70">최근 자동 채점 기록</div>
            ${rec.slice(0, 8).map(h => {
              const hc = h.retPct >= 0 ? c.up : c.down;
              const ar = h.retPct > 0 ? '▲' : (h.retPct < 0 ? '▼' : '—');
              const mx = Number.isFinite(h.maxRetPct) ? ` · 최고 ${fmtSigned(h.maxRetPct, '%')}` : '';
              return `<div class="px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-[11px] font-bold tabular" style="${tileStyle}">
                <span class="truncate">${h.date.slice(5)} · <b>${h.name}</b> <span class="opacity-60">(${h.concept || ''}${mx})</span></span>
                <span class="font-black shrink-0" style="color:${hc}">${ar} ${fmtSigned(h.retPct, '%')}</span>
              </div>`;
            }).join('')}
          </div>`;
        }
        html += `</div>`;
      }
    } else {
      html += `<div class="p-3 rounded-2xl text-[11px] font-semibold opacity-70 leading-relaxed" style="${tileStyle}">
        아직 장 마감 채점이 완료된 기록이 없습니다.<br>평일 09:16·18:20 자동 기록 → 다음 거래일 15:35 자동 채점 후 갈래별 순위·승률·매매 타이밍이 자동으로 쌓입니다.
      </div>`;
    }
    html += `</div>`;
  }

  box.innerHTML = html;
  bindSwitch();
  box.querySelectorAll('[data-picks-filter]').forEach(el => {
    el.addEventListener('click', () => {
      state.picksFilter = el.dataset.picksFilter || 'ALL';
      renderPicksView();
      scrollViewToTop(true);
    });
  });
  const bSt = document.getElementById('btn-refresh-stats');
  if (bSt) bSt.onclick = () => fetchOracleStats(true);
  box.querySelectorAll('[data-stats-group]').forEach(el => {
    el.addEventListener('click', () => {
      state.statsGroup = el.dataset.statsGroup || 'picks';
      renderPicksView();
    });
  });
  box.querySelectorAll('[data-stats-sort]').forEach(el => {
    el.addEventListener('click', () => {
      state.statsSort = el.dataset.statsSort || 'winRate';
      renderPicksView();
    });
  });
  const bDet = document.getElementById('btn-toggle-stats-detail');
  if (bDet) bDet.onclick = () => {
    state.statsExpanded = !state.statsExpanded;
    renderPicksView();
  };
  box.querySelectorAll('[data-pick-open]').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.pickOpen;
      const name = btn.dataset.pickName || code;
      state.tab = 'STOCK';
      state.phaseOverride = null;
      state.lastTickPrice = null;
      state.stockDisplayNameHint = name;
      state.stockQuery = code;
      safeWrite('daybook_v8_stock', code);
      const inp = document.getElementById('stock-search-input');
      if (inp) inp.value = isUs ? code : name;
      scheduleLiveLoops();
      scrollViewToTop(false);
      fetchStockData(code, false);
    });
  });
}

function renderScanBox() {
  const btn = document.getElementById('btn-run-scan');
  const box = document.getElementById('scan-result-box');
  if (!btn || !box) return;
  const c = getColors();
  const d = state.dark;
  btn.style.backgroundColor = d ? 'rgba(99,102,241,0.18)' : '#EEF2FF';
  btn.style.color = d ? '#C7D2FE' : '#4338CA';
  btn.style.border = `1px solid ${d ? 'rgba(129,140,248,0.35)' : 'rgba(99,102,241,0.25)'}`;
  btn.textContent = state.scanLoading ? '⚡ 실시간 거래대금 상위 스캔 중...' : '⚡ 실시간 주도주 TOP 5 스캔 (거래대금 상위 + 관심종목)';

  if (!state.scanData && !state.scanError) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.style.backgroundColor = c.card;
  box.style.border = `1px solid ${c.border}`;
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;

  if (state.scanError) {
    box.innerHTML = `<div class="text-[11px] font-bold" style="color:${c.down};">${state.scanError}</div>`;
    return;
  }
  const sd = state.scanData;
  const stockPicks = Array.isArray(sd.topPicks) ? sd.topPicks : [];
  const etfPicks = Array.isArray(sd.etfTopPicks) ? sd.etfTopPicks : [];
  let html = `<div class="flex items-center justify-between gap-2">
    <div class="text-[11px] font-black">🔥 실시간 주도주 스캔 <span class="font-bold opacity-55">(${sd.modeLabel || '실시간'} · ${sd.scannedCount || 0}종목)</span></div>
    <button id="btn-scan-close" type="button" class="text-[10px] font-bold opacity-55">닫기</button>
  </div>`;

  const renderScanGroup = (title, items, isEtfGroup) => {
    let g = `<div class="mt-2 space-y-1.5">
      <div class="text-[10.5px] font-black opacity-75 px-0.5">${title} (${items.length})</div>`;
    if (!items.length) {
      g += `<div class="text-[10.5px] opacity-55 py-2 text-center rounded-2xl" style="${tileStyle}">조건에 맞는 ${isEtfGroup ? 'ETF·ETN' : '일반 종목'}이 아직 없습니다.</div>`;
    } else {
      items.forEach((pk, idx) => {
        const pCol = pk.pct >= 0 ? c.up : c.down;
        const sCol = pk.score >= 20 ? c.up : pk.score <= -20 ? c.down : c.muted;
        const badge = pk.isInverse
          ? `<span class="text-[9px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:${c.down}1A; color:${c.down};">인버스</span>`
          : pk.isLeverage
            ? `<span class="text-[9px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:${c.up}1A; color:${c.up};">레버리지</span>`
            : (isEtfGroup ? `<span class="text-[9px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:rgba(99,102,241,0.16); color:${state.dark ? '#A5B4FC' : '#4338CA'};">ETF·ETN</span>` : '');
        g += `<button type="button" data-scan-pick="${pk.name}" data-scan-code="${pk.code || ''}" class="w-full text-left p-2.5 rounded-2xl flex items-center justify-between gap-2 transition-colors" style="${tileStyle}">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[10px] font-black px-1.5 py-0.5 rounded-md" style="background-color:${sCol}1A; color:${sCol};">${idx + 1}위</span>
              <span class="text-xs font-extrabold truncate">${pk.isFav ? '★ ' : ''}${pk.name}</span>${badge}${pk.isPick ? `<span class="text-[9px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:rgba(99,102,241,0.16); color:${state.dark ? '#A5B4FC' : '#4338CA'};">18시추천</span>` : ''}
            </div>
            <div class="text-[10px] font-semibold opacity-65 truncate mt-0.5">${pk.reason}</div>
          </div>
          <div class="text-right shrink-0 tabular">
            <div class="text-xs font-black" style="color:${sCol}">${pk.score > 0 ? '+' : ''}${pk.score}점</div>
            <div class="text-[10px] font-bold" style="color:${pCol}">${fmtNum(pk.price, 0)}원 (${fmtSigned(pk.pct, '%')})</div>
          </div>
        </button>`;
      });
    }
    g += `</div>`;
    return g;
  };

  if (!stockPicks.length && !etfPicks.length) {
    html += `<div class="text-[11px] opacity-65 py-2 text-center">현재 조건에 맞는 종목을 찾지 못했습니다.</div>`;
  } else {
    html += renderScanGroup('📈 일반 종목 TOP 5', stockPicks, false);
    html += renderScanGroup('📦 ETF·ETN TOP 5', etfPicks, true);
  }
  box.innerHTML = html;
  const closeBtn = document.getElementById('btn-scan-close');
  if (closeBtn) closeBtn.onclick = () => { state.scanData = null; state.scanError = ''; renderScanBox(); };
  box.querySelectorAll('[data-scan-pick]').forEach(el => {
    el.addEventListener('click', () => {
      const nm = el.dataset.scanPick;
      const cd = el.dataset.scanCode || '';
      if (!nm && !cd) return;
      state.stockDisplayNameHint = nm || '';
      state.stockQuery = cd || nm;
      safeWrite('daybook_v8_stock', cd || nm);
      const inp = document.getElementById('stock-search-input');
      if (inp) inp.value = nm || cd;
      fetchStockData(cd || nm, false);
    });
  });
}


function renderFuturesBandCard() {
  const box = document.getElementById('futures-band-card');
  if (!box) return;
  const sp = state.stockPayload;
  if (state.tab !== 'STOCK' || !sp || !sp.isKr || !Array.isArray(sp.rows) || sp.rows.length < 12) {
    box.classList.add('hidden');
    return;
  }
  if (typeof computeFuturesDayBand !== 'function') {
    box.classList.add('hidden');
    return;
  }
  const c = getColors();
  const d = state.dark;
  const pr = state.stockPhaseResult;
  const isIntra = Boolean(pr && pr.phase === 'intraday');
  const lastRow = sp.rows[sp.rows.length - 1];
  const liveOpen = isIntra && lastRow && Number.isFinite(Number(lastRow[3])) ? Number(lastRow[3]) : NaN;
  const liveLow = isIntra && lastRow && Number.isFinite(Number(lastRow[5])) ? Number(lastRow[5]) : NaN;
  const snap = getCurrentAssetSnapshot();
  const kospiRows = (state.marketsData && Array.isArray(state.marketsData.KOSPI)) ? state.marketsData.KOSPI : [];
  const futLive = (state.marketsData && state.marketsData.FUTURES) || {};
  const liveK200Pct = Number.isFinite(Number(futLive.K200_pct))
    ? Number(futLive.K200_pct)
    : (state.liveIndices && state.liveIndices.KOSPI && Number.isFinite(Number(state.liveIndices.KOSPI.pct)) ? Number(state.liveIndices.KOSPI.pct) : NaN);

  const band = computeFuturesDayBand(sp.rows, kospiRows, {
    isIntraday: isIntra,
    livePrice: snap.price,
    liveOpen,
    liveLow,
    liveK200Pct,
    kospiCandles: state.liveCandles && state.liveCandles.KOSPI,
    expectedGapPct: (pr && Number.isFinite(pr.expectedShiftPct)) ? pr.expectedShiftPct : 0,
    isInverse: Boolean(sp.isInverse),
    isLeverage: Boolean(sp.isLeverage),
    roundFn: roundKrxJs
  });
  if (!band) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  box.style.backgroundColor = c.card;
  box.style.border = `1px solid ${c.border}`;
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;
  const accentCol = d ? '#A5B4FC' : '#4338CA';
  const accentBg = d ? 'rgba(99,102,241,0.18)' : '#EEF2FF';
  const gradeCol = band.linkGrade === '강함' ? c.up : (band.linkGrade === '보통' ? accentCol : c.muted);
  const stCol = band.statusTone === 'up' ? c.up : (band.statusTone === 'down' ? c.down : c.muted);

  // 수평 위치 바 (손절선 ~ 매도존 상단)
  const minP = band.stopPrice;
  const maxP = band.sellHigh;
  const span = Math.max(1, maxP - minP);
  const pctOf = (v) => Math.max(0, Math.min(100, ((v - minP) / span) * 100));
  const bL = pctOf(band.buyLow), bH = pctOf(band.buyHigh);
  const sL = pctOf(band.sellLow), sH = pctOf(band.sellHigh);
  const curPos = pctOf(band.curPrice);

  const buyZoneTitle = band.regime === 'halt'
    ? '⚠ 보류 (2차 지지)'
    : (band.regime === 'caution' ? '⚠ 보수 매수 존' : '★ 매수 존');
  const buyZoneCol = band.regime === 'halt' ? c.muted : (band.regime === 'caution' ? (d ? '#FBBF24' : '#B45309') : c.up);
  const regimePill = band.regimeLabel
    ? `<span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:${band.regime === 'halt' ? c.down + '1F' : 'rgba(245,158,11,0.18)'}; color:${band.regime === 'halt' ? c.down : (d ? '#FBBF24' : '#B45309')};">${band.regimeLabel}${Number.isFinite(band.k200Pct) ? ` (${band.k200Pct >= 0 ? '+' : ''}${band.k200Pct}%)` : ''}</span>`
    : '';

  box.innerHTML = `
    <div class="flex items-center justify-between gap-2 mb-2">
      <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
        <span class="text-xs font-black tracking-tight truncate">🎯 선물 연동 매수·매도 밴드</span>
        ${regimePill}
      </div>
      <span class="text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 tabular" style="background-color:${gradeCol}1A; color:${gradeCol};">선물연동 ${band.linkGrade} · β ${band.beta} · r ${band.corr}</span>
    </div>
    <div class="mb-2.5 px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[11px] font-black" style="background-color:${stCol}14; color:${stCol};">
      <span class="truncate">${band.statusText}</span>
      <span class="text-[10px] font-bold opacity-80 shrink-0 tabular">${band.refLabel} ${fmtNum(band.refOpen, 0)}원</span>
    </div>
    <div class="grid grid-cols-3 gap-1.5 text-center tabular mb-2.5">
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">${buyZoneTitle}</div>
        <div class="text-[11px] font-black mt-0.5 leading-tight" style="color:${buyZoneCol};">${fmtNum(band.buyLow, 0)}<br>~ ${fmtNum(band.buyHigh, 0)}원</div>
      </div>
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">★ 매도 존 (+${band.expGainLow}~${band.expGainHigh}%)</div>
        <div class="text-[11px] font-black mt-0.5 leading-tight" style="color:${accentCol};">${fmtNum(band.sellLow, 0)}<br>~ ${fmtNum(band.sellHigh, 0)}원</div>
      </div>
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">▼ 마디 이탈 손절</div>
        <div class="text-[11px] font-black mt-1" style="color:${c.down};">${fmtNum(band.stopPrice, 0)}원</div>
      </div>
    </div>
    <div class="px-1">
      <div class="relative h-2.5 rounded-full overflow-hidden" style="background-color:${d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'};">
        <div class="absolute top-0 bottom-0 rounded-full" style="left:${bL}%; width:${Math.max(3, bH - bL)}%; background-color:${c.up}55;"></div>
        <div class="absolute top-0 bottom-0 rounded-full" style="left:${sL}%; width:${Math.max(3, sH - sL)}%; background-color:${accentCol}66;"></div>
        <div class="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full border-2" style="left:calc(${curPos}% - 6px); background-color:${d ? '#F8FAFC' : '#111827'}; border-color:${stCol};"></div>
      </div>
      <div class="flex items-center justify-between text-[9.5px] font-bold opacity-60 mt-1 tabular">
        <span>▼ 손절 ${fmtNum(band.stopPrice, 0)}</span>
        <span>현재 ${fmtNum(band.curPrice, 0)}원</span>
        <span>▲ 상단 ${fmtNum(band.sellHigh, 0)}</span>
      </div>
    </div>
    <div class="mt-2 text-[10px] font-semibold opacity-60 leading-snug">
      ${band.linkGrade === '낮음' ? '※ 코스피 선물과 상관계수가 낮아 종목 자체 피봇·변동성 비중을 높여 산출했습니다.' : '※ 코스피200 선물 마디가 × 종목 베타(β)와 자체 피봇을 교차해 KRX 호가로 맞췄습니다.'}
    </div>
  `;
}

function renderScalpCard() {
  renderFuturesBandCard();
  const box = document.getElementById('scalp-card');
  if (!box) return;
  if (state.tab === 'PICKS' || state.tab === 'SWING' || state.tab === 'HOLDINGS') {
    box.style.display = 'none';
    return;
  }
  const c = getColors();
  box.style.backgroundColor = c.card;
  box.style.border = `1px solid ${c.border}`;
  const chk = evaluateScalpCheck(Date.now());
  if (!chk) {
    box.style.display = 'block';
    box.innerHTML = `<div class="flex items-center justify-between gap-2">
      <div class="text-xs font-extrabold">단타 진입 체크</div>
      <span class="text-[11px] font-bold opacity-60">${state.stockLoading ? '종목 데이터 불러오는 중...' : '예측 계산 대기'}</span>
    </div>`;
    return;
  }
  box.style.display = 'block';
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;
  const vCol = chk.verdictTone === 'up' ? c.up : chk.verdictTone === 'down' ? c.down : c.muted;

  const list = loadJournal();
  const closed = list.filter(x => Number.isFinite(x.retPct));
  const wins = closed.filter(x => x.retPct > 0).length;
  const winStr = closed.length ? `승률 ${Math.round((wins / closed.length) * 100)}%` : '기록 보기';

  box.innerHTML = `
    <div class="mb-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5"><span class="text-[10px] font-extrabold opacity-55">단타 한눈에 보기</span>${chk.isEtfProduct ? `<span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md" style="background-color:rgba(99,102,241,0.16); color:${state.dark ? '#A5B4FC' : '#4338CA'};">📦 ETF·ETN 전용</span>` : ''}</div>
        <span class="text-[10px] font-black px-2 py-0.5 rounded-full" style="background-color:${vCol}1A; color:${vCol};">${chk.passCount}/3 충족</span>
      </div>
      <div class="mt-1 flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color:${vCol};"></span>
        <div class="text-[15px] font-black tracking-tight leading-snug break-keep" style="color:${chk.verdictTone === 'flat' ? c.text : vCol};">${chk.verdict}</div>
      </div>
      <div class="mt-0.5 text-[11px] font-semibold opacity-65 pl-4 break-keep">${chk.verdictSub || chk.windowLabel}</div>
    </div>
    ${(() => {
      const rg = getActiveRegime();
      if (!rg) return '';
      const rgCol = (rg.tone === 'up' || rg.tone === 'up_soft') ? c.up : (rg.tone === 'down' || rg.tone === 'down_soft') ? c.down : c.muted;
      return `<div class="mb-2 px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[10px] font-bold" style="background-color:${rgCol}12; color:${rgCol};">
        <span class="font-black shrink-0">${rg.label}</span>
        <span class="truncate">${rg.guide} (20일 ${fmtSigned(rg.ret20, '%')})</span>
      </div>`;
    })()}
    ${chk.openPos ? (() => {
      const p = chk.openPos;
      const pCol = Number.isFinite(p.evalPct) ? (p.evalPct >= 0 ? c.up : c.down) : c.muted;
      return `<div class="mb-2 px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[10.5px] font-bold tabular" style="background-color:rgba(245,158,11,0.12); color:${state.dark ? '#FCD34D' : '#B45309'};">
        <span>보유 ${p.side === 'buy' ? '매수' : '매도'} ${p.totalQty}주 · 평단 ${p.pfx}${fmtNum(p.avgPrice, p.dec)}${p.ufx}</span>
        <span class="font-black" style="color:${pCol}">${Number.isFinite(p.evalPct) ? fmtSigned(p.evalPct, '%') : '-'}</span>
      </div>`;
    })() : ''}
    <div class="grid grid-cols-3 gap-1.5">
      ${chk.checks.map(it => {
        const isDownDir = chk.dir === 'down';
        const dotCol = it.pass ? (isDownDir ? c.down : c.up) : c.muted;
        const mark = it.pass ? (isDownDir ? '▼ ' : '▲ ') : '○ ';
        return `<div class="p-2 rounded-2xl text-center" style="${tileStyle}">
          <div class="text-[10px] font-bold opacity-65 truncate">${it.title}</div>
          <div class="text-[11px] font-black tabular mt-0.5 truncate" style="color:${dotCol}">${mark}${it.val}</div>
        </div>`;
      }).join('')}
    </div>
    <div class="mt-2.5 flex items-center justify-between gap-1.5 flex-wrap">
      <div class="flex items-center gap-1.5">
        <button id="btn-ai-brief" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition-colors" style="background-color:${state.dark ? '#312E81' : '#EEF2FF'}; color:${state.dark ? '#C7D2FE' : '#4338CA'};">${state.aiBriefLoading ? '✨ 분석 중...' : '✨ AI 브리핑'}</button>
        <button id="btn-scalp-buy" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition-colors" style="background-color:${c.up}1A; color:${c.up};">매수 기록</button>
        <button id="btn-scalp-sell" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition-colors" style="background-color:${c.down}1A; color:${c.down};">매도 기록</button>
      </div>
      <button id="btn-open-journal" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-colors" style="${tileStyle} color:${c.text};">기록 ${list.length}건 · ${winStr} ▸</button>
    </div>
    ${state.quickEntrySide ? (() => {
      const snapQ = getCurrentAssetSnapshot();
      const sCol = state.quickEntrySide === 'buy' ? c.up : c.down;
      return `<div class="mt-2.5 p-3 rounded-2xl space-y-2 text-[11px]" style="${tileStyle}">
        <div class="flex items-center justify-between">
          <span class="font-black" style="color:${sCol}">${snapQ.name} ${state.quickEntrySide === 'buy' ? '매수' : '매도'} 매매일지 기록</span>
          <button id="btn-qe-cancel" class="text-[10px] font-bold opacity-60">닫기</button>
        </div>
        <div class="grid grid-cols-3 gap-1.5">
          <input id="qe-price" type="number" step="any" value="${Number.isFinite(snapQ.price) ? snapQ.price : ''}" placeholder="체결가" class="px-2 py-1.5 rounded-xl font-bold outline-none tabular" style="background-color:${c.card}; color:${c.text}; border:1px solid ${c.border};" />
          <input id="qe-qty" type="number" min="1" step="1" value="1" placeholder="수량" class="px-2 py-1.5 rounded-xl font-bold outline-none tabular" style="background-color:${c.card}; color:${c.text}; border:1px solid ${c.border};" />
          <select id="qe-strat" class="px-2 py-1.5 rounded-xl font-bold outline-none" style="background-color:${c.card}; color:${c.text}; border:1px solid ${c.border};">
            <option value="${chk.strategyTag}">${chk.strategyTag}</option>
            <option value="장중 단타">장중 단타</option>
            <option value="NXT 20시 종베">NXT 20시 종베</option>
            <option value="정규장 종베">정규장 종베</option>
            <option value="눌림목 매수">눌림목 매수</option>
          </select>
        </div>
        <div class="flex items-center gap-1.5">
          <input id="qe-memo" type="text" placeholder="진입 근거·복기 메모 (선택)" class="flex-1 px-2.5 py-1.5 rounded-xl font-semibold outline-none" style="background-color:${c.card}; color:${c.text}; border:1px solid ${c.border};" />
          <button id="btn-qe-save" class="px-3 py-1.5 rounded-xl font-black shrink-0" style="background-color:${sCol}; color:#FFFFFF;">저장</button>
        </div>
      </div>`;
    })() : ''}
    ${(() => {
      if (state.tab !== 'STOCK' || !state.stockPayload || !state.stockPayload.kiwoomFlow) return '';
      const kf = state.stockPayload.kiwoomFlow;
      const p = kf.program;
      const s = kf.short;
      if (!p && !s) return '';
      const snapCur = getCurrentAssetSnapshot().price;
      const pVal = p && Number.isFinite(p.netAmtEok) ? p.netAmtEok : null;
      const pCol = pVal === null ? c.muted : (pVal >= 0 ? c.up : c.down);
      const pDiffTxt = (p && Number.isFinite(p.netDiffEok)) ? ` (직전 ${p.netDiffEok >= 0 ? '+' : ''}${p.netDiffEok}억)` : '';
      const sAvg = s && Number.isFinite(s.avgPrice) && s.avgPrice > 0 ? s.avgPrice : null;
      const aboveShort = sAvg && Number.isFinite(snapCur) && snapCur > sAvg;
      return `<div class="mt-2.5 p-2.5 rounded-2xl grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]" style="${tileStyle}">
        ${pVal !== null ? `<div class="flex items-center justify-between gap-2">
          <div>
            <div class="text-[10px] font-bold opacity-60">⚡ 키움 프로그램 순매수 ${p.tm ? `(${p.tm.slice(0,5)})` : ''}</div>
            <div class="text-xs font-black tabular mt-0.5" style="color:${pCol}">${pVal >= 0 ? '+' : ''}${pVal}억<span class="text-[10px] font-bold opacity-70">${pDiffTxt}</span></div>
          </div>
          <span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:${pCol}1A; color:${pCol};">${pVal >= 0 ? '프로그램 유입' : '프로그램 매도'}</span>
        </div>` : ''}
        ${s ? `<div class="flex items-center justify-between gap-2">
          <div>
            <div class="text-[10px] font-bold opacity-60">📉 공매도 비중 ${s.dt ? `(${s.dt.slice(5)})` : ''}</div>
            <div class="text-xs font-black tabular mt-0.5">${Number.isFinite(s.weightPct) ? s.weightPct.toFixed(2) + '%' : '-'}${sAvg ? ` · <span class="opacity-75">평균 ${fmtNum(sAvg, 0)}원</span>` : ''}</div>
          </div>
          ${sAvg ? `<span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0" style="background-color:${aboveShort ? c.up + '1A' : c.muted + '22'}; color:${aboveShort ? c.up : c.muted};">${aboveShort ? '평균가 돌파·숏커버' : '평균가 하회'}</span>` : ''}
        </div>` : ''}
      </div>`;
    })()}
    ${(() => {
      const snapKey = getCurrentAssetSnapshot().key;
      const cached = state.aiBriefCache[snapKey];
      if (state.aiBriefError) {
        return `<div class="mt-2.5 p-3 rounded-2xl text-[11px] font-semibold leading-relaxed" style="${tileStyle} color:${c.down};">${state.aiBriefError}</div>`;
      }
      if (cached && cached.brief) {
        return `<div class="mt-2.5 p-3 rounded-2xl text-[11.5px] leading-relaxed" style="background-color:${state.dark ? 'rgba(99,102,241,0.10)' : '#F8FAFC'}; border:1px solid ${c.border};">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="text-[10px] font-black" style="color:${state.dark ? '#A5B4FC' : '#4338CA'};">✨ Gemini 시황·진입 브리핑</span>
            <span class="text-[10px] font-bold opacity-55 tabular">${cached.updatedKst ? cached.updatedKst.slice(11, 16) : ''}</span>
          </div>
          <div class="opacity-90 break-keep">${formatBriefHtml(cached.brief)}</div>
        </div>`;
      }
      return '';
    })()}
  `;

  const bAi = document.getElementById('btn-ai-brief');
  if (bAi) bAi.onclick = () => requestAiBrief();
  const bBuy = document.getElementById('btn-scalp-buy');
  const bSell = document.getElementById('btn-scalp-sell');
  const bOpen = document.getElementById('btn-open-journal');
  if (bBuy) bBuy.onclick = () => { state.quickEntrySide = state.quickEntrySide === 'buy' ? null : 'buy'; renderScalpCard(); };
  if (bSell) bSell.onclick = () => { state.quickEntrySide = state.quickEntrySide === 'sell' ? null : 'sell'; renderScalpCard(); };
  const qSave = document.getElementById('btn-qe-save');
  if (qSave) qSave.onclick = () => {
    addJournalEntry(state.quickEntrySide || 'buy', {
      price: Number(String(document.getElementById('qe-price')?.value || '').replace(/,/g, '')),
      qty: Number(document.getElementById('qe-qty')?.value || 1),
      strategy: document.getElementById('qe-strat')?.value || '',
      memo: document.getElementById('qe-memo')?.value || ''
    });
  };
  const qCancel = document.getElementById('btn-qe-cancel');
  if (qCancel) qCancel.onclick = () => { state.quickEntrySide = null; renderScalpCard(); };
  if (bOpen) bOpen.onclick = () => {
    state.drawerOpen = true;
    state.drawerTab = 'journal';
    renderAll();
    const dp = document.getElementById('drawer-panel');
    if (dp) dp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
}

function renderDrawer() {
  const area = document.getElementById('drawer-content-area');
  const c = getColors();
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;

  if (state.drawerTab === 'metrics') {
    const fut = state.marketsData.FUTURES || {};
    const futItems = [
      { label: '코스피200 선물', val: fut.K200_pct, sub: fut.K200 ? fmtNum(fut.K200, 2) : '-' },
      ...(Number.isFinite(fut.KRX_NIGHT_pct) ? [{ label: '🌙 KRX 야간선물', val: fut.KRX_NIGHT_pct, sub: `${fmtNum(fut.KRX_NIGHT, 2)} (${fut.KRX_NIGHT_symbol || '선물'})` }] : []),
      { label: '야간 한국(EWY)', val: fut.EWY_pct, sub: fut.EWY ? '$' + fmtNum(fut.EWY, 2) : '대기' },
      { label: '나스닥100 선물', val: fut.NQ_pct, sub: fut.NQ ? fmtNum(fut.NQ, 1) : '-' },
      { label: 'S&P500 선물', val: fut.ES_pct, sub: fut.ES ? fmtNum(fut.ES, 1) : '-' },
      { label: fut.CL_weekend ? 'WTI 유가 (24H)' : 'WTI 유가', val: fut.CL_pct, sub: fut.CL ? '$' + fmtNum(fut.CL, 2) : '-' },
      { label: '비트코인 24H', val: fut.BTC_pct, sub: fut.BTC ? '$' + fmtNum(fut.BTC, 0) : '-' },
      { label: '미 국채 10년', val: fut.TNX_pct, sub: fut.TNX ? fmtNum(fut.TNX, 2) + '%' : '-' },
      { label: 'VIX 공포지수', val: fut.VIX_pct, sub: fut.VIX ? fmtNum(fut.VIX, 2) + 'pt' : '-' },
      { label: '엔/달러 (JPY)', val: fut.JPY_pct, sub: fut.JPY ? fmtNum(fut.JPY, 2) : '-' },
      { label: '위안/달러 (CNY)', val: fut.CNY_pct, sub: fut.CNY ? fmtNum(fut.CNY, 3) : '-' },
      { label: '국제 구리 (HG)', val: fut.HG_pct, sub: fut.HG ? '$' + fmtNum(fut.HG, 2) : '-' },
      { label: '국제 은 (SI)', val: fut.SI_pct, sub: fut.SI ? '$' + fmtNum(fut.SI, 2) : '-' }
    ];
    let html = `<div class="grid grid-cols-3 gap-2">`;
    for (const fi of futItems) {
      const col = !Number.isFinite(fi.val) ? c.muted : fi.val >= 0 ? c.up : c.down;
      html += `<div class="p-2.5 rounded-2xl text-center" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65 truncate">${fi.label}</div>
        <div class="font-black text-sm tabular mt-0.5" style="color:${col}">${fmtSigned(fi.val, '%')}</div>
        <div class="text-[10px] font-semibold opacity-55 tabular mt-0.5">${fi.sub}</div>
      </div>`;
    }
    html += `</div>`;

    if (state.tab === 'STOCK' && state.stockPayload) {
      const sp = state.stockPayload;
      if (sp.perp) {
        const pc = sp.perp.pct >= 0 ? c.up : c.down;
        html += `<div class="p-3 rounded-2xl flex items-center justify-between" style="${tileStyle}">
          <div>
            <div class="text-[10px] font-bold opacity-65">24시간 무기한 선물 (${sp.perp.symbol})</div>
            <div class="font-extrabold mt-0.5 tabular">$${fmtNum(sp.perp.price, 2)}</div>
          </div>
          <div class="font-black text-sm tabular" style="color:${pc}">${fmtSigned(sp.perp.pct, '%')}</div>
        </div>`;
      }
      if (state.stockAnalysis && state.stockAnalysis.contributions) {
        html += `<div class="p-3 rounded-2xl space-y-2" style="${tileStyle}">
          <div class="text-[11px] font-extrabold opacity-70">종목 예측 기여 요인</div>`;
        for (const ct of state.stockAnalysis.contributions.slice(0, 5)) {
          const col = ct.impactPct >= 0 ? c.up : c.down;
          html += `<div class="flex items-center justify-between tabular">
            <span class="font-semibold opacity-80">${ct.label}</span>
            <span class="font-extrabold" style="color:${col}">${fmtSigned(ct.impactPct, '%p')}</span>
          </div>`;
        }
        html += `</div>`;
      }
    } else if (state.currentForecast) {
      const f = state.currentForecast;
      const pr = state.currentPhaseResult;
      html += `<div class="p-3 rounded-2xl flex items-center justify-between tabular" style="${tileStyle}">
        <div>
          <div class="text-[10px] font-bold opacity-65">참고 상승 확률 · 변동성 국면</div>
          <div class="font-extrabold mt-0.5">${pr ? (pr.p * 100).toFixed(1) + '%' : '-'} · ${f.regime}</div>
        </div>
        <div class="text-right">
          <div class="text-[10px] font-bold opacity-65">예상 80% 등락폭</div>
          <div class="font-extrabold mt-0.5">${fmtSigned(f.low, '%')} ~ ${fmtSigned(f.high, '%')}</div>
        </div>
      </div>`;
      if (Array.isArray(f.contributions) && f.contributions.length) {
        html += `<div class="p-3 rounded-2xl space-y-1.5" style="${tileStyle}">
          <div class="text-[11px] font-extrabold opacity-70">주요 판단 근거 (상위 5개)</div>`;
        const sorted = f.contributions.slice().sort((a, b) => Math.abs(b.impactPct) - Math.abs(a.impactPct)).slice(0, 5);
        for (const ct of sorted) {
          const col = ct.impactPct >= 0 ? c.up : c.down;
          html += `<div class="flex items-center justify-between tabular">
            <span class="font-semibold opacity-80">${ct.label}</span>
            <span class="font-extrabold" style="color:${col}">${fmtSigned(ct.impactPct, '%p')}</span>
          </div>`;
        }
        html += `</div>`;
      }
    }
    area.innerHTML = html;
  } else if (state.drawerTab === 'news') {
    const items = (state.tab === 'STOCK' && state.stockPayload && Array.isArray(state.stockPayload.news) && state.stockPayload.news.length)
      ? state.stockPayload.news
      : ((state.marketsData.NEWS && Array.isArray(state.marketsData.NEWS.items)) ? state.marketsData.NEWS.items : []);
    const newsObj = state.marketsData.NEWS || {};
    const sent = Number.isFinite(newsObj.sentiment) ? newsObj.sentiment : 0;
    const isAiSent = newsObj.sentimentSource === 'ai';
    const sentReason = String(newsObj.sentimentReason || '').trim();
    const sCol = sent > 5 ? c.up : sent < -5 ? c.down : c.muted;
    let html = '';
    const badDiscDrawer = (state.tab === 'STOCK' && state.stockPayload && state.stockPayload.badDisclosure && state.stockPayload.badDisclosure.hasBad) ? state.stockPayload.badDisclosure : null;
    if (badDiscDrawer) {
      html += `<div class="p-3 rounded-2xl space-y-1 mb-2" style="background:${state.dark ? 'rgba(244,63,94,0.16)' : '#FFF1F2'}; border:1px solid ${c.down};">
        <div class="font-black text-xs" style="color:${c.down};">🚨 공식 악재 공시 경계 (${badDiscDrawer.datetime || '최근'})</div>
        <div class="text-[11px] font-bold leading-snug break-keep">${badDiscDrawer.title || ''}</div>
      </div>`;
    }
    const stAi = (state.tab === 'STOCK' && state.stockPayload && state.stockPayload.stockNewsAi) ? state.stockPayload.stockNewsAi : null;
    if (stAi && Number.isFinite(stAi.score)) {
      const isHi = stAi.riskLevel === 'high' || stAi.score <= -55;
      const isMed = !isHi && (stAi.riskLevel === 'medium' || stAi.score <= -30);
      const stCol = isHi || isMed ? c.down : (stAi.score >= 40 ? c.up : c.muted);
      const stTag = isHi ? '⚠ 악재 경계' : (isMed ? '⚠ 뉴스 주의' : (stAi.score >= 40 ? '✨ 호재 우위' : '● 특이 악재 없음'));
      const stReason = String(stAi.reason || '').trim();
      html += `<div class="p-3 rounded-2xl space-y-1 mb-2" style="${tileStyle}${isHi ? ` border:1px solid ${c.down};` : ''}">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold opacity-85 flex items-center gap-1.5">종목 뉴스 리스크 <span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md" style="background:${state.dark ? 'rgba(99,102,241,0.22)' : '#EEF2FF'}; color:${state.dark ? '#A5B4FC' : '#4338CA'};">✨ AI</span></span>
          <span class="font-black tabular" style="color:${stCol}">${stTag} (${stAi.score > 0 ? '+' : ''}${stAi.score}점)</span>
        </div>
        ${stReason ? `<div class="text-[10.5px] font-semibold opacity-75 leading-snug break-keep">${stReason}</div>` : ''}
      </div>`;
    }
    html += `<div class="p-3 rounded-2xl space-y-1" style="${tileStyle}">
      <div class="flex items-center justify-between gap-2">
        <span class="font-bold opacity-75 flex items-center gap-1.5">실시간 증시 뉴스 투심${isAiSent ? `<span class="text-[9.5px] font-black px-1.5 py-0.5 rounded-md" style="background:${state.dark ? 'rgba(99,102,241,0.22)' : '#EEF2FF'}; color:${state.dark ? '#A5B4FC' : '#4338CA'};">✨ AI</span>` : ''}</span>
        <span class="font-black tabular" style="color:${sCol}">${sent > 0 ? '+' : ''}${sent}점</span>
      </div>
      ${sentReason ? `<div class="text-[10.5px] font-semibold opacity-70 leading-snug break-keep">${sentReason}</div>` : ''}
    </div>`;
    if (!items.length) {
      html += `<div class="p-4 rounded-2xl text-center opacity-65" style="${tileStyle}">상단 ↻ 새로고침을 누르면 국내 증시 최신 속보를 불러옵니다.</div>`;
    } else {
      html += `<div class="rounded-2xl divide-y overflow-hidden" style="${tileStyle}; border-color:${c.border};">`;
      for (const it of items.slice(0, 8)) {
        html += `<a href="${it.url || '#'}" target="_blank" rel="noopener noreferrer" class="block p-3 hover:opacity-80 transition-opacity" style="border-color:${c.border};">
          <div class="font-bold leading-snug">${it.title}</div>
          <div class="text-[10px] font-semibold opacity-55 mt-1">${it.source || ''}</div>
        </a>`;
      }
      html += `</div>`;
    }
    area.innerHTML = html;
  } else if (state.drawerTab === 'journal') {
    const list = loadJournal();
    const closed = list.filter(x => Number.isFinite(x.retPct));
    const wins = closed.filter(x => x.retPct > 0).length;
    const avgRet = closed.length ? (closed.reduce((s, x) => s + x.retPct, 0) / closed.length) : NaN;
    const avgCol = Number.isFinite(avgRet) ? (avgRet >= 0 ? c.up : c.down) : c.muted;
    const snap = getCurrentAssetSnapshot();

    const totalPnl = closed.reduce((s, x) => s + (Number.isFinite(x.netPnl) ? x.netPnl : 0), 0);
    const pnlCol = totalPnl > 0 ? c.up : totalPnl < 0 ? c.down : c.muted;
    const hiSig = closed.filter(x => Math.abs(x.score || 0) >= 40);
    const hiWins = hiSig.filter(x => x.retPct > 0).length;
    let html = `<div class="grid grid-cols-3 gap-2 text-center">
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">전체 승률</div>
        <div class="text-sm font-black tabular mt-0.5">${closed.length ? Math.round((wins / closed.length) * 100) + '%' : '-'}</div>
        <div class="text-[9px] font-bold opacity-55">±40점+: ${hiSig.length ? Math.round((hiWins / hiSig.length) * 100) + '%' : '-'}</div>
      </div>
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">평균 수익률 (세후)</div>
        <div class="text-sm font-black tabular mt-0.5" style="color:${avgCol}">${Number.isFinite(avgRet) ? fmtSigned(avgRet, '%') : '-'}</div>
      </div>
      <div class="p-2.5 rounded-2xl" style="${tileStyle}">
        <div class="text-[10px] font-bold opacity-65">누적 순손익</div>
        <div class="text-sm font-black tabular mt-0.5" style="color:${pnlCol}">${closed.length ? (totalPnl >= 0 ? '+' : '') + fmtNum(totalPnl, 0) : '-'}</div>
        <div class="text-[9px] font-bold opacity-55">${closed.length}/${list.length}건</div>
      </div>
    </div>`;

    if (!list.length) {
      html += `<div class="p-4 rounded-2xl text-center opacity-65" style="${tileStyle}">위 <b>단타 진입 체크</b>에서 매수·매도 기록을 누르면 이곳에 승률과 수익률이 쌓입니다.</div>`;
    } else {
      html += `<div class="space-y-2">`;
      for (const it of list.slice(0, 25)) {
        const isClosed = Number.isFinite(it.retPct);
        const sideCol = it.side === 'buy' ? c.up : c.down;
        const retCol = isClosed ? (it.retPct >= 0 ? c.up : c.down) : c.muted;
        const sameAsset = snap.key === it.key && Number.isFinite(snap.price) && snap.price > 0;
        const livePct = (!isClosed && sameAsset)
          ? Number((((snap.price / it.entryPrice) - 1) * 100 * (it.side === 'buy' ? 1 : -1)).toFixed(2))
          : NaN;
        html += `<div class="p-3 rounded-2xl" style="${tileStyle}">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex items-center gap-1.5">
              <span class="px-1.5 py-0.5 rounded-md text-[10px] font-black" style="background-color:${sideCol}1A; color:${sideCol};">${it.side === 'buy' ? '매수' : '매도'}</span>
              <span class="font-extrabold truncate">${it.name}</span>
              <span class="text-[10px] font-bold opacity-55">${it.strategy || '단타'} · ${it.score > 0 ? '+' : ''}${it.score}점</span>
            </div>
            <button data-jdel="${it.id}" class="text-[10px] font-bold opacity-50 px-1.5">삭제</button>
          </div>
          ${it.memo ? `<div class="mt-1 text-[10.5px] opacity-75">📝 ${it.memo}</div>` : ''}
          <div class="mt-1.5 flex items-center justify-between gap-2 text-[11px] tabular">
            <span class="opacity-75">${it.entryTime} · ${it.qty || 1}주 · ${it.pfx}${fmtNum(it.entryPrice, it.dec)}${it.ufx}${isClosed ? ` → ${it.pfx}${fmtNum(it.exitPrice, it.dec)}${it.ufx}` : ''}</span>
            ${isClosed
              ? `<span class="font-black" style="color:${retCol}">${fmtSigned(it.retPct, '%')}</span>`
              : `<div class="flex items-center gap-1.5">
                  ${Number.isFinite(livePct) ? `<span class="font-extrabold" style="color:${livePct >= 0 ? c.up : c.down}">평가 ${fmtSigned(livePct, '%')}</span>` : ''}
                  <button data-jclose="${it.id}" class="px-2 py-0.5 rounded-lg text-[10px] font-extrabold" style="background-color:${c.text}; color:${c.card};">${sameAsset ? '현재가 청산' : '청산 입력'}</button>
                </div>`
            }
          </div>
        </div>`;
      }
      html += `</div>`;
      html += `<div class="grid grid-cols-3 gap-1.5">
        <button id="btn-journal-export" class="py-2 rounded-xl text-[11px] font-bold" style="${tileStyle}">JSON 백업</button>
        <button id="btn-journal-import" class="py-2 rounded-xl text-[11px] font-bold" style="${tileStyle}">JSON 복원</button>
        <button id="btn-journal-clear" class="py-2 rounded-xl text-[11px] font-bold opacity-65" style="${tileStyle}">전체 초기화</button>
      </div>`;
    }
    area.innerHTML = html;
    area.querySelectorAll('[data-jclose]').forEach(btn => {
      btn.addEventListener('click', () => closeJournalEntry(btn.dataset.jclose));
    });
    area.querySelectorAll('[data-jdel]').forEach(btn => {
      btn.addEventListener('click', () => deleteJournalEntry(btn.dataset.jdel));
    });
    const clr = document.getElementById('btn-journal-clear');
    if (clr) clr.addEventListener('click', () => {
      saveJournal([]);
      showToast('매매 기록을 초기화했어요');
      renderScalpCard();
      renderDrawer();
    });
    const expBtn = document.getElementById('btn-journal-export');
    if (expBtn) expBtn.addEventListener('click', () => {
      const txt = JSON.stringify(loadJournal());
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard.writeText(txt).then(() => showToast('매매일지 JSON을 클립보드에 복사했어요')).catch(() => prompt('아래 JSON을 복사해 보관하세요', txt));
      } else if (typeof prompt === 'function') {
        prompt('아래 JSON을 복사해 보관하세요', txt);
      }
    });
    const impBtn = document.getElementById('btn-journal-import');
    if (impBtn) impBtn.addEventListener('click', () => {
      const raw = typeof prompt === 'function' ? prompt('백업해 둔 매매일지 JSON을 붙여넣으세요') : null;
      if (!raw) return;
      try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) throw new Error();
        saveJournal(arr);
        showToast(`${arr.length}건의 매매일지를 복원했어요`);
        renderScalpCard();
        renderDrawer();
      } catch (_) {
        showToast('올바른 JSON 형식이 아닙니다');
      }
    });
  } else if (state.drawerTab === 'sim') {
    if (state.tab === 'STOCK' || !state.currentForecast || !state.currentForecast.modelRef) {
      area.innerHTML = `<div class="p-4 rounded-2xl text-center opacity-70" style="${tileStyle}">코스피 · 코스닥 · 나스닥 탭에서 가정 시뮬레이터를 사용할 수 있습니다.</div>`;
      return;
    }
    const f = state.currentForecast;
    const meta = f.meta || [];
    const simPred = predictWithModel(f.modelRef, state.simValues, f.vol, state.tab, meta, 1);
    const sCol = simPred.p >= 0.6 ? c.up : simPred.p <= 0.4 ? c.down : c.flat;
    const sWord = simPred.p >= 0.6 ? '상승 우위' : simPred.p <= 0.4 ? '하락 경계' : '관망 구간';
    let html = `<div class="p-3.5 rounded-2xl flex items-center justify-between" style="${tileStyle}">
      <div>
        <div class="text-[10px] font-bold opacity-65">가정 시뮬레이션 결과</div>
        <div id="sim-result-word" class="text-base font-black mt-0.5" style="color:${sCol}">${sWord} (${(simPred.p * 100).toFixed(1)}%)</div>
      </div>
      <button id="btn-sim-reset" class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold" style="background-color:${c.border};">초기화</button>
    </div><div class="p-3 rounded-2xl space-y-3" style="${tileStyle}">`;
    meta.slice(0, 6).forEach((m, idx) => {
      const val = Number.isFinite(state.simValues[idx]) ? state.simValues[idx] : 0;
      html += `<div>
        <div class="flex items-center justify-between mb-1">
          <span class="font-bold opacity-80">${m.label}</span>
          <span id="sim-lbl-${idx}" class="font-extrabold tabular">${val.toFixed(2)}${m.unit}</span>
        </div>
        <input data-sidx="${idx}" type="range" min="${m.min}" max="${m.max}" step="${m.step}" value="${val.toFixed(2)}" class="sim-slider w-full accent-rose-500 cursor-pointer" />
      </div>`;
    });
    html += `</div>`;
    area.innerHTML = html;

    area.querySelectorAll('.sim-slider').forEach(inp => {
      inp.addEventListener('input', e => {
        const idx = Number(e.target.dataset.sidx);
        state.simValues[idx] = Number(e.target.value);
        const m = meta[idx];
        const lbl = document.getElementById('sim-lbl-' + idx);
        if (lbl) lbl.textContent = state.simValues[idx].toFixed(2) + m.unit;
        const nextP = predictWithModel(f.modelRef, state.simValues, f.vol, state.tab, meta, 1);
        const outEl = document.getElementById('sim-result-word');
        if (outEl) {
          const nc = nextP.p >= 0.6 ? c.up : nextP.p <= 0.4 ? c.down : c.flat;
          const nw = nextP.p >= 0.6 ? '상승 우위' : nextP.p <= 0.4 ? '하락 경계' : '관망 구간';
          outEl.style.color = nc;
          outEl.textContent = `${nw} (${(nextP.p * 100).toFixed(1)}%)`;
        }
      });
    });
    const resetBtn = document.getElementById('btn-sim-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.simValues = f.rawFeats.slice();
        renderDrawer();
      });
    }
  } else {
    // verify & settings
    let verifyHtml = '';
    if (state.tab === 'STOCK' && state.stockAnalysis && state.stockAnalysis.backtest) {
      const bt = state.stockAnalysis.backtest;
      const bmTxt = Number.isFinite(bt.brierModel) ? bt.brierModel.toFixed(4) : '-';
      const bbTxt = Number.isFinite(bt.brierBase) ? bt.brierBase.toFixed(4) : '-';
      const hiTxt = Number.isFinite(bt.hiAcc) ? `${(bt.hiAcc * 100).toFixed(1)}% (${bt.hiN || 0}회)` : '-';
      verifyHtml = `<div class="p-3 rounded-2xl space-y-1.5 tabular" style="${tileStyle}">
        <div class="text-[11px] font-extrabold opacity-70">개별 종목 워크포워드 검증 (${bt.n || 0}거래일)</div>
        <div class="flex justify-between"><span>모델 Brier (낮을수록 우수)</span><span class="font-extrabold">${bmTxt} (기준 ${bbTxt})</span></div>
        <div class="flex justify-between"><span>고확신 구간 적중률</span><span class="font-extrabold">${hiTxt}</span></div>
      </div>`;
    } else if (state.tab !== 'STOCK') {
      const key = state.tab;
      if (!state.historyCache[key]) {
        const rows = state.marketsData[key] || [];
        const hist = buildHistories(rows, key, state.marketsData, 1);
        state.historyCache[key] = summarizeBacktest(hist.enhanced, key, rows);
      }
      const st = state.historyCache[key];
      const sbTxt = (st && Number.isFinite(st.brier)) ? st.brier.toFixed(4) : '-';
      const sbbTxt = (st && Number.isFinite(st.baseBrier)) ? st.baseBrier.toFixed(4) : '-';
      const shiTxt = (st && Number.isFinite(st.hiAcc)) ? `${(st.hiAcc * 100).toFixed(1)}% (${st.hiCount || 0}회)` : `- (${st ? (st.hiCount || 0) : 0}회)`;
      verifyHtml = `<div class="p-3 rounded-2xl space-y-1.5 tabular" style="${tileStyle}">
        <div class="text-[11px] font-extrabold opacity-70">${MARKET_LABELS[key]} 과거 워크포워드 검증 (${st ? st.n : 0}일)</div>
        <div class="flex justify-between"><span>모델 Brier 점수</span><span class="font-extrabold">${sbTxt} (기준 ${sbbTxt})</span></div>
        <div class="flex justify-between"><span>고확신 구간 적중률</span><span class="font-extrabold">${shiTxt}</span></div>
      </div>`;
    }

    area.innerHTML = `${verifyHtml}
      <div class="p-3 rounded-2xl space-y-2" style="${tileStyle}">
        <div class="text-[11px] font-extrabold opacity-70">실시간 중계 서버 (Cloudflare Workers)</div>
        <div class="flex gap-1.5">
          <input id="worker-url-input" type="url" value="${state.workerUrl}" placeholder="https://index-daybook-live.xxx.workers.dev" class="flex-1 px-3 py-2 rounded-xl text-[11px] font-bold outline-none" style="background-color:${c.card}; border:1px solid ${c.border}; color:${c.text};" />
          <button id="btn-save-worker" class="px-3 py-2 rounded-xl text-[11px] font-extrabold text-white shrink-0" style="background-color:${c.up};">저장</button>
        </div>
      </div>`;

    const saveBtn = document.getElementById('btn-save-worker');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const val = (document.getElementById('worker-url-input').value || '').trim().replace(/\/+$/, '');
        state.workerUrl = val;
        safeWrite('daybook_worker_url', val);
        showToast('서버 주소를 저장했습니다.');
        fetchLiveMarketData(false);
      });
    }
  }
}

function renderAll() {
  const c = getColors();
  const d = state.dark;

  // Theme shell
  document.body.style.backgroundColor = c.bg;
  document.body.style.color = c.text;
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) metaTheme.setAttribute('content', d ? '#11141B' : '#FFFFFF');

  const topBar = document.getElementById('top-bar');
  topBar.style.backgroundColor = d ? 'rgba(17,20,27,0.92)' : 'rgba(255,255,255,0.92)';
  topBar.style.borderColor = c.border;

  const themeBtn = document.getElementById('btn-theme-toggle');
  themeBtn.textContent = d ? '라이트' : '다크';
  themeBtn.style.backgroundColor = c.tile;
  themeBtn.style.color = c.text;
  themeBtn.style.border = `1px solid ${c.border}`;

  const autoBtn = document.getElementById('btn-auto-live');
  if (autoBtn) {
    autoBtn.textContent = state.autoLive ? '● LIVE' : '○ 정지';
    autoBtn.style.backgroundColor = state.autoLive ? (d ? '#281820' : '#FFF1F2') : c.tile;
    autoBtn.style.color = state.autoLive ? c.up : c.muted;
    autoBtn.style.border = `1px solid ${state.autoLive ? c.up + '55' : c.border}`;
  }
  const refBtn = document.getElementById('btn-live-refresh');
  refBtn.style.backgroundColor = c.tile;
  refBtn.style.color = c.text;
  refBtn.style.border = `1px solid ${c.border}`;

  const alertBtn = document.getElementById('btn-alerts-open');
  if (alertBtn) {
    alertBtn.style.backgroundColor = c.tile;
    alertBtn.style.color = c.text;
    alertBtn.style.border = `1px solid ${c.border}`;
  }
  renderAlertsBadge();
  if (state.alertsOpen) renderAlertsModal();

  // Top 3 Modes (DAY | SWING | HOLDINGS)
  const activeMode = state.tab === 'SWING' ? 'SWING' : (state.tab === 'HOLDINGS' ? 'HOLDINGS' : 'DAY');
  if (activeMode === 'DAY') state.lastDayTab = state.tab;
  document.querySelectorAll('.top-mode-btn').forEach(btn => {
    const on = btn.dataset.mode === activeMode;
    btn.style.backgroundColor = on ? (d ? '#F8FAFC' : '#111827') : c.tile;
    btn.style.color = on ? (d ? '#111827' : '#FFFFFF') : c.muted;
  });
  const daySub = document.getElementById('day-subtabs');
  if (daySub) daySub.classList.toggle('hidden', activeMode !== 'DAY');

  // Day Sub-Tabs
  document.querySelectorAll('.main-tab').forEach(btn => {
    const on = btn.dataset.tab === state.tab;
    btn.style.backgroundColor = on ? (d ? '#334155' : '#1F2937') : c.tile;
    btn.style.color = on ? '#FFFFFF' : c.muted;
  });

  // Tab-specific section visibility (PICKS / SWING / HOLDINGS vs Index/Stock)
  const isPicks = state.tab === 'PICKS';
  const isSwing = state.tab === 'SWING';
  const isHoldings = state.tab === 'HOLDINGS';
  const isSpecialTab = isPicks || isSwing || isHoldings;
  const stockBar = document.getElementById('stock-bar');
  const isStock = state.tab === 'STOCK';
  stockBar.classList.toggle('hidden', !isStock);
  ['hero-card', 'scalp-card', 'chart-card', 'context-panel', 'drawer-section'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.toggle('hidden', isSpecialTab);
      if (id === 'scalp-card') el.style.display = isSpecialTab ? 'none' : '';
    }
  });
  const fBand = document.getElementById('futures-band-card');
  if (fBand && !isStock) fBand.classList.add('hidden');
  renderPicksView();
  renderSwingView();
  renderHoldingsView();
  if (isSpecialTab) return;
  if (isStock) {
    const inp = document.getElementById('stock-search-input');
    const sBtn = document.getElementById('stock-search-btn');
    inp.style.backgroundColor = c.card;
    inp.style.border = `1px solid ${c.border}`;
    inp.style.color = c.text;
    sBtn.style.backgroundColor = d ? '#F8FAFC' : '#111827';
    sBtn.style.color = d ? '#111827' : '#FFFFFF';
    const favs = loadFavStocks();
    const curLabel = (state.stockPayload && state.stockPayload.name && !state.stockLoading) ? state.stockPayload.name : state.stockQuery;
    const isFavNow = Boolean(curLabel && (favs.includes(curLabel) || favs.includes(state.stockQuery)));
    const btnSP = document.getElementById('btn-slist-preset');
  const btnSR = document.getElementById('btn-slist-recent');
  const btnRC = document.getElementById('btn-recent-clear');
  if (btnSP) btnSP.addEventListener('click', () => { state.stockListTab = 'preset'; renderAll(); });
  if (btnSR) btnSR.addEventListener('click', () => { state.stockListTab = 'recent'; state.favReorderMode = false; renderAll(); });
  if (btnRC) btnRC.addEventListener('click', () => { saveRecentStocks([]); showToast('최근 조회 목록을 비웠어요'); renderAll(); });
  const scanBtn = document.getElementById('btn-run-scan');
  if (scanBtn) scanBtn.addEventListener('click', () => runMarketScan());
  const favBtn = document.getElementById('btn-fav-stock');
    if (favBtn) {
      favBtn.textContent = isFavNow ? '★' : '☆';
      favBtn.style.backgroundColor = isFavNow ? 'rgba(245,158,11,0.18)' : c.card;
      favBtn.style.color = isFavNow ? '#F59E0B' : c.muted;
      favBtn.style.border = `1px solid ${isFavNow ? 'rgba(245,158,11,0.45)' : c.border}`;
    }
    const mergedPresets = [...favs, ...STOCK_PRESETS.filter(n => !favs.includes(n))];
    const presetsEl = document.getElementById('stock-presets');
    const inReorder = Boolean(state.favReorderMode && favs.length >= 2);
    presetsEl.className = inReorder
      ? 'flex flex-wrap items-center gap-1.5 pb-0.5'
      : 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5';
    const reorderToggleHtml = favs.length >= 2
      ? `<button id="btn-fav-reorder" type="button" class="px-2.5 py-1.5 rounded-full text-[10.5px] font-black shrink-0 transition-colors" style="background-color:${inReorder ? '#F59E0B' : c.tile}; color:${inReorder ? '#FFFFFF' : c.text}; border:1px solid ${inReorder ? '#F59E0B' : c.border};">${inReorder ? '✓ 완료' : '↕ 순서'}</button>`
      : '';
    const chipsHtml = (inReorder ? favs : mergedPresets).map((name, idx) => {
      const isFav = favs.includes(name);
      const on = !inReorder && (state.stockQuery === name || curLabel === name);
      const bg = on ? (d ? '#F8FAFC' : '#111827') : (isFav ? (d ? 'rgba(245,158,11,0.14)' : '#FFFBEB') : c.card);
      const col = on ? (d ? '#111827' : '#FFFFFF') : (isFav ? (d ? '#FCD34D' : '#B45309') : c.muted);
      const bd = isFav && !on ? 'rgba(245,158,11,0.42)' : c.border;
      if (inReorder) {
        return `<div data-fav-drag="${name}" class="fav-drag-chip inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-extrabold shrink-0 select-none" style="background-color:${bg}; color:${col}; border:1.5px dashed ${bd}; touch-action:none; cursor:grab;">
          <span data-fav-mv="${name}" data-dir="-1" class="px-1 opacity-75" style="${idx === 0 ? 'opacity:0.25;' : ''}">◀</span>
          <span>⋮⋮ ★ ${name}</span>
          <span data-fav-mv="${name}" data-dir="1" class="px-1 opacity-75" style="${idx === favs.length - 1 ? 'opacity:0.25;' : ''}">▶</span>
        </div>`;
      }
      const rmBtn = isFav ? `<span data-fav-rm="${name}" class="ml-1 opacity-65 hover:opacity-100" style="padding:0 2px;">×</span>` : '';
      return `<button data-preset="${name}" class="preset-btn inline-flex items-center px-3 py-1.5 rounded-full text-[11px] font-extrabold shrink-0 transition-colors" style="background-color:${bg}; color:${col}; border:1px solid ${bd};">${isFav ? '★ ' : ''}${name}${rmBtn}</button>`;
    }).join('');
    const recents = loadRecentStocks();
    const listTabsWrap = document.getElementById('stock-list-tabs');
    const btnTabPreset = document.getElementById('btn-slist-preset');
    const btnTabRecent = document.getElementById('btn-slist-recent');
    const btnRecClear = document.getElementById('btn-recent-clear');
    if (listTabsWrap) listTabsWrap.style.backgroundColor = c.tile;
    if (btnTabPreset) {
      const onP = state.stockListTab !== 'recent';
      btnTabPreset.style.backgroundColor = onP ? (d ? '#2E3546' : '#FFFFFF') : 'transparent';
      btnTabPreset.style.color = onP ? c.text : c.muted;
    }
    if (btnTabRecent) {
      const onR = state.stockListTab === 'recent';
      btnTabRecent.textContent = recents.length ? `최근 조회 (${recents.length})` : '최근 조회';
      btnTabRecent.style.backgroundColor = onR ? (d ? '#2E3546' : '#FFFFFF') : 'transparent';
      btnTabRecent.style.color = onR ? c.text : c.muted;
    }
    if (btnRecClear) {
      btnRecClear.classList.toggle('hidden', state.stockListTab !== 'recent' || !recents.length);
      btnRecClear.style.color = c.muted;
    }

    if (state.stockListTab === 'recent') {
      presetsEl.className = 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5';
      if (!recents.length) {
        presetsEl.innerHTML = `<span class="text-[11px] font-semibold opacity-55 py-1">아직 최근 조회한 종목이 없습니다.</span>`;
      } else {
        presetsEl.innerHTML = recents.map(it => {
          const on = curLabel === it.name || state.stockQuery === it.query || state.stockQuery === it.name;
          const bg = on ? (d ? '#F8FAFC' : '#111827') : c.card;
          const col = on ? (d ? '#111827' : '#FFFFFF') : c.text;
          return `<button data-recent-q="${it.query}" data-recent-name="${it.name}" class="recent-btn inline-flex items-center px-3 py-1.5 rounded-full text-[11px] font-extrabold shrink-0 transition-colors" style="background-color:${bg}; color:${col}; border:1px solid ${c.border};">${it.name}<span data-recent-rm="${it.name}" class="ml-1 opacity-55" style="padding:0 2px;">×</span></button>`;
        }).join('');
      }
    } else {
      presetsEl.innerHTML = reorderToggleHtml + chipsHtml;
    }
    renderScanBox();

  }

  // Resolve hero data (Index vs Stock)
  let nameStr = '';
  let extraTag = '';
  let priceStr = '-';
  let retVal = NaN;
  let todayOpen = NaN;
  let curPrice = NaN;
  let unit = '';
  let pr = null;

  if (!isStock) {
    const key = state.tab;
    const rows = state.marketsData[key] || [];
    const curRow = rows.length ? rows[rows.length - 1] : null;
    const liveIdx = state.liveIndices[key] || {};
    nameStr = MARKET_LABELS[key] || key;
    curPrice = Number.isFinite(liveIdx.close) ? liveIdx.close : (curRow ? curRow[1] : NaN);
    retVal = Number.isFinite(liveIdx.pct) ? liveIdx.pct : (curRow ? curRow[2] : NaN);
    todayOpen = Number.isFinite(liveIdx.open)
      ? liveIdx.open
      : (state.liveCandles[key] && state.liveCandles[key].length ? state.liveCandles[key][state.liveCandles[key].length - 1][1] : NaN);
    priceStr = fmtNum(curPrice, 2);
    pr = state.currentPhaseResult;
    extraTag = curRow ? curRow[0] : '';
  } else {
    const sp = state.stockPayload;
    nameStr = state.stockLoading ? state.stockQuery : (sp ? sp.name : state.stockQuery);
    if (state.stockLoading) {
      extraTag = '조회 중...';
    } else if (state.stockError) {
      extraTag = state.stockError;
    } else if (sp && sp.rows && sp.rows.length) {
      const last = sp.rows[sp.rows.length - 1];
      const isKrw = sp.currency === 'KRW';
      unit = isKrw ? '원' : '';
      curPrice = last[1];
      retVal = last[2];
      todayOpen = Number.isFinite(last[3]) ? last[3] : NaN;
      priceStr = (isKrw ? '' : '$') + fmtNum(curPrice, isKrw ? 0 : 2) + unit;
      extraTag = (sp.sessionTag ? sp.sessionTag + ' · ' : '') + (sp.sectorLabel || sp.symbol);
      pr = state.stockPhaseResult;
    }
  }

  const dir = pr ? pr.dir : 'flat';
  const phase = pr ? pr.phase : 'preopen';
  const sigColor = dir === 'up' ? c.up : dir === 'down' ? c.down : c.flat;

  // Soft Pastel Tint Hero Card
  const heroCard = document.getElementById('hero-card');
  const tintBg = dir === 'up'
    ? (d ? '#281820' : '#FFF1F2')
    : dir === 'down'
      ? (d ? '#152033' : '#EFF6FF')
      : (d ? '#1C222D' : '#F1F5F9');
  heroCard.style.backgroundColor = tintBg;
  heroCard.style.border = d ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(15,23,42,0.05)';

  // Brand icon tinted by signal
  const brandIcon = document.getElementById('brand-icon');
  brandIcon.style.backgroundColor = sigColor;
  brandIcon.innerHTML = getBrandSvg();

  document.getElementById('header-stamp').textContent = state.liveUpdatedKst
    ? state.liveUpdatedKst.slice(5, 16) + ' KST'
    : '수록 종가 기준';

  // Phase pill + switch button
  const phasePill = document.getElementById('phase-pill');
  const phaseSwitch = document.getElementById('btn-phase-switch');
  const kstNowH = new Date(Date.now() + 9 * 3600 * 1000);
  const kstMinsNow = kstNowH.getUTCHours() * 60 + kstNowH.getUTCMinutes();
  const isNxtAfter = (!isStock ? (state.tab !== 'NASDAQ') : (state.stockPayload && state.stockPayload.isKr))
    && kstNowH.getUTCDay() >= 1 && kstNowH.getUTCDay() <= 5 && kstMinsNow >= 930 && kstMinsNow < 1200;
  if (phase === 'preopen') {
    phasePill.textContent = isNxtAfter ? '● NXT 애프터 · 내일 시초가/홀드' : '● 장전 · 다음 시초가 예측';
    phasePill.style.backgroundColor = d ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)';
    phasePill.style.color = d ? '#E2E8F0' : '#334155';
    phaseSwitch.textContent = '장중 종가 보기';
    phaseSwitch.style.display = 'none';
  } else {
    phasePill.textContent = '● 장중 · 현재가 대비 마감 예측';
    phasePill.style.backgroundColor = sigColor + '22';
    phasePill.style.color = sigColor;
    phaseSwitch.textContent = '내일 시초가 미리보기';
    phaseSwitch.style.display = '';
  }

  document.getElementById('hero-name').textContent = nameStr;
  const rgBadge = document.getElementById('hero-regime-badge');
  if (rgBadge) {
    const rg = (isStock && state.stockLoading) ? null : getActiveRegime();
    if (rg) {
      const rgCol = (rg.tone === 'up' || rg.tone === 'up_soft') ? c.up : (rg.tone === 'down' || rg.tone === 'down_soft') ? c.down : c.muted;
      rgBadge.textContent = rg.label;
      rgBadge.style.backgroundColor = rgCol + (rg.tone === 'up' || rg.tone === 'down' ? '24' : '16');
      rgBadge.style.color = rgCol;
      rgBadge.classList.remove('hidden');
    } else {
      rgBadge.classList.add('hidden');
    }
  }
  document.getElementById('hero-extra-tag').textContent = extraTag;
  document.getElementById('hero-price').textContent = priceStr;

  const retEl = document.getElementById('hero-ret');
  const retCol = !Number.isFinite(retVal) ? c.muted : retVal >= 0 ? c.up : c.down;
  retEl.textContent = fmtSigned(retVal, '%');
  retEl.style.color = retCol;
  retEl.style.backgroundColor = retCol + '1A';

  // Open reference line (small, under big current price)
  const openLine = document.getElementById('hero-open-line');
  if (Number.isFinite(todayOpen) && Number.isFinite(curPrice) && todayOpen > 0) {
    const diffPct = ((curPrice / todayOpen) - 1) * 100;
    const dec = isStock && state.stockPayload && state.stockPayload.currency === 'KRW' ? 0 : 2;
    const prefix = isStock && state.stockPayload && state.stockPayload.currency !== 'KRW' ? '$' : '';
    const isNxtPreNow = isStock && state.stockPayload && state.stockPayload.isKr && state.stockPayload.sessionTag === 'NXT 프리장';
    openLine.textContent = phase === 'intraday'
      ? `오늘 시초가 ${prefix}${fmtNum(todayOpen, dec)}${unit} (현재 시가 대비 ${fmtSigned(diffPct, '%')})`
      : (isNxtPreNow
          ? `NXT 프리장 실시간 · 야간 선행지표 반영 (09:00 KRX 시초가 예측)`
          : `직전 시초가 ${prefix}${fmtNum(todayOpen, dec)}${unit} · 야간 선행지표 반영`);
  } else {
    openLine.textContent = phase === 'intraday'
      ? '장중 실시간 시세 기준'
      : '직전 확정 종가 기준 · 야간 선행지표 반영';
  }

  // Forecast Headline
  const forecastRow = document.getElementById('forecast-row');
  forecastRow.style.borderColor = d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  const iconBox = document.getElementById('signal-icon-box');
  iconBox.style.backgroundColor = d ? 'rgba(255,255,255,0.09)' : '#FFFFFF';
  iconBox.innerHTML = getSignalSvg(dir, sigColor);

  const subEl = document.getElementById('forecast-sub');
  const headEl = document.getElementById('forecast-headline');
  const scoreBox = document.getElementById('score-box');
  const scoreEl = document.getElementById('forecast-score');
  const deltaEl = document.getElementById('forecast-delta');
  scoreBox.style.backgroundColor = d ? 'rgba(255,255,255,0.08)' : '#FFFFFF';

  if (isStock && state.stockLoading) {
    subEl.textContent = '종목 데이터 분석 중';
    headEl.textContent = '잠시만 기다려 주세요...';
    scoreEl.textContent = '-';
    scoreEl.style.color = c.muted;
    deltaEl.textContent = '계산 중';
    deltaEl.style.color = c.muted;
  } else if (isStock && state.stockError) {
    subEl.textContent = '실시간 서버 연결 필요';
    headEl.textContent = '종목을 불러오지 못했습니다';
    scoreEl.textContent = '-';
    scoreEl.style.color = c.muted;
    deltaEl.textContent = '-';
    deltaEl.style.color = c.muted;
  } else if (pr) {
    const sc = Number.isFinite(pr.dirScore) ? pr.dirScore : (Number.isFinite(pr.p) ? Math.max(-100, Math.min(100, Math.round((pr.p - 0.5) * 200))) : 0);
    const candlesNow = getCandlesForView().slice(-15);
    const fcNow = buildForecastCandle(candlesNow, todayOpen, phase === 'intraday', curPrice);
    const targetLblEl = document.getElementById('forecast-target-lbl');
    const decP = isStock && state.stockPayload && state.stockPayload.currency === 'KRW' ? 0 : 2;
    const pfx = isStock && state.stockPayload && state.stockPayload.currency !== 'KRW' ? '$' : '';
    const ufx = isStock && state.stockPayload && state.stockPayload.currency === 'KRW' ? '원' : '';

    const remPct = (fcNow && Number.isFinite(curPrice) && curPrice > 0) ? ((fcNow.close / curPrice) - 1) * 100 : NaN;
    const remCol = Number.isFinite(remPct) ? (remPct >= 0.25 ? c.up : remPct <= -0.25 ? c.down : c.flat) : sigColor;
    if (phase === 'intraday') {
      subEl.textContent = '현재가 대비 오늘 15:30 마감 예상';
      if (Number.isFinite(remPct)) {
        if (remPct >= 0.25) headEl.innerHTML = `현재가 대비 <span style="color:${c.up}">▲ +${remPct.toFixed(2)}% 추가 상승</span> 예상`;
        else if (remPct <= -0.25) headEl.innerHTML = `현재가 대비 <span style="color:${c.down}">▼ ${remPct.toFixed(2)}% 눌림 주의</span>`;
        else headEl.innerHTML = `현재가 부근 <span style="color:${c.flat}">보합 마감</span> 예상`;
      } else {
        headEl.innerHTML = `현재가 대비 <span style="color:${sigColor}">${dir === 'up' ? '상승 우세' : dir === 'down' ? '약세 주의' : '관망 구간'}</span>`;
      }
    } else if (isNxtAfter) {
      subEl.textContent = 'NXT 현재가 대비 내일 09:00 시초가 · 홀드 판단';
      if (Number.isFinite(remPct)) {
        if (remPct >= 0.35) headEl.innerHTML = `현재가 대비 <span style="color:${c.up}">▲ +${remPct.toFixed(2)}% · 내일 홀드 유리</span>`;
        else if (remPct <= -0.35) headEl.innerHTML = `현재가 대비 <span style="color:${c.down}">▼ ${remPct.toFixed(2)}% · 20시 전 정리 검토</span>`;
        else headEl.innerHTML = `현재가 부근 <span style="color:${c.flat}">보합 출발 · 분할 대응</span>`;
      } else {
        headEl.innerHTML = `내일 시초가 <span style="color:${sigColor}">${dir === 'up' ? '홀드 유리' : dir === 'down' ? '정리 검토' : '관망'}</span>`;
      }
    } else {
      subEl.textContent = '현재가 대비 다음 거래일 시초가 예상';
      if (Number.isFinite(remPct)) {
        if (remPct >= 0.25) headEl.innerHTML = `현재가 대비 <span style="color:${c.up}">▲ +${remPct.toFixed(2)}% 갭상승</span> 예상`;
        else if (remPct <= -0.25) headEl.innerHTML = `현재가 대비 <span style="color:${c.down}">▼ ${remPct.toFixed(2)}% 갭하락</span> 주의`;
        else headEl.innerHTML = `현재가 부근 <span style="color:${c.flat}">보합 출발</span> 예상`;
      } else {
        headEl.innerHTML = `다음 시초가 <span style="color:${sigColor}">${dir === 'up' ? '상승 우세' : dir === 'down' ? '하락 주의' : '관망'}</span>`;
      }
    }

    if (fcNow) {
      if (targetLblEl) targetLblEl.textContent = phase === 'intraday' ? '예상 종가' : '내일 예상 시초가';
      scoreEl.textContent = pfx + fmtNum(fcNow.close, decP) + ufx;
      scoreEl.style.color = remCol;
    } else {
      if (targetLblEl) targetLblEl.textContent = '방향 점수';
      scoreEl.textContent = (sc > 0 ? '+' : '') + sc;
      scoreEl.style.color = sc > 0 ? c.up : sc < 0 ? c.down : c.flat;
    }

    const sKey = (isStock && state.stockPayload ? state.stockPayload.symbol : state.tab) + ':' + pr.phase;
    const dlt = state.scoreDeltas[sKey];
    const scTxt = (sc > 0 ? '+' : '') + sc + '점';
    if (Number.isFinite(dlt) && dlt !== 0) {
      deltaEl.textContent = `${scTxt} (${dlt > 0 ? '▲+' : '▼'}${dlt})`;
      deltaEl.style.color = dlt > 0 ? c.up : c.down;
    } else {
      deltaEl.textContent = `방향 ${scTxt}`;
      deltaEl.style.color = sc > 0 ? c.up : sc < 0 ? c.down : c.muted;
    }
    renderScoreTrend(sKey, sc, c);
  } else {
    subEl.textContent = '예측 준비';
    headEl.textContent = '데이터를 불러오는 중입니다';
    scoreEl.textContent = '-';
    scoreEl.style.color = c.muted;
    deltaEl.textContent = '방향 점수';
    deltaEl.style.color = c.muted;
  }

  // Chart card
  const chartCard = document.getElementById('chart-card');
  chartCard.style.backgroundColor = c.card;
  chartCard.style.border = `1px solid ${c.border}`;
  const cmWrap = document.getElementById('chart-mode-wrap');
  cmWrap.style.backgroundColor = c.tile;
  ['candle', 'line'].forEach(t => {
    const b = document.getElementById('btn-chart-' + t);
    const on = state.chartType === t;
    b.style.backgroundColor = on ? (d ? '#2E3546' : '#FFFFFF') : 'transparent';
    b.style.color = on ? c.text : c.muted;
  });
  document.querySelectorAll('.chart-range-btn').forEach(b => {
    const on = state.chartRange === b.dataset.range;
    b.style.backgroundColor = on ? (d ? '#2E3546' : '#E2E8F0') : 'transparent';
    b.style.color = on ? c.text : c.muted;
    b.style.border = `1px solid ${on ? (d ? 'rgba(255,255,255,0.14)' : '#CBD5E1') : c.border}`;
  });
  document.querySelectorAll('.chart-zoom-btn').forEach(b => {
    b.style.backgroundColor = c.tile;
    b.style.color = c.text;
    b.style.border = `1px solid ${c.border}`;
  });
  renderCandlestickChart(todayOpen, phase === 'intraday', curPrice);
  renderContextPanel();
  renderScalpCard();

  // Drawer
  const dBtn = document.getElementById('btn-drawer-toggle');
  dBtn.style.backgroundColor = c.card;
  dBtn.style.border = `1px solid ${c.border}`;
  dBtn.style.color = c.text;
  document.getElementById('drawer-body').classList.toggle('open', state.drawerOpen);
  document.getElementById('drawer-arrow').style.transform = state.drawerOpen ? 'rotate(180deg)' : 'rotate(0deg)';
  const dPanel = document.getElementById('drawer-panel');
  dPanel.style.backgroundColor = c.card;
  dPanel.style.border = `1px solid ${c.border}`;

  document.querySelectorAll('.dtab-btn').forEach(btn => {
    const on = btn.dataset.dtab === state.drawerTab;
    btn.style.backgroundColor = on ? (d ? '#F8FAFC' : '#111827') : c.tile;
    btn.style.color = on ? (d ? '#111827' : '#FFFFFF') : c.muted;
  });
  if (state.drawerOpen) renderDrawer();
}

async function fetchLiveMarketData(silent) {
  if (!state.workerUrl) return;
  try {
    const res = await fetch(state.workerUrl.replace(/\/+$/, '') + '/live');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data.futures) state.marketsData.FUTURES = data.futures;
    if (data.news) state.marketsData.NEWS = data.news;
    if (data.indices) state.liveIndices = data.indices;
    if (data.investors) state.liveInvestors = data.investors;
    if (data.candles) state.liveCandles = data.candles;
    if (data.intradayTrail) state.intradayTrail = data.intradayTrail;
    state.liveUpdatedKst = data.updatedKst || '';

    const dateKst = data.dateKst || '';
    const fxNow = data.indices && Number.isFinite(data.indices.USDKRW) ? data.indices.USDKRW : null;
    for (const mKey of ['KOSPI', 'KOSDAQ']) {
      const liveIdx = data.indices && data.indices[mKey];
      const rows = state.marketsData[mKey];
      if (liveIdx && Number.isFinite(liveIdx.close) && Array.isArray(rows) && rows.length) {
        const last = rows[rows.length - 1];
        const useFx = fxNow || last[3];
        if (last[0] === dateKst) {
          rows[rows.length - 1] = [dateKst, liveIdx.close, liveIdx.pct, useFx, last[4] ?? null, last[5] ?? null];
        } else if (dateKst && dateKst > last[0] && Math.abs(liveIdx.close - last[1]) > 0.005) {
          const calcPct = Number((((liveIdx.close / last[1]) - 1) * 100).toFixed(2));
          rows.push([dateKst, liveIdx.close, calcPct, useFx, null, null]);
        }
      }
    }
    state.historyCache = {};
    if (state.tab !== 'STOCK') {
      computeActiveIndex();
      if (state.currentPhaseResult) recordScoreDelta(state.tab + ':' + state.currentPhaseResult.phase, (Number.isFinite(state.currentPhaseResult.dirScore) ? state.currentPhaseResult.dirScore : Math.round((state.currentPhaseResult.p - 0.5) * 200)));
    }
    renderAll();
    if (!silent) showToast('최신 시세와 야간 선행지표를 반영했습니다.');
    return true;
  } catch (err) {
    if (!silent) showToast('실시간 연결 지연: 기본 수록 데이터로 표시합니다.', true);
    return false;
  }
}

function computeLatestPeerAvgPct(peers) {
  if (!Array.isArray(peers) || !peers.length) return NaN;
  const vals = [];
  for (const pr of peers) {
    if (!pr || pr.isLevel || pr.sym === 'KRW=X' || pr.sym === 'DX-Y.NYB' || pr.sym === '^KS11') continue;
    const rows = pr.rows || [];
    if (!rows.length) continue;
    const lastPct = Number(rows[rows.length - 1][2]);
    if (Number.isFinite(lastPct)) vals.push(lastPct);
  }
  if (!vals.length) return NaN;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

async function fetchStockData(query, silent = false) {
  const q = String(query || '').trim();
  if (!q) return;
  if (!state.workerUrl) {
    state.stockError = '하단 설정에서 서버 주소를 입력해 주세요';
    renderAll();
    return;
  }
  const mySeq = ++state.stockReqSeq;
  if (state.stockAbortCtrl) {
    try { state.stockAbortCtrl.abort(); } catch (_) {}
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  state.stockAbortCtrl = ctrl;
  const timerId = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 10000) : null;

  const hasExisting = Boolean(state.stockPayload && state.stockPayload.rows && state.stockPayload.rows.length);
  if (!silent || !hasExisting) {
    state.stockLoading = true;
    state.stockError = '';
    renderAll();
  }
  try {
    const baseU = state.workerUrl.replace(/\/+$/, '');
    const fetchOpts = ctrl ? { signal: ctrl.signal } : {};
    const liveCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const liveTimer = liveCtrl ? setTimeout(() => { try { liveCtrl.abort(); } catch (_) {} }, 4500) : null;
    const [res, liveRes] = await Promise.all([
      fetch(`${baseU}/stock?q=${encodeURIComponent(q)}`, fetchOpts),
      fetch(`${baseU}/live`, liveCtrl ? { signal: liveCtrl.signal } : {}).catch(() => null)
    ]);
    if (liveTimer) clearTimeout(liveTimer);
    if (mySeq !== state.stockReqSeq) return;
    if (liveRes && liveRes.ok) {
      try {
        const ld = await liveRes.json();
        if (ld.futures) state.marketsData.FUTURES = ld.futures;
        if (ld.indices) state.liveIndices = ld.indices;
        if (ld.investors) state.liveInvestors = ld.investors;
        if (ld.candles) state.liveCandles = ld.candles;
        if (ld.news) state.marketsData.NEWS = ld.news;
        if (ld.intradayTrail) state.intradayTrail = ld.intradayTrail;
        if (ld.updatedKst) state.liveUpdatedKst = ld.updatedKst;
      } catch (_) {}
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '조회 실패');
    if (state.stockDisplayNameHint && data && data.isKr && (/^(?=[0-9A-Z]{6}$)(?=.*\d)[0-9A-Z]{6}$/i.test(data.name || '') || /^[A-Za-z0-9.,&\s-]+$/.test(data.name || ''))) {
      data.name = state.stockDisplayNameHint;
    }
    state.stockDisplayNameHint = '';
    state.stockPayload = data;
    recordRecentStock(data.name || q, q, data.isKr && data.symbol ? data.symbol.split('.')[0] : '');
    let analysis = typeof analyzeIndividualStock === 'function' ? analyzeIndividualStock(data) : null;
    if (analysis && data.perp && typeof applyStockPerpOverlay === 'function') {
      analysis.perp = data.perp;
      analysis = applyStockPerpOverlay(analysis, true);
    }
    state.stockAnalysis = analysis;

    const autoInfo = detectSessionPhase(data.symbol, Date.now());
    const activePhase = state.phaseOverride || autoInfo.phase;
    const last = data.rows && data.rows.length ? data.rows[data.rows.length - 1] : null;
    const fut = state.marketsData.FUTURES || {};
    const newsObj = state.marketsData.NEWS || {};
    const mktLive = data.isKr
      ? ((String(data.symbol || '').endsWith('.KQ') && state.liveIndices.KOSDAQ) ? state.liveIndices.KOSDAQ : state.liveIndices.KOSPI)
      : state.liveIndices.NASDAQ;
    state.stockPhaseResult = computePhaseForecast(analysis ? analysis.p : 0.5, {
      phase: activePhase,
      isUs: !data.isKr,
      marketKey: data.isKr ? 'KOSPI' : 'NASDAQ',
      isStock: true,
      sector: data.sector || 'general',
      isInverse: Boolean(data.isInverse),
      isLeverage: Boolean(data.isLeverage),
      isEtf: Boolean(data.isEtf || data.isInverse || data.isLeverage),
      progress: autoInfo.progress,
      vol: analysis ? analysis.vol10 : 2.1,
      curPrice: last ? last[1] : NaN,
      todayOpen: last && Number.isFinite(last[3]) ? last[3] : NaN,
      stockPct: last && Number.isFinite(last[2]) ? last[2] : NaN,
      marketPct: mktLive && Number.isFinite(mktLive.pct) ? mktLive.pct : NaN,
      krxNightPct: fut.KRX_NIGHT_pct,
      ewyPct: fut.EWY_pct,
      nqPct: fut.NQ_pct,
      ixicPct: state.liveIndices.NASDAQ ? state.liveIndices.NASDAQ.pct : NaN,
      esPct: fut.ES_pct,
      k200Pct: fut.K200_pct,
      tnxPct: fut.TNX_pct,
      btcPct: fut.BTC_pct,
      jpyPct: fut.JPY_pct,
      cnyPct: fut.CNY_pct,
      siPct: fut.SI_pct,
      hgPct: fut.HG_pct,
      soxPct: fut.SOX_pct,
      vix: fut.VIX,
      aiNewsScore: (newsObj.sentimentSource === 'ai' && Number.isFinite(newsObj.sentiment)) ? newsObj.sentiment : NaN,
      stockNewsAi: data.stockNewsAi || null,
      badDisclosure: data.badDisclosure || null,
      kiwoomFlow: data.kiwoomFlow || null,
      peerAvgPct: computeLatestPeerAvgPct(data.peers),
      nxtPrePct: getNxtPrePct(data),
      perpPct: data.perp ? data.perp.pct : NaN,
      investor: data.investor || null,
      futFrgnEok: (data.isKr && state.liveInvestors.FUTURES && Number.isFinite(state.liveInvestors.FUTURES.frgn)) ? state.liveInvestors.FUTURES.frgn : NaN,
      levEtf: data.leverageEtf || null
    });
    if (state.stockPhaseResult) recordScoreDelta(data.symbol + ':' + state.stockPhaseResult.phase, (Number.isFinite(state.stockPhaseResult.dirScore) ? state.stockPhaseResult.dirScore : Math.round((state.stockPhaseResult.p - 0.5) * 200)));
  } catch (err) {
    if (mySeq !== state.stockReqSeq) return;
    const isAbort = err && (err.name === 'AbortError' || String(err.message || '').includes('abort'));
    state.stockError = isAbort ? '응답 시간 초과 — 다시 눌러 재시도해 주세요' : (err.message || '종목 조회 실패');
  } finally {
    if (timerId) clearTimeout(timerId);
    if (mySeq === state.stockReqSeq) {
      state.stockLoading = false;
      renderAll();
    }
  }
}

function bindEvents() {
  document.querySelectorAll('.top-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mode;
      const curMode = state.tab === 'SWING' ? 'SWING' : (state.tab === 'HOLDINGS' ? 'HOLDINGS' : 'DAY');
      const sameMode = curMode === m;
      if (m === 'SWING') {
        state.tab = 'SWING';
        scheduleLiveLoops();
        renderAll();
        fetchSwingData(false);
      } else if (m === 'HOLDINGS') {
        state.tab = 'HOLDINGS';
        scheduleLiveLoops();
        renderAll();
        if (state.holdingsPin) fetchHoldingsData(false);
        fetchSwingData(false);
      } else {
        state.tab = state.lastDayTab || 'KOSPI';
        state.phaseOverride = null;
        state.lastTickPrice = null;
        scheduleLiveLoops();
        if (state.tab === 'PICKS') {
          renderAll();
          fetchDailyPicks(false);
        } else if (state.tab === 'STOCK') {
          const inp = document.getElementById('stock-search-input');
          if (inp) inp.value = state.stockQuery;
          if (!state.stockPayload) fetchStockData(state.stockQuery);
          else renderAll();
        } else {
          computeActiveIndex();
          renderAll();
        }
      }
      scrollViewToTop(sameMode);
    });
  });

  document.querySelectorAll('.main-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.tab;
      const sameTab = state.tab === nextTab;
      state.tab = nextTab;
      state.phaseOverride = null;
      state.lastTickPrice = null;
      scheduleLiveLoops();
      document.getElementById('chart-readout').textContent = '봉을 눌러 시·종가 확인';
      if (state.tab === 'PICKS') {
        renderAll();
        fetchDailyPicks(false);
      } else if (state.tab === 'HOLDINGS') {
        renderAll();
        if (state.holdingsPin) fetchHoldingsData(false);
      } else if (state.tab === 'STOCK') {
        document.getElementById('stock-search-input').value = state.stockQuery;
        if (!state.stockPayload) fetchStockData(state.stockQuery);
        else renderAll();
      } else {
        computeActiveIndex();
        renderAll();
      }
      scrollViewToTop(sameTab);
    });
  });

  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    state.dark = !state.dark;
    safeWrite('daybook_v8_theme', state.dark ? 'dark' : 'light');
    renderAll();
  });

  document.getElementById('btn-live-refresh').addEventListener('click', async () => {
    const btn = document.getElementById('btn-live-refresh');
    if (!btn || btn.dataset.busy === '1') return;
    if (btn._doneTimer) { clearTimeout(btn._doneTimer); btn._doneTimer = null; }
    btn.dataset.busy = '1';
    btn.disabled = true;
    btn.innerHTML = '<span class="ref-icon inline-block">↻</span>';
    btn.classList.add('is-spinning');
    const c = getColors();
    const d = state.dark;
    const tabNames = { PICKS: '추천·성적', SWING: '스윙', HOLDINGS: '보유·시세', STOCK: '종목 시세' };
    const lbl = tabNames[state.tab] || '실시간 시세';
    let ok = true;
    try {
      const jobs = [];
      if (state.tab === 'PICKS') {
        jobs.push(fetchDailyPicks(true), fetchOracleStats(true), fetchLiveMarketData(true).catch(() => {}));
      } else if (state.tab === 'SWING') {
        jobs.push(fetchSwingData(true), fetchLiveMarketData(true).catch(() => {}));
      } else if (state.tab === 'HOLDINGS') {
        state.holdingsLiveSwing = {};
        state.holdingsLiveTs = 0;
        jobs.push(fetchHoldingsData(false), fetchSwingData(true), fetchLiveMarketData(true).catch(() => {}));
      } else if (state.tab === 'STOCK') {
        jobs.push(fetchStockData(state.stockQuery, false), fetchLiveMarketData(true).catch(() => {}));
      } else {
        const liveOk = await fetchLiveMarketData(true);
        if (liveOk === false) ok = false;
      }
      if (jobs.length) await Promise.all(jobs);
    } catch (_) {
      ok = false;
    } finally {
      btn.classList.remove('is-spinning');
      btn.disabled = false;
      btn.dataset.busy = '0';
      const nowStr = new Date().toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (ok) {
        btn.innerHTML = '<span class="inline-block">✓</span>';
        btn.style.color = d ? '#34D399' : '#059669';
        btn.style.borderColor = d ? 'rgba(52,211,153,0.45)' : 'rgba(5,150,105,0.4)';
        showToast(`✓ ${lbl} 최신화 완료 (${nowStr})`);
      } else {
        btn.innerHTML = '<span class="inline-block">!</span>';
        btn.style.color = d ? '#F87171' : '#DC2626';
        showToast('실시간 연결 지연: 잠시 후 다시 시도해 주세요.', true);
      }
      btn._doneTimer = setTimeout(() => {
        btn.innerHTML = '<span class="ref-icon inline-block">↻</span>';
        const cc = getColors();
        btn.style.color = cc.text;
        btn.style.borderColor = cc.border;
      }, 1300);
    }
  });

  document.getElementById('btn-phase-switch').addEventListener('click', () => {
    const cur = state.tab === 'STOCK'
      ? (state.stockPhaseResult ? state.stockPhaseResult.phase : 'preopen')
      : (state.currentPhaseResult ? state.currentPhaseResult.phase : 'preopen');
    state.phaseOverride = cur === 'preopen' ? 'intraday' : 'preopen';
    if (state.tab === 'STOCK' && state.stockPayload) {
      const data = state.stockPayload;
      const autoInfo = detectSessionPhase(data.symbol, Date.now());
      const last = data.rows[data.rows.length - 1];
      const fut = state.marketsData.FUTURES || {};
      const newsObj = state.marketsData.NEWS || {};
      const mktLive = data.isKr
        ? ((String(data.symbol || '').endsWith('.KQ') && state.liveIndices.KOSDAQ) ? state.liveIndices.KOSDAQ : state.liveIndices.KOSPI)
        : state.liveIndices.NASDAQ;
      state.stockPhaseResult = computePhaseForecast(state.stockAnalysis ? state.stockAnalysis.p : 0.5, {
        phase: state.phaseOverride,
        isUs: !data.isKr,
        marketKey: data.isKr ? 'KOSPI' : 'NASDAQ',
        isStock: true,
        sector: data.sector || 'general',
        isInverse: Boolean(data.isInverse),
        isLeverage: Boolean(data.isLeverage),
        isEtf: Boolean(data.isEtf || data.isInverse || data.isLeverage),
        progress: autoInfo.progress || 0.45,
        vol: state.stockAnalysis ? state.stockAnalysis.vol10 : 2.1,
        curPrice: last ? last[1] : NaN,
        todayOpen: last && Number.isFinite(last[3]) ? last[3] : NaN,
        stockPct: last && Number.isFinite(last[2]) ? last[2] : NaN,
        marketPct: mktLive && Number.isFinite(mktLive.pct) ? mktLive.pct : NaN,
        krxNightPct: fut.KRX_NIGHT_pct,
        ewyPct: fut.EWY_pct,
        nqPct: fut.NQ_pct,
        ixicPct: state.liveIndices.NASDAQ ? state.liveIndices.NASDAQ.pct : NaN,
        esPct: fut.ES_pct,
        k200Pct: fut.K200_pct,
        tnxPct: fut.TNX_pct,
        btcPct: fut.BTC_pct,
        jpyPct: fut.JPY_pct,
        cnyPct: fut.CNY_pct,
        siPct: fut.SI_pct,
        hgPct: fut.HG_pct,
        soxPct: fut.SOX_pct,
        vix: fut.VIX,
        aiNewsScore: (newsObj.sentimentSource === 'ai' && Number.isFinite(newsObj.sentiment)) ? newsObj.sentiment : NaN,
        stockNewsAi: data.stockNewsAi || null,
        badDisclosure: data.badDisclosure || null,
        kiwoomFlow: data.kiwoomFlow || null,
        peerAvgPct: computeLatestPeerAvgPct(data.peers),
        nxtPrePct: getNxtPrePct(data),
        perpPct: data.perp ? data.perp.pct : NaN,
        investor: data.investor || null,
        futFrgnEok: (data.isKr && state.liveInvestors.FUTURES && Number.isFinite(state.liveInvestors.FUTURES.frgn)) ? state.liveInvestors.FUTURES.frgn : NaN,
        levEtf: data.leverageEtf || null
      });
    } else {
      computeActiveIndex();
    }
    renderAll();
  });

  document.getElementById('btn-chart-candle').addEventListener('click', () => {
    state.chartType = 'candle';
    safeWrite('daybook_v8_chart', 'candle');
    renderAll();
  });

  document.getElementById('btn-chart-line').addEventListener('click', () => {
    state.chartType = 'line';
    safeWrite('daybook_v8_chart', 'line');
    renderAll();
  });

  document.querySelectorAll('.chart-range-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.chartRange = btn.dataset.range || '3M';
      safeWrite('daybook_v11_chart_range', state.chartRange);
      renderAll();
    });
  });

  const zIn = document.getElementById('btn-chart-zoom-in');
  const zOut = document.getElementById('btn-chart-zoom-out');
  const zReset = document.getElementById('btn-chart-zoom-reset');
  if (zIn) zIn.addEventListener('click', () => zoomTvChart('in'));
  if (zOut) zOut.addEventListener('click', () => zoomTvChart('out'));
  if (zReset) zReset.addEventListener('click', () => zoomTvChart('reset'));

  document.getElementById('btn-drawer-toggle').addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    renderAll();
  });

  document.querySelectorAll('.dtab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.dtab;
      renderAll();
    });
  });

  const autoBtn = document.getElementById('btn-auto-live');
  if (autoBtn) {
    autoBtn.addEventListener('click', () => {
      state.autoLive = !state.autoLive;
      safeWrite('daybook_v9_autolive', state.autoLive ? '1' : '0');
      renderAll();
      scheduleLiveLoops();
      showToast(state.autoLive ? '실시간 자동 갱신 ON (시세 1.5초 · 전체 15초)' : '실시간 자동 갱신을 일시정지했습니다.');
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (fullRefreshTimer) { clearInterval(fullRefreshTimer); fullRefreshTimer = null; }
    } else if (state.autoLive) {
      runSingleTick();
      scheduleLiveLoops();
    }
  });

  document.getElementById('stock-search-form').addEventListener('submit', e => {
    e.preventDefault();
    const val = (document.getElementById('stock-search-input').value || '').trim();
    if (!val) return;
    state.stockQuery = val;
    safeWrite('daybook_v8_stock', val);
    fetchStockData(val);
  });

  const favBtn = document.getElementById('btn-fav-stock');
  if (favBtn) {
    favBtn.addEventListener('click', () => {
      const inpVal = (document.getElementById('stock-search-input')?.value || '').trim();
      const target = inpVal || (state.stockPayload && state.stockPayload.name) || state.stockQuery;
      toggleFavStock(target);
    });
  }

  const presetsEl = document.getElementById('stock-presets');
  if (presetsEl) {
    let draggingName = null;
    presetsEl.addEventListener('pointerdown', e => {
      if (!state.favReorderMode) return;
      if (e.target && e.target.closest && e.target.closest('[data-fav-mv]')) return;
      const chip = e.target && e.target.closest ? e.target.closest('[data-fav-drag]') : null;
      if (!chip) return;
      draggingName = chip.dataset.favDrag;
      chip.style.opacity = '0.55';
      if (chip.setPointerCapture && e.pointerId !== undefined) {
        try { chip.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });
    presetsEl.addEventListener('pointerup', e => {
      if (!draggingName) return;
      const srcName = draggingName;
      draggingName = null;
      const elAt = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(e.clientX, e.clientY) : null;
      const targetChip = elAt && elAt.closest ? elAt.closest('[data-fav-drag]') : null;
      if (targetChip && targetChip.dataset && targetChip.dataset.favDrag && targetChip.dataset.favDrag !== srcName) {
        reorderFavStock(srcName, targetChip.dataset.favDrag);
      } else {
        renderAll();
      }
    });
    presetsEl.addEventListener('pointercancel', () => {
      if (draggingName) { draggingName = null; renderAll(); }
    });
    presetsEl.addEventListener('click', e => {
      const rToggle = e.target && e.target.closest ? e.target.closest('#btn-fav-reorder') : null;
      if (rToggle) {
        state.favReorderMode = !state.favReorderMode;
        if (state.favReorderMode) showToast('칩을 끌어 원하는 자리에 놓거나 ◀ ▶ 로 이동하세요');
        renderAll();
        return;
      }
      const mv = e.target && e.target.closest ? e.target.closest('[data-fav-mv]') : null;
      if (mv && mv.dataset && mv.dataset.favMv) {
        e.stopPropagation();
        moveFavStock(mv.dataset.favMv, Number(mv.dataset.dir || 0));
        return;
      }
      const rm = e.target && e.target.closest ? e.target.closest('[data-fav-rm]') : null;
      if (rm && rm.dataset && rm.dataset.favRm) {
        e.stopPropagation();
        toggleFavStock(rm.dataset.favRm);
        return;
      }
      const rRm = e.target && e.target.closest ? e.target.closest('[data-recent-rm]') : null;
      if (rRm && rRm.dataset && rRm.dataset.recentRm) {
        e.stopPropagation();
        removeRecentStock(rRm.dataset.recentRm);
        return;
      }
      const rBtn = e.target && e.target.closest ? e.target.closest('.recent-btn') : null;
      if (rBtn && rBtn.dataset && rBtn.dataset.recentQ) {
        const rq = rBtn.dataset.recentQ;
        const rn = rBtn.dataset.recentName || rq;
        state.stockDisplayNameHint = rn;
        state.stockQuery = rq;
        safeWrite('daybook_v8_stock', rq);
        const inp = document.getElementById('stock-search-input');
        if (inp) inp.value = rn;
        fetchStockData(rq, false);
        return;
      }
      const btn = e.target && e.target.closest ? e.target.closest('.preset-btn') : null;
      if (!btn || !btn.dataset || !btn.dataset.preset) return;
      const val = btn.dataset.preset;
      state.stockQuery = val;
      safeWrite('daybook_v8_stock', val);
      const inp = document.getElementById('stock-search-input');
      if (inp) inp.value = val;
      fetchStockData(val, false);
    });
  }
}


let tickTimer = null;
let fullRefreshTimer = null;
let alertsTimer = null;
let tickInFlight = false;

function getTickTarget() {
  if (state.tab === 'PICKS' || state.tab === 'HOLDINGS') return null;
  if (state.tab === 'KOSPI' || state.tab === 'KOSDAQ' || state.tab === 'NASDAQ') {
    return { target: state.tab, intervalMs: state.tab === 'NASDAQ' ? 5000 : 1500 };
  }
  const sp = state.stockPayload;
  if (sp && sp.symbol) {
    if (sp.isKr) {
      const code = sp.symbol.split('.')[0];
      return { target: code, intervalMs: 1500 };
    }
    return { target: sp.symbol, intervalMs: 5000 };
  }
  return null;
}

async function runSingleTick() {
  if (!state.autoLive || document.hidden || !state.workerUrl || tickInFlight || (state.tab === 'STOCK' && state.stockLoading)) return;
  const info = getTickTarget();
  if (!info) return;
  tickInFlight = true;
  try {
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/tick?target=${encodeURIComponent(info.target)}`);
    if (!res.ok) return;
    const d = await res.json();
    if (!Number.isFinite(d.close)) return;

    const priceEl = document.getElementById('hero-price');
    const retEl = document.getElementById('hero-ret');
    const openLine = document.getElementById('hero-open-line');
    const stampEl = document.getElementById('header-stamp');
    const isStock = state.tab === 'STOCK';
    const isKrwStock = isStock && state.stockPayload && state.stockPayload.currency === 'KRW';
    const isUsStock = isStock && state.stockPayload && !state.stockPayload.isKr;
    const dec = isKrwStock ? 0 : 2;
    const pfx = isUsStock ? '$' : '';
    const ufx = isKrwStock ? '원' : '';

    // Update underlying state so next full render stays consistent
    if (!isStock) {
      if (!state.liveIndices[state.tab]) state.liveIndices[state.tab] = {};
      state.liveIndices[state.tab].close = d.close;
      if (Number.isFinite(d.pct)) state.liveIndices[state.tab].pct = d.pct;
      if (Number.isFinite(d.open)) state.liveIndices[state.tab].open = d.open;
    } else if (state.stockPayload && state.stockPayload.rows && state.stockPayload.rows.length) {
      const last = state.stockPayload.rows[state.stockPayload.rows.length - 1];
      last[1] = d.close;
      if (Number.isFinite(d.pct)) last[2] = d.pct;
      if (Number.isFinite(d.open)) last[3] = d.open;
      if (Number.isFinite(d.high)) last[4] = d.high;
      if (Number.isFinite(d.low)) last[5] = d.low;
    }

    if (priceEl) {
      const prevP = state.lastTickPrice;
      priceEl.textContent = pfx + fmtNum(d.close, dec) + ufx;
      if (Number.isFinite(prevP) && prevP !== d.close) {
        const cls = d.close > prevP ? 'flash-up' : 'flash-down';
        priceEl.classList.remove('flash-up', 'flash-down');
        void priceEl.offsetWidth;
        priceEl.classList.add(cls);
        setTimeout(() => priceEl.classList.remove(cls), 420);
      }
      state.lastTickPrice = d.close;
    }
    if (retEl && Number.isFinite(d.pct)) {
      const c = getColors();
      const rc = d.pct >= 0 ? c.up : c.down;
      retEl.textContent = fmtSigned(d.pct, '%');
      retEl.style.color = rc;
      retEl.style.backgroundColor = rc + '1A';
    }
    if (openLine && Number.isFinite(d.open) && d.open > 0) {
      const pr = isStock ? state.stockPhaseResult : state.currentPhaseResult;
      if (pr && pr.phase === 'intraday') {
        const diffPct = ((d.close / d.open) - 1) * 100;
        openLine.textContent = `오늘 시초가 ${pfx}${fmtNum(d.open, dec)}${ufx} (현재 시가 대비 ${fmtSigned(diffPct, '%')})`;
      }
    }
    const prTick = isStock ? state.stockPhaseResult : state.currentPhaseResult;
    const scoreEl = document.getElementById('forecast-score');
    if (prTick && scoreEl) {
      const candlesTick = getCandlesForView().slice(-15);
      const openTick = Number.isFinite(d.open) && d.open > 0 ? d.open : NaN;
      const fcTick = buildForecastCandle(candlesTick, openTick, prTick.phase === 'intraday', d.close);
      if (fcTick && Number.isFinite(fcTick.close)) {
        const c = getColors();
        scoreEl.textContent = pfx + fmtNum(fcTick.close, dec) + ufx;
        scoreEl.style.color = prTick.dir === 'up' ? c.up : prTick.dir === 'down' ? c.down : c.flat;
      }
    }
    if (stampEl && d.updatedKst) {
      stampEl.textContent = d.updatedKst.slice(5, 19) + ' LIVE';
    }
  } catch (_) {
  } finally {
    tickInFlight = false;
  }
}

function scheduleLiveLoops() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  if (fullRefreshTimer) { clearInterval(fullRefreshTimer); fullRefreshTimer = null; }
  if (alertsTimer) { clearInterval(alertsTimer); alertsTimer = null; }
  if (!state.autoLive || document.hidden) return;
  const info = getTickTarget();
  const tickMs = info ? info.intervalMs : 2000;
  tickTimer = setInterval(runSingleTick, tickMs);
  fullRefreshTimer = setInterval(() => {
    if (!state.autoLive || document.hidden) return;
    if (state.tab === 'PICKS') return;
    if (state.tab === 'HOLDINGS') { if (state.holdingsPin && !state.holdingsLoading) fetchHoldingsData(true); return; }
    if (state.tab === 'STOCK') {
      if (state.stockQuery && !state.stockLoading) fetchStockData(state.stockQuery, true);
    } else {
      fetchLiveMarketData(true);
    }
  }, 15000);
  alertsTimer = setInterval(() => {
    if (!state.autoLive || document.hidden) return;
    fetchAlertsFeed(false, true);
  }, 60000);
}


// ============================================================
// v11.12 내 KB증권 보유종목 관리 탭 (단타 500만 룰 · 장기보유 · 미국주식 · 평단 시뮬레이터)
// ============================================================
function krxTickSizeJs(price) {
  if (price < 2000) return 1;
  if (price < 5000) return 5;
  if (price < 20000) return 10;
  if (price < 50000) return 50;
  if (price < 200000) return 100;
  if (price < 500000) return 500;
  return 1000;
}

function roundKrxJs(price, mode = 'nearest') {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const tick = krxTickSizeJs(price);
  if (mode === 'up') return Math.ceil(price / tick) * tick;
  if (mode === 'down') return Math.floor(price / tick) * tick;
  return Math.round(price / tick) * tick;
}

function fmtWonJs(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
}

function fmtManJs(n) {
  return `${Math.round((Number(n) || 0) / 10000).toLocaleString('ko-KR')}만`;
}

function escHoldHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getTrancheInfoJs(buyAmt) {
  const MAX_BUDGET = 5000000;
  if (buyAmt >= 5100000) return { stage: '한도초과/기존', nextN: 0, nextAmt: 0, pct: 100 };
  if (buyAmt >= 3800000) return { stage: '3차 완료', nextN: 0, nextAmt: 0, pct: 100 };
  if (buyAmt >= 2200000) {
    const rem = Math.max(0, MAX_BUDGET - buyAmt);
    return { stage: '2차 보유', nextN: 3, nextAmt: Math.min(2000000, rem), pct: Math.min(100, Math.round(buyAmt / MAX_BUDGET * 100)) };
  }
  const rem = Math.max(0, MAX_BUDGET - buyAmt);
  return { stage: '1차 보유', nextN: 2, nextAmt: Math.min(1500000, rem), pct: Math.min(100, Math.round(buyAmt / MAX_BUDGET * 100)) };
}


async function enrichHoldingsLiveProfiles(force = false) {
  if (!state.holdingsData || !state.workerUrl || state.holdingsLiveBusy) return;
  if (!force && state.holdingsLiveTs && (Date.now() - state.holdingsLiveTs) < 45000) return;

  const hd = state.holdingsData;
  const krAll = Array.isArray(hd.holdings) ? hd.holdings : [];
  const longSet = new Set(Array.isArray(hd.meta && hd.meta.long_term) ? hd.meta.long_term.map(String) : []);
  const targets = krAll.filter(h => !longSet.has(String(h.code)));
  if (!targets.length) return;

  state.holdingsLiveBusy = true;
  renderHoldingsView();
  try {
    const baseU = state.workerUrl.replace(/\/+$/, '');
    // 1) 최신 글로벌/선물 데이터(/live) 갱신
    try {
      const lr = await fetch(`${baseU}/live`);
      if (lr.ok) {
        const ld = await lr.json();
        if (ld.futures) state.marketsData.FUTURES = ld.futures;
        if (ld.indices) state.liveIndices = ld.indices;
        if (ld.investors) state.liveInvestors = ld.investors;
        if (ld.candles) state.liveCandles = ld.candles;
        if (ld.news) state.marketsData.NEWS = ld.news;
        if (ld.updatedKst) state.liveUpdatedKst = ld.updatedKst;
      }
    } catch (_) {}

    const fut = state.marketsData.FUTURES || {};
    const newsObj = state.marketsData.NEWS || {};
    const liveNas = state.liveIndices && state.liveIndices.NASDAQ ? state.liveIndices.NASDAQ.pct : NaN;

    // 2) 단타 보유 종목별로 정밀분석과 100% 동일한 model.js 엔진 실행
    await Promise.all(targets.map(async (h) => {
      const code = String(h.code);
      try {
        const resp = await fetch(`${baseU}/stock?q=${encodeURIComponent(code)}`);
        if (!resp.ok) return;
        const data = await resp.json();
        if (!data || !Array.isArray(data.rows) || data.rows.length < 6) return;

        let analysis = typeof analyzeIndividualStock === 'function' ? analyzeIndividualStock(data) : null;
        if (analysis && data.perp && typeof applyStockPerpOverlay === 'function') {
          analysis.perp = data.perp;
          analysis = applyStockPerpOverlay(analysis, true);
        }
        const autoInfo = detectSessionPhase(data.symbol, Date.now());
        const last = data.rows[data.rows.length - 1];
        const mktLive = data.isKr
          ? ((String(data.symbol || '').endsWith('.KQ') && state.liveIndices.KOSDAQ) ? state.liveIndices.KOSDAQ : state.liveIndices.KOSPI)
          : state.liveIndices.NASDAQ;
        const phaseRes = computePhaseForecast(analysis ? analysis.p : 0.5, {
          phase: autoInfo.phase,
          isUs: !data.isKr,
          marketKey: data.isKr ? 'KOSPI' : 'NASDAQ',
          isStock: true,
          sector: data.sector || 'general',
          isInverse: Boolean(data.isInverse),
          isLeverage: Boolean(data.isLeverage),
          isEtf: Boolean(data.isEtf || data.isInverse || data.isLeverage),
          progress: autoInfo.progress,
          vol: analysis ? analysis.vol10 : 2.1,
          curPrice: last ? last[1] : NaN,
          todayOpen: last && Number.isFinite(last[3]) ? last[3] : NaN,
          stockPct: last && Number.isFinite(last[2]) ? last[2] : NaN,
          marketPct: mktLive && Number.isFinite(mktLive.pct) ? mktLive.pct : NaN,
          krxNightPct: fut.KRX_NIGHT_pct,
          ewyPct: fut.EWY_pct,
          nqPct: fut.NQ_pct,
          ixicPct: liveNas,
          esPct: fut.ES_pct,
          k200Pct: fut.K200_pct,
          tnxPct: fut.TNX_pct,
          btcPct: fut.BTC_pct,
          jpyPct: fut.JPY_pct,
          cnyPct: fut.CNY_pct,
          siPct: fut.SI_pct,
          hgPct: fut.HG_pct,
          soxPct: fut.SOX_pct,
          vix: fut.VIX,
          aiNewsScore: (newsObj.sentimentSource === 'ai' && Number.isFinite(newsObj.sentiment)) ? newsObj.sentiment : NaN,
          stockNewsAi: data.stockNewsAi || null,
          badDisclosure: data.badDisclosure || null,
          kiwoomFlow: data.kiwoomFlow || null,
          peerAvgPct: computeLatestPeerAvgPct(data.peers),
          nxtPrePct: getNxtPrePct(data),
          perpPct: data.perp ? data.perp.pct : NaN,
          investor: data.investor || null,
          futFrgnEok: (data.isKr && state.liveInvestors && state.liveInvestors.FUTURES && Number.isFinite(state.liveInvestors.FUTURES.frgn)) ? state.liveInvestors.FUTURES.frgn : NaN,
          levEtf: data.leverageEtf || null
        });

        // 최근 10일 ATR% 계산
        const recent = data.rows.slice(-11);
        const trs = [];
        for (let i = 1; i < recent.length; i++) {
          const pc = Number(recent[i - 1][1] || 0);
          const c = Number(recent[i][1] || 0);
          const hi = Number(recent[i][4] || c);
          const lo = Number(recent[i][5] || c);
          if (pc > 0 && hi > 0 && lo > 0) {
            const tr = Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
            trs.push(tr / pc * 100);
          }
        }
        const atr = trs.length ? Math.round((trs.reduce((a, b) => a + b, 0) / trs.length) * 10) / 10 : 3.1;
        const sc = Number.isFinite(phaseRes && phaseRes.dirScore) ? phaseRes.dirScore : 0;
        const gapPct = Number.isFinite(phaseRes && phaseRes.expectedShiftPct) ? phaseRes.expectedShiftPct : 0;
        const peerAvg = computeLatestPeerAvgPct(data.peers);
        const moodPct = Number.isFinite(peerAvg) ? peerAvg : (Number.isFinite(fut.NQ_pct) ? fut.NQ_pct : 0);

        let grade = '중립', tpMult = 1.0, slMult = 1.0, allowAdd = true;
        if (sc >= 40) { grade = '강세'; tpMult = 1.2; slMult = 1.1; allowAdd = true; }
        else if (sc >= 0) { grade = '중립'; tpMult = 1.0; slMult = 1.0; allowAdd = true; }
        else if (sc > -20) { grade = '약세'; tpMult = 0.75; slMult = 0.85; allowAdd = false; }
        else { grade = '하락주의!'; tpMult = 0.55; slMult = 0.75; allowAdd = false; }

        const tpPct = Math.round(Math.min(6.5, Math.max(1.2, atr * 0.75 * tpMult)) * 10) / 10;
        const addPct = Math.round(Math.min(4.5, Math.max(1.8, atr * 0.75)) * 10) / 10;
        const slPct = Math.round(Math.min(6.5, Math.max(2.8, atr * 1.15 * slMult)) * 10) / 10;
        const slFullPct = Math.round(Math.min(4.5, Math.max(2.2, atr * 0.80 * slMult)) * 10) / 10;

        state.holdingsLiveProfiles[code] = {
          isLiveModel: true,
          atr_pct: atr,
          score: sc,
          grade,
          mood_pct: Math.round(moodPct * 100) / 100,
          expected_gap_pct: gapPct,
          allow_add: allowAdd,
          tp_pct: tpPct,
          add_pct: addPct,
          sl_pct: slPct,
          sl_full_pct: slFullPct
        };
      } catch (_) {}
    }));
    state.holdingsLiveTs = Date.now();
  } finally {
    state.holdingsLiveBusy = false;
    renderHoldingsView();
  }
}

async function fetchHoldingsData(silent = false) {
  if (!state.holdingsPin || !state.workerUrl) {
    renderHoldingsView();
    return;
  }
  if (!silent) {
    state.holdingsLoading = true;
    state.holdingsError = '';
    renderHoldingsView();
  }
  try {
    const base = state.workerUrl.replace(/\/+$/, '');
    const resp = await fetch(`${base}/holdings`, {
      headers: { 'X-Holdings-Pin': state.holdingsPin }
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 || resp.status === 403) {
      state.holdingsPin = '';
      safeWrite('daybook_v11_holdings_pin', '');
      state.holdingsData = null;
      state.holdingsError = 'PIN 번호가 올바르지 않습니다. 다시 입력해 주세요.';
    } else if (!resp.ok || data.ok === false) {
      state.holdingsError = data.error || `잔고 조회 실패 (HTTP ${resp.status})`;
    } else {
      state.holdingsData = data;
      state.holdingsError = '';
      enrichHoldingsLiveProfiles(!silent);
    }
  } catch (err) {
    if (!silent) state.holdingsError = '네트워크 오류: ' + String(err.message || err);
  } finally {
    state.holdingsLoading = false;
    renderHoldingsView();
  }
}

async function toggleLongTermHolding(code) {
  if (!state.holdingsPin || !state.workerUrl) return;
  try {
    const base = state.workerUrl.replace(/\/+$/, '');
    const resp = await fetch(`${base}/holdings/meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Holdings-Pin': state.holdingsPin
      },
      body: JSON.stringify({ toggle_code: String(code) })
    });
    const res = await resp.json().catch(() => ({}));
    if (resp.ok && res.ok && state.holdingsData) {
      state.holdingsData.meta = res.meta || state.holdingsData.meta;
      renderHoldingsView();
    } else {
      alert(res.error || '변경 실패');
    }
  } catch (err) {
    alert('변경 오류: ' + String(err.message || err));
  }
}

function jumpToStockAnalysis(query) {
  if (!query) return;
  state.tab = 'STOCK';
  state.stockQuery = query;
  safeWrite('daybook_v8_stock', query);
  const inp = document.getElementById('stock-search-input');
  if (inp) inp.value = query;
  scheduleLiveLoops();
  scrollViewToTop(false);
  fetchStockData(query, false);
}

function computeLiveSwingFromRows(code, payload, isUs) {
  const rows = Array.isArray(payload && payload.rows) ? payload.rows : [];
  if (rows.length < 20) return null;
  const closes = rows.map(r => Number(r[1])).filter(v => Number.isFinite(v) && v > 0);
  const highs = rows.map(r => Number(r[4] || r[1])).filter(v => Number.isFinite(v) && v > 0);
  const lows = rows.map(r => Number(r[5] || r[1])).filter(v => Number.isFinite(v) && v > 0);
  if (closes.length < 20) return null;

  const cur = closes[closes.length - 1];
  const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
  const ma10 = avg(closes.slice(-10));
  const ma20 = avg(closes.slice(-20));
  const ma60 = closes.length >= 60 ? avg(closes.slice(-60)) : avg(closes);
  const ma120 = closes.length >= 120 ? avg(closes.slice(-120)) : ma60;
  const aboveMa60 = cur >= ma60;
  const disp20 = ma20 > 0 ? Number((((cur / ma20) - 1) * 100).toFixed(2)) : 0;
  const hi52 = Math.max(...highs.slice(-252));
  const dd52 = hi52 > 0 ? Number((((cur / hi52) - 1) * 100).toFixed(2)) : 0;

  const trPcts = [];
  const startTr = Math.max(1, closes.length - 14);
  for (let i = startTr; i < closes.length; i++) {
    const pc = closes[i - 1];
    const h = highs[i] || closes[i];
    const l = lows[i] || closes[i];
    if (pc > 0 && h > 0 && l > 0) {
      const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      trPcts.push((tr / pc) * 100);
    }
  }
  const atr14 = Math.max(1.2, Math.min(6.5, trPcts.length ? avg(trPcts) : 2.8));
  const loBuf = Math.min(isUs ? 5.0 : 4.5, Math.max(1.0, atr14 * 0.65));
  const hiBuf = Math.min(isUs ? 3.8 : 3.5, Math.max(1.0, atr14 * 0.55));
  const stopBuf = Math.min(isUs ? 4.2 : 3.8, Math.max(0.8, atr14 * 0.55));

  const fmtPx = (v, mode) => isUs ? Number(v.toFixed(2)) : roundKrxJs(v, mode);
  const addLo = fmtPx(ma20 * (1 - loBuf / 100), 'down');
  const addHi = fmtPx(ma20 * (1 + hiBuf / 100), 'up');
  const stop60 = fmtPx(ma60 * (1 - stopBuf / 100), 'down');

  const riskPct = (stop60 > 0 && stop60 < cur) ? Math.max(4.5, Math.min(14.0, ((cur - stop60) / cur) * 100)) : Math.max(5.0, atr14 * 2.5);
  const tp2r = cur * (1 + Math.max(9.0, Math.min(28.0, riskPct * 2)) / 100);
  let tp1Px, tp1Note;
  if (hi52 >= cur * 1.07 && hi52 <= tp2r * 1.03) {
    tp1Px = fmtPx(hi52, 'down');
    tp1Note = '52주 고점 저항';
  } else {
    tp1Px = fmtPx(tp2r, 'up');
    tp1Note = '위험대비 2배(2R)';
  }
  if (tp1Px <= cur) tp1Px = fmtPx(cur * 1.10, 'up');
  const tp1Pct = Number((((tp1Px / cur) - 1) * 100).toFixed(1));

  let status = 'HOLD';
  let statusLabel = '● 추세 유지';
  let exitReason = '';
  if (!aboveMa60) {
    status = 'EXIT';
    statusLabel = '▼ 추세 이탈';
    exitReason = '60일선 이탈';
  } else if (disp20 >= 12.0) {
    status = 'OVERHEAT';
    statusLabel = '▲ 과열 주의';
    exitReason = `20일 이격 ${disp20 >= 0 ? '+' : ''}${disp20.toFixed(1)}%`;
  } else if (cur >= ma20 && ma20 >= ma60 && dd52 >= -18.0) {
    status = 'BUY';
    statusLabel = '★ 추세 양호';
  }

  return {
    code,
    price: cur,
    status,
    status_label: statusLabel,
    exit_reason: exitReason,
    add_buy_lo: addLo,
    add_buy_hi: addHi,
    tp1_price: tp1Px,
    tp1_pct: tp1Pct,
    tp1_note: tp1Note,
    stop_ma60: stop60,
    isLiveComputed: true,
    metrics: { ma10, ma20, ma60, ma120, disp20_pct: disp20, dd52_pct: dd52, atr14_pct: Number(atr14.toFixed(2)) },
  };
}

async function ensureHoldingsLiveSwing(targets) {
  if (!state.workerUrl || !Array.isArray(targets) || !targets.length) return;
  const todo = targets.filter(t => {
    const k = String(t.code || '').trim().toUpperCase();
    return k && !state.holdingsLiveSwing[k] && !state.holdingsLiveSwingFetching[k];
  });
  if (!todo.length) return;
  todo.forEach(t => { state.holdingsLiveSwingFetching[String(t.code).trim().toUpperCase()] = true; });
  let updated = false;
  await Promise.all(todo.map(async t => {
    const k = String(t.code).trim().toUpperCase();
    try {
      const res = await fetch(`${state.workerUrl}/stock?q=${encodeURIComponent(k)}`);
      if (res.ok) {
        const data = await res.json();
        const sw = computeLiveSwingFromRows(k, data, Boolean(t.isUs));
        if (sw) {
          state.holdingsLiveSwing[k] = sw;
          updated = true;
        } else {
          state.holdingsLiveSwing[k] = { unavailable: true };
        }
      } else {
        state.holdingsLiveSwing[k] = { unavailable: true };
      }
    } catch (_) {
      // 재시도 가능하도록 실패 시 영구 캐시하지 않음
    } finally {
      delete state.holdingsLiveSwingFetching[k];
    }
  }));
  if (updated && state.tab === 'HOLDINGS') renderHoldingsView();
}

function renderHoldingsView() {
  const box = document.getElementById('holdings-view');
  if (!box) return;
  const isHoldings = state.tab === 'HOLDINGS';
  box.classList.toggle('hidden', !isHoldings);
  if (!isHoldings) return;

  const c = getColors();
  const d = state.dark;
  const cardBg = c.card;
  const subBg = d ? '#1E293B' : '#F8FAFC';
  const borderCol = c.border;

  // 1) PIN 잠금 화면
  if (!state.holdingsPin) {
    box.innerHTML = `
      <div class="rounded-[24px] p-5 space-y-3 text-center" style="background:${cardBg}; border:1px solid ${borderCol};">
        <div class="text-2xl">🔒</div>
        <div class="text-[15px] font-black">내 보유종목 잠금</div>
        <div class="text-[12px] opacity-70 leading-relaxed">
          KB증권 실시간 잔고와 예약주문 가이드는<br>오라클 서버에 설정한 PIN 번호로 보호됩니다.
        </div>
        ${state.holdingsError ? `<div class="text-[11.5px] font-bold text-rose-500">${escHoldHtml(state.holdingsError)}</div>` : ''}
        <div class="flex items-center gap-2 max-w-[260px] mx-auto pt-1">
          <input id="holdings-pin-input" type="password" inputmode="numeric" placeholder="PIN 입력"
            class="flex-1 px-3 py-2.5 rounded-xl text-center text-[14px] font-black tracking-widest outline-none"
            style="background:${subBg}; border:1px solid ${borderCol}; color:${c.text};" />
          <button id="holdings-pin-submit" type="button"
            class="px-4 py-2.5 rounded-xl text-[12.5px] font-black shrink-0"
            style="background:${d ? '#F8FAFC' : '#111827'}; color:${d ? '#0F172A' : '#FFFFFF'};">열기</button>
        </div>
      </div>`;
    const inp = document.getElementById('holdings-pin-input');
    const btn = document.getElementById('holdings-pin-submit');
    const doUnlock = () => {
      const v = (inp.value || '').trim();
      if (!v) return;
      state.holdingsPin = v;
      safeWrite('daybook_v11_holdings_pin', v);
      fetchHoldingsData(false);
    };
    btn.addEventListener('click', doUnlock);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') doUnlock(); });
    return;
  }

  if (state.holdingsLoading && !state.holdingsData) {
    box.innerHTML = `
      <div class="rounded-[24px] p-6 text-center text-[13px] font-bold opacity-70" style="background:${cardBg}; border:1px solid ${borderCol};">
        💼 KB증권 잔고 및 관측소 점수를 불러오는 중...
      </div>`;
    return;
  }

  if (state.holdingsError && !state.holdingsData) {
    box.innerHTML = `
      <div class="rounded-[24px] p-5 space-y-3 text-center" style="background:${cardBg}; border:1px solid ${borderCol};">
        <div class="text-[13px] font-black text-rose-500">▼ ${escHoldHtml(state.holdingsError)}</div>
        <div class="flex justify-center gap-2">
          <button id="btn-hold-retry" class="px-4 py-2 rounded-xl text-[12px] font-black" style="background:${subBg}; border:1px solid ${borderCol};">다시 시도</button>
          <button id="btn-hold-lock" class="px-4 py-2 rounded-xl text-[12px] font-black" style="background:${subBg}; border:1px solid ${borderCol};">PIN 다시 입력</button>
        </div>
      </div>`;
    document.getElementById('btn-hold-retry').addEventListener('click', () => fetchHoldingsData(false));
    document.getElementById('btn-hold-lock').addEventListener('click', () => {
      state.holdingsPin = '';
      safeWrite('daybook_v11_holdings_pin', '');
      state.holdingsData = null;
      state.holdingsError = '';
      renderHoldingsView();
    });
    return;
  }

  if (!state.swingData && !state.swingLoading) {
    fetchSwingData(false);
  }
  const hd = state.holdingsData || {};
  const krAll = Array.isArray(hd.holdings) ? hd.holdings : [];
  const usAll = Array.isArray(hd.us_holdings) ? hd.us_holdings : [];
  const meta = hd.meta || {};
  const longSet = new Set(Array.isArray(meta.long_term) ? meta.long_term.map(String) : []);
  const profiles = hd.profiles || {};
  const updatedAt = hd.updated_at || '미상';
  const updatedTs = Number(hd.updated_ts || 0);
  const ageMin = updatedTs ? Math.floor((Date.now() / 1000 - updatedTs) / 60) : 999;
  const _kstH = new Date(Date.now() + 9 * 3600000);
  const _kstDow = _kstH.getUTCDay();
  const _kstMins = _kstH.getUTCHours() * 60 + _kstH.getUTCMinutes();
  const _inSyncWindow = (_kstDow >= 1 && _kstDow <= 5) && (_kstMins >= 480 && _kstMins <= 1210);
  const _hmOnly = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(updatedAt) ? updatedAt.slice(11, 16) : '';
  const syncBadge = ageMin <= 15
    ? `<span class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${d ? 'rgba(52,211,153,0.14)' : 'rgba(5,150,105,0.10)'}; color:${d ? '#6EE7B7' : '#059669'};">● 정상</span>`
    : (!_inSyncWindow
      ? `<span class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${subBg}; color:${d ? '#CBD5E1' : '#475569'}; border:1px solid ${borderCol};">🌙 장마감 기준${_hmOnly ? ' (' + _hmOnly + ')' : ''}</span>`
      : `<span class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${d ? 'rgba(251,146,60,0.16)' : 'rgba(234,88,12,0.10)'}; color:${d ? '#FDBA74' : '#C2410C'};">▼ ${ageMin}분 전</span>`);

  // 스윙 데이터 · 이벤트 · 위험도 컬러 산출 (상단 비중 바 + 개별 카드 통일)
  const swingByCode = { ...((state.swingData && state.swingData.by_code) || {}), ...((state.swingUsData && state.swingUsData.by_code) || {}) };
  if ((state.swingData || state.swingUsData) && !state.swingLoading) {
    const missingLiveTargets = [];
    usAll.forEach(h => {
      const cd = String(h.code || '').trim().toUpperCase();
      if (cd && !swingByCode[cd] && !state.holdingsLiveSwing[cd] && !state.holdingsLiveSwingFetching[cd]) {
        missingLiveTargets.push({ code: cd, isUs: true });
      }
    });
    krAll.forEach(h => {
      const cd = String(h.code || '').trim().toUpperCase();
      const nm = String(h.name || '');
      if (cd && !/(인버스|곱버스|레버리지|2X|2배)/i.test(nm) && !swingByCode[cd] && !state.holdingsLiveSwing[cd] && !state.holdingsLiveSwingFetching[cd]) {
        missingLiveTargets.push({ code: cd, isUs: false });
      }
    });
    if (missingLiveTargets.length) {
      ensureHoldingsLiveSwing(missingLiveTargets.slice(0, 8));
    }
  }
  const holdEvHistMap = mergeEventHistoryMaps(state.swingData && state.swingData.event_history, state.swingUsData && state.swingUsData.event_history);
  const holdHiddenEvs = loadHiddenEventIds();
  const holdEventsByCode = {};
  {
    const allEvs = [
      ...(Array.isArray(state.eventsData && state.eventsData.events) ? state.eventsData.events : []),
      ...loadUserEvents(),
    ];
    allEvs.forEach(ev => {
      if (!ev || holdHiddenEvs.has(String(ev.id || ''))) return;
      const dd = calcDDay(ev.event_date);
      if (dd === null || dd < 0 || dd > 60) return;
      (Array.isArray(ev.stocks) ? ev.stocks : []).forEach(st => {
        const cd = String((st && st.code) || '').trim().toUpperCase();
        if (!cd) return;
        if (!holdEventsByCode[cd]) holdEventsByCode[cd] = [];
        if (!holdEventsByCode[cd].some(x => String(x.ev.id) === String(ev.id))) {
          holdEventsByCode[cd].push({ ev, dDay: dd });
        }
      });
    });
    Object.values(holdEventsByCode).forEach(arr => arr.sort((a, b) => a.dDay - b.dDay));
  }

  const getHoldingRiskMeta = (code, avgP = 0, isUs = false, isLongTerm = false, liveCurP = 0) => {
    const cdKey = String(code || '').trim().toUpperCase();
    const liveSw = state.holdingsLiveSwing[cdKey];
    const sw = swingByCode[cdKey] || swingByCode[String(code)] || (liveSw && !liveSw.unavailable ? liveSw : null);
    const relEvs = holdEventsByCode[cdKey] || [];
    const inEvSell = relEvs.some(({ ev, dDay }) => {
      try { return Boolean(buildEventExitGuide(ev, dDay, holdEvHistMap[String(ev.id)], []).inSellWindow); } catch (_) { return false; }
    });
    let tier = 'neutral';
    if (sw) {
      const plan = computeSwingActionPlan(sw, avgP, liveCurP, isUs, isLongTerm, d, inEvSell);
      if (plan.effStatus === 'EXIT' || (isLongTerm && plan.severeDanger)) tier = 'danger';
      else if (plan.effStatus === 'OVERHEAT' || inEvSell || String(plan.tpTitle || '').includes('고점 경계 진입')) tier = 'warn';
      else if (plan.effStatus === 'BUY') tier = 'good';
    } else if (!isLongTerm && !isUs) {
      const prof = state.holdingsLiveProfiles[String(code)] || profiles[String(code)] || {};
      const sc = Number(prof.score || 0);
      if (sc < 0) tier = 'danger';
      else if (sc >= 40) tier = 'good';
    }
    const palette = {
      danger: {
        cardBorder: d ? 'rgba(248,113,113,0.34)' : 'rgba(220,38,38,0.28)',
        stripBg: d ? 'rgba(248,113,113,0.13)' : 'rgba(220,38,38,0.08)',
        stripBorder: d ? 'rgba(248,113,113,0.26)' : 'rgba(220,38,38,0.20)',
        dotCol: d ? '#F87171' : '#DC2626',
        textCol: d ? '#FCA5A5' : '#B91C1C',
      },
      warn: {
        cardBorder: d ? 'rgba(251,191,36,0.32)' : 'rgba(217,119,6,0.28)',
        stripBg: d ? 'rgba(251,191,36,0.12)' : 'rgba(217,119,6,0.08)',
        stripBorder: d ? 'rgba(251,191,36,0.24)' : 'rgba(217,119,6,0.20)',
        dotCol: d ? '#FBBF24' : '#D97706',
        textCol: d ? '#FDE68A' : '#B45309',
      },
      good: {
        cardBorder: d ? 'rgba(52,211,153,0.28)' : 'rgba(5,150,105,0.24)',
        stripBg: d ? 'rgba(52,211,153,0.11)' : 'rgba(5,150,105,0.07)',
        stripBorder: d ? 'rgba(52,211,153,0.22)' : 'rgba(5,150,105,0.18)',
        dotCol: d ? '#34D399' : '#059669',
        textCol: d ? '#6EE7B7' : '#047857',
      },
      neutral: {
        cardBorder: borderCol,
        stripBg: d ? 'rgba(148,163,184,0.10)' : 'rgba(100,116,139,0.07)',
        stripBorder: borderCol,
        dotCol: d ? '#94A3B8' : '#64748B',
        textCol: c.text,
      },
    };
    return { tier, ...palette[tier] };
  };

  // 총괄 집계 (국내)
  let totBuy = 0, totEval = 0;
  krAll.forEach(h => {
    totBuy += Number(h.buy_amt || (h.qty * h.avg_price) || 0);
    totEval += Number(h.eval_amt || (h.qty * (h.cur_price || h.avg_price)) || 0);
  });
  const totPnl = totEval - totBuy;
  const totPct = totBuy > 0 ? (totPnl / totBuy * 100) : 0;
  const totMark = totPnl > 0 ? '▲' : (totPnl < 0 ? '▼' : '●');
  const totColor = totPnl > 0 ? (d ? '#FB7185' : '#DC2626') : (totPnl < 0 ? (d ? '#60A5FA' : '#2563EB') : c.text);

  // 비중 바 (원색 무지개 대신 종목 위험도 기반 차분한 톤 · 같은 등급 복수 종목은 명도 차등)
  const tierBarShades = {
    danger: d ? ['#C25E66', '#9D4A52', '#D47B83'] : ['#D9656E', '#B85058', '#E48990'],
    warn: d ? ['#C7944A', '#A67A39', '#D9AE6C'] : ['#D49B42', '#B58130', '#E3B66B'],
    good: d ? ['#4A9B82', '#3A7F6A', '#67B39C'] : ['#3B967A', '#2E7D65', '#5EB097'],
    neutral: d ? ['#647B99', '#50647F', '#7E95B3'] : ['#64748B', '#475569', '#8295AD'],
  };
  const tierUseCount = { danger: 0, warn: 0, good: 0, neutral: 0 };
  const sortedByVal = [...krAll].sort((a, b) => (b.eval_amt || 0) - (a.eval_amt || 0));
  const weightItems = sortedByVal.map(h => {
    const isLt = longSet.has(String(h.code));
    const rm = getHoldingRiskMeta(h.code, Number(h.avg_price || 0), false, isLt, Number(h.cur_price || h.avg_price || 0));
    const idxInTier = tierUseCount[rm.tier] || 0;
    tierUseCount[rm.tier] = idxInTier + 1;
    const shades = tierBarShades[rm.tier] || tierBarShades.neutral;
    const segCol = shades[idxInTier % shades.length];
    const w = totEval > 0 ? ((h.eval_amt || 0) / totEval * 100) : 0;
    return { h, w, segCol, tier: rm.tier };
  });
  const weightBarSegs = weightItems.map(({ h, w, segCol }) => {
    const barW = Math.max(3, w);
    return `<div class="rounded-sm" style="width:${barW.toFixed(1)}%; background:${segCol};" title="${escHoldHtml(h.name)} ${w.toFixed(0)}%"></div>`;
  }).join('');
  const weightLegends = weightItems.slice(0, 6).map(({ h, w, segCol }) => {
    return `<span class="inline-flex items-center gap-1 text-[10.5px] font-bold opacity-80"><span class="w-2 h-2 rounded-full inline-block" style="background:${segCol};"></span>${escHoldHtml(h.name)} ${w.toFixed(0)}%</span>`;
  }).join('');

  const shortList = krAll.filter(h => !longSet.has(String(h.code)));
  const longList = krAll.filter(h => longSet.has(String(h.code)));

  // 단타 카드 렌더러
  const renderShortCard = (h) => {
    const code = String(h.code);
    const name = escHoldHtml(h.name);
    const qty = Number(h.qty || 0);
    const avgP = Number(h.avg_price || 0);
    const curP = Number(h.cur_price || avgP);
    const buyAmt = Number(h.buy_amt || qty * avgP);
    const pnlAmt = Number(h.pnl_amt != null ? h.pnl_amt : (curP - avgP) * qty);
    const pnlPct = avgP > 0 ? ((curP - avgP) / avgP * 100) : 0;
    const mark = pnlPct > 0 ? '▲' : (pnlPct < 0 ? '▼' : '●');
    const pCol = pnlPct > 0 ? (d ? '#FB7185' : '#DC2626') : (pnlPct < 0 ? (d ? '#60A5FA' : '#2563EB') : c.text);

    const tr = getTrancheInfoJs(buyAmt);
    const prof = state.holdingsLiveProfiles[code] || profiles[code] || {};
    const sc = Number.isFinite(Number(prof.score)) ? Number(prof.score) : 0;
    const grade = prof.grade || (sc >= 40 ? '강세' : (sc >= 0 ? '중립' : '하락주의!'));
    const atr = Number(prof.atr_pct || 3.1);
    const moodPct = Number(prof.mood_pct || 0);
    const gapPct = Number(prof.expected_gap_pct || 0);
    const allowAdd = prof.allow_add !== false;
    const tpPct = Number(prof.tp_pct || 2.5);
    const addPct = Number(prof.add_pct || 2.5);
    const slPct = Number(prof.sl_pct || 5.0);
    const slFullPct = Number(prof.sl_full_pct || 3.5);
    const expOpen = roundKrxJs(curP * (1 + gapPct / 100), 'nearest');

    // 예약가 계산 (portfolio_watch.py와 동일 로직)
    let tpP, tpLabel, slP, slLabel;
    if (sc <= -20 || gapPct <= -1.0) {
      tpP = roundKrxJs(Math.max(avgP * 1.005, expOpen * 1.020), 'up');
      tpLabel = '반등탈출';
      const cut = tr.nextN === 0 ? slFullPct : slPct;
      slP = roundKrxJs(Math.min(avgP, expOpen) * (1 - cut / 100 * 0.7), 'down');
      slLabel = '손절선';
    } else if (curP >= avgP * (1 + tpPct / 100 * 0.8)) {
      tpP = roundKrxJs(curP * (1 + tpPct / 100), 'up');
      tpLabel = `익절(+${tpPct.toFixed(1)}%)`;
      const slDrop = Math.max(1.2, Math.round(atr * 4.5) / 10);
      slP = roundKrxJs(curP * (1 - slDrop / 100), 'down');
      slLabel = '수익지킴';
    } else {
      tpP = roundKrxJs(avgP * (1 + tpPct / 100), 'up');
      tpLabel = `익절(+${tpPct.toFixed(1)}%)`;
      const cut = tr.nextN === 0 ? slFullPct : slPct;
      slP = roundKrxJs(avgP * (1 - cut / 100), 'down');
      slLabel = `손절(-${cut.toFixed(1)}%)`;
    }

    let addP = 0, addQty = 0;
    if (tr.nextN && allowAdd) {
      addP = curP <= avgP * (1 - addPct / 100)
        ? roundKrxJs(curP * (1 - Math.max(1.5, addPct * 0.65) / 100), 'down')
        : roundKrxJs(avgP * (1 - addPct / 100), 'down');
      addQty = addP > 0 ? Math.max(1, Math.floor(tr.nextAmt / addP)) : 0;
    }

    // 가격 위치 바 (slP ~ tpP 사이 현재가 위치)
    const span = Math.max(1, tpP - slP);
    const curPos = Math.max(2, Math.min(98, ((curP - slP) / span) * 100));
    const avgPos = Math.max(2, Math.min(98, ((avgP - slP) / span) * 100));

    // 오버나잇 판정
    let ovBadge = '● [보유/관망]';
    if (pnlPct >= 0.5) ovBadge = '▲ [당일 익절 권장]';
    else if (pnlPct <= -slPct) ovBadge = '▼ [비중 축소/손절 권장]';
    else if (sc >= 30) ovBadge = '● [오버나잇 고려 가능]';
    else if (sc < 0) ovBadge = '▼ [당일 정리/축소 권장]';

    const scMark = sc >= 40 ? '★' : (sc >= 0 ? '●' : '▼');
    const scBg = sc >= 40 ? (d ? 'rgba(16,185,129,0.14)' : 'rgba(5,150,105,0.10)') : (sc < 0 ? (d ? 'rgba(244,63,94,0.14)' : 'rgba(220,38,38,0.09)') : subBg);
    const scCol = sc >= 40 ? (d ? '#6EE7B7' : '#059669') : (sc < 0 ? (d ? '#FCA5A5' : '#DC2626') : c.muted);

    // 물타기 시뮬레이터
    const simOpen = Boolean(state.holdingsSimOpen[code]);
    const simAmt = Number(state.holdingsSimAmt[code] || (tr.nextAmt || 1500000));
    const simAddQty = curP > 0 ? Math.max(1, Math.floor(simAmt / curP)) : 0;
    const simNewAvg = (qty + simAddQty) > 0 ? ((buyAmt + simAddQty * curP) / (qty + simAddQty)) : avgP;
    const simNeedPct = curP > 0 ? ((simNewAvg - curP) / curP * 100) : 0;

    const shortRisk = getHoldingRiskMeta(code, avgP, false, false, curP);
    return `
      <div class="rounded-[22px] p-4 space-y-2.5" style="background:${cardBg}; border:1px solid ${shortRisk.cardBorder};">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[14.5px] font-black">${mark} ${name}</span>
              <span class="text-[11px] font-bold opacity-55 tabular">${code}</span>
              <span class="px-1.5 py-0.5 rounded-md text-[10px] font-black" style="background:${scBg}; color:${scCol};">${scMark} ${sc >= 0 ? '+' : ''}${sc} [${escHoldHtml(grade)}]</span>
            </div>
            <div class="text-[11.5px] font-semibold opacity-70 tabular mt-0.5">
              ${qty}주 · 평단 ${fmtWonJs(avgP)} · 현재 ${fmtWonJs(curP)}
            </div>
          </div>
          <div class="text-right shrink-0">
            <div class="text-[15px] font-black tabular" style="color:${pCol};">${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%</div>
            <div class="text-[11px] font-bold tabular opacity-75">${pnlAmt >= 0 ? '+' : ''}${Math.round(pnlAmt).toLocaleString('ko-KR')}원</div>
          </div>
        </div>

        <!-- 500만 차수 게이지 -->
        <div class="space-y-1">
          <div class="flex items-center justify-between text-[10.5px] font-bold opacity-75">
            <span>매입 ${fmtManJs(buyAmt)} / 500만 (${tr.stage})</span>
            <span>${tr.nextN ? `다음 ${tr.nextN}차 ${fmtManJs(tr.nextAmt)} 가능` : '한도 도달 (추가 금지)'}</span>
          </div>
          <div class="h-1.5 rounded-full overflow-hidden" style="background:${subBg};">
            <div class="h-full rounded-full" style="width:${tr.pct}%; background:${tr.nextN ? (d ? '#64748B' : '#475569') : '#D97706'};"></div>
          </div>
        </div>

        <!-- 가격 위치 바 -->
        <div class="pt-1 space-y-1">
          <div class="relative h-2.5 rounded-full" style="background:${subBg}; border:1px solid ${borderCol};">
            <div class="absolute top-0 bottom-0 w-0.5 opacity-50" style="left:${avgPos.toFixed(1)}%; background:${c.text};" title="평단가"></div>
            <div class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2" style="left:${curPos.toFixed(1)}%; background:${pCol}; border-color:${cardBg};" title="현재가"></div>
          </div>
          <div class="flex justify-between text-[10px] font-bold opacity-65 tabular">
            <span>▼ ${fmtWonJs(slP)}</span>
            <span>평단 ${fmtWonJs(avgP)}</span>
            <span>★ ${fmtWonJs(tpP)}</span>
          </div>
        </div>

        <!-- KRX 호가단위 예약주문가 3칸 -->
        <div class="grid grid-cols-3 gap-1.5 text-center">
          <div class="rounded-xl p-2" style="background:${subBg};">
            <div class="text-[10px] font-bold opacity-65">${tpLabel}</div>
            <div class="text-[12px] font-black tabular mt-0.5">${fmtWonJs(tpP)}</div>
          </div>
          <div class="rounded-xl p-2" style="background:${subBg};">
            <div class="text-[10px] font-bold opacity-65">${!tr.nextN ? '추가매수' : (!allowAdd ? '물타기 보류' : `${tr.nextN}차 매수`)}</div>
            <div class="text-[11.5px] font-black tabular mt-0.5">${addP > 0 ? `${fmtWonJs(addP)} (${addQty}주)` : '금지'}</div>
          </div>
          <div class="rounded-xl p-2" style="background:${subBg};">
            <div class="text-[10px] font-bold opacity-65">${slLabel}</div>
            <div class="text-[12px] font-black tabular mt-0.5">${fmtWonJs(slP)}</div>
          </div>
        </div>

        <!-- 오버나잇 판정 & 야간선물 요약 -->
        <div class="flex items-center justify-between text-[11px] font-bold px-2.5 py-1.5 rounded-xl" style="background:${subBg};">
          <span>${ovBadge}</span>
          <span class="opacity-70 tabular">${prof.isLiveModel ? `예상시가 ${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}%` : `미국/선물 ${moodPct >= 0 ? '+' : ''}${moodPct.toFixed(1)}%`} · ATR ${atr.toFixed(1)}%</span>
        </div>

        <!-- 액션 버튼 -->
        <div class="flex items-center gap-1.5 pt-0.5">
          <button data-sim-toggle="${code}" class="flex-1 py-1.5 rounded-xl text-[11px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">🧮 물타기 계산</button>
          <button data-jump-stock="${code}" class="flex-1 py-1.5 rounded-xl text-[11px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">📊 정밀분석 →</button>
          <button data-toggle-lt="${code}" class="px-2.5 py-1.5 rounded-xl text-[10.5px] font-extrabold opacity-80" style="background:${subBg}; border:1px solid ${borderCol};">🏦 장기전환</button>
        </div>

        ${simOpen ? `
          <div class="rounded-2xl p-3 space-y-2 mt-1" style="background:${subBg}; border:1px dashed ${borderCol};">
            <div class="flex items-center justify-between">
              <span class="text-[11.5px] font-black">🧮 현재가(${fmtWonJs(curP)}) 기준 물타기 시뮬레이터</span>
              <div class="flex gap-1">
                <button data-sim-preset="${code}:1500000" class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${cardBg}; border:1px solid ${borderCol};">150만</button>
                <button data-sim-preset="${code}:2000000" class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${cardBg}; border:1px solid ${borderCol};">200만</button>
              </div>
            </div>
            <div class="text-[11.5px] font-semibold tabular leading-relaxed">
              · 추가 투입: <b>${fmtManJs(simAmt)}원</b> (약 ${simAddQty}주)<br>
              · 물타기 후 새 평단: <b>${fmtWonJs(simNewAvg)}</b> (총 ${qty + simAddQty}주)<br>
              · 본전까지 필요 상승률: <b>${simNeedPct >= 0 ? '+' : ''}${simNeedPct.toFixed(2)}%</b>
            </div>
          </div>` : ''}
        ${renderSwingBadgeForHolding(code, avgP, false, false, curP)}
      </div>`;
  };

  const renderSwingBadgeForHolding = (code, avgP = 0, isUs = false, isLongTerm = false, liveCurP = 0) => {
    const cdKey = String(code || '').trim().toUpperCase();
    const liveSw = state.holdingsLiveSwing[cdKey];
    const sw = swingByCode[cdKey] || swingByCode[String(code)] || (liveSw && !liveSw.unavailable ? liveSw : null);
    const relEvs = holdEventsByCode[cdKey] || [];
    if (!sw && !relEvs.length) {
      if (state.holdingsLiveSwingFetching[cdKey]) {
        return `<div class="mt-2 px-2.5 py-1.5 rounded-xl text-[10px] font-bold opacity-60" style="background:${subBg}; border:1px solid ${borderCol};">📈 실시간 스윙 기준선 계산 중...</div>`;
      }
      return '';
    }

    let outHtml = '';
    if (sw) {
      const inEvSell = relEvs.some(({ ev, dDay }) => {
        try { return Boolean(buildEventExitGuide(ev, dDay, holdEvHistMap[String(ev.id)], []).inSellWindow); } catch (_) { return false; }
      });
      const plan = computeSwingActionPlan(sw, avgP, liveCurP, isUs, isLongTerm, d, inEvSell);
      const rm = getHoldingRiskMeta(code, avgP, isUs, isLongTerm, liveCurP);
      // 위험도 기반 차분한 반투명 틴트 + 좌측 포인트 바(3px)로 한눈에 위험/양호 구분
      const stripBg = rm.stripBg;
      const dotCol = rm.dotCol;
      const fg = rm.textCol;
      const dlt = sw.score_delta !== null && sw.score_delta !== undefined && sw.score_delta !== 0 ? ` (${sw.score_delta > 0 ? '+' : ''}${sw.score_delta})` : '';
      const cleanStatusLbl = String(plan.effStatusLbl || '').replace(/^[●○]\s*/, '');
      const headLbl = sw.isLiveComputed
        ? `실시간 · ${escHoldHtml(cleanStatusLbl)}${escHoldHtml(plan.effExtra)}`
        : `스윙 ${sw.score}점${dlt} · ${escHoldHtml(cleanStatusLbl)}${escHoldHtml(plan.effExtra)}`;

      const isPeakAlert = String(plan.tpTitle || '').includes('고점 경계 진입');
      const isDangerExit = isLongTerm && plan.severeDanger;
      const isPeakGuard = String(plan.slTitle || '').includes('고점 지킴선');
      const tpValCol = isPeakAlert
        ? (d ? '#FBBF24' : '#D97706')
        : (isDangerExit ? (d ? '#FCA5A5' : '#DC2626') : c.text);
      const slValCol = isDangerExit
        ? (d ? '#FCA5A5' : '#DC2626')
        : (isPeakGuard ? (d ? '#FBBF24' : '#D97706') : c.text);

      const box1Html = isDangerExit
        ? `<div class="text-[9px] font-bold opacity-55">추가매수</div>
           <div class="font-black mt-0.5 leading-tight" style="color:${d ? '#FCA5A5' : '#DC2626'};">보류 권장</div>
           <div class="text-[8.5px] font-bold opacity-55 mt-0.5 truncate">추세 회복 후</div>`
        : `<div class="text-[9px] font-bold opacity-55">20일선 추가매수</div>
           <div class="font-black mt-0.5 leading-tight" style="color:${c.text};">${fmtSwingPx(sw.add_buy_lo, isUs)}<br/>~ ${fmtSwingPx(sw.add_buy_hi, isUs)}</div>`;

      const holdSecHtml = (isUs && sw.sec && ['DANGER', 'CAUTION', 'POSITIVE'].includes(String(sw.sec.status || '').toUpperCase()))
        ? renderUsSecStripHtml(sw.sec, d)
        : '';

      outHtml += `
        <div class="mt-2 rounded-2xl p-2.5 space-y-2 tabular" style="background:${subBg}; border:1px solid ${borderCol};">
          <div class="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[10.5px] font-extrabold" style="background:${stripBg}; border:1px solid ${rm.stripBorder}; color:${fg};">
            <span class="flex items-center gap-1.5 min-w-0">
              <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${dotCol};"></span>
              <span class="truncate">${headLbl}</span>
            </span>
            <span class="text-[9.5px] font-bold opacity-70 shrink-0">${escHoldHtml(plan.tp1Note || '4~12주')}</span>
          </div>
          ${holdSecHtml}
          <div class="grid grid-cols-3 gap-1.5 text-[10px]">
            <div class="p-2 rounded-xl" style="background:${cardBg}; border:1px solid ${borderCol};">
              ${box1Html}
            </div>
            <div class="p-2 rounded-xl" style="background:${cardBg}; border:1px solid ${borderCol};">
              <div class="text-[9px] font-bold opacity-55">${plan.tpTitle}</div>
              <div class="font-black mt-0.5 leading-tight" style="color:${tpValCol};">${plan.tp1Px > 0 ? fmtSwingPx(plan.tp1Px, isUs) : '-'}</div>
              <div class="text-[8.5px] font-bold opacity-55 mt-0.5 truncate">${escHoldHtml(plan.tpPnlTxt)}</div>
            </div>
            <div class="p-2 rounded-xl" style="background:${cardBg}; border:1px solid ${borderCol};">
              <div class="text-[9px] font-bold opacity-55">${plan.slTitle}</div>
              <div class="font-black mt-0.5 leading-tight" style="color:${slValCol};">${plan.slPx > 0 ? fmtSwingPx(plan.slPx, isUs) : '-'}</div>
              <div class="text-[8.5px] font-bold opacity-55 mt-0.5 truncate">${escHoldHtml(plan.slSub)}</div>
            </div>
          </div>
        </div>`;
    }

    if (relEvs.length) {
      outHtml += relEvs.slice(0, 2).map(({ ev, dDay }) => {
        const dLbl = dDay === 0 ? 'D-Day' : `D-${dDay}`;
        const evExit = buildEventExitGuide(ev, dDay, holdEvHistMap[String(ev.id)], []);
        const hiBorder = evExit.inSellWindow ? (d ? 'rgba(251,113,133,0.45)' : '#FDA4AF') : borderCol;
        const hiBg = evExit.inSellWindow ? (d ? 'rgba(244,63,94,0.08)' : '#FFF1F2') : subBg;
        const tagCol = evExit.inSellWindow ? (d ? '#FCA5A5' : '#BE123C') : c.muted;
        return `
          <div class="mt-2 rounded-2xl p-2.5 space-y-1 text-[10.5px] leading-relaxed" style="background:${hiBg}; border:1px solid ${hiBorder};">
            <div class="flex items-center justify-between gap-1.5 flex-wrap">
              <span class="font-black truncate">🗓 ${escHoldHtml(ev.title)} <span class="opacity-65 tabular">(${dLbl} · ${escHoldHtml(String(ev.event_date || '').slice(5))})</span></span>
              ${evExit.inSellWindow ? `<span class="px-1.5 py-0.5 rounded-md text-[9px] font-black" style="background:${d ? 'rgba(244,63,94,0.2)' : '#FFE4E6'}; color:${d ? '#FCA5A5' : '#BE123C'};">매도 창구</span>` : (evExit.winTxt ? `<span class="text-[9.5px] font-bold tabular opacity-70" style="color:${tagCol};">창구 ${escHoldHtml(evExit.winTxt)}</span>` : '')}
            </div>
            <div class="text-[10px] font-semibold opacity-75">${escHoldHtml(evExit.patternTxt)}</div>
            <div class="text-[10px] font-bold opacity-90">→ ${escHoldHtml(evExit.actionTxt)}</div>
          </div>`;
      }).join('');
    }
    return outHtml;
  };

  // 장기보유 카드 렌더러
  const renderLongCard = (h) => {
    const code = String(h.code);
    const name = escHoldHtml(h.name);
    const qty = Number(h.qty || 0);
    const avgP = Number(h.avg_price || 0);
    const curP = Number(h.cur_price || avgP);
    const buyAmt = Number(h.buy_amt || qty * avgP);
    const pnlAmt = Number(h.pnl_amt != null ? h.pnl_amt : (curP - avgP) * qty);
    const pnlPct = avgP > 0 ? ((curP - avgP) / avgP * 100) : 0;
    const mark = pnlPct > 0 ? '▲' : (pnlPct < 0 ? '▼' : '●');
    const pCol = pnlPct > 0 ? (d ? '#FB7185' : '#DC2626') : (pnlPct < 0 ? (d ? '#60A5FA' : '#2563EB') : c.text);
    const ltRisk = getHoldingRiskMeta(code, avgP, false, true, curP);

    return `
      <div class="rounded-[20px] p-3.5 space-y-2" style="background:${cardBg}; border:1px solid ${ltRisk.cardBorder};">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[13.5px] font-black truncate">${mark} ${name} <span class="text-[10.5px] font-bold opacity-55">${code}</span></div>
            <div class="text-[11px] font-semibold opacity-70 tabular">${qty}주 · 평단 ${fmtWonJs(avgP)} · 현재 ${fmtWonJs(curP)} (${fmtManJs(buyAmt)})</div>
          </div>
          <div class="text-right shrink-0">
            <div class="text-[14px] font-black tabular" style="color:${pCol};">${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%</div>
            <div class="text-[10.5px] font-bold tabular opacity-70">${pnlAmt >= 0 ? '+' : ''}${Math.round(pnlAmt).toLocaleString('ko-KR')}원</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <button data-jump-stock="${code}" class="flex-1 py-1.5 rounded-xl text-[11px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">📊 정밀분석 →</button>
          <button data-toggle-lt="${code}" class="px-3 py-1.5 rounded-xl text-[10.5px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">⚡ 단타로 복귀</button>
        </div>
        ${renderSwingBadgeForHolding(code, avgP, false, true, curP)}
      </div>`;
  };

  // 미국 보유주식 카드 렌더러
  const renderUsCard = (h) => {
    const ticker = escHoldHtml(h.code);
    const name = escHoldHtml(h.name || h.code);
    const qty = Number(h.qty || 0);
    const avgP = Number(h.avg_price || 0);
    const curP = Number(h.cur_price || avgP);
    const pnlPct = Number(h.pnl_pct != null ? h.pnl_pct : (avgP > 0 ? (curP - avgP) / avgP * 100 : 0));
    const pnlUsd = (curP - avgP) * qty;
    const mark = pnlPct > 0 ? '▲' : (pnlPct < 0 ? '▼' : '●');
    const pCol = pnlPct > 0 ? (d ? '#FB7185' : '#DC2626') : (pnlPct < 0 ? (d ? '#60A5FA' : '#2563EB') : c.text);
    const usRisk = getHoldingRiskMeta(h.code, avgP, true, true, curP);

    return `
      <div class="rounded-[20px] p-3.5 space-y-1.5" style="background:${cardBg}; border:1px solid ${usRisk.cardBorder};">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[13.5px] font-black truncate">${mark} ${ticker} <span class="text-[11px] font-bold opacity-60">${name}</span></div>
            <div class="text-[11px] font-semibold opacity-70 tabular">${qty}주 · 평단 $${avgP.toFixed(2)} · 현재 $${curP.toFixed(2)}</div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <div class="text-right">
              <div class="text-[13.5px] font-black tabular" style="color:${pCol};">${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%</div>
              <div class="text-[10.5px] font-bold tabular opacity-70">${pnlUsd >= 0 ? '+' : ''}$${pnlUsd.toFixed(1)}</div>
            </div>
            <button data-jump-stock="${ticker}" class="px-2.5 py-1.5 rounded-xl text-[10.5px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">분석 →</button>
          </div>
        </div>
        ${renderSwingBadgeForHolding(h.code, avgP, true, true, curP)}
      </div>`;
  };

  box.innerHTML = `
    <!-- 계좌 총괄 헤더 -->
    <div class="rounded-[26px] p-4 space-y-3" style="background:${cardBg}; border:1px solid ${borderCol};">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <span class="text-[14px] font-black">💼 KB증권 실시간 보유</span>
          ${syncBadge}
        </div>
        <div class="flex items-center gap-1.5">
          <button id="btn-hold-sync" class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">🔄 갱신</button>
          <button id="btn-hold-lock2" class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold" style="background:${subBg}; border:1px solid ${borderCol};">🔒</button>
        </div>
      </div>

      <div class="grid grid-cols-3 gap-2">
        <div class="rounded-2xl p-2.5" style="background:${subBg};">
          <div class="text-[10.5px] font-bold opacity-65">국내 매입</div>
          <div class="text-[14px] font-black tabular mt-0.5">${fmtManJs(totBuy)}원</div>
        </div>
        <div class="rounded-2xl p-2.5" style="background:${subBg};">
          <div class="text-[10.5px] font-bold opacity-65">국내 평가</div>
          <div class="text-[14px] font-black tabular mt-0.5">${fmtManJs(totEval)}원</div>
        </div>
        <div class="rounded-2xl p-2.5" style="background:${subBg};">
          <div class="text-[10.5px] font-bold opacity-65">평가 손익</div>
          <div class="text-[13.5px] font-black tabular mt-0.5" style="color:${totColor};">${totMark} ${totPct >= 0 ? '+' : ''}${totPct.toFixed(2)}%</div>
        </div>
      </div>

      ${krAll.length ? `
        <div class="space-y-1.5">
          <div class="h-2 rounded-full overflow-hidden flex gap-1" style="background:${subBg};">${weightBarSegs}</div>
          <div class="flex flex-wrap gap-x-2.5 gap-y-1">${weightLegends}</div>
        </div>` : ''}

      <div class="text-[10.5px] font-semibold opacity-55 tabular">마지막 KB 동기화: ${escHoldHtml(updatedAt)} · ${state.holdingsLiveBusy ? "실시간 모델 계산 중..." : (Object.keys(state.holdingsLiveProfiles).length ? "● 정밀분석 동일 모델 적용" : "캐시 점수")}</div>
    </div>

    <!-- 보유 필터: 전체 | 단타 | 장기·스윙 -->
    <div class="flex items-center gap-1.5 px-0.5">
      ${[
        ['ALL', `전체 (${shortList.length + longList.length})`],
        ['SHORT', `⚡ 단타 (${shortList.length})`],
        ['LONG', `📈 장기·스윙 (${longList.length})`],
      ].map(([k, lbl]) => {
        const on = (state.holdingsFilter || 'ALL') === k;
        return `<button type="button" data-hold-filter="${k}" class="px-3 py-1.5 rounded-xl text-[11px] font-black transition-colors" style="background:${on ? (d ? '#F8FAFC' : '#111827') : cardBg}; color:${on ? (d ? '#0F172A' : '#FFFFFF') : c.muted}; border:1px solid ${borderCol};">${lbl}</button>`;
      }).join('')}
    </div>

    <!-- 섹션 1: 단타 관리 -->
    <div class="space-y-2.5 ${(state.holdingsFilter || 'ALL') === 'LONG' ? 'hidden' : ''}">
      <div class="flex items-center justify-between px-1">
        <span class="text-[12.5px] font-black">⚡ 단타 관리 · 500만 룰 (${shortList.length}종목)</span>
        <span class="text-[10.5px] font-bold opacity-65">자동코칭 알림 ON</span>
      </div>
      ${shortList.length ? shortList.map(renderShortCard).join('') : `<div class="rounded-[20px] p-4 text-center text-[12px] font-bold opacity-60" style="background:${cardBg}; border:1px solid ${borderCol};">단타 관리 중인 종목이 없습니다.</div>`}
    </div>

    <!-- 섹션 2: 장기보유 -->
    <div class="space-y-2 ${(state.holdingsFilter || 'ALL') === 'SHORT' ? 'hidden' : ''}">
      <div class="flex items-center justify-between px-1">
        <span class="text-[12.5px] font-black">🏦 장기보유 (${longList.length}종목)</span>
        <span class="text-[10.5px] font-bold opacity-65">1분 감시·오버나잇 알림 제외</span>
      </div>
      ${longList.length ? longList.map(renderLongCard).join('') : `<div class="rounded-[20px] p-3.5 text-center text-[11.5px] font-bold opacity-55" style="background:${cardBg}; border:1px solid ${borderCol};">위 종목 카드에서 [🏦 장기전환]을 누르면 자동코칭 알림에서 제외됩니다.</div>`}
    </div>

    <!-- 섹션 3: 미국 보유 -->
    <div class="space-y-2">
      <div class="flex items-center justify-between px-1">
        <span class="text-[12.5px] font-black">🌐 미국 보유 주식 (${usAll.length}종목)</span>
        <span class="text-[10.5px] font-bold opacity-65">USD 기준</span>
      </div>
      ${usAll.length ? usAll.map(renderUsCard).join('') : `<div class="rounded-[20px] p-3.5 text-center text-[11.5px] font-bold opacity-55" style="background:${cardBg}; border:1px solid ${borderCol};">미국 보유주식이 없거나 갤럭시 kb_sync.py 업데이트 후 표시됩니다.</div>`}
    </div>
  `;

  // 이벤트 바인딩
  const syncBtn = document.getElementById('btn-hold-sync');
  if (syncBtn) syncBtn.addEventListener('click', () => fetchHoldingsData(false));
  const lockBtn = document.getElementById('btn-hold-lock2');
  if (lockBtn) lockBtn.addEventListener('click', () => {
    state.holdingsPin = '';
    safeWrite('daybook_v11_holdings_pin', '');
    state.holdingsData = null;
    renderHoldingsView();
  });
  box.querySelectorAll('[data-hold-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.holdingsFilter = btn.dataset.holdFilter || 'ALL';
      renderHoldingsView();
    });
  });
  box.querySelectorAll('[data-toggle-lt]').forEach(btn => {
    btn.addEventListener('click', () => toggleLongTermHolding(btn.dataset.toggleLt));
  });
  box.querySelectorAll('[data-jump-stock]').forEach(btn => {
    btn.addEventListener('click', () => jumpToStockAnalysis(btn.dataset.jumpStock));
  });
  box.querySelectorAll('[data-sim-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.simToggle;
      state.holdingsSimOpen[code] = !state.holdingsSimOpen[code];
      renderHoldingsView();
    });
  });
  box.querySelectorAll('[data-sim-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [code, amt] = btn.dataset.simPreset.split(':');
      state.holdingsSimAmt[code] = Number(amt);
      renderHoldingsView();
    });
  });
}

function initV8() {
  bindEvents();
  bindAlertsEvents();
  computeActiveIndex();
  renderAll();
  fetchLiveMarketData(true);
  fetchAlertsFeed(false, true);
  refreshPushStatus();
  scheduleLiveLoops();
  try {
    const sp = new URLSearchParams(window.location.search);
    const openStock = (sp.get('stock') || '').trim();
    if (openStock) {
      jumpToStockAnalysis(openStock);
    }
  } catch (_) {}
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initV8);
} else {
  initV8();
}


// ============================================================
// Swing / Mid-Long Term Scoreboard & Event Radar (v11.19.0)
// ============================================================
const USER_EVENTS_KEY = 'daybook_v11_user_events';

function loadUserEvents() {
  try {
    const raw = safeRead(USER_EVENTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveUserEvents(arr) {
  safeWrite(USER_EVENTS_KEY, JSON.stringify(Array.isArray(arr) ? arr : []));
}

const PINNED_EVENTS_KEY = 'daybook_v11_pinned_events';

function loadPinnedEvents() {
  try {
    const raw = safeRead(PINNED_EVENTS_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  } catch (_) {
    return {};
  }
}

function savePinnedEvents(obj) {
  safeWrite(PINNED_EVENTS_KEY, JSON.stringify(obj && typeof obj === 'object' ? obj : {}));
}

const HIDDEN_EVENTS_KEY = 'daybook_v11_hidden_events';

function loadHiddenEventIds() {
  try {
    const raw = safeRead(HIDDEN_EVENTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch (_) {
    return new Set();
  }
}

function saveHiddenEventIds(setObj) {
  safeWrite(HIDDEN_EVENTS_KEY, JSON.stringify(Array.from(setObj || [])));
}

async function fetchSwingData(force = false) {
  if (state.swingLoading) return;
  if (!force && (state.swingData || state.swingUsData)) return;
  state.swingLoading = true;
  state.swingError = '';
  if (state.tab === 'SWING') renderSwingView();
  try {
    const ts = Date.now();
    const [sRes, uRes, eRes] = await Promise.all([
      fetch(`swing.json?t=${ts}`).catch(() => null),
      fetch(`swing_us.json?t=${ts}`).catch(() => null),
      fetch(`events.json?t=${ts}`).catch(() => null),
    ]);
    let anyLoaded = false;
    if (sRes && sRes.ok) {
      state.swingData = await sRes.json();
      anyLoaded = true;
    }
    if (uRes && uRes.ok) {
      state.swingUsData = await uRes.json();
      anyLoaded = true;
    }
    if (!anyLoaded) {
      state.swingError = 'swing.json / swing_us.json이 아직 생성되지 않았습니다. GitHub Actions에서 스윙 스캐너를 1회 실행해 주세요.';
    }
    if (eRes && eRes.ok) {
      state.eventsData = await eRes.json();
    }
  } catch (err) {
    state.swingError = err && err.message ? err.message : '스윙 점수판 데이터를 불러오지 못했습니다.';
  } finally {
    state.swingLoading = false;
    if (state.tab === 'SWING') renderSwingView();
    if (state.tab === 'HOLDINGS') renderHoldingsView();
  }
}

function isUsSwingCode(code, item) {
  if (item && (item.market === 'US' || item.currency === 'USD')) return true;
  return /^[A-Z][A-Z0-9.-]{0,5}$/.test(String(code || '').trim());
}

function fmtSwingPx(val, isUs) {
  const n = Number(val || 0);
  if (isUs) return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Math.round(n).toLocaleString() + '원';
}

function mergeEventHistoryMaps(krMap, usMap) {
  const out = {};
  const keys = new Set([...Object.keys(krMap || {}), ...Object.keys(usMap || {})]);
  const weightsTpl = [0.50, 0.30, 0.20];
  keys.forEach(k => {
    const a = krMap && krMap[k];
    const b = usMap && usMap[k];
    const aY = Array.isArray(a?.yearly) ? a.yearly : [];
    const bY = Array.isArray(b?.yearly) ? b.yearly : [];
    if (aY.length || bY.length) {
      const byYr = new Map();
      [...aY, ...bY].forEach(row => {
        if (!row || !row.year) return;
        const yr = Number(row.year);
        const cur = byYr.get(yr);
        const tc = Number(row.total_cnt || 0);
        const hasPost = row.post_ret_pct !== null && row.post_ret_pct !== undefined && Number.isFinite(Number(row.post_ret_pct));
        if (!cur) {
          byYr.set(yr, {
            year: yr,
            date: row.date || '',
            sumRet: Number(row.avg_ret_pct || 0) * tc,
            sumPost: hasPost ? Number(row.post_ret_pct) * tc : 0,
            postCnt: hasPost ? tc : 0,
            win_cnt: Number(row.win_cnt || 0),
            total_cnt: tc,
            window: row.window || ''
          });
        } else {
          cur.sumRet += Number(row.avg_ret_pct || 0) * tc;
          if (hasPost) {
            cur.sumPost += Number(row.post_ret_pct) * tc;
            cur.postCnt += tc;
          }
          cur.win_cnt += Number(row.win_cnt || 0);
          cur.total_cnt += tc;
        }
      });
      const yearly = Array.from(byYr.values())
        .filter(x => x.total_cnt > 0)
        .sort((x, y) => y.year - x.year)
        .slice(0, 3)
        .map(x => ({
          year: x.year,
          date: x.date,
          avg_ret_pct: Number((x.sumRet / x.total_cnt).toFixed(2)),
          post_ret_pct: x.postCnt > 0 ? Number((x.sumPost / x.postCnt).toFixed(2)) : null,
          win_cnt: x.win_cnt,
          total_cnt: x.total_cnt,
          window: x.window,
        }));
      if (yearly.length) {
        const ws = yearly.map((_, idx) => (idx < weightsTpl.length ? weightsTpl[idx] : 0.15));
        const wSum = ws.reduce((p, q) => p + q, 0);
        const wAvg = Number((yearly.reduce((acc, y, idx) => acc + y.avg_ret_pct * ws[idx], 0) / wSum).toFixed(2));
        const postPairs = yearly.map((y, idx) => (y.post_ret_pct !== null ? [y.post_ret_pct, ws[idx]] : null)).filter(Boolean);
        const postWAvg = postPairs.length
          ? Number((postPairs.reduce((acc, [r, w]) => acc + r * w, 0) / postPairs.reduce((acc, [, w]) => acc + w, 0)).toFixed(2))
          : ((a && a.post_avg_ret_pct !== undefined) ? a.post_avg_ret_pct : (b && b.post_avg_ret_pct !== undefined ? b.post_avg_ret_pct : null));
        const postYWin = postPairs.length
          ? yearly.filter(y => y.post_ret_pct !== null && y.post_ret_pct > 0).length
          : Number((a && a.post_years_win) || (b && b.post_years_win) || 0);
        out[k] = {
          is_recurring: Boolean(a?.is_recurring || b?.is_recurring),
          avg_ret_pct: wAvg,
          post_avg_ret_pct: postWAvg,
          post_years_win: postYWin,
          win_cnt: yearly[0].win_cnt,
          total_cnt: yearly[0].total_cnt,
          years_cnt: yearly.length,
          years_win: yearly.filter(y => y.avg_ret_pct > 0).length,
          yearly,
          window: yearly[0].window,
        };
        return;
      }
    }
    if (a && b && Number(a.total_cnt || 0) > 0 && Number(b.total_cnt || 0) > 0) {
      const tA = Number(a.total_cnt || 0);
      const tB = Number(b.total_cnt || 0);
      const tot = tA + tB;
      const avg = ((Number(a.avg_ret_pct || 0) * tA) + (Number(b.avg_ret_pct || 0) * tB)) / tot;
      out[k] = {
        is_recurring: Boolean(a.is_recurring || b.is_recurring),
        avg_ret_pct: Number(avg.toFixed(2)),
        win_cnt: Number(a.win_cnt || 0) + Number(b.win_cnt || 0),
        total_cnt: tot,
        years_cnt: 1,
        years_win: avg > 0 ? 1 : 0,
        window: a.window || b.window || '',
      };
    } else if (a) {
      out[k] = a;
    } else if (b) {
      out[k] = b;
    }
  });
  return out;
}

function mergePastReviewsMaps(krMap, usMap) {
  const out = {};
  const keys = new Set([...Object.keys(krMap || {}), ...Object.keys(usMap || {})]);
  keys.forEach(k => {
    const a = krMap && krMap[k];
    const b = usMap && usMap[k];
    if (a && b && Number(a.total_cnt || 0) > 0 && Number(b.total_cnt || 0) > 0) {
      const tA = Number(a.total_cnt || 0);
      const tB = Number(b.total_cnt || 0);
      const tot = tA + tB;
      const pre = ((Number(a.pre_ret_pct || 0) * tA) + (Number(b.pre_ret_pct || 0) * tB)) / tot;
      const hasPost = a.post_ret_pct !== null && a.post_ret_pct !== undefined && b.post_ret_pct !== null && b.post_ret_pct !== undefined;
      const post = hasPost ? ((Number(a.post_ret_pct) * tA) + (Number(b.post_ret_pct) * tB)) / tot : (a.post_ret_pct ?? b.post_ret_pct ?? null);
      out[k] = {
        pre_ret_pct: Number(pre.toFixed(2)),
        post_ret_pct: post !== null ? Number(Number(post).toFixed(2)) : null,
        win_cnt: Number(a.win_cnt || 0) + Number(b.win_cnt || 0),
        total_cnt: tot,
        stock_rets: { ...(a.stock_rets || {}), ...(b.stock_rets || {}) },
      };
    } else if (a) {
      out[k] = a;
    } else if (b) {
      out[k] = b;
    }
  });
  return out;
}

function calcDDay(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const now = new Date();
  const kstNow = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
  const todayMid = new Date(kstNow.getFullYear(), kstNow.getMonth(), kstNow.getDate());
  const parts = dateStr.split('-').map(Number);
  const targetMid = new Date(parts[0], parts[1] - 1, parts[2]);
  return Math.round((targetMid - todayMid) / 86400000);
}

function evalEventStatus(dDay, matchedStocks) {
  if (dDay === null) return { label: '○ 일정 미정', tone: 'neutral', tip: '날짜를 입력해 주세요' };
  if (dDay < 0) return { label: '종료', tone: 'muted', tip: '예정일이 지난 이벤트' };
  if (dDay <= 7) return { label: '● 재료 임박 · 익절 검토', tone: 'warn', tip: 'D-7 이내 — 발표 직전 분할익절 검토 구간' };
  if (dDay > 60) return { label: '○ 대기 (D-60 이전)', tone: 'neutral', tip: '관심 등록 후 추세·수급 관찰 구간' };
  const valid = (matchedStocks || []).filter(Boolean);
  if (!valid.length) return { label: '● 매집 구간 (D-60~D-8)', tone: 'neutral', tip: '스윙 점수판 미매칭 — 종목 탭에서 60일선·수급 확인' };
  const avgDisp = valid.reduce((a, b) => a + Number(b.metrics?.disp20_pct || 0), 0) / valid.length;
  const anyAbove60 = valid.some(x => x.metrics?.above_ma60);
  const bestScore = Math.max(...valid.map(x => Number(x.score || 0)));
  if (avgDisp > 12.0) {
    return { label: '▲ 선반영 주의', tone: 'warn', tip: `20일선 평균 이격 +${avgDisp.toFixed(1)}% — 추격 자제, 눌림 대기` };
  }
  if (anyAbove60 && bestScore >= 60) {
    return { label: '★ 매집 적기', tone: 'good', tip: '60일선 지지 + 과열 전 구간 — 분할 매집 유리' };
  }
  return { label: '○ 바닥 관찰', tone: 'neutral', tip: '60일선 회복 또는 수급 유입 확인 후 매집 권장' };
}

function calcEventSellWindow(eventDateStr) {
  if (!eventDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(eventDateStr).trim())) return '';
  const [y, m, d] = String(eventDateStr).trim().split('-').map(Number);
  const evUtc = new Date(Date.UTC(y, m - 1, d));
  const wdNames = ['일', '월', '화', '수', '목', '금', '토'];
  const biz = [];
  let cur = new Date(evUtc.getTime());
  for (let i = 0; i < 10 && biz.length < 3; i++) {
    cur = new Date(cur.getTime() - 86400000);
    const dw = cur.getUTCDay();
    if (dw >= 1 && dw <= 5) biz.push(new Date(cur.getTime()));
  }
  if (!biz.length) return '';
  const fmt = dt => `${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${String(dt.getUTCDate()).padStart(2, '0')}(${wdNames[dt.getUTCDay()]})`;
  const d3 = biz[biz.length - 1];
  const d1 = biz[0];
  return `${fmt(d3)} ~ ${fmt(d1)}`;
}

function buildEventExitGuide(ev, dDay, histStat, rankedUp) {
  const winTxt = calcEventSellWindow(ev && ev.event_date);
  const inSellWindow = dDay !== null && dDay >= 0 && dDay <= 5;
  const postRaw = (histStat && histStat.is_recurring && histStat.post_avg_ret_pct !== null && histStat.post_avg_ret_pct !== undefined)
    ? Number(histStat.post_avg_ret_pct)
    : NaN;
  const yCnt = Number((histStat && histStat.years_cnt) || 0);
  const postWin = Number((histStat && histStat.post_years_win) || 0);
  const leaderObj = (Array.isArray(rankedUp) && rankedUp.length && rankedUp[0].sw) ? rankedUp[0].sw : null;
  const leaderIsUs = leaderObj ? isUsSwingCode(leaderObj.code, leaderObj) : false;

  let tone = 'neutral';
  let patternTxt = '기본 이벤트 청산 원칙 (D-3~D-1 선반영 익절)';
  let actionTxt = winTxt
    ? `1차 매도 창구 ${winTxt}에 50% 분할 익절 · 잔여는 개막 후 20일선/본전 이탈 시 정리`
    : '개막 D-3~D-1 구간 50% 분할 익절 · 잔여는 개막 후 20일선/본전 이탈 시 정리';

  if (Number.isFinite(postRaw)) {
    const statLbl = yCnt >= 2 ? `${yCnt}년 가중 ${fmtSigned(postRaw, '%')} (${postWin}/${yCnt}년 상승)` : fmtSigned(postRaw, '%');
    if (postRaw <= -1.5 || (yCnt >= 3 && postWin === 0 && postRaw < 0)) {
      tone = 'warn';
      patternTxt = `과거 개막 후 셀온 우세 (D-3→D+5 ${statLbl})`;
      actionTxt = winTxt
        ? `${winTxt} 사이 70~100% 수익 확정 우선 · 개막일 추격·장기 보유 비추`
        : 'D-3~D-1 사이 70~100% 수익 확정 우선 · 개막일 셀온 주의';
    } else if (postRaw >= 1.5 || (yCnt >= 3 && postWin === yCnt && postRaw > 0)) {
      tone = 'good';
      patternTxt = `과거 행사 후 추세 지속 (D-3→D+5 ${statLbl})`;
      actionTxt = winTxt
        ? `${winTxt} 절반(50%) 익절 후 잔여는 20일선 이탈 전까지 추세 추적 유리`
        : 'D-3 절반(50%) 익절 후 잔여는 20일선 이탈 전까지 추세 추적 유리';
    } else {
      tone = 'neutral';
      patternTxt = `과거 행사 후 혼조 (D-3→D+5 ${statLbl})`;
      actionTxt = winTxt
        ? `${winTxt} 50% 분할 익절 · 잔여는 개막 직후 약세 시 본전 정리`
        : 'D-3~D-1 50% 분할 익절 · 잔여는 개막 직후 약세 시 본전 정리';
    }
  }

  let stopLine = '';
  if (leaderObj && leaderObj.stop_ma60) {
    const tpTxt = leaderObj.tp1_price ? ` · 1차 저항 ${fmtSwingPx(leaderObj.tp1_price, leaderIsUs)}` : '';
    stopLine = `대장주 ${leaderObj.name} 60일선 손절 ${fmtSwingPx(leaderObj.stop_ma60, leaderIsUs)}${tpTxt}`;
  }
  return { winTxt, inSellWindow, tone, patternTxt, actionTxt, stopLine };
}

function scoreEventCard(ev, dDay, matchedStocks, histStat) {
  const valid = (matchedStocks || []).filter(Boolean);
  // 1) 과거 동일 시기 수익률 또는 미국 대형 IPO 유사 사례 동조화 점수 (30점)
  let histPts = 15;
  let histText = '과거 이력 집계 전';
  if (ev && ev.source_type === 'us_ipo' && ev.us_ipo_meta) {
    const um = ev.us_ipo_meta;
    histPts = Math.max(0, Math.min(30, Number(um.hist_score || 18)));
    histText = `미국 ${um.deal_label || '대형'} · ${um.peer_note || um.sector_label || '유사 사례 반영'}`;
  } else if (ev && ev.source_type === 'dart') {
    histPts = 21;
    histText = 'DART 공식 공시 (자사주·배당·수주)';
  } else if (ev && ev.source_type === 'kr_ipo') {
    histPts = 20;
    histText = '국내 대형 IPO (동종 대장주·주관사)';
  } else if (histStat && histStat.total_cnt > 0 && histStat.avg_ret_pct !== null && histStat.avg_ret_pct !== undefined) {
    const r = Number(histStat.avg_ret_pct);
    if (histStat.is_recurring) {
      if (r <= -10) histPts = 0;
      else if (r <= 0) histPts = 15 + r * 1.5;
      else if (r <= 10) histPts = 15 + r * 1.2;
      else histPts = Math.min(30, 27 + (r - 10) * 0.6);
      const yCnt = Number(histStat.years_cnt || 1);
      const yWin = Number(histStat.years_win || 0);
      if (yCnt >= 3 && yWin === yCnt) histPts = Math.min(30, histPts + 2);
      else if (yCnt >= 3 && yWin === 0) histPts = Math.max(0, histPts - 2);
      if (yCnt >= 2) {
        histText = `${yCnt}년 가중 D-30→D-3 ${fmtSigned(r, '%')} (${yWin}/${yCnt}년 상승)`;
      } else {
        histText = `작년 D-30→D-3 ${fmtSigned(r, '%')} (${histStat.win_cnt}/${histStat.total_cnt}상승)`;
      }
    } else {
      histPts = Math.max(12, Math.min(18, 15 + r * 0.25));
      histText = `단발성(중립 · 동월 ${fmtSigned(r, '%')})`;
    }
  } else if (histStat && !histStat.is_recurring) {
    histPts = 15;
    histText = '단발성(중립)';
  }

  // 2) 대장주 추세·수급 힘 (35점)
  const leader = valid.length
    ? [...valid].sort((a, b) => Number(b.score || 0) - Number(a.score || 0))[0]
    : null;
  let leaderPts = 8;
  if (leader) {
    const sc = Number(leader.score || 0);
    const fl = Number(leader.breakdown?.flow || 0);
    const scPart = Math.min(25, Math.max(0, (sc - 25) * (25 / 60)));
    const flPart = Math.min(10, Math.max(0, fl * 0.5));
    leaderPts = scPart + flPart;
    if (leader.status === 'EXIT' || leader.metrics?.above_ma60 === false) {
      leaderPts = Math.max(2, leaderPts - 6);
    }
  }

  // 3) 선취매 타이밍(D-Day) & 과열 여유 (20점)
  let dPts = 0;
  if (dDay !== null && dDay >= 0) {
    if (dDay >= 15 && dDay <= 35) dPts = 10;
    else if ((dDay >= 8 && dDay < 15) || (dDay > 35 && dDay <= 60)) dPts = 7;
    else if (dDay > 60) dPts = 4;
    else dPts = 2; // D-0 ~ D-7 재료 임박
  }
  let dispPts = 5;
  if (leader) {
    const dp = Number(leader.metrics?.disp20_pct || 0);
    if (dp >= -4 && dp <= 5) dispPts = 10;
    else if ((dp > 5 && dp <= 9) || (dp >= -8 && dp < -4)) dispPts = 7;
    else if (dp > 9 && dp <= 12) dispPts = 4;
    else dispPts = 1;
  }
  const timingPts = dPts + dispPts;

  // 4) 기대 손익비 R:R (15점)
  let rrPts = 5;
  let rrVal = null;
  if (leader && Number(leader.price || 0) > 0 && Number(leader.stop_ma60 || 0) > 0) {
    const px = Number(leader.price);
    const stop = Number(leader.stop_ma60);
    if (leader.metrics?.above_ma60 === false || px <= stop) {
      rrPts = 2;
      rrVal = 0.5;
    } else {
      const stopPct = Math.max(2.0, ((px - stop) / px) * 100.0);
      const dd52 = Math.abs(Number(leader.metrics?.dd52_pct || 0));
      const upsidePct = Math.min(25.0, Math.max(8.0, dd52 * 0.8 + 4.0));
      rrVal = Number((upsidePct / stopPct).toFixed(1));
      if (rrVal >= 3.0) rrPts = 15;
      else if (rrVal >= 2.0) rrPts = 11 + (rrVal - 2.0) * 4;
      else if (rrVal >= 1.0) rrPts = 6 + (rrVal - 1.0) * 5;
      else rrPts = 2;
    }
  }

  const total = Math.max(0, Math.min(100, Math.round(histPts + leaderPts + timingPts + rrPts)));
  const summaryParts = [histText];
  if (leader) summaryParts.push(`대장주 ${leader.score}점`);
  if (rrVal !== null) summaryParts.push(`손익비 ${rrVal}`);
  return {
    total,
    histText,
    leaderScore: leader ? leader.score : null,
    rrVal,
    sub: {
      hist: Math.round(histPts),
      leader: Math.round(leaderPts),
      timing: Math.round(timingPts),
      rr: Math.round(rrPts),
    },
    line: summaryParts.join(' · '),
  };
}

function rankEventStocks(stList, byCode) {
  return (stList || []).map(s => {
    const sw = byCode[String(s.code)];
    const isUs = isUsSwingCode(s.code, sw || s);
    const flag = isUs ? '🇺🇸' : '🇰🇷';
    const name = sw ? sw.name : (s.name || s.code);
    const disp = sw ? Number(sw.metrics?.disp20_pct || 0) : 0;
    const score = sw ? Number(sw.score || 0) : -1;
    let tier = 4;
    if (sw) {
      const isExit = sw.status === 'EXIT' || sw.metrics?.above_ma60 === false;
      const isHot = sw.status === 'OVERHEAT' || disp >= 12.0;
      const isStrongTrend = !isExit && score >= 60 && Boolean(sw.metrics?.above_ma60);
      if (isStrongTrend && !isHot) tier = 0;
      else if (isStrongTrend && isHot) tier = 1;
      else if (isExit) tier = 3;
      else tier = 2;
    }
    return { s, sw, isUs, flag, name, disp, score, tier };
  }).sort((a, b) => (a.tier - b.tier) || (b.score - a.score));
}

function buildEventStrategy(ev, dDay, rankedStocks, histStat, evSc) {
  const total = Number(evSc?.total || 0);
  const sub = evSc?.sub || { hist: 0, leader: 0, timing: 0, rr: 0 };
  const grade = total >= 80
    ? { code: 'A', badge: '★ A등급 · 적극 공략', tone: 'good' }
    : total >= 68
      ? { code: 'B', badge: '▲ B등급 · 선별 접근', tone: 'good' }
      : total >= 55
        ? { code: 'C', badge: '● C등급 · 관망·눌림 대기', tone: 'warn' }
        : { code: 'D', badge: '▼ D등급 · 패스 권장', tone: 'muted' };

  const qualified = rankedStocks.filter(x => x.tier === 0);
  const hot = rankedStocks.filter(x => x.tier === 1);
  const topScored = rankedStocks.filter(x => x.sw);
  const topPicks = (qualified.length ? qualified : topScored).slice(0, 2);

  let leaderLine = '';
  if (qualified.length) {
    leaderLine = '★ 핵심 대장주: ' + topPicks.map((x, i) => `${i + 1}위 ${x.flag} ${x.name}(${x.score}점 · 이격 ${fmtSigned(x.disp, '%')})`).join(', ');
  } else if (hot.length) {
    const h0 = hot[0];
    leaderLine = `▲ 대장주 단기 과열: ${h0.flag} ${h0.name}(${h0.score}점 · 이격 ${fmtSigned(h0.disp, '%')}) — 이격 +5% 이내 눌림 대기`;
  } else if (topScored.length) {
    const t0 = topScored[0];
    leaderLine = `▼ 추세 대장주 부재: 최상위 ${t0.flag} ${t0.name}(${t0.score}점)도 60일선·기준 미달`;
  } else {
    leaderLine = '○ 관련주 스윙 점수 집계 대기 중';
  }

  const hasHist = Boolean(histStat && histStat.is_recurring && histStat.total_cnt > 0 && histStat.avg_ret_pct !== null && histStat.avg_ret_pct !== undefined);
  const r = hasHist ? Number(histStat.avg_ret_pct) : null;
  const yCnt = hasHist ? Number(histStat.years_cnt || 1) : 0;
  const yWin = hasHist ? Number(histStat.years_win || 0) : 0;
  const leadName = topPicks[0] ? `${topPicks[0].name}(${topPicks[0].score}점)` : '대장주';

  let tactic = '';
  if (dDay !== null && dDay <= 7 && dDay >= 0) {
    tactic = `개막 임박(D-${dDay}) 구간이라 신규 선취매 실익이 낮고 셀온 리스크가 큽니다. 보유 중이면 D-3~개막 직전 분할 익절을 우선 점검하세요.`;
  } else if (hasHist && r >= 2.0 && (yCnt < 2 || yWin >= Math.ceil(yCnt * 0.6))) {
    if (qualified.length && dDay !== null && dDay >= 10 && dDay <= 35) {
      tactic = `${yCnt >= 2 ? `${yCnt}년 중 ${yWin}년 상승(가중 ${fmtSigned(r, '%')})` : `과거 ${fmtSigned(r, '%')}`} 검증 구간입니다. D-30~D-10 선취매 적기이므로 ${leadName} 중심 분할 진입 후 D-3 전후 분할 익절 전략이 유효합니다.`;
    } else if (hot.length && !qualified.length) {
      tactic = `과거 선취매 탄력(${fmtSigned(r, '%')})은 우수하나 대장주 단기 과열 구간입니다. 추격 매수 대신 20일선 부근(이격 +5% 이내) 눌림 확인 후 D-3 목표 접근이 유리합니다.`;
    } else if (dDay !== null && dDay > 35) {
      tactic = `과거 선취매 성적(${fmtSigned(r, '%')})이 좋은 일정이나 아직 D-${dDay}로 적기(D-30~D-10) 전입니다. 관심 고정 후 D-30 시점 ${leadName} 추세·이격도를 보고 분할 진입하세요.`;
    } else {
      tactic = `과거 선취매 탄력(${fmtSigned(r, '%')})은 양호하나 현재 대장주 추세가 약합니다. ${leadName}의 60일선 회복 및 스윙 60점 이상 확인 후 소액 선별 접근하세요.`;
    }
  } else if (hasHist && (r < 0 || (yCnt >= 2 && yWin <= 1))) {
    tactic = `최근 ${yCnt >= 2 ? `${yCnt}년 가중 ${fmtSigned(r, '%')} (${yWin}/${yCnt}년 상승)` : `선취매 ${fmtSigned(r, '%')}`}로 테마 일괄 매수 효율이 낮습니다. 섹터 전체보다 스윙 최상위 ${leadName} 1~2개만 추세·손익비 확인 후 선별 대응하세요.`;
  } else if (qualified.length) {
    tactic = `현재 ${leadName} 추세가 양호합니다. D-30~D-10 구간 분할 매수 후 개막 직전(D-3) 절반 익절, 잔여 비중은 60일선 이탈 전까지 추세 대응이 합리적입니다.`;
  } else {
    tactic = `과거 반복 우위와 대장주 추세가 아직 뚜렷하지 않습니다. 테마 추격보다 스윙 점수 60점 이상 대장주가 나올 때까지 관망하세요.`;
  }

  return {
    grade,
    leaderLine,
    tactic,
    scoreBreakdown: `과거 ${sub.hist}/30 · 대장주 ${sub.leader}/35 · 타이밍 ${sub.timing}/20 · 손익비 ${sub.rr}/15`,
  };
}

function buildPastEventStrategy(ev, rev, stList, byCode) {
  if (!rev || rev.total_cnt <= 0) return null;
  const pre = Number(rev.pre_ret_pct || 0);
  const post = (rev.post_ret_pct !== null && rev.post_ret_pct !== undefined) ? Number(rev.post_ret_pct) : null;
  const winCnt = Number(rev.win_cnt || 0);
  const totalCnt = Number(rev.total_cnt || 0);
  const winRate = totalCnt > 0 ? (winCnt / totalCnt) : 0;

  // 정량 복기 점수 (0~100): 선취매 수익(55) + 상승비율(30) + 행사 후 탄력(15)
  const prePts = Math.max(0, Math.min(55, 25 + pre * 3.0));
  const winPts = Math.round(winRate * 30);
  const postPts = post === null ? 8 : Math.max(0, Math.min(15, 8 + post * 1.2));
  const score = Math.max(0, Math.min(100, Math.round(prePts + winPts + postPts)));

  const stockRows = (stList || []).map(s => {
    const sw = byCode[String(s.code)];
    const sr = rev.stock_rets?.[String(s.code)];
    const isUs = isUsSwingCode(s.code, sw || s);
    return {
      code: String(s.code),
      name: sw ? sw.name : (s.name || s.code),
      flag: isUs ? '🇺🇸' : '🇰🇷',
      pre: sr && sr.pre !== null && sr.pre !== undefined ? Number(sr.pre) : null,
      post: sr && sr.post !== null && sr.post !== undefined ? Number(sr.post) : null,
      swingScore: sw ? Number(sw.score || 0) : null,
    };
  });
  const withPre = stockRows.filter(x => x.pre !== null).sort((a, b) => b.pre - a.pre);
  const top1 = withPre[0] || null;
  const bottom1 = withPre.length >= 2 ? withPre[withPre.length - 1] : null;
  const spread = (top1 && bottom1) ? (top1.pre - bottom1.pre) : 0;

  // 현재 스윙 점수 기준 다음 시즌 주목 대장주
  const nextLeaders = [...stockRows].filter(x => x.swingScore !== null).sort((a, b) => b.swingScore - a.swingScore).slice(0, 2);

  let pattern = { badge: '● 혼조 · 선별 필요', tone: 'warn' };
  let comment = '';
  const topTxt = top1 ? `${top1.flag} ${top1.name}(${fmtSigned(top1.pre, '%')})` : '상위 종목';

  if (pre >= 2.0 && winRate >= 0.5 && post !== null && post < 0) {
    pattern = { badge: '★ 교과서 선취매 · 셀온', tone: 'good' };
    comment = `개막 전 ${winCnt}/${totalCnt}종목 상승(평균 ${fmtSigned(pre, '%')}, 주도주 ${topTxt}) 후 행사 직후 ${fmtSigned(post, '%')} 차익실현이 나왔습니다. 다음 시즌에도 D-30~D-10 선취매 후 D-3 전후 분할 익절 전략이 가장 유효합니다.`;
  } else if (pre >= 2.0 && post !== null && post >= 1.0) {
    pattern = { badge: '★ 추세 연장 · 보유 유리', tone: 'good' };
    comment = `선취매(${fmtSigned(pre, '%')})에 이어 행사 후에도 ${fmtSigned(post, '%')} 추가 상승이 이어졌습니다. 다음 시즌엔 D-3에 절반만 익절하고, 잔여 비중은 1등주(${topTxt}) 중심으로 추세 보유하는 전략이 유리합니다.`;
  } else if (pre < 2.0 && top1 && top1.pre >= 5.0 && spread >= 6.0) {
    pattern = { badge: '▲ 섹터 부진 · 1등주 독주', tone: 'warn' };
    comment = `섹터 전체 선취매는 ${fmtSigned(pre, '%')}로 약했으나 ${topTxt}만 단독 강세를 보였습니다. 다음 시즌엔 테마 전체를 따라가기보다 스윙 점수가 가장 높은 대장주 1~2개만 선별 접근해야 합니다.`;
  } else if (pre < -1.0) {
    pattern = { badge: '▼ 선취매 비효율 · 패스 구간', tone: 'muted' };
    comment = `선취매(${fmtSigned(pre, '%')})${post !== null ? `·행사 후(${fmtSigned(post, '%')})` : ''} 모두 탄력이 약했던 구간입니다. 다음 시즌엔 비중을 줄이거나 대장주 스윙 70점 이상 확인 전까지 패스하는 편이 안전합니다.`;
  } else {
    pattern = { badge: '● 혼조 · 대장주 선별', tone: 'warn' };
    comment = `선취매 평균 ${fmtSigned(pre, '%')}(${winCnt}/${totalCnt}상승)로 종목별 편차가 컸습니다. 다음 시즌엔 60일선 상회·이격 +5% 이내인 상위 대장주 1~2개만 압축해 접근하세요.`;
  }

  const nextLeaderLine = nextLeaders.length
    ? '🎯 현 스윙 대장주: ' + nextLeaders.map((x, i) => `${i + 1}위 ${x.flag} ${x.name}(${x.swingScore}점)`).join(', ')
    : '';

  return { score, pattern, comment, nextLeaderLine, rankedStocks: [...withPre, ...stockRows.filter(x => x.pre === null)] };
}

function renderSwingView() {
  const box = document.getElementById('swing-view');
  if (!box) return;
  const isSwing = state.tab === 'SWING';
  box.classList.toggle('hidden', !isSwing);
  if (!isSwing) return;

  const c = getColors();
  const d = state.dark;
  const cardStyle = `background-color:${c.card}; border:1px solid ${c.border};`;
  const tileStyle = `background-color:${c.tile}; border:1px solid ${c.border};`;
  const sub = state.swingSubTab || 'SCORE';

  let html = `<div class="flex items-center justify-between gap-2">
    <div class="inline-flex items-center gap-1 p-1 rounded-2xl" style="${cardStyle}">
      <button id="btn-swing-sub-score" type="button" class="px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors" style="background-color:${sub === 'SCORE' ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${sub === 'SCORE' ? (d ? '#111827' : '#FFFFFF') : c.muted};">📊 스윙 점수판</button>
      <button id="btn-swing-sub-events" type="button" class="px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors" style="background-color:${sub === 'EVENTS' ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${sub === 'EVENTS' ? (d ? '#111827' : '#FFFFFF') : c.muted};">📅 이벤트 레이더</button>
    </div>
    <button id="btn-swing-refresh" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold shrink-0" style="${cardStyle}">↻ 새로고침</button>
  </div>`;

  if (sub === 'SCORE') {
    if (state.swingLoading && !state.swingData && !state.swingUsData) {
      html += `<div class="rounded-[24px] p-5 text-center text-xs font-bold opacity-70" style="${cardStyle}">한·미 통합 스윙 점수판을 불러오는 중입니다...</div>`;
    } else if (!state.swingData && !state.swingUsData) {
      html += `<div class="rounded-[24px] p-5 space-y-2 text-center" style="${cardStyle}">
        <div class="text-sm font-black">📈 스윙 점수판 준비 중</div>
        <div class="text-[11.5px] font-semibold opacity-75 leading-relaxed">${escHoldHtml(state.swingError || 'GitHub Actions에서 스윙 스캐너를 1회 실행하면 점수판이 생성됩니다.')}</div>
      </div>`;
    } else {
      const sd = state.swingData;
      const usd = state.swingUsData;
      const renderRegimePill = (flag, reg, fallbackLabel) => {
        if (!reg) return '';
        const bull = Boolean(reg.above_ma60);
        const rBg = bull ? (d ? 'rgba(16,185,129,0.16)' : '#ECFDF5') : (d ? 'rgba(239,68,68,0.16)' : '#FEF2F2');
        const rFg = bull ? (d ? '#6EE7B7' : '#047857') : (d ? '#FCA5A5' : '#B91C1C');
        return `<span class="px-2.5 py-1 rounded-full text-[10.5px] font-black" style="background:${rBg}; color:${rFg};">${flag} ${escHoldHtml(reg.label || fallbackLabel)}</span>`;
      };
      const krPill = sd ? renderRegimePill('🇰🇷', sd.market_regime || {}, '국내 레짐 확인') : '';
      const usPill = usd
        ? renderRegimePill('🇺🇸', usd.market_regime || {}, '미국 레짐 확인')
        : `<span class="px-2.5 py-1 rounded-full text-[10.5px] font-bold opacity-60" style="${tileStyle}">🇺🇸 미국 배치 미수집</span>`;

      const cntParts = [];
      if (sd) cntParts.push(`🇰🇷 ${sd.scanned_count || 0}`);
      if (usd) cntParts.push(`🇺🇸 ${usd.scanned_count || 0}`);
      const updParts = [];
      if (sd?.updated_kst) updParts.push(`🇰🇷 ${sd.updated_kst}`);
      if (usd?.updated_kst) updParts.push(`🇺🇸 ${usd.updated_kst}`);

      html += `<div class="rounded-[24px] p-4 space-y-2" style="${cardStyle}">
        <div class="flex items-center gap-1.5 flex-wrap">
          ${krPill}${usPill}
        </div>
        <div class="flex items-center justify-between gap-2 flex-wrap text-[10.5px] font-bold opacity-60 tabular">
          <span>${updParts.join(' · ')}</span>
          <span>총 ${cntParts.join(' + ')}종목</span>
        </div>
        <div class="text-[11px] font-semibold opacity-75 leading-relaxed">
          4~12주 한·미 통합 점수판(100점) · 동일 척도 순위 정렬 · 매도 경고: <b>60일선 이탈</b> 또는 <b>점수 -15점 급락</b>
        </div>
      </div>`;

      const krItems = (Array.isArray(sd?.items) ? sd.items : []).map(it => ({ ...it, market: 'KR', currency: 'KRW' }));
      const usItems = (Array.isArray(usd?.items) ? usd.items : []).map(it => ({ ...it, market: 'US', currency: 'USD' }));
      const allItems = [...krItems, ...usItems].sort((a, b) => {
        const sDiff = Number(b.score || 0) - Number(a.score || 0);
        if (sDiff !== 0) return sDiff;
        return Number(b.metrics?.rs60_pct || 0) - Number(a.metrics?.rs60_pct || 0);
      });

      const mKey = state.swingMarket || 'ALL';
      const marketFiltered = mKey === 'ALL' ? allItems : allItems.filter(it => it.market === mKey);
      const counts = { ALL: marketFiltered.length, BUY: 0, HOLD: 0, OVERHEAT: 0, EXIT: 0 };
      marketFiltered.forEach(it => { if (counts[it.status] !== undefined) counts[it.status]++; });
      const fKey = state.swingFilter || 'ALL';
      const qTxt = (state.swingSearch || '').trim().toLowerCase();

      html += `<div class="space-y-2">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          ${[
            ['ALL', `🌐 한·미 통합 ${allItems.length}`],
            ['KR', `🇰🇷 국내 ${krItems.length}`],
            ['US', `🇺🇸 미국 ${usItems.length}`],
          ].map(([mk, lbl]) => {
            const on = mKey === mk;
            return `<button type="button" data-swing-market="${mk}" class="px-2.5 py-1.5 rounded-xl text-[10.5px] font-black shrink-0 transition-colors" style="background:${on ? (d ? '#F8FAFC' : '#111827') : c.card}; color:${on ? (d ? '#0F172A' : '#FFFFFF') : c.muted}; border:1px solid ${c.border};">${lbl}</button>`;
          }).join('')}
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          ${[
            ['ALL', `전체 ${counts.ALL}`],
            ['BUY', `★ 진입 고려 ${counts.BUY}`],
            ['HOLD', `● 추세 유지 ${counts.HOLD}`],
            ['OVERHEAT', `▲ 과열 주의 ${counts.OVERHEAT}`],
            ['EXIT', `▼ 추세 이탈 ${counts.EXIT}`],
          ].map(([k, lbl]) => {
            const on = fKey === k;
            return `<button type="button" data-swing-filter="${k}" class="px-2.5 py-1.5 rounded-xl text-[10.5px] font-black shrink-0 transition-colors" style="background:${on ? (d ? '#F8FAFC' : '#111827') : c.card}; color:${on ? (d ? '#0F172A' : '#FFFFFF') : c.muted}; border:1px solid ${c.border};">${lbl}</button>`;
          }).join('')}
        </div>
        <input id="swing-search-input" type="text" value="${escHoldHtml(state.swingSearch || '')}" placeholder="종목명 · 티커 · 코드 · 업종 검색 (예: 엔비디아, NVDA, 셀트리온)" class="w-full px-3.5 py-2 rounded-2xl text-xs font-bold outline-none" style="background:${c.card}; border:1px solid ${c.border}; color:${c.text};" />
      </div>`;

      const buildSwingCardsHtml = (qStr) => {
        const qLow = (qStr || '').trim().toLowerCase();
        const filtered = marketFiltered.filter(it => {
          if (fKey !== 'ALL' && it.status !== fKey) return false;
          if (qLow) {
            const hay = `${it.name} ${it.code} ${it.sector || ''} ${it.market || ''}`.toLowerCase();
            if (!hay.includes(qLow)) return false;
          }
          return true;
        });
        if (!filtered.length) {
          return `<div class="rounded-[24px] p-5 text-center text-xs font-bold opacity-60" style="${cardStyle}">해당 조건의 종목이 없습니다.</div>`;
        }
        return filtered.map((it, idx) => {
          const isUs = isUsSwingCode(it.code, it);
          const flag = isUs ? '🇺🇸' : '🇰🇷';
          const isBuy = it.status === 'BUY';
          const isExit = it.status === 'EXIT';
          const isHot = it.status === 'OVERHEAT';
          const stBg = isExit ? (d ? '#7F1D1D' : '#FEE2E2') : (isBuy ? (d ? '#064E3B' : '#DCFCE7') : (isHot ? (d ? '#78350F' : '#FEF3C7') : (d ? 'rgba(99,102,241,0.18)' : '#EEF2FF')));
          const stFg = isExit ? (d ? '#FCA5A5' : '#B91C1C') : (isBuy ? (d ? '#6EE7B7' : '#166534') : (isHot ? (d ? '#FCD34D' : '#92400E') : (d ? '#A5B4FC' : '#4338CA')));
          const pCol = it.pct > 0 ? c.up : (it.pct < 0 ? c.down : c.text);
          const pAr = it.pct > 0 ? '▲' : (it.pct < 0 ? '▼' : '—');
          const dltHtml = (it.score_delta !== null && it.score_delta !== undefined && it.score_delta !== 0)
            ? `<span class="text-[10.5px] font-black ml-1" style="color:${it.score_delta > 0 ? c.up : c.down}">${it.score_delta > 0 ? '▲+' : '▼'}${it.score_delta}</span>`
            : '';
          const bk = it.breakdown || {};
          const mt = it.metrics || {};
          const bars = [
            ['추세', bk.trend, 30],
            ['RS', bk.rs, 25],
            ['신고가', bk.high52, 15],
            [isUs ? '매집' : '수급', bk.flow, 20],
            ['안정', Math.max(0, bk.regime || 0), 10],
          ];
          if (bk.consensus !== null && bk.consensus !== undefined) {
            bars.push(['실적', bk.consensus, 25]);
          }
          const flowMetricHtml = isUs
            ? `<span>20일매집비 ${Number(mt.vol_ratio_20d || 0).toFixed(2)}x (상승 ${mt.up_days_20d || 0}/20일)</span>`
            : `<span>20일수급 ${mt.flow_pos_days || 0}/${mt.flow_days || 0}일 (${fmtSigned(mt.flow_net_eok, '억')})</span>`;

          const curPx = Number(it.price || 0);
          const stopPx = Number(it.stop_ma60 || 0);
          let tp1Px = Number(it.tp1_price || 0);
          let tp1Pct = (it.tp1_pct !== null && it.tp1_pct !== undefined) ? Number(it.tp1_pct) : NaN;
          let tp1Note = String(it.tp1_note || '').replace('손익비 2R', '위험대비 2배(2R)');
          if (!(tp1Px > curPx) && curPx > 0) {
            const riskP = (stopPx > 0 && stopPx < curPx) ? Math.max(4.5, Math.min(14.0, ((curPx - stopPx) / curPx) * 100)) : 7.0;
            const tp2r = curPx * (1 + Math.max(9.0, Math.min(28.0, riskP * 2)) / 100);
            const dd52 = Number(mt.dd52_pct);
            const hi52 = (Number.isFinite(dd52) && dd52 > -90) ? (curPx / (1 + dd52 / 100)) : 0;
            if (hi52 >= curPx * 1.07 && hi52 <= tp2r * 1.03) {
              tp1Px = isUs ? Number(hi52.toFixed(2)) : Math.round(hi52 / 100) * 100;
              tp1Note = '52주 고점 저항';
            } else {
              tp1Px = isUs ? Number(tp2r.toFixed(2)) : Math.round(tp2r / 100) * 100;
              tp1Note = '위험대비 2배(2R)';
            }
            tp1Pct = Number((((tp1Px / curPx) - 1) * 100).toFixed(1));
          }
          const tp1PctTxt = Number.isFinite(tp1Pct) ? ` (+${tp1Pct.toFixed(1)}%)` : '';
          const tp1Sub = tp1Note ? `${tp1Note} · 잔여 20일선` : '잔여 20일선 트레일링';

          return `<div class="rounded-[24px] p-4 space-y-2.5 tabular" style="${cardStyle}">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-[10px] font-black opacity-55">#${idx + 1}</span>
                  <span class="text-[11px]" title="${isUs ? '미국' : '국내'}">${flag}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${stBg}; color:${stFg};">${escHoldHtml(it.status_label)}</span>
                  ${(it.quiet_accum || (mt && mt.quiet_accum)) ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${d ? '#1E3A5F' : '#DBEAFE'}; color:${d ? '#93C5FD' : '#1D4ED8'};">💎 조용한 매집${(it.quiet_accum_vol || (mt && mt.quiet_accum_vol)) ? ' ' + (it.quiet_accum_vol || mt.quiet_accum_vol) + 'x' : ''}</span>` : ''}
                  ${(it.is_squeeze || (mt && mt.is_squeeze)) ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${d ? '#4C1D95' : '#EDE9FE'}; color:${d ? '#DDD6FE' : '#5B21B6'};">⚡ 스퀴즈 응축</span>` : ''}
                  ${isUs ? renderUsSecBadgeHtml(it.sec, d) : ''}
                  <span class="text-[10px] font-bold opacity-55">${escHoldHtml(it.sector || '기타')}</span>
                  ${it.profile === 'v2_consensus' ? `<span class="text-[9.5px] font-black opacity-65">· 실적반영</span>` : ''}
                </div>
                <div class="mt-1 flex items-baseline gap-1.5">
                  <span class="text-[15.5px] font-black tracking-tight">${escHoldHtml(it.name)}</span>
                  <span class="text-[10.5px] font-bold opacity-50">${escHoldHtml(it.code)}</span>
                </div>
              </div>
              <div class="text-right shrink-0">
                <div class="text-lg font-black leading-none">${it.score}점${dltHtml}</div>
                <div class="text-[11px] font-extrabold mt-1" style="color:${pCol}">${fmtSwingPx(it.price, isUs)} (${pAr} ${fmtSigned(it.pct, '%')})</div>
              </div>
            </div>
            ${it.exit_reason ? `<div class="px-3 py-1.5 rounded-xl text-[11px] font-black" style="background:${stBg}; color:${stFg};">경고 사유: ${escHoldHtml(it.exit_reason)}</div>` : ''}
            ${(isUs && it.sec && !String(it.exit_reason || '').startsWith('SEC ')) ? renderUsSecStripHtml(it.sec, d) : ''}
            <div class="grid ${bars.length === 6 ? 'grid-cols-6' : 'grid-cols-5'} gap-1.5 text-center">
              ${bars.map(([lbl, val, mx]) => {
                const v = Number(val || 0);
                const pctW = Math.max(4, Math.min(100, Math.round((v / mx) * 100)));
                return `<div class="p-1.5 rounded-xl" style="${tileStyle}">
                  <div class="text-[9.5px] font-bold opacity-60">${lbl}</div>
                  <div class="text-[10.5px] font-black mt-0.5">${v.toFixed(0)}<span class="text-[8.5px] opacity-50">/${mx}</span></div>
                  <div class="h-1 rounded-full mt-1 overflow-hidden" style="background:${d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'}">
                    <div class="h-full rounded-full" style="width:${pctW}%; background:${pctW >= 70 ? c.up : (pctW >= 45 ? '#F59E0B' : c.down)};"></div>
                  </div>
                </div>`;
              }).join('')}
            </div>
            <div class="text-[10.5px] font-semibold opacity-75 flex flex-wrap gap-x-2.5 gap-y-0.5 leading-relaxed">
              <span>60일선 ${fmtSigned(mt.dist_ma60_pct, '%')}</span>
              <span>20일이격 ${fmtSigned(mt.disp20_pct, '%')}</span>
              <span>52주고점 ${fmtSigned(mt.dd52_pct, '%')}</span>
              <span>RS(60일) ${fmtSigned(mt.rs60_pct, '%')}</span>
              ${flowMetricHtml}
              ${(mt.poc_price || it.poc_price) ? `<span>매물대 ${fmtSwingPx(mt.poc_price || it.poc_price, isUs)}(${escHoldHtml(mt.poc_role || it.poc_role || 'POC')})</span>` : ''}
              ${mt.op_yoy_pct !== null && mt.op_yoy_pct !== undefined ? `<span>영업이익 ${fmtSigned(mt.op_yoy_pct, '%')}</span>` : ''}
              ${mt.fwd_per ? `<span>PER ${mt.fwd_per}배</span>` : ''}
            </div>
            <div class="grid grid-cols-3 gap-1.5 text-[10.5px]">
              <div class="p-2 rounded-xl" style="${tileStyle}">
                <div class="text-[9px] font-bold opacity-60">20일선 눌림 매수</div>
                <div class="font-black mt-0.5 leading-snug">${fmtSwingPx(it.add_buy_lo, isUs)}<br/>~ ${fmtSwingPx(it.add_buy_hi, isUs)}</div>
              </div>
              <div class="p-2 rounded-xl" style="${tileStyle}">
                <div class="text-[9px] font-bold opacity-60">1차 분할 익절(50%)</div>
                <div class="font-black mt-0.5 leading-snug" style="color:${c.up}">${fmtSwingPx(tp1Px, isUs)}<span class="text-[9.5px]">${tp1PctTxt}</span></div>
                <div class="text-[8.5px] font-bold opacity-55 mt-0.5 truncate">${escHoldHtml(tp1Sub)}</div>
              </div>
              <div class="p-2 rounded-xl" style="${tileStyle}">
                <div class="text-[9px] font-bold opacity-60">60일선 이탈 손절</div>
                <div class="font-black mt-0.5 leading-snug" style="color:${c.down}">${fmtSwingPx(it.stop_ma60, isUs)}</div>
                <div class="text-[8.5px] font-bold opacity-55 mt-0.5">종가 이탈 시 정리</div>
              </div>
            </div>
            <div class="flex justify-end">
              <button type="button" data-swing-open="${escHoldHtml(it.code)}" data-swing-name="${escHoldHtml(it.name)}" class="px-3 py-1.5 rounded-xl text-[11px] font-black" style="${tileStyle}">종목 관측으로 보기 →</button>
            </div>
          </div>`;
        }).join('');
      };
      box._buildSwingCardsHtml = buildSwingCardsHtml;
      html += `<div id="swing-cards-wrap" class="space-y-3">${buildSwingCardsHtml(qTxt)}</div>`;
    }
  } else {
    const aiEvents = Array.isArray(state.eventsData?.events) ? state.eventsData.events : [];
    const userEvents = loadUserEvents();
    const pinnedMap = loadPinnedEvents();
    const liveMap = new Map();
    [...userEvents, ...aiEvents].forEach(ev => {
      if (ev && ev.id) liveMap.set(String(ev.id), ev);
    });
    const combinedList = [];
    const seenEvIds = new Set();
    // 1) Pinned events first (preserved even if AI drops them on next weekly run)
    Object.keys(pinnedMap).forEach(pid => {
      const snap = pinnedMap[pid];
      if (!snap || typeof snap !== 'object') return;
      const live = liveMap.get(pid);
      const stMerged = [];
      const seenSt = new Set();
      [...(Array.isArray(snap.stocks) ? snap.stocks : []), ...(Array.isArray(live?.stocks) ? live.stocks : [])].forEach(st => {
        const sc = String(st?.code || '');
        if (!sc || seenSt.has(sc)) return;
        seenSt.add(sc);
        stMerged.push({ code: sc, name: st.name || sc, market: st.market });
      });
      combinedList.push({ ...(live || {}), ...snap, id: pid, stocks: stMerged, _pinned: true });
      seenEvIds.add(pid);
    });
    const hiddenIds = loadHiddenEventIds();
    // 2) Remaining unpinned events (skip hidden events)
    [...userEvents, ...aiEvents].forEach(ev => {
      if (!ev || !ev.id) return;
      const eid = String(ev.id);
      if (seenEvIds.has(eid) || hiddenIds.has(eid)) return;
      seenEvIds.add(eid);
      combinedList.push({ ...ev, _pinned: false });
    });
    const byCode = {
      ...((state.swingData && state.swingData.by_code) || {}),
      ...((state.swingUsData && state.swingUsData.by_code) || {}),
    };
    const evHistMap = mergeEventHistoryMaps(
      state.swingData && state.swingData.event_history,
      state.swingUsData && state.swingUsData.event_history
    );
    const evSortMode = state.eventSortMode || 'SCORE';
    combinedList.forEach(ev => {
      const dd = calcDDay(ev.event_date);
      const sts = (Array.isArray(ev.stocks) ? ev.stocks : []).map(s => byCode[String(s.code)]);
      ev._dDay = dd;
      ev._matched = sts;
      ev._evScoreObj = scoreEventCard(ev, dd, sts, evHistMap[String(ev.id)]);
    });
    const merged = combinedList.sort((a, b) => {
      if (Boolean(a._pinned) !== Boolean(b._pinned)) return a._pinned ? -1 : 1;
      if (evSortMode === 'SCORE') {
        const diff = (b._evScoreObj?.total || 0) - (a._evScoreObj?.total || 0);
        if (diff !== 0) return diff;
      }
      return String(a.event_date || '9999').localeCompare(String(b.event_date || '9999'));
    });
    box._renderedEventsMap = new Map(merged.map(e => [String(e.id), e]));
    const pastEventsList = Array.isArray(state.eventsData?.recent_past_events) ? state.eventsData.recent_past_events : [];
    const pastReviewsMap = mergePastReviewsMaps(
      state.swingData && state.swingData.past_reviews,
      state.swingUsData && state.swingUsData.past_reviews
    );

    html += `<div class="rounded-[24px] p-4 space-y-2.5" style="${cardStyle}">
      <div class="flex items-center justify-between gap-2">
        <div>
          <div class="text-xs font-black">📅 글로벌·국내 이벤트 선취매 레이더</div>
          <div class="text-[10.5px] font-semibold opacity-65 mt-0.5">D-60~D-15 분할 매집 · D-7~D-0 재료 임박 익절 검토</div>
          <div class="text-[10px] font-bold opacity-55 mt-0.5">★ 조건충족(60점↑·60일선↑) · ○ 기준미달 · ▲ 과열 · ▼ 이탈</div>
        </div>
        <button id="btn-event-form-toggle" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-black shrink-0" style="background:${d ? '#F8FAFC' : '#111827'}; color:${d ? '#0F172A' : '#FFFFFF'};">${state.eventFormOpen ? '닫기' : '+ 이벤트 추가'}</button>
      </div>
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="inline-flex items-center gap-1 p-0.5 rounded-xl" style="${tileStyle}">
          <button type="button" data-ev-sort="SCORE" class="px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-colors" style="background:${!state.eventShowPast && evSortMode === 'SCORE' ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${!state.eventShowPast && evSortMode === 'SCORE' ? (d ? '#0F172A' : '#FFFFFF') : c.muted};">🏆 수익기대순</button>
          <button type="button" data-ev-sort="DATE" class="px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-colors" style="background:${!state.eventShowPast && evSortMode === 'DATE' ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${!state.eventShowPast && evSortMode === 'DATE' ? (d ? '#0F172A' : '#FFFFFF') : c.muted};">📅 일정순</button>
          <button type="button" id="btn-ev-past-toggle" class="px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-colors" style="background:${state.eventShowPast ? (d ? '#F8FAFC' : '#111827') : 'transparent'}; color:${state.eventShowPast ? (d ? '#0F172A' : '#FFFFFF') : c.muted};">🕘 복기${pastEventsList.length ? ` ${pastEventsList.length}` : ''}</button>
        </div>
        <div class="flex items-center gap-2">
          ${hiddenIds.size > 0 && !state.eventShowPast ? `<button type="button" id="btn-ev-unhide-all" class="text-[10px] font-bold underline opacity-65">숨김 ${hiddenIds.size}건 복원</button>` : ''}
          ${state.eventsData?.updated_kst ? `<div class="text-[10px] font-bold opacity-55">캘린더 갱신: ${escHoldHtml(state.eventsData.updated_kst)}</div>` : ''}
        </div>
      </div>
      ${state.eventFormOpen ? `
        <form id="user-event-form" class="space-y-2 pt-2 border-t" style="border-color:${c.border};">
          <input id="ev-in-title" type="text" required placeholder="이벤트명 (예: NVIDIA 실적, 삼성전자 주주환원)" class="w-full px-3 py-2 rounded-xl text-xs font-bold outline-none" style="${tileStyle} color:${c.text};" />
          <div class="grid grid-cols-2 gap-2">
            <input id="ev-in-date" type="date" required class="px-3 py-2 rounded-xl text-xs font-bold outline-none" style="${tileStyle} color:${c.text};" />
            <select id="ev-in-cat" class="px-3 py-2 rounded-xl text-xs font-bold outline-none" style="${tileStyle} color:${c.text};">
              <option value="주주환원">주주환원</option>
              <option value="전시·컨퍼런스">전시·컨퍼런스</option>
              <option value="IPO">IPO</option>
              <option value="신작·컴백">신작·컴백</option>
              <option value="바이오·학회">바이오·학회</option>
              <option value="기타">기타</option>
            </select>
          </div>
          <input id="ev-in-codes" type="text" required placeholder="관련 코드/티커 쉼표 구분 (예: 005930, NVDA, LLY)" class="w-full px-3 py-2 rounded-xl text-xs font-bold outline-none" style="${tileStyle} color:${c.text};" />
          <input id="ev-in-note" type="text" placeholder="메모 (선택, 예: 신제품 공개·배당 기대)" class="w-full px-3 py-2 rounded-xl text-xs font-bold outline-none" style="${tileStyle} color:${c.text};" />
          <button type="submit" class="w-full py-2 rounded-xl text-xs font-black" style="background:${c.up}; color:#FFFFFF;">저장하기</button>
        </form>
      ` : ''}
    </div>`;

    if (state.eventShowPast) {
      if (!pastEventsList.length) {
        html += `<div class="rounded-[24px] p-5 text-center text-xs font-bold opacity-65" style="${cardStyle}">최근 90일 이내 종료된 복기 이벤트가 없습니다.</div>`;
      } else {
        const pBgMap = {
          good: d ? '#064E3B' : '#DCFCE7',
          warn: d ? '#78350F' : '#FEF3C7',
          muted: d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
        };
        const pFgMap = {
          good: d ? '#6EE7B7' : '#166534',
          warn: d ? '#FCD34D' : '#92400E',
          muted: c.muted,
        };
        const pastCards = pastEventsList.map(ev => {
          const rev = pastReviewsMap[String(ev.id)];
          const stList = Array.isArray(ev.stocks) ? ev.stocks : [];
          const pStrat = buildPastEventStrategy(ev, rev, stList, byCode);
          return { ev, rev, stList, pStrat, sortScore: pStrat ? pStrat.score : -1 };
        }).sort((a, b) => (b.sortScore - a.sortScore) || String(b.ev.event_date || '').localeCompare(String(a.ev.event_date || '')));

        pastCards.forEach(({ ev, rev, stList, pStrat }, pIdx) => {
          const dDay = calcDDay(ev.event_date);
          const dLabel = dDay !== null ? `D+${Math.abs(dDay)}` : '종료';
          const preCol = rev && rev.pre_ret_pct > 0 ? c.up : (rev && rev.pre_ret_pct < 0 ? c.down : c.text);
          const postCol = rev && rev.post_ret_pct > 0 ? c.up : (rev && rev.post_ret_pct < 0 ? c.down : c.text);
          const rankedChips = pStrat ? pStrat.rankedStocks : stList.map(s => {
            const sw = byCode[String(s.code)];
            return { code: String(s.code), name: sw ? sw.name : (s.name || s.code), flag: isUsSwingCode(s.code, sw || s) ? '🇺🇸' : '🇰🇷', pre: null };
          });
          html += `<div class="rounded-[24px] p-4 space-y-2.5" style="${cardStyle}">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-[10px] font-black opacity-55 tabular">#${pIdx + 1}</span>
                  ${pStrat
                    ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${pBgMap[pStrat.pattern.tone]}; color:${pFgMap[pStrat.pattern.tone]};">${pStrat.pattern.badge}</span>`
                    : `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="${tileStyle} opacity:0.85;">종료 · 복기</span>`}
                  <span class="text-[10px] font-bold opacity-60">${escHoldHtml(ev.category || '기타')}</span>
                </div>
                <div class="text-[14.5px] font-black mt-1 leading-snug">${escHoldHtml(ev.title)}</div>
              </div>
              <div class="text-right shrink-0">
                ${pStrat ? `<div class="text-base font-black tabular leading-none">복기 ${pStrat.score}점</div>` : ''}
                <div class="text-[11px] font-extrabold tabular ${pStrat ? 'mt-1' : ''}">${dLabel} <span class="text-[9.5px] font-bold opacity-55">(${escHoldHtml(ev.event_date || '')})</span></div>
              </div>
            </div>
            ${rev ? `<div class="grid grid-cols-2 gap-2 text-[11px] tabular">
              <div class="p-2 rounded-xl" style="${tileStyle}">
                <div class="text-[9.5px] font-bold opacity-60">선취매 실제 (D-30→D-3)</div>
                <div class="font-black mt-0.5" style="color:${preCol}">${fmtSigned(rev.pre_ret_pct, '%')} <span class="text-[9.5px] font-bold opacity-65">(${rev.win_cnt}/${rev.total_cnt}상승)</span></div>
              </div>
              <div class="p-2 rounded-xl" style="${tileStyle}">
                <div class="text-[9.5px] font-bold opacity-60">행사 후 흐름 (D-3→D+5)</div>
                <div class="font-black mt-0.5" style="color:${postCol}">${rev.post_ret_pct !== null && rev.post_ret_pct !== undefined ? fmtSigned(rev.post_ret_pct, '%') : '집계 전'}</div>
              </div>
            </div>` : `<div class="text-[10.5px] font-bold opacity-60 px-2.5 py-1.5 rounded-xl" style="${tileStyle}">복기 수익률 집계 대기 중 (스윙 배치 실행 후 표시)</div>`}
            ${pStrat ? `<div class="text-[10.5px] font-semibold px-2.5 py-2 rounded-xl space-y-1 leading-relaxed" style="${tileStyle}">
              <div class="font-bold">🧭 ${escHoldHtml(pStrat.comment)}</div>
              ${pStrat.nextLeaderLine ? `<div class="text-[10px] font-extrabold opacity-80 tabular">${escHoldHtml(pStrat.nextLeaderLine)}</div>` : ''}
            </div>` : ''}
            <div class="flex flex-wrap gap-1.5">
              ${rankedChips.map((item, idx) => {
                const rTxt = item.pre !== null ? ` · ${fmtSigned(item.pre, '%')}` : '';
                const rankPrefix = item.pre !== null ? `${idx + 1}위 ` : '';
                const chipStyle = (idx === 0 && item.pre !== null && item.pre > 0)
                  ? (d ? 'background:rgba(16,185,129,0.18); border:1.5px solid #34D399; color:#A7F3D0;' : 'background:#ECFDF5; border:1.5px solid #059669; color:#065F46;')
                  : tileStyle;
                return `<button type="button" data-swing-open="${escHoldHtml(item.code)}" data-swing-name="${escHoldHtml(item.name)}" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold tabular" style="${chipStyle}">${rankPrefix}${item.flag} ${escHoldHtml(item.name)}${rTxt} →</button>`;
              }).join('')}
            </div>
          </div>`;
        });
      }
    } else if (!merged.length) {
      html += `<div class="rounded-[24px] p-5 text-center text-xs font-bold opacity-65" style="${cardStyle}">등록된 이벤트가 없습니다. 위 <b>+ 이벤트 추가</b>로 관심 일정을 등록하거나 주간 이벤트 수집을 실행해 주세요.</div>`;
    } else {
      merged.forEach((ev, evIdx) => {
        const dDay = ev._dDay !== undefined ? ev._dDay : calcDDay(ev.event_date);
        const dLabel = dDay === null ? '미정' : (dDay === 0 ? 'D-Day' : (dDay > 0 ? `D-${dDay}` : `D+${Math.abs(dDay)}`));
        const stList = Array.isArray(ev.stocks) ? ev.stocks : [];
        const matched = ev._matched || stList.map(s => byCode[String(s.code)]);
        const evSt = evalEventStatus(dDay, matched);
        const evSc = ev._evScoreObj || { total: 0, line: '' };
        const rankedUp = rankEventStocks(stList, byCode);
        const evStrat = buildEventStrategy(ev, dDay, rankedUp, evHistMap[String(ev.id)], evSc);
        const evExit = buildEventExitGuide(ev, dDay, evHistMap[String(ev.id)], rankedUp);
        const bgMap = {
          good: d ? '#064E3B' : '#DCFCE7',
          warn: d ? '#78350F' : '#FEF3C7',
          muted: d ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
          neutral: d ? 'rgba(99,102,241,0.18)' : '#EEF2FF',
        };
        const fgMap = {
          good: d ? '#6EE7B7' : '#166534',
          warn: d ? '#FCD34D' : '#92400E',
          muted: c.muted,
          neutral: d ? '#A5B4FC' : '#4338CA',
        };
        const isUser = ev.source_type === 'user_local';
        const isPinned = Boolean(ev._pinned);
        const evCardStyle = isPinned
          ? `background-color:${c.card}; border:1.5px solid ${d ? '#34D399' : '#059669'};`
          : cardStyle;

        html += `<div class="rounded-[24px] p-4 space-y-2.5" style="${evCardStyle}">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-[10px] font-black opacity-55 tabular">#${evIdx + 1}</span>
                ${isPinned ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${d ? 'rgba(16,185,129,0.22)' : '#D1FAE5'}; color:${d ? '#6EE7B7' : '#065F46'};">📌 고정됨</span>` : ''}
                ${evExit.inSellWindow ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${d ? 'rgba(244,63,94,0.22)' : '#FFE4E6'}; color:${d ? '#FDA4AF' : '#BE123C'};">🔔 매도 창구 진입</span>` : ''}
                <span class="px-2 py-0.5 rounded-full text-[10px] font-black" style="background:${bgMap[evSt.tone]}; color:${fgMap[evSt.tone]};">${evSt.label}</span>
                <span class="text-[10px] font-bold opacity-60">${escHoldHtml(ev.category || '기타')}</span>
                <span class="text-[9.5px] font-bold opacity-55">${isUser ? '[직접 등록]' : (ev.source_type === 'official' ? '[공식 일정]' : (ev.source_type === 'us_ipo' ? '[미국 대형 IPO]' : (ev.source_type === 'kr_ipo' ? '[국내 대형 IPO]' : (ev.source_type === 'dart' ? '[공식 공시]' : '[AI 수집 · 추정]'))))}</span>
              </div>
              <div class="text-[14.5px] font-black mt-1 leading-snug">${escHoldHtml(ev.title)}</div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-base font-black tabular leading-none">${evSc.total}점</div>
              <div class="text-[11px] font-extrabold tabular mt-1">${dLabel} <span class="text-[9.5px] font-bold opacity-55">(${escHoldHtml(ev.event_date || '')})</span></div>
            </div>
          </div>
          ${ev.summary ? `<div class="text-[11px] font-semibold opacity-75 leading-relaxed">${escHoldHtml(ev.summary)}</div>` : ''}
          <div class="text-[10.5px] font-semibold px-2.5 py-2 rounded-xl space-y-1 leading-relaxed" style="${tileStyle}">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-full text-[9.5px] font-black" style="background:${bgMap[evStrat.grade.tone]}; color:${fgMap[evStrat.grade.tone]};">${evStrat.grade.badge}</span>
              <span class="text-[9.5px] font-bold opacity-65 tabular">${escHoldHtml(evStrat.scoreBreakdown)}</span>
            </div>
            <div class="font-bold">🧭 ${escHoldHtml(evStrat.tactic)}</div>
            <div class="text-[10px] font-extrabold opacity-85 tabular">${escHoldHtml(evStrat.leaderLine)}</div>
            ${evSc.line ? `<div class="text-[9.5px] font-bold opacity-65 tabular">📊 ${escHoldHtml(evSc.line)}</div>` : ''}
          </div>
          <div class="text-[10.5px] font-semibold px-2.5 py-2 rounded-xl space-y-1 leading-relaxed" style="background:${evExit.inSellWindow ? (d ? 'rgba(244,63,94,0.12)' : '#FFF1F2') : (d ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.03)')}; border:1px solid ${evExit.inSellWindow ? (d ? 'rgba(251,113,133,0.45)' : '#FDA4AF') : c.border};">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-[10px] font-black" style="color:${evExit.tone === 'warn' ? (d ? '#FCD34D' : '#B45309') : (evExit.tone === 'good' ? (d ? '#6EE7B7' : '#047857') : c.text)};">📤 매도·청산 가이드</span>
              ${evExit.winTxt ? `<span class="text-[9.5px] font-black tabular px-1.5 py-0.5 rounded-md" style="background:${bgMap[evExit.tone]}; color:${fgMap[evExit.tone]};">1차 창구 ${escHoldHtml(evExit.winTxt)}</span>` : ''}
            </div>
            <div class="text-[10px] font-bold opacity-85">${escHoldHtml(evExit.patternTxt)}</div>
            <div class="font-bold">→ ${escHoldHtml(evExit.actionTxt)}</div>
            ${evExit.stopLine ? `<div class="text-[9.5px] font-bold opacity-65 tabular">🛡 ${escHoldHtml(evExit.stopLine)}</div>` : ''}
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${stList.map(s => {
              const sw = byCode[String(s.code)];
              const isUs = isUsSwingCode(s.code, sw || s);
              const flag = isUs ? '🇺🇸 ' : '🇰🇷 ';
              const nm = sw ? sw.name : (s.name || s.code);
              const disp = sw ? Number(sw.metrics?.disp20_pct || 0) : 0;
              let tier = 4;
              let icon = '';
              let metaTxt = ' · 미집계';
              let btnStyle = `${tileStyle} opacity:0.62;`;
              if (sw) {
                const isExit = sw.status === 'EXIT' || sw.metrics?.above_ma60 === false;
                const isHot = sw.status === 'OVERHEAT' || disp >= 12.0;
                const isStrongTrend = !isExit && Number(sw.score || 0) >= 60 && Boolean(sw.metrics?.above_ma60);
                metaTxt = ` · ${sw.score}점 (이격 ${fmtSigned(disp, '%')})`;
                if (isStrongTrend && !isHot) {
                  tier = 0;
                  icon = '★ ';
                  btnStyle = d
                    ? 'background:rgba(16,185,129,0.18); border:1.5px solid #34D399; color:#A7F3D0;'
                    : 'background:#ECFDF5; border:1.5px solid #059669; color:#065F46;';
                } else if (isStrongTrend && isHot) {
                  tier = 1;
                  icon = '▲ ';
                  btnStyle = d
                    ? 'background:rgba(245,158,11,0.14); border:1px solid #F59E0B; color:#FDE68A;'
                    : 'background:#FFFBEB; border:1px solid #D97706; color:#92400E;';
                } else if (isExit) {
                  tier = 3;
                  icon = '▼ ';
                  btnStyle = `${tileStyle} border-color:${d ? 'rgba(248,113,113,0.45)' : 'rgba(220,38,38,0.35)'}; opacity:0.65;`;
                } else {
                  tier = 2;
                  icon = '○ ';
                  btnStyle = `${tileStyle} opacity:0.68;`;
                }
              }
              return { tier, score: sw ? Number(sw.score || 0) : -1, html: `<button type="button" data-swing-open="${escHoldHtml(s.code)}" data-swing-name="${escHoldHtml(nm)}" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold tabular" style="${btnStyle}">${icon}${flag}${escHoldHtml(nm)}${metaTxt} →</button>` };
            }).sort((a, b) => (a.tier - b.tier) || (b.score - a.score)).map(x => x.html).join('')}
          </div>
          <div class="flex items-center justify-between gap-2 pt-0.5">
            <div>${ev.source_url ? `<a href="${escHoldHtml(ev.source_url)}" target="_blank" rel="noopener noreferrer" class="text-[10.5px] font-extrabold underline underline-offset-2 opacity-70 hover:opacity-100">공식 원문 ↗</a>` : ''}</div>
            <div class="flex items-center gap-2">
            <button type="button" data-ev-pin="${escHoldHtml(ev.id)}" class="px-2.5 py-1 rounded-xl text-[10.5px] font-black" style="${isPinned ? (d ? 'background:rgba(16,185,129,0.18); border:1px solid #34D399; color:#A7F3D0;' : 'background:#ECFDF5; border:1px solid #059669; color:#065F46;') : tileStyle}">${isPinned ? '📌 고정 해제' : '📌 매집 고정'}</button>
            ${isUser
              ? `<button type="button" data-ev-del="${escHoldHtml(ev.id)}" class="px-2 py-1 rounded-xl text-[10.5px] font-bold opacity-60" style="${tileStyle}">삭제</button>`
              : `<button type="button" data-ev-hide="${escHoldHtml(ev.id)}" class="px-2 py-1 rounded-xl text-[10.5px] font-bold opacity-60" style="${tileStyle}">✕ 숨김</button>`}
            </div>
          </div>
        </div>`;
      });
    }
  }

  box.innerHTML = html;

  const bScore = document.getElementById('btn-swing-sub-score');
  const bEv = document.getElementById('btn-swing-sub-events');
  const bRef = document.getElementById('btn-swing-refresh');
  if (bScore) bScore.onclick = () => { state.swingSubTab = 'SCORE'; renderSwingView(); };
  if (bEv) bEv.onclick = () => { state.swingSubTab = 'EVENTS'; renderSwingView(); };
  if (bRef) bRef.onclick = () => fetchSwingData(true);

  box.querySelectorAll('[data-swing-market]').forEach(el => {
    el.addEventListener('click', () => {
      state.swingMarket = el.dataset.swingMarket || 'ALL';
      renderSwingView();
    });
  });
  box.querySelectorAll('[data-swing-filter]').forEach(el => {
    el.addEventListener('click', () => {
      state.swingFilter = el.dataset.swingFilter || 'ALL';
      renderSwingView();
    });
  });
  const bindSwingOpenBtns = (rootEl) => {
    (rootEl || box).querySelectorAll('[data-swing-open]').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.swingOpen;
        const name = btn.dataset.swingName || code;
        state.tab = 'STOCK';
        state.lastDayTab = 'STOCK';
        state.phaseOverride = null;
        state.lastTickPrice = null;
        state.stockDisplayNameHint = name;
        state.stockQuery = code;
        safeWrite('daybook_v8_stock', code);
        const inp = document.getElementById('stock-search-input');
        if (inp) inp.value = name;
        scheduleLiveLoops();
        scrollViewToTop(false);
        fetchStockData(code, false);
      });
    });
  };
  const sInp = document.getElementById('swing-search-input');
  if (sInp) {
    let composing = false;
    const applySwingFilter = () => {
      state.swingSearch = sInp.value || '';
      const wrap = document.getElementById('swing-cards-wrap');
      if (wrap && typeof box._buildSwingCardsHtml === 'function') {
        wrap.innerHTML = box._buildSwingCardsHtml(state.swingSearch);
        bindSwingOpenBtns(wrap);
      }
    };
    sInp.addEventListener('compositionstart', () => { composing = true; });
    sInp.addEventListener('compositionend', () => { composing = false; applySwingFilter(); });
    sInp.addEventListener('input', () => { if (!composing) applySwingFilter(); });
  }
  const bTog = document.getElementById('btn-event-form-toggle');
  if (bTog) bTog.onclick = () => { state.eventFormOpen = !state.eventFormOpen; renderSwingView(); };
  const evForm = document.getElementById('user-event-form');
  if (evForm) {
    evForm.addEventListener('submit', e => {
      e.preventDefault();
      const title = (document.getElementById('ev-in-title')?.value || '').trim();
      const dt = (document.getElementById('ev-in-date')?.value || '').trim();
      const cat = (document.getElementById('ev-in-cat')?.value || '기타').trim();
      const rawCodes = (document.getElementById('ev-in-codes')?.value || '').trim();
      const note = (document.getElementById('ev-in-note')?.value || '').trim();
      const codes = rawCodes
        .split(/[,\s]+/)
        .map(x => x.trim().toUpperCase())
        .filter(x => /^(?=[0-9A-Z]{6}$)(?=.*\d)[0-9A-Z]{6}$/.test(x) || /^[A-Z][A-Z0-9.-]{0,5}$/.test(x));
      if (!title || !dt || !codes.length) {
        showToast('이벤트명, 날짜, 종목코드/티커를 확인해 주세요');
        return;
      }
      const allByCode = {
        ...((state.swingData && state.swingData.by_code) || {}),
        ...((state.swingUsData && state.swingUsData.by_code) || {}),
      };
      const list = loadUserEvents();
      list.push({
        id: 'u_' + Date.now(),
        title,
        category: cat,
        event_date: dt,
        summary: note,
        source_type: 'user_local',
        is_estimated: false,
        stocks: codes.map(cd => ({
          code: cd,
          name: (allByCode[cd]?.name) || cd,
          market: /^(?=[0-9A-Z]{6}$)(?=.*\d)[0-9A-Z]{6}$/.test(cd) ? 'KR' : 'US',
        })),
      });
      saveUserEvents(list);
      state.eventFormOpen = false;
      showToast('이벤트가 등록됐어요');
      renderSwingView();
    });
  }
  box.querySelectorAll('[data-ev-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.eventShowPast = false;
      state.eventSortMode = btn.dataset.evSort || 'SCORE';
      renderSwingView();
    });
  });
  const bPast = document.getElementById('btn-ev-past-toggle');
  if (bPast) {
    bPast.onclick = () => {
      state.eventShowPast = !state.eventShowPast;
      renderSwingView();
    };
  }
  box.querySelectorAll('[data-ev-pin]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = String(btn.dataset.evPin || '');
      if (!id) return;
      const pinned = loadPinnedEvents();
      if (pinned[id]) {
        delete pinned[id];
        savePinnedEvents(pinned);
        showToast('이벤트 고정을 해제했어요');
      } else {
        const srcEv = box._renderedEventsMap?.get(id);
        if (srcEv) {
          const { _pinned, ...cleanEv } = srcEv;
          pinned[id] = cleanEv;
          savePinnedEvents(pinned);
          showToast('📌 상단에 고정됐어요 (다음 수집 때도 유지)');
        }
      }
      renderSwingView();
    });
  });
  const bUnhide = document.getElementById('btn-ev-unhide-all');
  if (bUnhide) {
    bUnhide.onclick = () => {
      saveHiddenEventIds(new Set());
      showToast('숨긴 이벤트를 모두 복원했어요');
      renderSwingView();
    };
  }
  box.querySelectorAll('[data-ev-hide]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = String(btn.dataset.evHide || '');
      if (!id) return;
      const hidden = loadHiddenEventIds();
      hidden.add(id);
      saveHiddenEventIds(hidden);
      const pinned = loadPinnedEvents();
      if (pinned[id]) { delete pinned[id]; savePinnedEvents(pinned); }
      showToast('해당 이벤트를 숨김 처리했어요');
      renderSwingView();
    });
  });
  box.querySelectorAll('[data-ev-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.evDel;
      saveUserEvents(loadUserEvents().filter(x => x.id !== id));
      const pinned = loadPinnedEvents();
      if (pinned[id]) { delete pinned[id]; savePinnedEvents(pinned); }
      renderSwingView();
    });
  });
  bindSwingOpenBtns(box);
}


// ============================================================
// Real-Time Public Alerts Feed Modal (v11.22.0)
// ============================================================
function escAlertHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAlertCatMeta(cat) {
  if (cat === 'signal') return { label: '⚡ 매수·돌파', bgLight: '#FFF1F2', bgDark: '#311923', fgLight: '#E11D48', fgDark: '#FB7185' };
  if (cat === 'pullback') return { label: '🎯 눌림·종가', bgLight: '#EEF2FF', bgDark: '#1E243B', fgLight: '#4F46E5', fgDark: '#818CF8' };
  if (cat === 'band') return { label: '📊 선물밴드', bgLight: '#ECFEFF', bgDark: '#162C33', fgLight: '#0891B2', fgDark: '#22D3EE' };
  return { label: '📰 브리핑', bgLight: '#F3F4F6', bgDark: '#232936', fgLight: '#374151', fgDark: '#CBD5E1' };
}

function renderAlertsBadge() {
  const badge = document.getElementById('alerts-badge');
  if (!badge) return;
  const unread = (state.alertsList || []).filter(it => Number(it.ts || 0) > state.alertsLastSeenTs).length;
  if (unread > 0) {
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function markAlertsSeen() {
  const maxTs = (state.alertsList || []).reduce((mx, it) => Math.max(mx, Number(it.ts || 0)), 0);
  const nowSec = Math.floor(Date.now() / 1000);
  const seen = Math.max(state.alertsLastSeenTs, maxTs, nowSec);
  state.alertsLastSeenTs = seen;
  safeWrite('daybook_v1122_alerts_seen', String(seen));
  renderAlertsBadge();
}

async function fetchAlertsFeed(force = false, silent = true) {
  if (!state.workerUrl || state.alertsLoading) return;
  state.alertsLoading = true;
  state.alertsError = '';
  if (state.alertsOpen) renderAlertsModal();
  try {
    const base = state.workerUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/alerts${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const list = Array.isArray(data.alerts) ? data.alerts : [];
    const prevTopId = state.alertsLatestKnownId;
    const newTop = list[0];
    state.alertsList = list;
    state.alertsUpdatedKst = data.updatedKst || '';
    if (newTop && newTop.id) {
      if (prevTopId && prevTopId !== newTop.id && !state.alertsOpen) {
        const shortTitle = String(newTop.title || '').slice(0, 36);
        showToast(`🔔 새 알림: ${shortTitle}`);
      }
      state.alertsLatestKnownId = newTop.id;
    }
    if (state.alertsOpen) markAlertsSeen();
  } catch (err) {
    state.alertsError = '알림을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';
    if (!silent) showToast(state.alertsError, true);
  } finally {
    state.alertsLoading = false;
    renderAlertsBadge();
    if (state.alertsOpen) renderAlertsModal();
  }
}

function openAlertsModal() {
  state.alertsOpen = true;
  const modal = document.getElementById('alerts-modal');
  if (modal) modal.classList.remove('hidden');
  markAlertsSeen();
  renderAlertsModal();
  fetchAlertsFeed(true, true);
}

function closeAlertsModal() {
  state.alertsOpen = false;
  const modal = document.getElementById('alerts-modal');
  if (modal) modal.classList.add('hidden');
}

function formatAlertBodyHtml(body, c, d) {
  const safe = escAlertHtml(body || '');
  return safe
    .split('\n')
    .map(ln => {
      const t = ln.trim();
      if (!t) return '<div class="h-1.5"></div>';
      if (t.startsWith('[') && t.endsWith(']')) {
        return `<div class="mt-2 mb-0.5 text-[11px] font-black" style="color:${d ? '#93C5FD' : '#2563EB'};">${t}</div>`;
      }
      if (t.includes('Gemini AI 분석 생성 중')) {
        return `<div class="mt-1.5 text-[11px] font-bold italic opacity-65">${t}</div>`;
      }
      return `<div class="text-[11.5px] leading-relaxed break-words">${t}</div>`;
    })
    .join('');
}

function renderAlertsModal() {
  const modal = document.getElementById('alerts-modal');
  const sheet = document.getElementById('alerts-sheet');
  const head = document.getElementById('alerts-sheet-head');
  const bodyEl = document.getElementById('alerts-list-body');
  const countPill = document.getElementById('alerts-count-pill');
  const updEl = document.getElementById('alerts-updated-line');
  if (!modal || !sheet || !head || !bodyEl) return;

  const c = getColors();
  const d = state.dark;
  sheet.style.backgroundColor = c.card;
  sheet.style.color = c.text;
  sheet.style.border = `1px solid ${c.border}`;
  head.style.borderColor = c.border;
  head.style.backgroundColor = c.card;

  ['btn-alerts-refresh', 'btn-alerts-close'].forEach(id => {
    const b = document.getElementById(id);
    if (b) {
      b.style.backgroundColor = c.tile;
      b.style.color = c.text;
      b.style.border = `1px solid ${c.border}`;
    }
  });
  const refB = document.getElementById('btn-alerts-refresh');
  if (refB) refB.textContent = state.alertsLoading ? '…' : '↻';

  document.querySelectorAll('.alert-filter-btn').forEach(btn => {
    const on = btn.dataset.af === state.alertsFilter;
    btn.style.backgroundColor = on ? (d ? '#F8FAFC' : '#111827') : c.tile;
    btn.style.color = on ? (d ? '#111827' : '#FFFFFF') : c.muted;
  });

  const all = state.alertsList || [];
  const filtered = all.filter(it => {
    if (state.alertsFilter === 'ALL') return true;
    if (state.alertsFilter === 'pullback') return it.category === 'pullback' || it.category === 'band';
    return it.category === state.alertsFilter;
  });

  if (countPill) {
    countPill.textContent = `${filtered.length}건`;
    countPill.style.backgroundColor = c.tile;
    countPill.style.color = c.text;
  }
  if (updEl) {
    updEl.textContent = state.alertsUpdatedKst
      ? `갱신 ${state.alertsUpdatedKst.slice(5, 19)} · 공용 시장·종목 알림 (개인 보유 제외)`
      : '공용 시장·종목 알림 실시간 연동 (개인 보유 제외)';
  }
  renderPushBar(c, d);

  if (state.alertsError && !all.length) {
    bodyEl.innerHTML = `<div class="rounded-2xl p-5 text-center text-xs font-bold opacity-75" style="background:${c.tile};">${escAlertHtml(state.alertsError)}</div>`;
    return;
  }

  if (!filtered.length) {
    bodyEl.innerHTML = `
      <div class="rounded-2xl p-6 text-center space-y-1.5" style="background:${c.tile}; border:1px solid ${c.border};">
        <div class="text-2xl">🔔</div>
        <div class="text-xs font-black">아직 수신된 공용 알림이 없습니다</div>
        <div class="text-[11px] font-semibold opacity-65 leading-relaxed">
          텔레그램으로 장초반 초입·강력 매수·프로그램 돌파·정규 브리핑이 발송되면<br/>이곳에 실시간으로 자동 쌓입니다.
        </div>
      </div>`;
    return;
  }

  bodyEl.innerHTML = filtered.map(it => {
    const meta = getAlertCatMeta(it.category);
    const stocks = Array.isArray(it.stocks) ? it.stocks : [];
    const stockChips = stocks.length
      ? `<div class="mt-2.5 pt-2 border-t flex flex-wrap gap-1.5" style="border-color:${c.border};">
          ${stocks.map(st => `<button type="button" data-alert-stock="${escAlertHtml(st.code)}" class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition-colors" style="background:${d ? '#1E293B' : '#EFF6FF'}; color:${d ? '#93C5FD' : '#1D4ED8'}; border:1px solid ${d ? '#334155' : '#BFDBFE'};">🔎 ${escAlertHtml(st.name)} (${escAlertHtml(st.code)}) 분석 →</button>`).join('')}
        </div>`
      : '';
    return `
      <article class="rounded-2xl p-3.5 transition-colors" style="background:${c.tile}; border:1px solid ${c.border};">
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <span class="px-2 py-0.5 rounded-lg text-[10px] font-black" style="background:${d ? meta.bgDark : meta.bgLight}; color:${d ? meta.fgDark : meta.fgLight};">${meta.label}</span>
          <span class="text-[10.5px] font-bold tabular opacity-60">${escAlertHtml(it.timeKst || '')}</span>
        </div>
        <div class="text-[13px] font-black leading-snug break-keep">${escAlertHtml(it.title || '')}</div>
        ${it.body ? `<div class="mt-1.5 opacity-90">${formatAlertBodyHtml(it.body, c, d)}</div>` : ''}
        ${stockChips}
      </article>`;
  }).join('');

  bodyEl.querySelectorAll('[data-alert-stock]').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.alertStock;
      closeAlertsModal();
      if (code) jumpToStockAnalysis(code);
    });
  });
}

function bindAlertsEvents() {
  const openBtn = document.getElementById('btn-alerts-open');
  const closeBtn = document.getElementById('btn-alerts-close');
  const refBtn = document.getElementById('btn-alerts-refresh');
  const modal = document.getElementById('alerts-modal');
  if (openBtn) openBtn.addEventListener('click', openAlertsModal);
  if (closeBtn) closeBtn.addEventListener('click', closeAlertsModal);
  if (refBtn) refBtn.addEventListener('click', () => fetchAlertsFeed(true, false));
  if (modal) {
    modal.addEventListener('click', e => {
      if (e.target === modal) closeAlertsModal();
    });
  }
  document.querySelectorAll('.alert-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.alertsFilter = btn.dataset.af || 'ALL';
      renderAlertsModal();
    });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.alertsOpen) closeAlertsModal();
  });
  const pushTog = document.getElementById('btn-push-toggle');
  const pushTst = document.getElementById('btn-push-test');
  if (pushTog) pushTog.addEventListener('click', toggleWebPush);
  if (pushTst) pushTst.addEventListener('click', sendTestWebPush);
}


// ============================================================
// PWA Web Push Subscription Controls (v11.23.0)
// ============================================================
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIosSafariNotStandalone() {
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || Boolean(window.navigator.standalone);
  return isIos && !standalone;
}

async function getActiveSwReg() {
  if (!('serviceWorker' in navigator)) return null;
  let reg = await navigator.serviceWorker.getRegistration('./sw.js');
  if (!reg) reg = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  return reg;
}

async function refreshPushStatus() {
  if (isIosSafariNotStandalone()) {
    state.pushSupported = false;
    state.pushSubscribed = false;
    state.pushNote = '아이폰은 Safari 공유 → 홈 화면에 추가 후 열어주세요';
    if (state.alertsOpen) renderAlertsModal();
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    state.pushSupported = false;
    state.pushSubscribed = false;
    state.pushNote = '이 브라우저는 웹 푸시를 지원하지 않습니다';
    if (state.alertsOpen) renderAlertsModal();
    return;
  }
  state.pushSupported = true;
  try {
    const reg = await getActiveSwReg();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    state.pushSubscribed = Boolean(sub);
    if (Notification.permission === 'denied') {
      state.pushNote = '브라우저 알림이 차단됨 (사이트 설정에서 허용 필요)';
    } else {
      state.pushNote = sub ? '이 기기에서 상단 푸시 알림 수신 중' : '앱을 꺼놔도 상단 푸시로 신호 수신';
    }
  } catch (_) {
    state.pushSubscribed = false;
    state.pushNote = '푸시 상태 확인 지연';
  }
  if (state.alertsOpen) renderAlertsModal();
}

function renderPushBar(c, d) {
  const bar = document.getElementById('push-control-bar');
  const subEl = document.getElementById('push-status-sub');
  const togBtn = document.getElementById('btn-push-toggle');
  const testBtn = document.getElementById('btn-push-test');
  if (!bar || !subEl || !togBtn || !testBtn) return;

  bar.style.backgroundColor = c.tile;
  bar.style.border = `1px solid ${c.border}`;
  subEl.textContent = state.pushNote || (state.pushSubscribed ? '이 기기에서 상단 푸시 알림 수신 중' : '앱을 꺼놔도 상단 푸시로 신호 수신');

  togBtn.disabled = state.pushBusy || !state.pushSupported;
  if (!state.pushSupported) {
    togBtn.textContent = '안내 확인';
    togBtn.style.backgroundColor = c.card;
    togBtn.style.color = c.muted;
    togBtn.style.border = `1px solid ${c.border}`;
    testBtn.classList.add('hidden');
  } else if (state.pushSubscribed) {
    togBtn.textContent = state.pushBusy ? '처리 중' : '끄기';
    togBtn.style.backgroundColor = d ? '#311923' : '#FFF1F2';
    togBtn.style.color = c.up;
    togBtn.style.border = `1px solid ${c.up}55`;
    testBtn.classList.remove('hidden');
    testBtn.disabled = state.pushBusy;
    testBtn.style.backgroundColor = c.card;
    testBtn.style.color = c.text;
    testBtn.style.border = `1px solid ${c.border}`;
  } else {
    togBtn.textContent = state.pushBusy ? '처리 중' : '켜기';
    togBtn.style.backgroundColor = d ? '#F8FAFC' : '#111827';
    togBtn.style.color = d ? '#111827' : '#FFFFFF';
    togBtn.style.border = 'none';
    testBtn.classList.add('hidden');
  }
}

async function toggleWebPush() {
  if (!state.workerUrl) {
    showToast('Worker 주소가 설정되어 있지 않습니다.', true);
    return;
  }
  if (isIosSafariNotStandalone()) {
    showToast('아이폰은 Safari 공유 → 홈 화면에 추가 후 아이콘으로 열어 켜주세요.', true);
    return;
  }
  if (!state.pushSupported || state.pushBusy) return;
  state.pushBusy = true;
  if (state.alertsOpen) renderAlertsModal();
  const base = state.workerUrl.replace(/\/+$/, '');
  try {
    const reg = await getActiveSwReg();
    if (!reg) throw new Error('서비스워커 등록 실패');

    if (state.pushSubscribed) {
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const ep = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        await fetch(`${base}/push/unsubscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: ep })
        }).catch(() => {});
      }
      state.pushSubscribed = false;
      state.pushNote = '이 기기의 푸시 알림을 껐습니다';
      showToast('기기 푸시 알림을 해제했습니다.');
    } else {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        state.pushNote = '알림 권한이 허용되지 않았습니다';
        showToast('브라우저 알림 권한을 허용해 주세요.', true);
        return;
      }
      const keyRes = await fetch(`${base}/push/vapid-key`, { cache: 'no-store' });
      const keyJson = await keyRes.json();
      if (!keyJson || !keyJson.ok || !keyJson.publicKey) {
        throw new Error('서버 VAPID 키 조회 실패');
      }
      const existing = await reg.pushManager.getSubscription();
      const sub = existing || await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey)
      });
      const saveRes = await fetch(`${base}/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() })
      });
      const saveJson = await saveRes.json();
      if (!saveJson || !saveJson.ok) {
        throw new Error(saveJson && saveJson.error ? saveJson.error : '구독 저장 실패');
      }
      state.pushSubscribed = true;
      state.pushNote = '이 기기에서 상단 푸시 알림 수신 중';
      showToast('🔔 이 기기의 푸시 알림을 켰습니다! 테스트 버튼으로 확인해 보세요.');
    }
  } catch (err) {
    showToast('푸시 설정 실패: ' + (err && err.message ? err.message : '오류'), true);
  } finally {
    state.pushBusy = false;
    await refreshPushStatus();
  }
}

async function sendTestWebPush() {
  if (!state.workerUrl || state.pushBusy) return;
  state.pushBusy = true;
  if (state.alertsOpen) renderAlertsModal();
  const base = state.workerUrl.replace(/\/+$/, '');
  try {
    const reg = await getActiveSwReg();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) {
      showToast('먼저 푸시 알림을 켜주세요.', true);
      return;
    }
    const res = await fetch(`${base}/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON() })
    });
    const j = await res.json();
    if (j && j.ok) {
      showToast('✅ 테스트 푸시를 보냈습니다! 상단 알림을 확인해 주세요.');
    } else {
      showToast('테스트 발송 실패 (' + (j && (j.status || j.error) ? (j.status || j.error) : '오류') + ')', true);
    }
  } catch (err) {
    showToast('테스트 발송 오류: ' + (err && err.message ? err.message : '오류'), true);
  } finally {
    state.pushBusy = false;
    if (state.alertsOpen) renderAlertsModal();
  }
}
