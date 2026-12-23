#!/usr/bin/env python3
"""
오늘의 추천 종목 (전종목 스캔 · 섹터/컨셉 분산 TOP 5)
- 코스피 + 코스닥 전종목(~2,600개) 실시간 수집 후 유동성/안전 필터 적용
- 4가지 서로 다른 컨셉(조용한 매집 / 외인·기관 쌍끌이 / 추세 돌파 / 눌림목 반등)으로 채점
- 동일 업종·동일 컨셉 중복을 피해서 아침 프리장 전 확인할 1~2일 단기 스윙 TOP 5 선별
"""

import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta

KST = timezone(timedelta(hours=9))
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://m.stock.naver.com/",
}
SKIP_NAME_RE = re.compile(
    r"(스팩|SPAC|리츠|커버드콜|CD금리|CD91|KOFR|SOFR|MMF|머니마켓|단기통안채|통안채|초단기|단기채|국고채|국채|회사채|은행채|종합채|금리액티브|양도성예금|파킹|우$|우B$|우C$)",
    re.IGNORECASE,
)
ETF_NAME_RE = re.compile(
    r"^(KODEX|TIGER|RISE|ACE|SOL|HANARO|PLUS|KIWOOM|TIMEFOLIO|TIME|WON|1Q|KoAct|KBSTAR|KOSEF|ARIRANG|KINDEX|FOCUS|TREX|MASTER|HK|SMART|마이티|히어로즈|파워|에셋플러스|TRUSTON|UNICORN|VITA)\b|\b(ETF|ETN)\b|ETN(\(H\))?$|인버스|곱버스|레버리지|2X\b|선물(\(H\))?",
    re.IGNORECASE,
)


def fetch_json(url: str, timeout: float = 6.0):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        cs = (resp.headers.get_content_charset() or "").lower()
        if cs in ("euc-kr", "ks_c_5601-1987", "cp949"):
            text = raw.decode("cp949", errors="ignore")
        else:
            try:
                text = raw.decode("utf-8")
            except UnicodeDecodeError:
                text = raw.decode("cp949", errors="ignore")
        return json.loads(text)


def fetch_text(url: str, timeout: float = 6.0) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def parse_num(val, default=0.0):
    if val is None:
        return default
    if isinstance(val, (int, float)):
        return float(val) if math.isfinite(val) else default
    s = str(val).replace(",", "").replace("%", "").strip()
    if not s or s == "-":
        return default
    try:
        v = float(s)
        return v if math.isfinite(v) else default
    except ValueError:
        return default



def fetch_krx_short_balance_map():
    """KRX 공매도 잔고 상위 종목 비중(%) 맵 조회 (T-2 기준, 차단/오류 시 빈 맵 폴백)"""
    out = {}
    url = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
    now_kst = datetime.now(KST)
    # T-2 ~ T-5 영업일 중 최근 공시일 탐색
    for delta_days in (2, 3, 4, 5):
        dt = (now_kst - timedelta(days=delta_days)).strftime("%Y%m%d")
        for mkt_id in ("STK", "KSQ"):
            try:
                body = urllib.parse.urlencode({
                    "bld": "dbms/MDC/STAT/srt/MDCSTAT30101",
                    "trdDd": dt,
                    "mktId": mkt_id,
                    "share": "1",
                    "money": "1",
                    "csvxls_isNo": "false",
                }).encode("utf-8")
                req = urllib.request.Request(
                    url,
                    data=body,
                    headers={
                        "User-Agent": HEADERS["User-Agent"],
                        "Referer": "https://data.krx.co.kr/contents/MDC/STAT/standard/MDCSTAT30101.jsp",
                        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    },
                )
                with urllib.request.urlopen(req, timeout=5.0) as resp:
                    j = json.loads(resp.read().decode("utf-8", errors="ignore"))
                rows = j.get("OutBlock_1") or []
                for r in rows:
                    code = str(r.get("ISU_SRT_CD") or "").strip()
                    ratio = parse_num(r.get("BAL_RTO"))
                    if re.fullmatch(r"\d{6}", code) and ratio > 0:
                        out[code] = ratio
            except Exception:
                continue
        if out:
            break
    return out

def fetch_all_kr_stocks():
    """네이버 모바일 시총 API로 코스피·코스닥 전종목 수집"""
    all_items = []
    for market in ("KOSPI", "KOSDAQ"):
        page = 1
        while page <= 30:
            url = f"https://m.stock.naver.com/api/stocks/marketValue/{market}?page={page}&pageSize=100"
            try:
                data = fetch_json(url, timeout=8.0)
            except Exception:
                break
            stocks = data.get("stocks") or []
            if not stocks:
                break
            for st in stocks:
                code = str(st.get("itemCode") or "").strip()
                name = str(st.get("stockName") or "").strip()
                if not re.fullmatch(r"\d{6}", code) or not name:
                    continue
                if SKIP_NAME_RE.search(name):
                    continue
                close_p = parse_num(st.get("closePrice"))
                pct = parse_num(st.get("fluctuationsRatio"))
                vol = parse_num(st.get("accumulatedTradingVolume"))
                tr_val_mil = parse_num(st.get("accumulatedTradingValue"))  # 백만원 단위
                if close_p < 2000:
                    continue
                tr_eok = tr_val_mil / 100.0 if tr_val_mil > 0 else (close_p * vol) / 1e8
                all_items.append({
                    "code": code,
                    "name": name,
                    "market": ("ETN" if "ETN" in name.upper() else ("ETF" if ETF_NAME_RE.search(name) else market)),
                    "price": close_p,
                    "pct": pct,
                    "volume": vol,
                    "tr_eok": tr_eok,
                })
            if len(stocks) < 100:
                break
            page += 1
    # ETF & ETN 전체 수집 (지수·원자재·통화·레버리지·인버스 포함, 파킹형만 제외)
    seen = {x["code"] for x in all_items}
    for kind, api_url, list_key in (
        ("ETF", "https://finance.naver.com/api/sise/etfItemList.nhn", "etfItemList"),
        ("ETN", "https://finance.naver.com/api/sise/etnItemList.nhn", "etnItemList"),
    ):
        try:
            d = fetch_json(api_url, timeout=8.0)
            rows = (d.get("result") or {}).get(list_key) or []
            for st in rows:
                code = str(st.get("itemcode") or "").strip()
                name = str(st.get("itemname") or "").strip()
                if not re.fullmatch(r"\d{6}", code) or not name or code in seen:
                    continue
                if SKIP_NAME_RE.search(name):
                    continue
                close_p = parse_num(st.get("nowVal"))
                pct = parse_num(st.get("changeRate"))
                vol = parse_num(st.get("quant"))
                tr_val_mil = parse_num(st.get("amonut"))  # 네이버 ETF/ETN 백만원 단위
                if close_p < 1000:
                    continue
                tr_eok = tr_val_mil / 100.0 if tr_val_mil > 0 else (close_p * vol) / 1e8
                if tr_eok < 5.0:  # 최소 거래대금 5억 이상 유동성 확보
                    continue
                seen.add(code)
                all_items.append({
                    "code": code,
                    "name": name,
                    "market": kind,
                    "price": close_p,
                    "pct": pct,
                    "volume": vol,
                    "tr_eok": tr_eok,
                })
        except Exception:
            pass
    return all_items


