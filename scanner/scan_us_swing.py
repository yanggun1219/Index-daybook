#!/usr/bin/env python3
"""
지수 관측소 · 미국 스윙/중장기(4~12주) 점수판 배치 스캐너 (화~토 07:30 KST, 미국 장 마감 후)
- 1단계: Nasdaq 공식 전종목 스크리너(~6,500종목)에서 시총($2B↑)·주가($10↑)·거래대금($30M↑) 필터 후 시총/거래대금/강세 상위 동적 추출 (+ Yahoo 스크리너 폴백)
- 2단계: 핵심 주도주 62종목 + events.json 미국 티커 + 1단계 동적 후보(최대 180종목)를 Yahoo Finance v8 chart API로 정밀 채점
- 한국 스윙 점수판(100점)과 동일한 척도:
  추세(30) + SPY 대비 RS(25) + 52주 신고가(15) + 20일 거래량 매집(20) + 시장/안정(10)
- events.json에 연결된 미국 종목의 1년 전 동일 시기(D-30 -> D-3) 실제 수익률도 함께 계산
- 결과: swing_us.json
"""

import json
import os
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from pathlib import Path

try:
    from sec_edgar import audit_us_ticker_sec, load_ticker_cik_map
except ImportError:
    from scanner.sec_edgar import audit_us_ticker_sec, load_ticker_cik_map

KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

# 미국 유동성·주도 섹터 핵심 유니버스 (티커, 표시명, 섹터)
US_CORE_UNIVERSE = [
    # 빅테크·AI·반도체
    ("NVDA", "엔비디아", "AI·반도체"),
    ("AAPL", "애플", "빅테크"),
    ("MSFT", "마이크로소프트", "빅테크·AI"),
    ("GOOGL", "알파벳", "빅테크·AI"),
    ("AMZN", "아마존", "빅테크·클라우드"),
    ("META", "메타", "빅테크·AI"),
    ("AVGO", "브로드컴", "AI·반도체"),
    ("TSM", "TSMC", "반도체"),
    ("AMD", "AMD", "AI·반도체"),
    ("QCOM", "퀄컴", "반도체·통신"),
    ("MU", "마이크론", "메모리·HBM"),
    ("ASML", "ASML", "반도체장비"),
    ("AMAT", "어플라이드머티리얼즈", "반도체장비"),
    ("LRCX", "램리서치", "반도체장비"),
    ("KLAC", "KLA", "반도체장비"),
    ("ARM", "ARM", "AI·반도체"),
    ("ORCL", "오라클", "클라우드·AI"),
    ("PLTR", "팔란티어", "AI·소프트웨어"),
    ("CRWD", "크라우드스트라이크", "사이버보안"),
    ("PANW", "팔로알토", "사이버보안"),
    ("NOW", "서비스나우", "소프트웨어"),
    ("CRM", "세일즈포스", "소프트웨어"),
    ("APP", "앱러빈", "AI·광고"),
    # 전력·데이터센터·에너지·로봇·EV
    ("VRT", "버티브", "데이터센터·전력"),
    ("GEV", "GE버노바", "전력인프라"),
    ("ETN", "이튼", "전력인프라"),
    ("CEG", "콘스텔레이션에너지", "원전·전력"),
    ("VST", "비스트라", "전력·에너지"),
    ("TSLA", "테슬라", "EV·로봇"),
    ("ISRG", "인튜이티브서지컬", "의료로봇"),
    ("XOM", "엑슨모빌", "에너지"),
    # 바이오·제약·헬스케어
    ("LLY", "일라이릴리", "바이오·비만"),
    ("NVO", "노보노디스크", "바이오·비만"),
    ("UNH", "유나이티드헬스", "헬스케어"),
    ("JNJ", "존슨앤드존슨", "제약·헬스"),
    ("ABBV", "애브비", "바이오·제약"),
    ("MRK", "머크", "제약·항암"),
    ("AMGN", "암젠", "바이오"),
    ("VRTX", "버텍스", "바이오"),
    ("REGN", "리제네론", "바이오"),
    ("AZN", "아스트라제네카", "제약·항암"),
    ("TMO", "써모피셔", "바이오장비"),
    ("DHR", "다나허", "바이오장비"),
    # 방산·우주항공
    ("LMT", "록히드마틴", "방산·우주"),
    ("RTX", "RTX", "방산·항공"),
    ("NOC", "노스롭그루먼", "방산·우주"),
    ("GD", "제너럴다이내믹스", "방산"),
    ("GE", "GE에어로스페이스", "항공우주"),
    ("RKLB", "로켓랩", "우주항공"),
    # 금융·소비재·게임·미디어
    ("JPM", "JP모건", "금융"),
    ("GS", "골드만삭스", "금융"),
    ("V", "비자", "결제·금융"),
    ("MA", "마스터카드", "결제·금융"),
    ("COST", "코스트코", "소비재"),
    ("WMT", "월마트", "소비재"),
    ("NFLX", "넷플릭스", "미디어"),
    ("SPOT", "스포티파이", "미디어"),
    ("TTWO", "테이크투", "게임"),
    ("EA", "EA", "게임"),
    ("UBER", "우버", "플랫폼"),
    ("COIN", "코인베이스", "핀테크·가상자산"),
    ("HOOD", "로빈후드", "핀테크"),
]

