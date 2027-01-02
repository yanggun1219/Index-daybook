#!/usr/bin/env python3
"""
미국장 전종목 동적 스캐너 (숏스퀴즈 · 추세돌파 · 매집 · 눌림목 · 상대강도 TOP 5)
- 1단계: Nasdaq 전종목 스크리너(~5,000+ 종목) + Yahoo 실시간 거래량/상승/고공매도 상위 스크리너 + 핵심 103종목 결합
- 2단계: 유동성($15M↑)·동전주($3↑) 필터 후 상위 ~150종목 65일 일봉 + 공매도 비중 정밀 채점
- 동일 섹터 중복 없이 1~3일 단기 스윙/숏스퀴즈 TOP 5 선별 -> picks-us.json 저장
"""

import json
import math
import os
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta

try:
    from sec_edgar import audit_us_ticker_sec, load_ticker_cik_map
except ImportError:
    from scanner.sec_edgar import audit_us_ticker_sec, load_ticker_cik_map

KST = timezone(timedelta(hours=9))
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
}

US_CORE_UNIVERSE = [
    ("NVDA", "엔비디아", "반도체·AI"), ("AMD", "AMD", "반도체·AI"), ("MU", "마이크론", "반도체·AI"),
    ("AVGO", "브로드컴", "반도체·AI"), ("TSM", "TSMC", "반도체·AI"), ("INTC", "인텔", "반도체·AI"),
    ("SMCI", "슈퍼마이크로", "반도체·AI"), ("ARM", "ARM", "반도체·AI"), ("MRVL", "마벨테크놀로지", "반도체·AI"),
    ("QCOM", "퀄컴", "반도체·AI"), ("ASML", "ASML", "반도체·AI"), ("AMAT", "어플라이드머티리얼즈", "반도체·AI"),
    ("LRCX", "램리서치", "반도체·AI"), ("KLAC", "KLA", "반도체·AI"), ("ON", "온세미컨덕터", "반도체·AI"),
    ("SOUN", "사운드하운드AI", "반도체·AI"), ("BBAI", "빅베어AI", "반도체·AI"),
    ("AAPL", "애플", "빅테크·SW"), ("MSFT", "마이크로소프트", "빅테크·SW"), ("GOOGL", "알파벳A", "빅테크·SW"),
    ("AMZN", "아마존", "빅테크·SW"), ("META", "메타", "빅테크·SW"), ("PLTR", "팔란티어", "빅테크·SW"),
    ("NFLX", "넷플릭스", "빅테크·SW"), ("CRM", "세일즈포스", "빅테크·SW"), ("ORCL", "오라클", "빅테크·SW"),
    ("NOW", "서비스나우", "빅테크·SW"), ("CRWD", "크라우드스트라이크", "빅테크·SW"), ("PANW", "팔로알토", "빅테크·SW"),
    ("SNOW", "스노우플레이크", "빅테크·SW"), ("NET", "클라우드플레어", "빅테크·SW"), ("APP", "앱러빈", "빅테크·SW"),
    ("RDDT", "레딧", "빅테크·SW"), ("AI", "C3.ai", "빅테크·SW"), ("PATH", "유아이패스", "빅테크·SW"),
    ("TSLA", "테슬라", "EV·로봇·우주"), ("RIVN", "리비안", "EV·로봇·우주"), ("LCID", "루시드", "EV·로봇·우주"),
    ("NIO", "니오", "EV·로봇·우주"), ("XPEV", "샤오펑", "EV·로봇·우주"), ("RKLB", "로켓랩", "EV·로봇·우주"),
    ("ASTS", "AST스페이스모바일", "EV·로봇·우주"), ("LUNR", "인튜이티브머신스", "EV·로봇·우주"),
    ("JOBY", "조비에비에이션", "EV·로봇·우주"), ("ACHR", "아처에비에이션", "EV·로봇·우주"),
    ("IONQ", "아이온큐", "양자·첨단"), ("RGTI", "리게티컴퓨팅", "양자·첨단"), ("QBTS", "디웨이브퀀텀", "양자·첨단"),
    ("QUBT", "퀀텀컴퓨팅", "양자·첨단"),
    ("MSTR", "스트래티지", "크립토·핀테크"), ("COIN", "코인베이스", "크립토·핀테크"), ("HOOD", "로빈후드", "크립토·핀테크"),
    ("MARA", "마라홀딩스", "크립토·핀테크"), ("RIOT", "라이엇플랫폼스", "크립토·핀테크"), ("CLSK", "클린스파크", "크립토·핀테크"),
    ("SOFI", "소파이", "크립토·핀테크"), ("UPST", "업스타트", "크립토·핀테크"), ("AFRM", "어펌", "크립토·핀테크"),
    ("SQ", "블록", "크립토·핀테크"), ("PYPL", "페이팔", "크립토·핀테크"),
    ("JPM", "JP모건", "금융"), ("GS", "골드만삭스", "금융"), ("BAC", "뱅크오브아메리카", "금융"),
    ("V", "비자", "금융"), ("MA", "마스터카드", "금융"),
    ("LLY", "일라이릴리", "바이오·헬스"), ("NVO", "노보노디스크", "바이오·헬스"), ("HIMS", "힘스앤허스", "바이오·헬스"),
    ("VKTX", "바이킹테라퓨틱스", "바이오·헬스"), ("MRNA", "모더나", "바이오·헬스"), ("CRSP", "크리스퍼", "바이오·헬스"),
    ("TEM", "템퍼스AI", "바이오·헬스"), ("UNH", "유나이티드헬스", "바이오·헬스"), ("ISRG", "인튜이티브서지컬", "바이오·헬스"),
    ("CEG", "컨스텔레이션에너지", "에너지·원전"), ("VST", "비스트라", "에너지·원전"), ("SMR", "뉴스케일파워", "에너지·원전"),
    ("OKLO", "오클로", "에너지·원전"), ("CCJ", "카메코", "에너지·원전"), ("GEV", "GE버노바", "에너지·원전"),
    ("FSLR", "퍼스트솔라", "에너지·원전"), ("ENPH", "엔페이즈에너지", "에너지·원전"), ("XOM", "엑슨모빌", "에너지·원전"),
    ("CVX", "셰브론", "에너지·원전"), ("OXY", "옥시덴탈", "에너지·원전"),
    ("LMT", "록히드마틴", "방산·산업"), ("RTX", "RTX", "방산·산업"), ("BA", "보잉", "방산·산업"),
    ("CAT", "캐터필러", "방산·산업"), ("GE", "GE에어로스페이스", "방산·산업"),
    ("CVNA", "카바나", "소비재·유통"), ("GME", "게임스탑", "소비재·유통"), ("AMC", "AMC", "소비재·유통"),
    ("COST", "코스트코", "소비재·유통"), ("WMT", "월마트", "소비재·유통"), ("NKE", "나이키", "소비재·유통"),
    ("SBUX", "스타벅스", "소비재·유통"), ("CELH", "셀시어스", "소비재·유통"), ("DJT", "트럼프미디어", "미디어·커뮤니티"),
    ("DIS", "디즈니", "미디어·커뮤니티"), ("SPOT", "스포티파이", "미디어·커뮤니티"), ("UBER", "우버", "모빌리티·플랫폼"),
    ("ABNB", "에어비앤비", "모빌리티·플랫폼"), ("DASH", "도어대시", "모빌리티·플랫폼"),
]