def fetch_stock_detail(item):
    """후보 종목의 일봉(70일) + 업종 + 최근 외인/기관 수급 조회"""
    code = item["code"]
    # 1) 일봉 조회 (네이버 차트 siseJson)
    rows = []
    try:
        end_dt = datetime.now(KST).strftime("%Y%m%d")
        chart_url = f"https://api.finance.naver.com/siseJson.naver?symbol={code}&requestType=1&startTime=20250101&endTime={end_dt}&timeframe=day"
        raw = fetch_text(chart_url, timeout=7.0)
        # JS-like array cleanup
        cleaned = raw.replace("'", '"').strip()
        parsed = json.loads(cleaned)
        for r in parsed[1:]:
            if not isinstance(r, list) or len(r) < 6:
                continue
            dt, o, h, l, c, v = str(r[0]).strip(), parse_num(r[1]), parse_num(r[2]), parse_num(r[3]), parse_num(r[4]), parse_num(r[5])
            if c > 0 and v >= 0:
                rows.append((dt, o, h, l, c, v))
    except Exception:
        return None

    if len(rows) < 25:
        return None

    # 2) 업종 및 최근 외인/기관 수급 (네이버 모바일 integration)
    sector = "기타"
    frgn_3d = 0
    orgn_3d = 0
    frgn_d0 = 0
    orgn_d0 = 0
    deal_date = ""
    frgn_prev = 0
    frgn_sell_days = 0
    try:
        integ = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/integration", timeout=6.0)
        infos = integ.get("totalInfos") or []
        for inf in infos:
            if inf.get("code") == "industryGroupKor" and inf.get("value"):
                sector = str(inf["value"]).strip()
        if sector == "기타" and integ.get("industryCompareInfo"):
            ic = integ["industryCompareInfo"]
            if isinstance(ic, list) and ic and ic[0].get("industryName"):
                sector = str(ic[0]["industryName"]).strip()
        deal = integ.get("dealTrendInfos") or []
        for d in deal[:3]:
            frgn_3d += parse_num(d.get("foreignerPureBuyQuant"))
            orgn_3d += parse_num(d.get("organPureBuyQuant"))
        if deal:
            frgn_d0 = parse_num(deal[0].get("foreignerPureBuyQuant"))
            orgn_d0 = parse_num(deal[0].get("organPureBuyQuant"))
            deal_date = str(deal[0].get("bizdate") or "").strip()
            for d in deal[1:5]:
                fv = parse_num(d.get("foreignerPureBuyQuant"))
                frgn_prev += fv
                if fv < 0:
                    frgn_sell_days += 1
    except Exception:
        pass


    # 2b) 오라클 중계 서버(한투 FHKST01010900)가 설정돼 있으면 당일 확정 외인·기관 수급 우선 적용
    oracle_url = os.environ.get("ORACLE_RELAY_URL", "").strip().rstrip("/")
    oracle_sec = os.environ.get("ORACLE_RELAY_SECRET", "").strip()
    if oracle_url:
        try:
            oreq = urllib.request.Request(
                f"{oracle_url}/kis/investor?code={code}",
                headers={"X-Relay-Secret": oracle_sec, "User-Agent": "IndexDaybookScanner/1.0"},
            )
            with urllib.request.urlopen(oreq, timeout=5.0) as oresp:
                odata = json.loads(oresp.read().decode("utf-8", errors="replace"))
            orows = odata.get("rows") if isinstance(odata, dict) and odata.get("ok") else None
            if isinstance(orows, list) and orows:
                o_date = str(orows[0].get("date") or "").strip()
                if o_date and (not deal_date or o_date >= deal_date):
                    deal_date = o_date
                    frgn_d0 = parse_num(orows[0].get("frgnQty"))
                    orgn_d0 = parse_num(orows[0].get("orgnQty"))
                    frgn_3d = sum(parse_num(r.get("frgnQty")) for r in orows[:3])
                    orgn_3d = sum(parse_num(r.get("orgnQty")) for r in orows[:3])
                    frgn_prev = sum(parse_num(r.get("frgnQty")) for r in orows[1:5])
                    frgn_sell_days = sum(1 for r in orows[1:5] if parse_num(r.get("frgnQty")) < 0)
        except Exception:
            pass

    last_c, last_v = rows[-1][4], rows[-1][5]
    eff_tr_eok = item["tr_eok"] if item["tr_eok"] > 0 else (last_c * last_v) / 1e8
    return {
        **item,
        "tr_eok": eff_tr_eok,
        "sector": normalize_sector(sector),
        "raw_sector": sector,
        "rows": rows[-65:],
        "frgn_3d": frgn_3d,
        "orgn_3d": orgn_3d,
        "frgn_d0": frgn_d0,
        "orgn_d0": orgn_d0,
        "deal_date": deal_date,
        "frgn_prev": frgn_prev,
        "frgn_sell_days": frgn_sell_days,
    }