RECURRING_CATS = {"전시·컨퍼런스", "바이오·학회", "주주환원"}
RECURRING_TITLE_RE = re.compile(
    r"(CES|MWC|GTC|JP모건|ASCO|AACR|ESMO|결산|배당|주주환원|정기|컨퍼런스|박람회|전시|COMPUTEX|게임스컴|IFA|방산)",
    re.IGNORECASE,
)



SKIP_SYM_RE = re.compile(r"(\^|=|\.|/|W$|R$|U$|WS$)")
SKIP_NAME_RE = re.compile(
    r"\b(ETF|ETN|Trust|Fund|Acquisition|SPAC|Warrant|Preferred|Depositary|Notes|Bond|ProShares|Direxion|iShares|Vanguard|SPDR|Invesco|UltraPro|2x|3x|Inverse|Short)\b",
    re.IGNORECASE,
)
US_CORE_MAP = {t: (nm, sec) for (t, nm, sec) in US_CORE_UNIVERSE}

SECTOR_KO_MAP = {
    "technology": "테크·IT",
    "health care": "헬스케어·바이오",
    "healthcare": "헬스케어·바이오",
    "finance": "금융",
    "financial services": "금융",
    "industrials": "산업재·방산",
    "consumer discretionary": "소비재",
    "consumer cyclical": "소비재",
    "consumer staples": "필수소비재",
    "consumer defensive": "필수소비재",
    "energy": "에너지",
    "utilities": "유틸리티·전력",
    "communication services": "통신·미디어",
    "telecommunications": "통신·미디어",
    "basic materials": "소재",
    "real estate": "리츠·부동산",
}


def parse_num(val, default=0.0) -> float:
    if val is None:
        return default
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(",", "").replace("$", "").replace("%", "").replace("+", "")
    if not s or s in ("--", "N/A", "nan", "None"):
        return default
    try:
        return float(s)
    except ValueError:
        return default


def normalize_us_sector(raw_sector: str, sym: str) -> str:
    if sym in US_CORE_MAP:
        return US_CORE_MAP[sym][1]
    k = str(raw_sector or "").strip().lower()
    return SECTOR_KO_MAP.get(k, "미국")