CORE_MAP = {sym: (ko, sec) for sym, ko, sec in US_CORE_UNIVERSE}
SKIP_SYM_RE = re.compile(r"[\^=/]|[A-Z]{4}[WUR]$")
SKIP_NAME_RE = re.compile(r"\b(ETF|ETN|Trust|Fund|Warrant|Acquisition|SPAC|Units|Preferred|Notes|Bond)\b", re.IGNORECASE)


def parse_num(val, default=0.0):
    if val is None:
        return default
    if isinstance(val, (int, float)):
        return float(val) if math.isfinite(val) else default
    s = str(val).replace("$", "").replace(",", "").replace("%", "").strip()
    if not s or s in ("-", "N/A", "--"):
        return default
    try:
        v = float(s)
        return v if math.isfinite(v) else default
    except ValueError:
        return default


def normalize_us_sector(raw_sector: str, sym: str) -> str:
    if sym in CORE_MAP:
        return CORE_MAP[sym][1]
    s = str(raw_sector or "").lower()
    if "semiconductor" in s:
        return "반도체·AI"
    if "technology" in s or "software" in s or "telecomm" in s:
        return "빅테크·SW"
    if "health" in s or "biotech" in s or "pharma" in s:
        return "바이오·헬스"
    if "energy" in s or "utilities" in s:
        return "에너지·원전"
    if "finance" in s or "bank" in s:
        return "금융"
    if "industrial" in s or "aerospace" in s or "defense" in s:
        return "방산·산업"
    if "consumer" in s or "retail" in s:
        return "소비재·유통"
    if "basic" in s or "material" in s:
        return "소재·원자재"
    if "real estate" in s:
        return "리츠·부동산"
    return "미국 테마주"