def normalize_sector(raw: str) -> str:
    s = str(raw or "").strip()
    if not s or s == "기타":
        return "기타"
    mapping = [
        ("반도체", "반도체"),
        ("전자", "전기전자"),
        ("전기", "전력·전기"),
        ("제약", "바이오·제약"),
        ("바이오", "바이오·제약"),
        ("생명", "바이오·제약"),
        ("자동차", "자동차·부품"),
        ("조선", "조선·기계"),
        ("기계", "조선·기계"),
        ("방산", "방산·우주"),
        ("항공", "방산·우주"),
        ("화학", "화학·소재"),
        ("소재", "화학·소재"),
        ("철강", "철강·금속"),
        ("은행", "금융"),
        ("증권", "금융"),
        ("보험", "금융"),
        ("금융", "금융"),
        ("소프트웨어", "IT·플랫폼"),
        ("게임", "IT·플랫폼"),
        ("인터넷", "IT·플랫폼"),
        ("통신", "IT·플랫폼"),
        ("엔터", "미디어·엔터"),
        ("미디어", "미디어·엔터"),
        ("건설", "건설·인프라"),
        ("식품", "음식료·소비재"),
        ("화장품", "음식료·소비재"),
        ("유통", "음식료·소비재"),
    ]
    for kw, grp in mapping:
        if kw in s:
            return grp
    return s[:10]


def krx_tick(price: float) -> int:
    if price < 2000:
        return 1
    if price < 5000:
        return 5
    if price < 20000:
        return 10
    if price < 50000:
        return 50
    if price < 200000:
        return 100
    if price < 500000:
        return 500
    return 1000


def krx_round(price: float, mode: str = "nearest") -> int:
    if price <= 0:
        return 0
    t = krx_tick(price)
    if mode == "down":
        return int(math.floor(price / t) * t)
    if mode == "up":
        return int(math.ceil(price / t) * t)
    return int(round(price / t) * t)


def detect_kr_market_regime() -> tuple[str, float]:
    """KODEX 200(069500) 20/60일선 기준 시장 장세(bull / neutral / bear) 및 당일 등락률(%) 반환"""
    try:
        now = datetime.now(KST)
        start_dt = (now - timedelta(days=130)).strftime("%Y%m%d")
        end_dt = now.strftime("%Y%m%d")
        url = f"https://api.finance.naver.com/siseJson.naver?symbol=069500&requestType=1&startTime={start_dt}&endTime={end_dt}&timeframe=day"
        raw = fetch_text(url, timeout=6.0).replace("'", '"').strip()
        parsed = json.loads(raw)
        closes = [parse_num(r[4]) for r in parsed[1:] if isinstance(r, list) and len(r) >= 5 and parse_num(r[4]) > 0]
        day_pct = ((closes[-1] / closes[-2]) - 1.0) * 100.0 if len(closes) >= 2 and closes[-2] > 0 else 0.0
        if len(closes) >= 60:
            c = closes[-1]
            m20 = sum(closes[-20:]) / 20.0
            m60 = sum(closes[-60:]) / 60.0
            if c < m60:
                return "bear", round(day_pct, 2)
            if c > m20 > m60:
                return "bull", round(day_pct, 2)
        return "neutral", round(day_pct, 2)
    except Exception:
        pass
    return "neutral", 0.0


BAD_DISCLOSURE_RE = re.compile(
    r"(유상증자결정|주주배정|제3자배정유상증자|전환사채권발행결정|신주인수권부사채권발행결정|"
    r"교환사채권발행결정|감자결정|단일판매.*공급계약해지|공급계약\s*해지|매매거래정지|"
    r"관리종목지정|상장폐지|횡령|배임|회생절차개시|파산신청|영업정지|임상.*중단|임상.*실패|불성실공시법인)",
    re.IGNORECASE,
)
FALSE_POS_DISCLOSURE_RE = re.compile(
    r"(\(종속회사|\(자회사|종속회사의|발행가액확정|발행가액\s*확정|청약결과|납입완료|"
    r"매매거래정지해제|거래정지\s*해제|관리종목지정해제|지정예고해제|불성실공시법인미지정|"
    r"발행결정철회|유상증자결정철회|전환사채.*철회)",
    re.IGNORECASE,
)
WORKER_URL = "https://index-daybook-live.yanggun1219.workers.dev"


def check_kr_bad_disclosure(code: str, days_back: int = 4) -> str:
    """최근 days_back일 내 공식 치명적 악재 공시가 있으면 제목 반환, 없으면 빈 문자열"""
    try:
        arr = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/disclosure?page=1&pageSize=8", timeout=4.0)
        if not isinstance(arr, list):
            return ""
        cutoff = datetime.now(KST) - timedelta(days=max(1, int(days_back)))
        for it in arr:
            if not isinstance(it, dict):
                continue
            title = str(it.get("title") or "").strip()
            if not title or FALSE_POS_DISCLOSURE_RE.search(title) or not BAD_DISCLOSURE_RE.search(title):
                continue
            dt_str = str(it.get("datetime") or "").strip()
            if len(dt_str) >= 10:
                try:
                    pub = datetime(int(dt_str[0:4]), int(dt_str[5:7]), int(dt_str[8:10]), tzinfo=KST)
                    if pub < cutoff:
                        continue
                except Exception:
                    pass
            return title
    except Exception:
        pass
    return ""


def check_worker_stock_ai_risk(code: str) -> dict:
    """워커 /stock의 AI 종목 뉴스 리스크 조회 (실패 시 안전 통과)"""
    try:
        req = urllib.request.Request(
            f"{WORKER_URL}/stock?q={urllib.parse.quote(str(code))}",
            headers={"User-Agent": "Mozilla/5.0"},
        )
        with urllib.request.urlopen(req, timeout=15.0) as r:
            d = json.loads(r.read().decode("utf-8", errors="replace"))
        ai = d.get("stockNewsAi") if isinstance(d, dict) else None
        return ai if isinstance(ai, dict) else {}
    except Exception:
        return {}