def fetch_json(url: str, timeout: float = 12.0, extra_headers: dict | None = None):
    headers = {"User-Agent": UA, "Accept": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _clean_us_name(sym: str, raw_name: str) -> str:
    if sym in US_CORE_MAP:
        return US_CORE_MAP[sym][0]
    s = str(raw_name or sym).strip()
    for sep in (" Common Stock", " Ordinary Shares", " Class A", " Class C", " American Depositary", " Inc.", " Inc", " Corp.", " Corp", " Corporation", " Holdings", " Limited", " Ltd.", " Ltd", " plc", " PLC", " N.V."):
        if sep in s:
            s = s.split(sep)[0].strip()
    return (s.rstrip(",.- ") or sym)[:24]


def extract_swing_candidates_from_nasdaq_rows(rows: list[dict]) -> list[tuple[str, str, str, float]]:
    """Nasdaq 전종목 rows에서 스윙 적합 중대형·고유동성 후보(sym, name, sector, priority_score) 추출."""
    liquid = []
    for r in (rows or []):
        sym = str(r.get("symbol") or "").strip().upper()
        name = str(r.get("name") or "").strip()
        if not sym or len(sym) > 5 or not re.fullmatch(r"[A-Z]+", sym) or SKIP_SYM_RE.search(sym):
            continue
        if SKIP_NAME_RE.search(name):
            continue
        price = parse_num(r.get("lastsale"))
        pct = parse_num(r.get("pctchange"))
        vol = parse_num(r.get("volume"))
        mcap = parse_num(r.get("marketCap"))
        # 스윙 노이즈(동전주·초소형 잡주) 차단: 주가 $10↑, 시총 $2B↑(제공 시), 일 거래대금 $30M↑
        if price < 10.0 or vol < 300_000:
            continue
        if mcap > 0 and mcap < 2_000_000_000:
            continue
        dvol_m = (price * vol) / 1e6
        if dvol_m < 30.0:
            continue
        liquid.append((sym, name, str(r.get("sector") or ""), mcap, dvol_m, pct))

    # 1) 시총 상위 80 + 2) 거래대금 상위 70 + 3) 건전 강세(+0.5%~+12%, 시총 $5B↑, 거래대금 $50M↑) 상위 35
    top_cap = sorted(liquid, key=lambda x: x[3], reverse=True)[:80]
    top_dvol = sorted(liquid, key=lambda x: x[4], reverse=True)[:70]
    top_mom = sorted(
        [x for x in liquid if 0.5 <= x[5] <= 12.0 and x[4] >= 50.0 and (x[3] == 0 or x[3] >= 5_000_000_000)],
        key=lambda x: x[4] * (1.0 + x[5] * 0.15),
        reverse=True,
    )[:35]

    picked = {}
    for sym, name, sec, mcap, dvol_m, pct in top_cap + top_dvol + top_mom:
        if sym not in picked:
            picked[sym] = (_clean_us_name(sym, name), normalize_us_sector(sec, sym), dvol_m + (mcap / 1e9) * 0.5)
    return sorted([(sym, v[0], v[1], v[2]) for sym, v in picked.items()], key=lambda x: x[3], reverse=True)


def fetch_dynamic_us_swing_candidates(events_path: Path, max_candidates: int = 180):
    """1단계: 미국 전종목(Nasdaq 스크리너 + Yahoo 폴백)에서 스윙 후보를 동적 수집하고 코어·이벤트와 병합."""
    universe_total = len(US_CORE_UNIVERSE)
    dynamic_list = []

    # A) Nasdaq 공식 전종목 스크리너 (~6,500종목)
    try:
        nq_url = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=6500&download=true"
        j = fetch_json(
            nq_url,
            timeout=15.0,
            extra_headers={"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"},
        )
        rows = ((j.get("data") or {}).get("rows")) or []
        if rows:
            universe_total = max(universe_total, len(rows))
            dynamic_list = extract_swing_candidates_from_nasdaq_rows(rows)
            print(f"      [Nasdaq] Screened {len(rows)} US stocks -> {len(dynamic_list)} swing-grade dynamic leaders")
    except Exception as e:
        print(f"      [INFO] Nasdaq screener skipped ({e}), using Yahoo screeners + core.")

    # B) Yahoo Finance 스크리너 보강/폴백
    if len(dynamic_list) < 60:
        seen_d = {x[0] for x in dynamic_list}
        for scr_id in ("most_actives", "day_gainers"):
            try:
                y_url = f"https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds={scr_id}&count=40"
                yj = fetch_json(y_url, timeout=8.0)
                quotes = (((yj.get("finance") or {}).get("result") or [{}])[0]).get("quotes") or []
                for q in quotes:
                    sym = str(q.get("symbol") or "").strip().upper()
                    if not sym or sym in seen_d or not re.fullmatch(r"[A-Z]{1,5}", sym) or SKIP_SYM_RE.search(sym):
                        continue
                    if q.get("quoteType") not in ("EQUITY", None):
                        continue
                    price = parse_num(q.get("regularMarketPrice"))
                    if price < 10.0:
                        continue
                    raw_nm = str(q.get("shortName") or q.get("longName") or sym)
                    if SKIP_NAME_RE.search(raw_nm):
                        continue
                    seen_d.add(sym)
                    dynamic_list.append((sym, _clean_us_name(sym, raw_nm), normalize_us_sector(q.get("sector") or "", sym), 100.0))
            except Exception:
                continue

    # C) 병합 순서: 1) 이벤트 연결 미국 티커(필수) -> 2) 코어 62종목(한글명 유지) -> 3) 동적 추출 상위 (총 최대 max_candidates)
    cand_map = {}
    for t, nm in load_us_event_tickers(events_path).items():
        if t in US_CORE_MAP:
            cand_map[t] = (t, US_CORE_MAP[t][0], US_CORE_MAP[t][1])
        else:
            cand_map[t] = (t, nm, "미국")

    for t, nm, sec in US_CORE_UNIVERSE:
        if t not in cand_map:
            cand_map[t] = (t, nm, sec)

    for sym, nm, sec, _ in dynamic_list:
        if len(cand_map) >= max_candidates:
            break
        if sym not in cand_map:
            cand_map[sym] = (sym, nm, sec)

    return universe_total, list(cand_map.values())


def sma(vals: list[float], n: int):
    if len(vals) < n or n <= 0:
        return None
    return sum(vals[-n:]) / n


def fetch_yahoo_daily_rows(ticker: str) -> list[tuple]:
    """Yahoo Finance v8 chart API에서 최근 2년 일봉 [(YYYYMMDD, o, h, l, c, v), ...] 반환."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?range=5y&interval=1d&includeAdjustedClose=true"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    data = None
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            break
        except Exception as exc:
            if attempt == 0 and "429" in str(exc):
                time.sleep(1.2)
                continue
            raise
    if not data:
        return []
    res = ((data.get("chart") or {}).get("result") or [None])[0]
    if not res:
        return []
    ts_list = res.get("timestamp") or []
    quote = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    vols = quote.get("volume") or []

    rows = []
    for i, ts in enumerate(ts_list):
        c = closes[i] if i < len(closes) else None
        if c is None or c <= 0:
            continue
        o = opens[i] if i < len(opens) and opens[i] is not None else c
        h = highs[i] if i < len(highs) and highs[i] is not None else c
        l = lows[i] if i < len(lows) and lows[i] is not None else c
        v = vols[i] if i < len(vols) and vols[i] is not None else 0
        dt = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y%m%d")
        rows.append((dt, float(o), float(h), float(l), float(c), float(v)))
    return rows


def compute_us_swing_score(
    ticker: str,
    name: str,
    sector: str,
    rows: list[tuple],
    bench_closes: list[float],
    bench_above_ma60: bool,
    prev_score: int | None = None,
) -> dict | None:
    if len(rows) < 65:
        return None
    closes = [r[4] for r in rows]
    highs = [r[2] for r in rows]
    vols = [r[5] for r in rows]

    cur = closes[-1]
    prev_c = closes[-2] if len(closes) >= 2 else cur
    pct = round(((cur / prev_c) - 1.0) * 100.0, 2) if prev_c > 0 else 0.0

    ma10 = sma(closes, 10)
    ma20 = sma(closes, 20)
    ma60 = sma(closes, 60)
    ma120 = sma(closes, 120) if len(closes) >= 120 else None
    ma60_prev10 = sma(closes[:-10], 60) if len(closes) >= 70 else ma60

    above_ma60 = bool(ma60 and cur >= ma60)
    dist_ma60 = round(((cur / ma60) - 1.0) * 100.0, 2) if ma60 else 0.0
    disp20 = round(((cur / ma20) - 1.0) * 100.0, 2) if ma20 else 0.0

    # 1) 추세 (30점)
    trend_pts = 0.0
    if ma20 and cur >= ma20:
        trend_pts += 7.0
    if above_ma60:
        trend_pts += 8.0
    if ma120 and cur >= ma120:
        trend_pts += 5.0
    if ma20 and ma60 and ma20 >= ma60:
        trend_pts += 5.0
    if ma60 and ma60_prev10 and ma60 > ma60_prev10:
        trend_pts += 5.0

    # 2) 상대강도 RS vs SPY (25점)
    rs60 = 0.0
    if len(closes) >= 61 and len(bench_closes) >= 61 and closes[-61] > 0 and bench_closes[-61] > 0:
        s_ret = (cur / closes[-61] - 1.0) * 100.0
        b_ret = (bench_closes[-1] / bench_closes[-61] - 1.0) * 100.0
        rs60 = round(s_ret - b_ret, 2)
    rs_pts = max(0.0, min(25.0, 12.5 + rs60 * 0.45))

    # 3) 52주 신고가 근접 (15점)
    win252 = highs[-252:] if len(highs) >= 252 else highs
    hi52 = max(win252) if win252 else cur
    dd52 = round(((cur / hi52) - 1.0) * 100.0, 2) if hi52 > 0 else 0.0
    if dd52 >= -5.0:
        hi_pts = 15.0
    elif dd52 >= -15.0:
        hi_pts = 15.0 - ((-5.0 - dd52) * 0.7)
    elif dd52 >= -30.0:
        hi_pts = max(0.0, 8.0 - ((-15.0 - dd52) * 0.45))
    else:
        hi_pts = 0.0

    # 4) 20일 거래량 매집 (20점 — 미국 기관 수급 대체 지표: 상승일 거래량 / 하락일 거래량 비율)
    up_vol, dn_vol = 0.0, 0.0
    up_days = 0
    for i in range(max(1, len(rows) - 20), len(rows)):
        v = vols[i]
        if closes[i] >= closes[i - 1]:
            up_vol += v
            up_days += 1
        else:
            dn_vol += v
    vol_ratio = round(up_vol / dn_vol, 2) if dn_vol > 0 else (2.5 if up_vol > 0 else 1.0)
    # ratio 1.0 -> 10점, 1.5 -> 16점, 2.0+ -> 20점, 0.5 -> 4점
    flow_pts = max(0.0, min(20.0, 10.0 + (vol_ratio - 1.0) * 10.0))

    # 5) 시장 레짐 & 과열 안정 (10점)
    reg_pts = 6.0 if bench_above_ma60 else 2.0
    if disp20 <= 6.0:
        reg_pts += 4.0
    elif disp20 <= 10.0:
        reg_pts += 2.0
    elif disp20 <= 14.0:
        reg_pts += 0.0
    else:
        reg_pts = max(0.0, reg_pts - 4.0)

    total = int(round(max(0.0, min(100.0, trend_pts + rs_pts + hi_pts + flow_pts + reg_pts))))
    score_delta = (total - prev_score) if prev_score is not None else None

    # 상태 판정 (국내와 동일 기준)
    exit_reason = ""
    if not above_ma60:
        status, status_label = "EXIT", "▼ 추세 이탈"
        exit_reason = f"60일선 하회 ({dist_ma60:+.1f}%)"
    elif score_delta is not None and score_delta <= -15:
        status, status_label = "EXIT", "▼ 추세 이탈"
        exit_reason = f"점수 급락 ({score_delta}점)"
    elif disp20 >= 15.0:
        status, status_label = "OVERHEAT", "▲ 과열 주의"
        exit_reason = f"20일선 이격 +{disp20:.1f}%"
    elif total >= 75:
        status, status_label = "BUY", "★ 진입 고려"
    elif total >= 60:
        status, status_label = "HOLD", "● 추세 유지"
    else:
        status, status_label = "HOLD", "● 추세 유지"

    # 종목별 14일 ATR% + 시장 장세(SPY 60일선) 맞춤 20일선 추가매수 구간 & 60일선 손절 기준가
    tr_pcts = []
    recent_r = rows[-15:]
    for i in range(1, len(recent_r)):
        prev_cl = float(recent_r[i - 1][4])
        hi_v = float(recent_r[i][2])
        lo_v = float(recent_r[i][3])
        if prev_cl > 0 and hi_v > 0 and lo_v > 0:
            tr = max(hi_v - lo_v, abs(hi_v - prev_cl), abs(lo_v - prev_cl))
            tr_pcts.append((tr / prev_cl) * 100.0)
    atr14_pct = (sum(tr_pcts) / len(tr_pcts)) if tr_pcts else 2.8
    atr14_pct = max(1.2, min(7.0, atr14_pct))

    lo_buf = min(5.0, max(1.0, atr14_pct * (0.80 if not bench_above_ma60 else 0.65)))
    hi_buf = min(3.8, max(1.0, atr14_pct * (0.42 if not bench_above_ma60 else 0.55)))
    stop_buf = min(4.2, max(0.8, atr14_pct * (0.45 if not bench_above_ma60 else 0.55)))
    add_lo = round((ma20 or cur) * (1.0 - lo_buf / 100.0), 2)
    add_hi = round((ma20 or cur) * (1.0 + hi_buf / 100.0), 2)
    stop60 = round((ma60 or cur) * (1.0 - stop_buf / 100.0), 2)

    # 매물대(Volume Profile POC · 최근 90거래일) & 변동성 스퀴즈 계산
    poc_price = None
    poc_dist_pct = None
    poc_role = ""
    is_squeeze = False
    vp_rows = rows[-90:]
    if len(vp_rows) >= 20:
        vp_lo = min(float(r[3]) for r in vp_rows if len(r) >= 4 and float(r[3]) > 0)
        vp_hi = max(float(r[2]) for r in vp_rows if len(r) >= 3 and float(r[2]) > 0)
        if vp_hi > vp_lo:
            bins = 20
            step = (vp_hi - vp_lo) / bins
            vol_bins = [0.0] * bins
            for r in vp_rows:
                if len(r) < 6:
                    continue
                typ_p = (float(r[2]) + float(r[3]) + float(r[4])) / 3.0
                v = max(0.0, float(r[5]))
                bi = min(bins - 1, max(0, int((typ_p - vp_lo) / step)))
                vol_bins[bi] += v
            max_bi = max(range(bins), key=lambda k: vol_bins[k])
            if vol_bins[max_bi] > 0:
                poc_price = round(vp_lo + (max_bi + 0.5) * step, 2)
                poc_dist_pct = round(((cur / poc_price) - 1.0) * 100.0, 2) if poc_price > 0 else 0.0
                poc_role = "지지" if poc_dist_pct >= 1.0 else ("저항" if poc_dist_pct <= -1.0 else "매물집중")
        c20 = closes[-20:]
        m20_s = sum(c20) / 20.0
        if m20_s > 0:
            sd20 = (sum((x - m20_s) ** 2 for x in c20) / 20.0) ** 0.5
            if (4.0 * sd20 / m20_s) * 100.0 <= 11.5 and above_ma60 and abs(disp20) <= 5.0:
                is_squeeze = True

    # 1차 분할 익절가 (50% 수익 확정): 직전 52주 고점 저항 vs 손익비 2R (잔여 50%는 20일선 트레일링)
    risk_pct = ((cur - stop60) / cur) * 100.0 if (cur > 0 and stop60 < cur) else (atr14_pct * 2.5)
    risk_pct = max(4.5, min(14.0, risk_pct))
    tp_2r_raw = cur * (1.0 + max(9.0, min(28.0, risk_pct * 2.0)) / 100.0)
    hi52_px = (cur / (1.0 + dd52 / 100.0)) if (dd52 is not None and dd52 > -90.0) else 0.0
    if hi52_px >= cur * 1.07 and hi52_px <= tp_2r_raw * 1.03:
        tp1_price = round(hi52_px, 2)
        tp1_note = "52주 고점 저항"
    else:
        tp1_price = round(tp_2r_raw, 2)
        tp1_note = "위험대비 2배(2R)"
    if tp1_price <= cur:
        tp1_price = round(cur * 1.10, 2)
    tp1_pct = round(((tp1_price / cur) - 1.0) * 100.0, 1) if cur > 0 else 0.0

    return {
        "code": ticker,
        "name": name,
        "market": "US",
        "currency": "USD",
        "sector": sector,
        "profile": "v1_us_volume",
        "price": round(cur, 2),
        "pct": pct,
        "score": total,
        "score_delta": score_delta,
        "status": status,
        "status_label": status_label,
        "exit_reason": exit_reason,
        "is_squeeze": is_squeeze,
        "poc_price": poc_price,
        "poc_role": poc_role,
        "add_buy_lo": add_lo,
        "add_buy_hi": add_hi,
        "tp1_price": tp1_price,
        "tp1_pct": tp1_pct,
        "tp1_note": tp1_note,
        "stop_ma60": stop60,
        "breakdown": {
            "trend": round(trend_pts, 1),
            "rs": round(rs_pts, 1),
            "high52": round(hi_pts, 1),
            "flow": round(flow_pts, 1),
            "regime": round(reg_pts, 1),
            "consensus": None,
        },
        "metrics": {
            "ma10": round(ma10, 2) if ma10 else None,
            "ma20": round(ma20, 2) if ma20 else None,
            "ma60": round(ma60, 2) if ma60 else None,
            "ma120": round(ma120, 2) if ma120 else None,
            "above_ma60": above_ma60,
            "dist_ma60_pct": dist_ma60,
            "disp20_pct": disp20,
            "atr14_pct": round(atr14_pct, 2),
            "dd52_pct": dd52,
            "rs60_pct": rs60,
            "vol_ratio_20d": vol_ratio,
            "up_days_20d": up_days,
            "poc_price": poc_price,
            "poc_dist_pct": poc_dist_pct,
            "poc_role": poc_role,
            "is_squeeze": is_squeeze,
        },
    }


def load_us_event_tickers(events_path: Path) -> dict[str, str]:
    out = {}
    if not events_path.is_file():
        return out
    try:
        ed = json.loads(events_path.read_text(encoding="utf-8"))
        for ev in (list(ed.get("events") or []) + list(ed.get("recent_past_events") or [])):
            for st in (ev.get("stocks") or []):
                c = str(st.get("code") or "").strip().upper()
                n = str(st.get("name") or c).strip()
                if re.fullmatch(r"[A-Z][A-Z0-9.-]{0,5}", c):
                    out[c] = n
    except Exception:
        pass
    return out


def _find_close_on_or_before(rows, target_yyyymmdd: str):
    found = None
    for r in rows:
        if str(r[0]) <= target_yyyymmdd:
            found = r[4]
        else:
            break
    return found


def compute_us_event_history_map(events_path: Path, rows_by_code: dict) -> dict:
    """events.json 각 이벤트 연결 미국 종목의 최근 3개년 실제 개막일 기준(D-30 -> D-3) 가중 수익률 계산 (50%:30%:20%)."""
    if not events_path.is_file():
        return {}
    try:
        events = (json.loads(events_path.read_text(encoding="utf-8")).get("events") or [])
    except Exception:
        return {}

    weights_tpl = [0.50, 0.30, 0.20]
    out = {}
    for ev in events:
        if not isinstance(ev, dict):
            continue
        eid = str(ev.get("id") or "").strip()
        dt_str = str(ev.get("event_date") or "").strip()
        if not eid or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", dt_str):
            continue
        try:
            ev_dt = datetime.strptime(dt_str, "%Y-%m-%d")
        except Exception:
            continue

        cat = str(ev.get("category") or "")
        title = str(ev.get("title") or "")
        is_recurring = (cat in RECURRING_CATS) or bool(RECURRING_TITLE_RE.search(title))

        raw_prevs = ev.get("prev_event_dates")
        prev_list = []
        prev_exact = False
        if isinstance(raw_prevs, list) and raw_prevs:
            for s in raw_prevs[:3]:
                ss_str = str(s or "").strip()
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}", ss_str):
                    prev_list.append(ss_str)
            if prev_list:
                prev_exact = True
        if not prev_list:
            p1 = str(ev.get("prev_event_date") or "").strip()
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p1):
                prev_list = [p1]
                prev_exact = True
            else:
                prev_list = [(ev_dt - timedelta(days=365)).strftime("%Y-%m-%d")]

        yearly = []
        for p_str in prev_list:
            try:
                p_dt = datetime.strptime(p_str, "%Y-%m-%d")
            except Exception:
                continue
            start_ymd = (p_dt - timedelta(days=30)).strftime("%Y%m%d")
            end_ymd = (p_dt - timedelta(days=3)).strftime("%Y%m%d")
            rets = []
            for st in (ev.get("stocks") or []):
                code = str(st.get("code") or "").strip().upper()
                rows = rows_by_code.get(code)
                if not rows:
                    continue
                c0 = _find_close_on_or_before(rows, start_ymd)
                c1 = _find_close_on_or_before(rows, end_ymd)
                if c0 and c1 and c0 > 0:
                    rets.append(round(((c1 / c0) - 1.0) * 100.0, 2))
            if rets:
                yearly.append({
                    "year": p_dt.year,
                    "date": p_str,
                    "avg_ret_pct": round(sum(rets) / len(rets), 2),
                    "win_cnt": sum(1 for x in rets if x > 0),
                    "total_cnt": len(rets),
                    "window": f"{start_ymd[:4]}-{start_ymd[4:6]}-{start_ymd[6:]}~{end_ymd[4:6]}-{end_ymd[6:]}",
                })

        if yearly:
            ws = [weights_tpl[i] if i < len(weights_tpl) else 0.15 for i in range(len(yearly))]
            w_sum = sum(ws)
            w_avg = round(sum(y["avg_ret_pct"] * w for y, w in zip(yearly, ws)) / w_sum, 2)
            out[eid] = {
                "is_recurring": is_recurring,
                "avg_ret_pct": w_avg,
                "win_cnt": yearly[0]["win_cnt"],
                "total_cnt": yearly[0]["total_cnt"],
                "years_cnt": len(yearly),
                "years_win": sum(1 for y in yearly if y["avg_ret_pct"] > 0),
                "yearly": yearly,
                "window": yearly[0]["window"],
                "prev_event_date": yearly[0]["date"],
                "prev_date_exact": prev_exact,
            }
    return out


def compute_us_past_event_reviews(events_path: Path, rows_by_code: dict) -> dict:
    """recent_past_events 연결 미국 종목의 실제 D-30->D-3 및 행사 후(D-3->D+5) 복기 성적 계산."""
    if not events_path.is_file():
        return {}
    try:
        past_evs = (json.loads(events_path.read_text(encoding="utf-8")).get("recent_past_events") or [])
    except Exception:
        return {}

    out = {}
    for ev in past_evs:
        if not isinstance(ev, dict):
            continue
        eid = str(ev.get("id") or "").strip()
        dt_str = str(ev.get("event_date") or "").strip()
        if not eid or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", dt_str):
            continue
        try:
            ev_dt = datetime.strptime(dt_str, "%Y-%m-%d")
        except Exception:
            continue
        start_ymd = (ev_dt - timedelta(days=30)).strftime("%Y%m%d")
        end_ymd = (ev_dt - timedelta(days=3)).strftime("%Y%m%d")
        post_ymd = (ev_dt + timedelta(days=5)).strftime("%Y%m%d")

        pre_rets, post_rets = [], []
        stock_rets = {}
        for st in (ev.get("stocks") or []):
            code = str(st.get("code") or "").strip().upper()
            rows = rows_by_code.get(code)
            if not rows:
                continue
            c0 = _find_close_on_or_before(rows, start_ymd)
            c1 = _find_close_on_or_before(rows, end_ymd)
            c2 = _find_close_on_or_before(rows, post_ymd) or rows[-1][4]
            if c0 and c1 and c0 > 0:
                pr = round(((c1 / c0) - 1.0) * 100.0, 2)
                po = round(((c2 / c1) - 1.0) * 100.0, 2) if (c2 and c1 > 0) else None
                pre_rets.append(pr)
                if po is not None:
                    post_rets.append(po)
                stock_rets[code] = {"pre": pr, "post": po}

        if pre_rets:
            out[eid] = {
                "pre_ret_pct": round(sum(pre_rets) / len(pre_rets), 2),
                "post_ret_pct": round(sum(post_rets) / len(post_rets), 2) if post_rets else None,
                "win_cnt": sum(1 for x in pre_rets if x > 0),
                "total_cnt": len(pre_rets),
                "stock_rets": stock_rets,
            }
    return out

def apply_us_sec_audit(scored: list[dict], audit_limit: int = 55) -> int:
    """상위 미국 스윙 후보(최대 audit_limit개)에 SEC EDGAR 공식 공시·Form 4 내부자 매매 검증 반영."""
    if not scored:
        return 0
    cik_map = load_ticker_cik_map()
    if not cik_map:
        return 0

    targets = scored[:audit_limit]
    audited = 0

    def _audit_one(item: dict):
        tk = item.get("code") or ""
        try:
            sec = audit_us_ticker_sec(tk, lookback_days=21, form4_days=30, max_form4=4)
        except Exception:
            sec = None
        return item, sec

    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_audit_one, it) for it in targets]
        for f in as_completed(futs):
            item, sec = f.result()
            if not isinstance(sec, dict):
                continue
            audited += 1
            adj = int(sec.get("score_adj") or 0)
            st = str(sec.get("status") or "CLEAN")
            summary = str(sec.get("summary") or "")

            item["sec"] = {
                "status": st,
                "badge": str(sec.get("badge") or ""),
                "summary": summary,
                "score_adj": adj,
                "filing_url": str(sec.get("filing_url") or ""),
            }

            if adj != 0:
                old_score = int(item.get("score") or 0)
                new_score = max(0, min(100, old_score + adj))
                diff = new_score - old_score
                item["score"] = new_score
                if item.get("score_delta") is not None:
                    item["score_delta"] = int(item["score_delta"]) + diff

            mt = item.get("metrics") or {}
            above_ma60 = bool(mt.get("above_ma60"))
            disp20 = float(mt.get("disp20_pct") or 0.0)

            if st == "DANGER":
                item["status"] = "EXIT"
                item["status_label"] = "▼ 공시 위험"
                item["exit_reason"] = f"SEC {summary}" if summary else "SEC 치명 공시 감지"
                print(f"      [SEC-DANGER] {item['code']}: {summary}")
            elif st == "CAUTION" and adj <= -10:
                if item.get("status") == "BUY":
                    item["status"] = "HOLD"
                    item["status_label"] = "● 공시 주의"
                if summary and not item.get("exit_reason"):
                    item["exit_reason"] = f"SEC {summary}"
                print(f"      [SEC-WARN] {item['code']} ({adj:+d}): {summary}")
            elif st == "CAUTION" and summary:
                if item.get("status") == "BUY" and int(item.get("score") or 0) < 75:
                    item["status"] = "HOLD"
                    item["status_label"] = "● 추세 유지"
                print(f"      [SEC-NOTE] {item['code']} ({adj:+d}): {summary}")
            elif st == "POSITIVE":
                if item.get("status") == "HOLD" and above_ma60 and disp20 < 15.0 and int(item.get("score") or 0) >= 75:
                    item["status"] = "BUY"
                    item["status_label"] = "★ 진입 고려"
                print(f"      [SEC+] {item['code']} ({adj:+d}): {summary}")

    return audited


def main():
    out_path = Path(os.environ.get("SWING_US_OUT_PATH", "swing_us.json"))
    events_path = Path(os.environ.get("EVENTS_IN_PATH", "events.json"))

    prev_scores = {}
    if out_path.is_file():
        try:
            prev_data = json.loads(out_path.read_text(encoding="utf-8"))
            for k, v in (prev_data.get("by_code") or {}).items():
                if isinstance(v, dict) and v.get("score") is not None:
                    prev_scores[k] = int(v["score"])
        except Exception:
            pass

    print("[1/3] Fetching SPY benchmark from Yahoo Finance...")
    bench_rows = fetch_yahoo_daily_rows("SPY")
    if len(bench_rows) < 65:
        print("[WARN] SPY benchmark rows insufficient — keeping existing swing_us.json")
        return
    bench_closes = [r[4] for r in bench_rows]
    bench_cur = bench_closes[-1]
    bench_ma60 = sma(bench_closes, 60)
    bench_above_ma60 = bool(bench_ma60 and bench_cur >= bench_ma60)
    bench_dist60 = round(((bench_cur / bench_ma60) - 1.0) * 100.0, 2) if bench_ma60 else 0.0

    universe_total, candidates = fetch_dynamic_us_swing_candidates(events_path, max_candidates=180)
    print(f"[2/3] US Universe {universe_total} -> Scoring {len(candidates)} US swing candidates (SPY above 60MA: {bench_above_ma60})...")

    def _work(tup):
        tk, nm, sec = tup
        try:
            rows = fetch_yahoo_daily_rows(tk)
            res = compute_us_swing_score(
                ticker=tk,
                name=nm,
                sector=sec,
                rows=rows,
                bench_closes=bench_closes,
                bench_above_ma60=bench_above_ma60,
                prev_score=prev_scores.get(tk),
            )
            return res, rows
        except Exception:
            return None

    scored = []
    rows_by_code = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = [pool.submit(_work, c) for c in candidates]
        for f in as_completed(futs):
            out = f.result()
            if not out:
                continue
            res, rows = out
            if res:
                scored.append(res)
                rows_by_code[res["code"]] = rows

    if not scored:
        print("[WARN] 0 US swing items scored — keeping existing swing_us.json")
        return

    scored.sort(key=lambda x: (x["score"], x["metrics"].get("rs60_pct") or 0), reverse=True)
    print(f"[2.5/3] Auditing top {min(55, len(scored))} US swing candidates against SEC EDGAR (8-K · Offerings · Form 4)...")
    sec_audited = apply_us_sec_audit(scored, audit_limit=55)
    scored.sort(key=lambda x: (x["score"], x["metrics"].get("rs60_pct") or 0), reverse=True)
    by_code = {x["code"]: x for x in scored}
    now_kst = datetime.now(KST)

    payload = {
        "market": "US",
        "currency": "USD",
        "scan_date": now_kst.strftime("%Y-%m-%d"),
        "updated_kst": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "sec_audited_count": sec_audited,
        "market_regime": {
            "benchmark": "SPY (S&P 500)",
            "price": round(bench_cur, 2),
            "ma60": round(bench_ma60, 2) if bench_ma60 else None,
            "above_ma60": bench_above_ma60,
            "dist_ma60_pct": bench_dist60,
            "label": "★ 미국 상승장 (S&P500 60일선 상회)" if bench_above_ma60 else "▼ 미국 조정장 (S&P500 60일선 하회)",
        },
        "universe_count": universe_total,
        "scanned_count": len(scored),
        "items": scored[:40],
        "by_code": by_code,
        "event_history": compute_us_event_history_map(events_path, rows_by_code),
        "past_reviews": compute_us_past_event_reviews(events_path, rows_by_code),
    }

    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[3/3] Saved {len(payload['items'])} top US swing items (total {len(scored)}) to {out_path}")


if __name__ == "__main__":
    main()