def fetch_json(url: str, timeout: float = 7.0, extra_headers=None):
    hdrs = dict(HEADERS)
    if extra_headers:
        hdrs.update(extra_headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def fetch_dynamic_us_candidates():
    """1단계: 미국 전종목(Nasdaq 스크리너 + Yahoo 인기/상승/고공매도)에서 동적 후보 추출"""
    dynamic = {}  # sym -> (name, sector, score_hint)
    universe_total = len(US_CORE_UNIVERSE)

    # A) Nasdaq 공식 전종목 스크리너 (~5,000+ 종목)
    try:
        nq_url = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=6500&download=true"
        j = fetch_json(nq_url, timeout=12.0, extra_headers={"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"})
        rows = ((j.get("data") or {}).get("rows")) or []
        if rows:
            universe_total = max(universe_total, len(rows))
            liquid = []
            for r in rows:
                sym = str(r.get("symbol") or "").strip().upper()
                name = str(r.get("name") or "").strip()
                if not sym or len(sym) > 5 or not re.fullmatch(r"[A-Z]+", sym) or SKIP_SYM_RE.search(sym):
                    continue
                if SKIP_NAME_RE.search(name):
                    continue
                price = parse_num(r.get("lastsale"))
                pct = parse_num(r.get("pctchange"))
                vol = parse_num(r.get("volume"))
                if price < 3.0 or vol < 500000:
                    continue
                dvol = (price * vol) / 1e6
                if dvol < 20.0 or pct > 24.0 or pct < -9.0:
                    continue
                liquid.append((sym, name, str(r.get("sector") or ""), dvol, pct))

            # 거래대금 상위 45 + 적정 강세(+1%~+14%) 상위 40
            top_dvol = sorted(liquid, key=lambda x: x[3], reverse=True)[:45]
            top_mov = sorted(
                [x for x in liquid if 1.0 <= x[4] <= 14.0 and x[3] >= 30.0],
                key=lambda x: x[3] * (1.0 + x[4] * 0.25),
                reverse=True,
            )[:40]
            for sym, name, sec, dvol, pct in top_dvol + top_mov:
                if sym not in dynamic:
                    ko_name = CORE_MAP[sym][0] if sym in CORE_MAP else name.split(" Common")[0].split(" Inc")[0].split(" Corp")[0][:22]
                    dynamic[sym] = (ko_name, normalize_us_sector(sec, sym), dvol)
    except Exception as e:
        print(f"      [INFO] Nasdaq screener skipped ({e}), using Yahoo screeners + core.")

    # B) Yahoo Finance 실시간 스크리너 (고공매도·거래량 상위·상승 상위)
    for scr_id in ("most_shorted_stocks", "most_actives", "day_gainers"):
        try:
            y_url = f"https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds={scr_id}&count=30"
            yj = fetch_json(y_url, timeout=6.0)
            quotes = (((yj.get("finance") or {}).get("result") or [{}])[0]).get("quotes") or []
            for q in quotes:
                sym = str(q.get("symbol") or "").strip().upper()
                if not sym or not re.fullmatch(r"[A-Z]{1,5}", sym):
                    continue
                if q.get("quoteType") not in ("EQUITY", None):
                    continue
                price = parse_num(q.get("regularMarketPrice"))
                if price < 3.0:
                    continue
                if sym not in dynamic:
                    raw_nm = str(q.get("shortName") or q.get("longName") or sym)
                    ko_name = CORE_MAP[sym][0] if sym in CORE_MAP else raw_nm.split(",")[0][:22]
                    dynamic[sym] = (ko_name, normalize_us_sector(q.get("sector") or "", sym), 100.0)
        except Exception:
            continue

    # C) 핵심 103종목 + 동적 추출 상위 합치기 (총 최대 165종목으로 빠른 실행 유지)
    merged = {}
    for sym, ko, sec in US_CORE_UNIVERSE:
        merged[sym] = (ko, sec)
    dyn_sorted = sorted(dynamic.items(), key=lambda kv: kv[1][2], reverse=True)
    for sym, (nm, sec, _) in dyn_sorted:
        if sym not in merged:
            merged[sym] = (nm, sec)
        if len(merged) >= 165:
            break

    return universe_total, [(sym, nm, sec) for sym, (nm, sec) in merged.items()]


def fetch_us_stock(sym: str, ko_name: str, sector: str):
    """Yahoo Finance 6개월 일봉 + 공매도 비중/상환일수(조회 가능 시) 수집"""
    try:
        chart_url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=6mo&interval=1d"
        j = fetch_json(chart_url, timeout=6.0)
        r0 = (j.get("chart") or {}).get("result", [None])[0]
        if not r0:
            return None
        ts = r0.get("timestamp") or []
        q0 = ((r0.get("indicators") or {}).get("quote") or [{}])[0]
        opens = q0.get("open") or []
        highs = q0.get("high") or []
        lows = q0.get("low") or []
        closes = q0.get("close") or []
        vols = q0.get("volume") or []

        rows = []
        for i in range(len(ts)):
            c = closes[i] if i < len(closes) else None
            o = opens[i] if i < len(opens) else c
            h = highs[i] if i < len(highs) else c
            l = lows[i] if i < len(lows) else c
            v = vols[i] if i < len(vols) else 0
            if c is None or not math.isfinite(c) or c <= 0:
                continue
            o = o if (o is not None and math.isfinite(o) and o > 0) else c
            h = h if (h is not None and math.isfinite(h) and h > 0) else max(o, c)
            l = l if (l is not None and math.isfinite(l) and l > 0) else min(o, c)
            v = v if (v is not None and math.isfinite(v) and v >= 0) else 0
            rows.append((o, h, l, c, v))
        if len(rows) < 25:
            return None
    except Exception:
        return None

    short_pct = 0.0
    short_ratio = 0.0
    try:
        ks_url = f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{urllib.parse.quote(sym)}?modules=defaultKeyStatistics"
        kj = fetch_json(ks_url, timeout=3.5)
        ks = (((kj.get("quoteSummary") or {}).get("result") or [{}])[0]).get("defaultKeyStatistics") or {}
        sp = (ks.get("shortPercentOfFloat") or {}).get("raw")
        sr = (ks.get("shortRatio") or {}).get("raw")
        if isinstance(sp, (int, float)) and math.isfinite(sp):
            short_pct = round(sp * 100.0, 2)
        if isinstance(sr, (int, float)) and math.isfinite(sr):
            short_ratio = round(sr, 2)
    except Exception:
        pass

    return {
        "code": sym,
        "name": ko_name,
        "sector": sector,
        "rows": rows[-65:],
        "short_pct": short_pct,
        "short_ratio": short_ratio,
    }


def detect_us_market_regime() -> str:
    """SPY 20/60일선 기준 미국 시장 장세 판정 (bull / neutral / bear)"""
    try:
        spy = fetch_us_stock("SPY", "SPY", "지수")
        rows = (spy or {}).get("rows") or []
        closes = [r[3] for r in rows if len(r) >= 4 and r[3] > 0]
        if len(closes) >= 60:
            c = closes[-1]
            m20 = sum(closes[-20:]) / 20.0
            m60 = sum(closes[-60:]) / 60.0
            if c < m60:
                return "bear"
            if c > m20 > m60:
                return "bull"
    except Exception:
        pass
    return "neutral"


def score_us_candidate(det, market_regime: str = "neutral"):
    rows = det["rows"]
    opens = [r[0] for r in rows]
    highs = [r[1] for r in rows]
    lows = [r[2] for r in rows]
    closes = [r[3] for r in rows]
    vols = [r[4] for r in rows]

    cur = closes[-1]
    prev = closes[-2]
    if cur < 3.0 or prev <= 0:
        return None
    day_pct = ((cur / prev) - 1.0) * 100.0
    # 공통 품질 필터: 장중 급등 후 종가가 일중 레인지 하위 55% 미만으로 밀린 긴 윗꼬리 차단
    day_range = highs[-1] - lows[-1]
    close_pos = ((cur - lows[-1]) / day_range) if day_range > 0 else 0.70
    if day_pct >= 1.8 and close_pos < 0.55:
        return None
    avg_vol20 = sum(vols[-21:-1]) / 20.0 if len(vols) >= 21 else sum(vols[:-1]) / max(1, len(vols) - 1)
    eff_vol = vols[-1] if (avg_vol20 <= 0 or vols[-1] >= avg_vol20 * 0.45) else max(vols[-1], vols[-2])
    tr_mil = (cur * eff_vol) / 1e6
    if tr_mil < 15.0:
        return None
    if day_pct > 24.0 or day_pct < -9.0:
        return None

    ma5 = sum(closes[-5:]) / 5.0
    ma20 = sum(closes[-20:]) / 20.0
    ma60 = sum(closes[-min(60, len(closes)):]) / min(60, len(closes))
    vol_ratio = eff_vol / avg_vol20 if avg_vol20 > 0 else 1.0

    hi20 = max(highs[-21:-1]) if len(highs) >= 21 else max(highs[:-1])
    hi60 = max(highs[-min(60, len(highs)):])
    dd60 = ((cur / hi60) - 1.0) * 100.0 if hi60 > 0 else 0.0
    ret5 = ((cur / closes[-6]) - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] > 0 else 0.0
    ret20 = ((cur / closes[-21]) - 1.0) * 100.0 if len(closes) >= 21 and closes[-21] > 0 else 0.0

    if ma20 > 0 and ((cur / ma20) - 1.0) * 100.0 > 35.0:
        return None

    accum_ratio = 0.0
    accum_pct = 0.0
    for idx in range(max(1, len(rows) - 5), len(rows)):
        bv = sum(vols[max(0, idx - 20):idx]) / max(1, min(20, idx))
        vr = vols[idx] / bv if bv > 0 else 1.0
        dp = ((closes[idx] / closes[idx - 1]) - 1.0) * 100.0 if closes[idx - 1] > 0 else 0.0
        if vr >= 1.8 and -2.0 <= dp <= 5.0 and vr > accum_ratio:
            accum_ratio = vr
            accum_pct = dp

    short_pct = det.get("short_pct", 0.0)
    short_ratio = det.get("short_ratio", 0.0)
    concepts = []

    has_short_fuel = (short_pct >= 8.0) or (dd60 <= -10.0)
    if has_short_fuel and (day_pct >= 1.5 or ret5 >= 3.0) and cur >= ma5 and vol_ratio >= 1.1:
        sc = 57.0 + min(16.0, max(day_pct, ret5 * 0.5) * 1.4) + min(12.0, max(0.0, vol_ratio - 0.9) * 6.0)
        if short_pct >= 15.0:
            sc += 11.0
        elif short_pct >= 8.0:
            sc += 6.0
        if short_ratio >= 3.0:
            sc += 6.0
        if cur >= ma20:
            sc += 4.0
        r1 = (f"유통주식 대비 공매도 {short_pct:.1f}% · 상환일수 {short_ratio:.1f}일"
              if short_pct >= 5.0
              else f"60일 고점 대비 {dd60:+.1f}% 낙폭 과대 구간에서 반전 시도")
        reasons = [
            r1,
            f"거래량 평소 대비 {vol_ratio:.1f}배 · 일간 {day_pct:+.1f}% (5일 {ret5:+.1f}%) 반등",
            "5일 이동평균선 회복으로 숏 포지션 손절·환매수 자극",
        ]
        concepts.append(("숏스퀴즈 초입", sc, reasons))

    if cur > ma20 and ma20 >= ma60 * 0.98 and hi20 > 0 and cur >= hi20 * 0.975 and day_pct >= 0.8 and vol_ratio >= 1.05:
        sc = 56.0 + min(16.0, vol_ratio * 5.0) + min(12.0, day_pct * 1.2)
        reasons = [
            f"20일 전고점(${hi20:,.2f}) 근접·돌파 · 거래량 {vol_ratio:.1f}배 동반",
            f"거래대금 ${tr_mil:,.0f}M 유입으로 강한 매수세 집중",
            "정배열 상승 추세 속 1~3일 추가 모멘텀 기대",
        ]
        concepts.append(("추세 돌파", sc, reasons))

    if accum_ratio >= 1.8 and cur >= ma20 * 0.96:
        sc = 55.0 + min(22.0, (accum_ratio - 1.3) * 8.0) + (6.0 if cur >= ma20 else 0.0)
        reasons = [
            f"최근 거래량 {accum_ratio:.1f}배 급증에도 주가 {accum_pct:+.1f}%로 매물 흡수",
            f"거래대금 ${tr_mil:,.0f}M 대량 손바뀜 후 가격 안정",
            f"60일 고점 대비 {dd60:+.1f}%로 추격 부담 적은 구간",
        ]
        concepts.append(("조용한 매집", sc, reasons))

    if cur > ma60 and ma20 >= ma60 * 0.99 and -8.0 <= ret5 <= 2.0 and day_pct >= 0.4 and cur >= opens[-1]:
        sc = 55.0 + min(15.0, day_pct * 2.2) + (10.0 if abs((cur / ma20) - 1.0) <= 0.045 else 0.0)
        reasons = [
            f"상승 추세(20일>60일) 중 단기 조정({ret5:+.1f}%) 뒤 반등 양봉",
            f"20일선(${ma20:,.2f}) 부근 지지 확인 후 재상승 시도",
            "단기 과열을 식힌 자리라 손익비 양호",
        ]
        concepts.append(("눌림목 반등", sc, reasons))

    disp20_us = ((cur / ma20) - 1.0) * 100.0 if ma20 > 0 else 0.0
    if cur > ma5 and cur > ma20 and ma20 > ma60 and 4.0 <= ret20 <= 22.0 and 0.3 <= day_pct <= 5.5 and cur >= opens[-1] and disp20_us <= 12.0:
        sc = 53.0 + min(18.0, ret20 * 0.8) + min(10.0, day_pct * 1.5)
        reasons = [
            f"20일 수익률 {ret20:+.1f}% · 비과열 정배열(20일 이격 {disp20_us:+.1f}%)",
            f"거래대금 ${tr_mil:,.0f}M으로 시장 내 상대 강도 상위권",
            "과열 전 주도 추세가 살아 있어 1~3일 눌림·돌파 대응 유리",
        ]
        concepts.append(("상대 강도 주도", sc, reasons))

    if not concepts:
        return None

    concepts.sort(key=lambda x: x[1], reverse=True)
    best_c, raw_sc, reasons = concepts[0]
    score = int(max(45, min(96, round(raw_sc))))

    # 진입/목표/손절가 계산 (종목 True ATR10 + 컨셉 + 미국 시장 장세 연동)
    tr_pcts = []
    rec11 = rows[-11:]
    for i in range(1, len(rec11)):
        pc = rec11[i - 1][3]
        if pc > 0 and rec11[i][1] > 0 and rec11[i][2] > 0:
            tr = max(rec11[i][1] - rec11[i][2], abs(rec11[i][1] - pc), abs(rec11[i][2] - pc))
            tr_pcts.append((tr / pc) * 100.0)
    atr_like = (sum(tr_pcts) / len(tr_pcts)) if tr_pcts else (
        sum(((r[1] - r[2]) / r[3]) * 100.0 for r in rows[-10:] if r[3] > 0) / max(1, len(rows[-10:]))
    )
    vol_pct = max(2.0, min(7.0, atr_like))

    c_tp_mult, c_sl_mult = 1.00, 1.00
    if "숏스퀴즈" in best_c:
        c_tp_mult, c_sl_mult = 1.22, 1.05
    elif "돌파" in best_c or "주도" in best_c:
        c_tp_mult, c_sl_mult = 1.15, 0.92
    elif "눌림목" in best_c:
        c_tp_mult, c_sl_mult = 1.00, 0.85

    if market_regime == "bear":
        c_tp_mult *= 0.82
        c_sl_mult *= 0.85
    elif market_regime == "bull":
        c_tp_mult *= 1.08

    tp_pct_raw = min(9.5, max(2.8, vol_pct * 1.20 * c_tp_mult))
    sl_pct_raw = min(5.8, max(2.2, vol_pct * 0.90 * c_sl_mult))
    target_price = round(cur * (1.0 + tp_pct_raw / 100.0), 2)
    raw_stop = max(lows[-1] * 0.985, cur * (1.0 - sl_pct_raw / 100.0))
    stop_price = round(min(raw_stop, cur * 0.982), 2)

    return {
        "all_concepts": [{"concept": c[0], "score": int(max(45, min(96, round(c[1])))), "reasons": c[2][:3]} for c in concepts],
        "code": det["code"],
        "name": det["name"],
        "market": "US",
        "currency": "USD",
        "sector": det["sector"],
        "concept": best_c,
        "score": score,
        "price": round(cur, 2),
        "pct": round(day_pct, 2),
        "tr_mil": int(round(tr_mil)),
        "vol_ratio": round(vol_ratio, 2),
        "short_pct": short_pct,
        "short_ratio": short_ratio,
        "entry_price": round(cur, 2),
        "target_price": target_price,
        "target_pct": round(((target_price / cur) - 1.0) * 100.0, 1),
        "stop_price": stop_price,
        "stop_pct": round(((stop_price / cur) - 1.0) * 100.0, 1),
        "reasons": reasons[:3],
    }


def pick_diverse_top5(scored):
    ordered = sorted(scored, key=lambda x: x["score"], reverse=True)
    chosen = []
    chosen_codes = set()
    used_sectors = set()
    used_concepts = {}

    def apply_c(item, c_obj):
        out = dict(item)
        out["concept"] = c_obj["concept"]
        out["score"] = c_obj["score"]
        out["reasons"] = c_obj["reasons"]
        out.pop("all_concepts", None)
        return out

    for item in ordered:
        sec = item["sector"]
        if sec in used_sectors:
            continue
        c_list = item.get("all_concepts") or [{"concept": item["concept"], "score": item["score"], "reasons": item["reasons"]}]
        fresh = [c for c in c_list if used_concepts.get(c["concept"], 0) == 0 and c["score"] >= item["score"] - 10]
        pick_c = fresh[0] if fresh else (c_list[0] if used_concepts.get(c_list[0]["concept"], 0) < 2 else None)
        if not pick_c:
            continue
        chosen.append(apply_c(item, pick_c))
        chosen_codes.add(item["code"])
        used_sectors.add(sec)
        used_concepts[pick_c["concept"]] = used_concepts.get(pick_c["concept"], 0) + 1
        if len(chosen) >= 5:
            return chosen

    for item in ordered:
        if item["code"] in chosen_codes:
            continue
        if item["sector"] in used_sectors:
            continue
        c_list = item.get("all_concepts") or [{"concept": item["concept"], "score": item["score"], "reasons": item["reasons"]}]
        chosen.append(apply_c(item, c_list[0]))
        chosen_codes.add(item["code"])
        used_sectors.add(item["sector"])
        if len(chosen) >= 5:
            return chosen

    for item in ordered:
        if item["code"] in chosen_codes:
            continue
        out = dict(item)
        out.pop("all_concepts", None)
        chosen.append(out)
        chosen_codes.add(item["code"])
        if len(chosen) >= 5:
            break
    return chosen


def evaluate_previous(prev_data, price_map):
    if not isinstance(prev_data, dict):
        return []
    prev_picks = prev_data.get("picks") or []
    prev_date = prev_data.get("scan_date") or ""
    today_date = datetime.now(KST).strftime("%Y-%m-%d")
    history = list(prev_data.get("history") or [])
    if prev_picks and prev_date and prev_date != today_date and price_map:
        evaluated = []
        for p in prev_picks:
            cur_p = price_map.get(p.get("code"))
            base_p = p.get("price") or 0
            if not cur_p or not base_p:
                continue
            ret = round(((cur_p / base_p) - 1.0) * 100.0, 2)
            evaluated.append({
                "date": prev_date,
                "name": p.get("name"),
                "code": p.get("code"),
                "concept": p.get("concept"),
                "sector": p.get("sector"),
                "entry": base_p,
                "close": round(cur_p, 2),
                "ret_pct": ret,
            })
        history = (evaluated + history)[:25]
    return history


def filter_us_candidates_risk(scored_list: list[dict], check_limit: int = 15) -> list[dict]:
    """상위 미국 추천 후보의 AI 악재 + SEC EDGAR 공식 공시(증자·8-K·Form 4 내부자) 정밀 필터링"""
    ordered = sorted(scored_list, key=lambda x: x["score"], reverse=True)
    head = ordered[:check_limit]
    tail = ordered[check_limit:]

    # SEC 티커-CIK 매핑 1회 사전 로드
    load_ticker_cik_map()

    def _apply_adj(obj: dict, delta: int, note: str | None = None):
        obj["score"] = max(45, min(96, int(obj["score"]) + delta))
        if note:
            base_r = [r for r in (obj.get("reasons") or []) if r != note]
            obj["reasons"] = (base_r[:2] + [note]) if len(base_r) >= 2 else (base_r + [note])
        if isinstance(obj.get("all_concepts"), list):
            new_cs = []
            for x in obj["all_concepts"]:
                nx = dict(x)
                nx["score"] = max(45, min(96, int(nx["score"]) + delta))
                if note:
                    xr = [r for r in (nx.get("reasons") or []) if r != note]
                    nx["reasons"] = (xr[:2] + [note]) if len(xr) >= 2 else (xr + [note])
                new_cs.append(nx)
            obj["all_concepts"] = new_cs

    def _audit(item):
        sym = item["code"]
        out = dict(item)

        # 1) SEC EDGAR 공식 공시 · Form 4 내부자 점검
        try:
            sec = audit_us_ticker_sec(sym, lookback_days=21, form4_days=30, max_form4=4)
        except Exception:
            sec = None

        if isinstance(sec, dict):
            if sec.get("exclude"):
                print(f"      [FILTER] Excluded US {sym} SEC danger: {sec.get('summary', '')}")
                return None
            out["sec"] = {
                "status": sec.get("status", "CLEAN"),
                "badge": sec.get("badge", ""),
                "summary": sec.get("summary", ""),
                "score_adj": int(sec.get("score_adj") or 0),
                "filing_url": sec.get("filing_url", ""),
            }
            adj = int(sec.get("score_adj") or 0)
            st = sec.get("status")
            if st == "POSITIVE" and sec.get("summary"):
                _apply_adj(out, adj, f"🏛 SEC {sec['summary']}")
                print(f"      [SEC+] {sym} ({adj:+d}): {sec['summary']}")
            elif st == "CAUTION" and sec.get("summary"):
                _apply_adj(out, adj, f"⚠ SEC {sec['summary']}")
                print(f"      [SEC!] {sym} ({adj:+d}): {sec['summary']}")

        # 2) AI 종목 뉴스 악재 점검
        try:
            req = urllib.request.Request(
                f"https://index-daybook-live.yanggun1219.workers.dev/stock?q={urllib.parse.quote(sym)}",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=15.0) as r:
                d = json.loads(r.read().decode("utf-8", errors="replace"))
            ai = d.get("stockNewsAi") if isinstance(d, dict) else None
            if isinstance(ai, dict) and ai.get("score") is not None:
                sc_ai = float(ai.get("score") or 0)
                if sc_ai <= -75.0:
                    print(f"      [FILTER] Excluded US {sym} severe AI news ({sc_ai:.0f}): {ai.get('reason', '')}")
                    return None
                if sc_ai <= -55.0:
                    r_txt = str(ai.get("reason") or "뉴스 악재 주의")[:34]
                    _apply_adj(out, -18, f"⚠ 뉴스 주의: {r_txt}")
        except Exception:
            pass
        return out

    kept = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_audit, it) for it in head]
        for f in as_completed(futs):
            res = f.result()
            if res is not None:
                kept.append(res)
    return kept + tail