def filter_kr_candidates_risk(scored_list: list[dict], check_limit: int = 12) -> list[dict]:
    """TOP 5 선별 직전 상위 후보의 공식 악재 공시 차단 & AI 종목 악재 필터링"""
    ordered = sorted(scored_list, key=lambda x: x["score"], reverse=True)
    head = ordered[:check_limit]
    tail = ordered[check_limit:]

    def _audit(item):
        c = item["code"]
        bad_disc = check_kr_bad_disclosure(c, days_back=4)
        if bad_disc:
            print(f"      [FILTER] Excluded {item['name']}({c}) bad disclosure: {bad_disc[:40]}")
            return None
        ai = check_worker_stock_ai_risk(c)
        if ai and ai.get("score") is not None:
            sc_ai = float(ai.get("score") or 0)
            if sc_ai <= -75.0:
                print(f"      [FILTER] Excluded {item['name']}({c}) severe AI news ({sc_ai:.0f}): {ai.get('reason', '')}")
                return None
            if sc_ai <= -55.0:
                out = dict(item)
                out["score"] = max(45, int(out["score"]) - 18)
                if isinstance(out.get("all_concepts"), list):
                    out["all_concepts"] = [
                        {**x, "score": max(45, int(x["score"]) - 18)} for x in out["all_concepts"]
                    ]
                r_txt = str(ai.get("reason") or "뉴스 악재 주의")[:34]
                out["reasons"] = list(out.get("reasons") or [])[:2] + [f"⚠ 뉴스 주의: {r_txt}"]
                print(f"      [FILTER] Penalized {item['name']}({c}) medium AI news ({sc_ai:.0f}): {r_txt}")
                return out
        return item

    kept = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = [pool.submit(_audit, it) for it in head]
        for f in as_completed(futs):
            res = f.result()
            if res is not None:
                kept.append(res)
    return kept + tail


def score_candidate(det, market_regime: str = "neutral", bench_day_pct: float = 0.0):
    """4가지 서로 다른 단기 스윙(1~2일) 컨셉으로 평가해 최고 컨셉 및 추천 이유 산출"""
    rows = det["rows"]
    closes = [r[4] for r in rows]
    highs = [r[2] for r in rows]
    lows = [r[3] for r in rows]
    opens = [r[1] for r in rows]
    vols = [r[5] for r in rows]

    cur = closes[-1]
    prev = closes[-2]
    day_pct = ((cur / prev) - 1.0) * 100.0 if prev > 0 else det["pct"]
    ma5 = sum(closes[-5:]) / 5.0
    ma20 = sum(closes[-20:]) / 20.0
    ma60 = sum(closes[-min(60, len(closes)):]) / min(60, len(closes))
    avg_vol20 = sum(vols[-21:-1]) / 20.0 if len(vols) >= 21 else sum(vols[:-1]) / max(1, len(vols) - 1)
    vol_ratio = vols[-1] / avg_vol20 if avg_vol20 > 0 else 1.0

    hi20 = max(highs[-21:-1]) if len(highs) >= 21 else max(highs[:-1])
    hi60 = max(highs[-min(60, len(highs)):])
    dd60 = ((cur / hi60) - 1.0) * 100.0 if hi60 > 0 else 0.0
    ret5 = ((cur / closes[-6]) - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] > 0 else 0.0

    # 최근 10일 내 매집봉(거래량 >= 2.5배 & 변동 -1.5%~+4.5%) 여부도 함께 탐색
    accum_day_ratio = 0.0
    accum_day_pct = 0.0
    for idx in range(max(1, len(rows) - 5), len(rows)):
        base_v = sum(vols[max(0, idx - 20):idx]) / max(1, min(20, idx))
        vr = vols[idx] / base_v if base_v > 0 else 1.0
        dp = ((closes[idx] / closes[idx - 1]) - 1.0) * 100.0 if closes[idx - 1] > 0 else 0.0
        if vr >= 2.5 and -1.5 <= dp <= 4.5 and vr > accum_day_ratio:
            accum_day_ratio = vr
            accum_day_pct = dp

    frgn_3d = det["frgn_3d"]
    orgn_3d = det["orgn_3d"]
    frgn_d0 = det.get("frgn_d0", 0)
    orgn_d0 = det.get("orgn_d0", 0)
    deal_date = det.get("deal_date", "")
    # 진짜 쌍끌이: 최근 3일 누적뿐 아니라 가장 최근 거래일(당일)도 외인·기관 모두 순매수여야 인정
    both_buy = (frgn_d0 > 0 and orgn_d0 > 0 and frgn_3d > 0 and orgn_3d > 0)
    any_inst_buy = (frgn_3d + orgn_3d) > 0 and (frgn_d0 + orgn_d0) > 0

    # 10일 평균 일중 변동폭이 0.35% 미만이면 파킹형·금리형·초단기채 상품이므로 스윙 추천 제외
    atr10_check = sum(((r[2] - r[3]) / r[4]) * 100.0 for r in rows[-10:] if r[4] > 0) / max(1, len(rows[-10:]))
    if atr10_check < 0.35:
        return None

    # 너무 급등(+16% 이상)하거나 20일 대비 과열(+28% 이상)은 제외
    if day_pct > 16.0 or day_pct < -6.0:
        return None
    if ma20 > 0 and ((cur / ma20) - 1.0) * 100.0 > 28.0:
        return None

    # 공통 품질 필터: 장중 급등 후 종가가 일중 레인지 하위 58% 미만으로 밀린 '긴 윗꼬리(설거지 봉)' 차단
    day_range = highs[-1] - lows[-1]
    close_pos = ((cur - lows[-1]) / day_range) if day_range > 0 else 0.70
    if day_pct >= 1.5 and close_pos < 0.58:
        return None

    nm = str(det.get("name") or "")
    is_etf = (det.get("market") in ("ETF", "ETN")) or bool(ETF_NAME_RE.search(nm))
    is_inverse = bool(re.search(r"인버스|곱버스|숏|inverse|short", nm, re.I))
    is_leverage = bool(re.search(r"레버리지|2X|2배|울트라", nm, re.I))

    # ETF·ETN은 기관(LP) 수급 착시를 원천 차단
    if is_etf:
        both_buy = False
        any_inst_buy = False

    concepts = []

    # 1) 조용한 매집형 (강화: 상승추세 20일선 위 + 양봉 + 60일 고점 -15% 이내 + 외인/기관 수급 동반 필수)
    if (
        not is_etf
        and accum_day_ratio >= 2.5
        and dd60 >= -15.0
        and cur >= ma20
        and cur >= opens[-1]
        and day_pct >= 0.0
        and any_inst_buy
    ):
        sc = 54.0 + min(20.0, (accum_day_ratio - 2.0) * 6.0)
        if both_buy:
            sc += 14.0
        else:
            sc += 7.0
        if -12.0 <= dd60 <= -2.0:
            sc += 5.0
        reasons = [
            f"20일선 상회 · 거래량 {accum_day_ratio:.1f}배 매집봉({accum_day_pct:+.1f}%) 출현",
            "외인·기관 동반 순매수로 매물 소화" if both_buy else "기관성 수급 유입으로 저가 매집 확인",
            f"60일 고점 대비 {dd60:+.1f}% 위치 · 양봉 마감으로 설거지 배제",
        ]
        concepts.append(("조용한 매집", sc, reasons))

    # 2) 외인·기관 쌍끌이형 (강화: 양봉 마감 + 20일선 상회 + 의미 있는 3일 순매수 금액 필수)
    net_3d_eok = ((frgn_3d + orgn_3d) * cur) / 1e8 if cur > 0 else 0.0
    min_pair_eok = max(10.0, det["tr_eok"] * 0.05)
    if both_buy and cur >= ma20 and cur >= opens[-1] and day_pct >= 0.3 and net_3d_eok >= min_pair_eok:
        sc = 56.0 + min(18.0, math.log10(max(10.0, net_3d_eok)) * 7.5)
        if vol_ratio >= 1.3:
            sc += 8.0
        if cur > ma20 > ma60:
            sc += 8.0
        reasons = [
            f"최근일({deal_date[-4:-2]}/{deal_date[-2:]}) 외인·기관 동반 순매수 · 3일 누적 약 +{net_3d_eok:,.0f}억" if len(deal_date) >= 8 else f"당일 및 3일 외인·기관 쌍끌이 약 +{net_3d_eok:,.0f}억",
            f"거래대금 {det['tr_eok']:,.0f}억 · 양봉({day_pct:+.1f}%)으로 20일선 상회",
            "의미 있는 기관성 자금 연속 유입으로 단기 추세 유리",
        ]
        concepts.append(("외인·기관 쌍끌이", sc, reasons))

    # 3) 추세 돌파형
    if cur > ma20 and ma20 >= ma60 * 0.99 and hi20 > 0 and cur >= hi20 * 0.99 and 1.5 <= day_pct <= 11.0 and vol_ratio >= 1.5:
        sc = 55.0 + min(18.0, vol_ratio * 4.5) + min(12.0, day_pct * 1.3)
        if any_inst_buy:
            sc += 9.0
        reasons = [
            f"20일 전고점({hi20:,.0f}원) 돌파 시도 · 거래량 {vol_ratio:.1f}배 동반",
            f"거래대금 {det['tr_eok']:,.0f}억으로 시장 자금 집중",
            "외인·기관 수급 뒷받침으로 추가 슈팅 여력" if any_inst_buy else "단기 모멘텀 강해 익일 갭상승 노림수",
        ]
        concepts.append(("추세 돌파", sc, reasons))

    # 3b) 에너지 응축 돌파 (VCP · 변동성 수축 후 거래량 첫 발사)
    if not is_etf and len(rows) >= 22 and cur > ma20 and ma20 >= ma60 * 0.99:
        prev5_rng = sum(((r[2] - r[3]) / r[4]) * 100.0 for r in rows[-6:-1] if r[4] > 0) / 5.0
        prev20_rng = sum(((r[2] - r[3]) / r[4]) * 100.0 for r in rows[-21:-1] if r[4] > 0) / 20.0
        box_hi5 = max(highs[-6:-1])
        if (
            prev5_rng > 0
            and prev20_rng > 0
            and prev5_rng <= prev20_rng * 0.78
            and box_hi5 > 0
            and cur >= box_hi5 * 1.002
            and 2.0 <= day_pct <= 9.0
            and vol_ratio >= 1.6
            and cur >= opens[-1]
            and close_pos >= 0.65
        ):
            squeeze_pct = int(round((1.0 - prev5_rng / prev20_rng) * 100.0))
            sc = 58.0 + min(16.0, squeeze_pct * 0.45) + min(12.0, (vol_ratio - 1.2) * 5.0)
            if any_inst_buy:
                sc += 10.0
            reasons = [
                f"5일 변동폭이 20일 평균 대비 {squeeze_pct}% 응축 후 박스 상단({box_hi5:,.0f}원) 첫 돌파",
                f"거래량 {vol_ratio:.1f}배 급증 + 일중상단 {int(round(close_pos * 100))}% 강한 양봉 마감",
                "외인·기관 수급 동반 에너지 발사 초입" if any_inst_buy else "응축 후 첫 발사 구간으로 손익비 우수",
            ]
            concepts.append(("에너지 응축 돌파", sc, reasons))

    # 3c) 시장 역행 주도주 (지수 약세/보합일 때 혼자 강하게 치고 나가는 RS 주도주)
    rs_outperf = day_pct - float(bench_day_pct or 0.0)
    if (
        not is_etf
        and float(bench_day_pct or 0.0) <= 0.3
        and 2.5 <= day_pct <= 10.0
        and rs_outperf >= 2.8
        and cur > ma20
        and cur >= opens[-1]
        and close_pos >= 0.68
        and det["tr_eok"] >= 100.0
        and any_inst_buy
    ):
        sc = 58.0 + min(16.0, rs_outperf * 2.5) + (10.0 if both_buy else 5.0) + min(10.0, vol_ratio * 3.5)
        reasons = [
            f"지수({bench_day_pct:+.1f}%) 약세·보합 속 독자 +{day_pct:.1f}% 강세 (시장 대비 +{rs_outperf:.1f}%p)",
            f"거래대금 {det['tr_eok']:,.0f}억 · 일중상단 {int(round(close_pos * 100))}% 탄탄한 마감",
            "외인·기관 쌍끌이 유입으로 시장 안정 시 선도 탄력 기대" if both_buy else "기관성 수급 유입된 시장 역행 주도주",
        ]
        concepts.append(("시장 역행 주도주", sc, reasons))

    # 4) 눌림목 반등형
    if cur > ma60 and ma20 > ma60 and -7.0 <= ret5 <= 1.0 and 0.5 <= day_pct <= 7.0 and cur >= opens[-1]:
        sc = 54.0 + min(15.0, day_pct * 2.2)
        if abs((cur / ma20) - 1.0) <= 0.035:
            sc += 12.0
        if any_inst_buy:
            sc += 10.0
        reasons = [
            f"상승 추세(20일>60일) 중 5일 조정({ret5:+.1f}%) 뒤 반등 양봉 출현",
            f"20일 이동평균선({ma20:,.0f}원) 지지 확인",
            "눌림 구간에서 수급 재유입으로 손익비 양호" if any_inst_buy else "단기 과열 식힌 뒤 재출발 구간",
        ]
        concepts.append(("눌림목 반등", sc, reasons))

    # 5) 숏커버링 초입형 (낙폭 과대 + 외국인 매도→대량 순매수 급반전 + 거래량 동반 반등 양봉 + 공매도 잔고 보너스)
    frgn_d0 = det.get("frgn_d0", 0)
    frgn_prev = det.get("frgn_prev", 0)
    frgn_sell_days = det.get("frgn_sell_days", 0)
    short_ratio = det.get("short_ratio", 0.0)
    ret20 = ((cur / closes[-21]) - 1.0) * 100.0 if len(closes) >= 21 and closes[-21] > 0 else 0.0
    if (
        not is_etf
        and dd60 <= -10.0
        and day_pct >= 2.0
        and cur >= opens[-1]
        and cur >= ma5
        and vol_ratio >= 1.4
        and frgn_d0 > 0
        and (frgn_prev < 0 or short_ratio >= 0.8)
    ):
        sc = 56.0 + min(14.0, day_pct * 1.5) + min(12.0, (vol_ratio - 1.0) * 5.0)
        if frgn_sell_days >= 2 and frgn_prev < 0:
            sc += 10.0
        if short_ratio >= 1.0:
            sc += min(12.0, short_ratio * 3.5)
        elif ret20 <= -6.0:
            sc += 5.0
        reasons = [
            (f"공매도 잔고 비중 {short_ratio:.2f}% · 60일 고점 대비 {dd60:+.1f}% 낙폭 구간"
             if short_ratio >= 0.5
             else f"60일 고점 대비 {dd60:+.1f}% · 20일 {ret20:+.1f}% 낙폭 과대 구간"),
            f"매도 우위({frgn_sell_days}일 매도)였던 외국인이 오늘 {frgn_d0:+,.0f}주 순매수 급반전",
            f"거래량 {vol_ratio:.1f}배 동반 반등({day_pct:+.1f}%)으로 5일선 돌파 · 숏 환매수 자극",
        ]
        concepts.append(("숏커버링 초입", sc, reasons))

    # ETF·ETN 전용 1: 추세/거래대금 모멘텀 (대형 ETF 특성상 거래량 1.15배↑ & +0.6%↑ 양봉)
    if is_etf and cur >= opens[-1] and cur >= ma5 and 0.6 <= day_pct <= 12.0 and vol_ratio >= 1.15:
        sc = 55.0 + min(18.0, max(0.0, vol_ratio - 0.9) * 8.0) + min(14.0, day_pct * 1.6)
        if cur > ma20:
            sc += 7.0
        tag_nm = "인버스 헤지 모멘텀" if is_inverse else ("레버리지 추세 모멘텀" if is_leverage else "ETF 추세 모멘텀")
        reasons = [
            f"거래대금 {det['tr_eok']:,.0f}억 · 거래량 평소 대비 {vol_ratio:.1f}배 유입",
            f"당일 {day_pct:+.1f}% 양봉으로 5일선({ma5:,.0f}원) 상회",
            "ETF·ETN 특성상 LP(기관) 수급 대신 기초흐름·거래대금·추세 기준으로 선별",
        ]
        concepts.append((tag_nm, sc, reasons))

    # ETF·ETN 전용 2: 하락장 인버스·원자재·환율 헤지 반전 (역배열이어도 5일선 돌파 + 0.8%↑ 양봉 포착)
    if is_etf and is_inverse and cur >= opens[-1] and cur >= ma5 and 0.8 <= day_pct <= 10.0 and det["tr_eok"] >= 10.0:
        sc = 56.0 + min(16.0, day_pct * 2.2) + min(10.0, max(0.0, vol_ratio - 0.8) * 6.0)
        reasons = [
            f"하락장 방어용 인버스 강세 ({day_pct:+.1f}% · 거래대금 {det['tr_eok']:,.0f}억)",
            f"5일 이동평균선({ma5:,.0f}원) 돌파 양봉 출현",
            "단기 약세장 헤지 또는 갭하락 대응 후보",
        ]
        concepts.append(("인버스 헤지 반전", sc, reasons))

    if not concepts:
        return None

    concepts.sort(key=lambda x: x[1], reverse=True)
    best_concept, raw_score, reasons = concepts[0]
    score = int(max(45, min(96, round(raw_score))))

    # 진입/목표/손절가 계산 (종목 True ATR10 + 컨셉 + 시장 장세 + KRX 호가단위 맞춤)
    tr_pcts = []
    rec11 = rows[-11:]
    for i in range(1, len(rec11)):
        pc = rec11[i - 1][4]
        if pc > 0 and rec11[i][2] > 0 and rec11[i][3] > 0:
            tr = max(rec11[i][2] - rec11[i][3], abs(rec11[i][2] - pc), abs(rec11[i][3] - pc))
            tr_pcts.append((tr / pc) * 100.0)
    atr_like = (sum(tr_pcts) / len(tr_pcts)) if tr_pcts else (
        sum(((r[2] - r[3]) / r[4]) * 100.0 for r in rows[-10:] if r[4] > 0) / max(1, len(rows[-10:]))
    )
    vol_cap = 7.0 if is_leverage else 5.5
    vol_pct = max(1.8, min(vol_cap, atr_like))

    # 컨셉별 목표/손절 배수 차등화
    c_tp_mult, c_sl_mult = 1.00, 1.00
    if "돌파" in best_concept or "응축" in best_concept or "역행" in best_concept:
        c_tp_mult, c_sl_mult = 1.18, 0.90
    elif "숏커버" in best_concept:
        c_tp_mult, c_sl_mult = 1.22, 1.05
    elif "눌림목" in best_concept:
        c_tp_mult, c_sl_mult = 1.00, 0.85
    elif "매집" in best_concept or "쌍끌이" in best_concept:
        c_tp_mult, c_sl_mult = 1.06, 0.95
    elif "인버스" in best_concept:
        c_tp_mult, c_sl_mult = 0.92, 0.85

    # 시장 장세 연동 (하락장에서는 정방향 목표·손절 보수 축소, 상승장은 목표 소폭 확대)
    if not is_inverse:
        if market_regime == "bear":
            c_tp_mult *= 0.82
            c_sl_mult *= 0.85
        elif market_regime == "bull":
            c_tp_mult *= 1.08

    tp_pct_raw = min(8.5 if is_leverage else 7.5, max(2.4, vol_pct * 1.20 * c_tp_mult))
    sl_pct_raw = min(5.5 if is_leverage else 4.8, max(2.0, vol_pct * 0.90 * c_sl_mult))
    entry_ref = krx_round(cur, "nearest")
    target_price = krx_round(cur * (1.0 + tp_pct_raw / 100.0), "up")
    if target_price <= entry_ref:
        target_price = krx_round(entry_ref + krx_tick(entry_ref), "up")
    raw_stop = max(lows[-1] * 0.985, cur * (1.0 - sl_pct_raw / 100.0))
    stop_price = krx_round(min(raw_stop, cur * 0.982), "down")
    if stop_price >= entry_ref:
        stop_price = krx_round(entry_ref - krx_tick(entry_ref), "down")

    return {
        "all_concepts": [{"concept": c[0], "score": int(max(45, min(96, round(c[1])))), "reasons": c[2][:3]} for c in concepts],
        "code": det["code"],
        "name": det["name"],
        "market": det["market"],
        "is_etf": is_etf,
        "is_inverse": is_inverse,
        "is_leverage": is_leverage,
        "sector": det["sector"],
        "concept": best_concept,
        "score": score,
        "price": int(round(cur)),
        "pct": round(day_pct, 2),
        "tr_eok": int(round(det["tr_eok"])),
        "vol_ratio": round(vol_ratio, 2),
        "entry_price": int(entry_ref),
        "target_price": int(target_price),
        "target_pct": round(((target_price / entry_ref) - 1.0) * 100.0, 1),
        "stop_price": int(stop_price),
        "stop_pct": round(((stop_price / entry_ref) - 1.0) * 100.0, 1),
        "reasons": reasons[:3],
    }