def main():
    out_path = os.environ.get("PICKS_US_OUT_PATH", "picks-us.json")
    prev_data = None
    if os.path.isfile(out_path):
        try:
            with open(out_path, "r", encoding="utf-8") as f:
                prev_data = json.load(f)
        except Exception:
            prev_data = None

    print("[1/3] Discovering US market-wide active & high-short candidates...")
    universe_total, candidates = fetch_dynamic_us_candidates()
    print(f"      Universe: {universe_total} stocks -> Deep scanning {len(candidates)} candidates...")

    details = []
    with ThreadPoolExecutor(max_workers=10) as pool:
        futs = [pool.submit(fetch_us_stock, sym, ko, sec) for sym, ko, sec in candidates]
        for f in as_completed(futs):
            res = f.result()
            if res:
                details.append(res)

    if not details:
        print("[WARN] 미국 종목 조회 0건 — 기존 picks-us.json을 유지합니다.")
        return

    us_regime = detect_us_market_regime()
    print(f"      US market regime (SPY): {us_regime}")
    price_map = {d["code"]: d["rows"][-1][3] for d in details if d.get("rows")}
    scored = [score_us_candidate(d, market_regime=us_regime) for d in details]
    scored = [x for x in scored if x]
    scored = filter_us_candidates_risk(scored, check_limit=15)
    top5 = pick_diverse_top5(scored)
    if not top5:
        print("[WARN] 미국 조건 통과 종목 0건 — 기존 picks-us.json을 유지합니다.")
        return

    history = evaluate_previous(prev_data, price_map)
    now_kst = datetime.now(KST)
    payload = {
        "scan_date": now_kst.strftime("%Y-%m-%d"),
        "updated_kst": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "universe_count": max(universe_total, len(details)),
        "candidate_count": len(details),
        "qualified_count": len(scored),
        "picks": top5,
        "history": history,
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"[3/3] Saved {len(top5)} US picks to {out_path}")


if __name__ == "__main__":
    main()