def pick_diverse_top5(scored):
    """섹터와 컨셉이 최대한 겹치지 않게 TOP 5 선별 (1종목 다중 컨셉 중 미사용 컨셉 우선 매칭)"""
    ordered = sorted(scored, key=lambda x: x["score"], reverse=True)
    chosen = []
    chosen_codes = set()
    used_sectors = set()
    used_concepts = {}

    def apply_concept(item, c_obj):
        out = dict(item)
        out["concept"] = c_obj["concept"]
        out["score"] = c_obj["score"]
        out["reasons"] = c_obj["reasons"]
        out.pop("all_concepts", None)
        return out

    # 1패스: 업종 중복 금지 + 컨셉당 1개 우선 (다양성 극대화)
    for item in ordered:
        sec = item["sector"]
        if sec != "기타" and sec in used_sectors:
            continue
        c_list = item.get("all_concepts") or [{"concept": item["concept"], "score": item["score"], "reasons": item["reasons"]}]
        fresh_c = [c for c in c_list if used_concepts.get(c["concept"], 0) == 0 and c["score"] >= item["score"] - 10]
        pick_c = fresh_c[0] if fresh_c else (c_list[0] if used_concepts.get(c_list[0]["concept"], 0) < 2 else None)
        if not pick_c:
            continue
        chosen.append(apply_concept(item, pick_c))
        chosen_codes.add(item["code"])
        if sec != "기타":
            used_sectors.add(sec)
        used_concepts[pick_c["concept"]] = used_concepts.get(pick_c["concept"], 0) + 1
        if len(chosen) >= 5:
            return chosen

    # 2패스: 아직 안 뽑힌 업종 우선 보충 (컨셉 제한 완화)
    for item in ordered:
        if item["code"] in chosen_codes:
            continue
        sec = item["sector"]
        if sec != "기타" and sec in used_sectors:
            continue
        c_list = item.get("all_concepts") or [{"concept": item["concept"], "score": item["score"], "reasons": item["reasons"]}]
        chosen.append(apply_concept(item, c_list[0]))
        chosen_codes.add(item["code"])
        if sec != "기타":
            used_sectors.add(sec)
        if len(chosen) >= 5:
            return chosen

    # 3패스: 최종 점수순 보충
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


def evaluate_previous_picks(prev_data, all_stocks_map):
    """직전 추천 종목들의 실제 수익률 업데이트"""
    if not isinstance(prev_data, dict):
        return []
    prev_picks = prev_data.get("picks") or []
    prev_date = prev_data.get("scan_date") or ""
    today_date = datetime.now(KST).strftime("%Y-%m-%d")
    if not prev_picks:
        return []

    history = list(prev_data.get("history") or [])
    now_kst = datetime.now(KST)
    after_close = (now_kst.hour * 60 + now_kst.minute) >= (15 * 60 + 25)
    if prev_date and prev_date != today_date and after_close and all_stocks_map:
        evaluated = []
        for p in prev_picks:
            cur_info = all_stocks_map.get(p.get("code"))
            cur_p = cur_info["price"] if cur_info else p.get("price")
            base_p = p.get("price") or 1
            ret = round(((cur_p / base_p) - 1.0) * 100.0, 2) if cur_p and base_p else 0.0
            evaluated.append({
                "date": prev_date,
                "name": p.get("name"),
                "code": p.get("code"),
                "concept": p.get("concept"),
                "sector": p.get("sector"),
                "entry": int(base_p),
                "close": int(cur_p) if cur_p else int(base_p),
                "ret_pct": ret,
            })
        history = (evaluated + history)[:25]
    return history


def main():
    out_path = os.environ.get("PICKS_OUT_PATH", "picks.json")
    prev_data = None
    if os.path.isfile(out_path):
        try:
            with open(out_path, "r", encoding="utf-8") as f:
                prev_data = json.load(f)
        except Exception:
            prev_data = None

    print("[1/3] Fetching KOSPI + KOSDAQ all stocks...")
    all_stocks = fetch_all_kr_stocks()
    print(f"      Total liquid stocks fetched: {len(all_stocks)}")
    all_map = {s["code"]: s for s in all_stocks}

    if not all_stocks:
        print("[WARN] 전종목 조회 0건 — 기존 picks.json을 유지합니다.")
        return

    # 1차 후보군 압축: 일반 종목(최대 55) + ETF/ETN(최대 25) 균형 확보
    reg_all = [s for s in all_stocks if s.get("market") not in ("ETF", "ETN")]
    etf_all = [s for s in all_stocks if s.get("market") in ("ETF", "ETN")]

    liquid_reg = [s for s in reg_all if s["tr_eok"] >= 30.0 and -6.0 <= s["pct"] <= 16.0]
    if len(liquid_reg) < 15:
        print("[INFO] 개장 전 거래량 리셋 감지 — 시총 상위 기준으로 일봉 스캔합니다.")
        cand_reg = reg_all[:55]
    else:
        by_tr = sorted(liquid_reg, key=lambda x: x["tr_eok"], reverse=True)[:35]
        by_mom = sorted(
            [s for s in liquid_reg if s["tr_eok"] >= 50.0 and 0.0 <= s["pct"] <= 10.0],
            key=lambda x: x["tr_eok"] * (1.0 + max(0.0, 4.0 - abs(x["pct"] - 2.0))),
            reverse=True,
        )[:25]
        m = {}
        for s in by_tr + by_mom:
            m[s["code"]] = s
        cand_reg = list(m.values())[:55]

    liquid_etf = [s for s in etf_all if s["tr_eok"] >= 5.0 and -6.0 <= s["pct"] <= 16.0]
    etf_by_tr = sorted(liquid_etf if liquid_etf else etf_all, key=lambda x: x["tr_eok"], reverse=True)[:20]
    etf_by_up = sorted(
        [s for s in liquid_etf if s["pct"] >= 0.5],
        key=lambda x: x["pct"] * math.log10(max(10.0, x["tr_eok"] * 10.0)),
        reverse=True,
    )[:20]
    em = {}
    for s in etf_by_tr + etf_by_up:
        em[s["code"]] = s
    cand_etf = list(em.values())[:40]
    candidates = cand_reg + cand_etf
    print(f"[2/3] Deep scanning {len(candidates)} candidates...")

    short_map = fetch_krx_short_balance_map()
    print(f"      KRX short balance entries: {len(short_map)}")
    for c in candidates:
        c["short_ratio"] = short_map.get(c["code"], 0.0)

    details = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(fetch_stock_detail, c) for c in candidates]
        for f in as_completed(futs):
            res = f.result()
            if res:
                details.append(res)

    market_regime, bench_day_pct = detect_kr_market_regime()
    print(f"      KR market regime (069500): {market_regime} ({bench_day_pct:+.2f}%)")
    scored = []
    for d in details:
        sc = score_candidate(d, market_regime=market_regime, bench_day_pct=bench_day_pct)
        if sc:
            scored.append(sc)

    stock_scored = [x for x in scored if not x.get("is_etf")]
    etf_scored = [x for x in scored if x.get("is_etf")]
    stock_scored = filter_kr_candidates_risk(stock_scored, check_limit=12)
    top5 = pick_diverse_top5(stock_scored)
    etf_top5 = pick_diverse_top5(etf_scored)
    if not top5 and not etf_top5:
        print("[WARN] 조건 통과 종목 0건 — 기존 picks.json을 덮어쓰지 않고 유지합니다.")
        return
    history = evaluate_previous_picks(prev_data, all_map)

    now_kst = datetime.now(KST)
    payload = {
        "scan_date": now_kst.strftime("%Y-%m-%d"),
        "updated_kst": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "universe_count": len(all_stocks),
        "candidate_count": len(details),
        "qualified_count": len(scored),
        "picks": top5,
        "etf_picks": etf_top5,
        "history": history,
    }

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"[3/3] Saved {len(top5)} diverse picks to {out_path}")


if __name__ == "__main__":
    main()
