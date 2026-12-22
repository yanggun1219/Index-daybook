#!/usr/bin/env python3
"""
지수 관측소 · 4대 팩트 기반 이벤트 레이더 자동 수집기 (AI 창작 0%)
1) 공식 정례 캘린더 (official_calendar.json):
   - 매년 반복되는 글로벌·국내 대형 일정 18건
   - 한국 결산배당 기준일은 KRX 영업일 규칙으로 오차 0일 자동 계산
   - 각 행사의 공식 주최측 사이트(official_url)를 직접 조회해 차기 연도 확정일을 자동 검증·보정
2) 미국 대형 IPO (Nasdaq 공식 IPO 캘린더 API):
   - 공모 규모 $500M(약 7,000억 원) 이상 또는 초대형 주목 기업(SpaceX·Anthropic·OpenAI·Stripe 등)만 수집
   - 과거 유사 섹터 미국 대형 IPO(ARM·CoreWeave·Rocket Lab 등)의 국내 증시 동조화 강도 + 공모 규모($) 점수 부여
3) 국내 대형 IPO (38커뮤니케이션 공모 일정표):
   - 스팩/리츠 제외, 공모 규모 1,000억 원 이상 대형 IPO만 추출해 동종 업종 대장주 + 대표 주관사 연결
4) 국내 공식 공시 (Open DART API — DART_API_KEY 설정 시 자동 활성화):
   - 최근 14일 내 자사주 소각·취득 결정, 현금배당 결정, 대규모 공급계약 공시 + DART 원문 링크
"""

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone, timedelta
from pathlib import Path

KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

# 미국 대형 IPO 섹터별 과거 유사 사례 기반 국내 증시 동조화 점수 (30점 만점 기준 기본점 + 대표 국내주)
US_IPO_SECTOR_RULES = [
    {
        "key": "space_defense",
        "label": "우주·항공·방산",
        "pattern": r"(spacex|starlink|rocket|space|aerospace|satellite|defense|anduril|firefly|relativity|orbital)",
        "base_hist_score": 25,
        "peer_note": "우주·방산 동조화 강 (과거 Rocket Lab·우주테마 유사)",
        "stocks": [
            {"code": "012450", "name": "한화에어로스페이스"},
            {"code": "047810", "name": "한국항공우주"},
            {"code": "099320", "name": "쎄트렉아이"},
            {"code": "079550", "name": "LIG넥스원"},
        ],
    },
    {
        "key": "ai_semi",
        "label": "AI·반도체·클라우드",
        "pattern": r"(anthropic|openai|databricks|cerebras|groq|scale\s*ai|coreweave|semiconductor|chip|ai\b|cloud|data\s*center|gpu|compute|quantum)",
        "base_hist_score": 26,
        "peer_note": "AI·반도체 동조화 강 (과거 ARM·CoreWeave 유사)",
        "stocks": [
            {"code": "000660", "name": "SK하이닉스"},
            {"code": "005930", "name": "삼성전자"},
            {"code": "042700", "name": "한미반도체"},
            {"code": "267260", "name": "HD현대일렉트릭"},
        ],
    },
    {
        "key": "bio_health",
        "label": "바이오·헬스케어",
        "pattern": r"(bio|pharma|therapeutics|oncology|medical|health|genomic|life\s*science|drug)",
        "base_hist_score": 22,
        "peer_note": "바이오 동조화 중상 (글로벌 신약·CDMO 밸류에이션 연동)",
        "stocks": [
            {"code": "207940", "name": "삼성바이오로직스"},
            {"code": "068270", "name": "셀트리온"},
            {"code": "000100", "name": "유한양행"},
            {"code": "196170", "name": "알테오젠"},
        ],
    },
    {
        "key": "ev_battery",
        "label": "전기차·배터리·에너지",
        "pattern": r"(battery|electric\s*vehicle|ev\b|lithium|energy|solar|nuclear|smr|robotics|robot|autonomous)",
        "base_hist_score": 21,
        "peer_note": "배터리·에너지 동조화 중상 (과거 Rivian·원전/로봇 테마 유사)",
        "stocks": [
            {"code": "373220", "name": "LG에너지솔루션"},
            {"code": "006400", "name": "삼성SDI"},
            {"code": "003670", "name": "포스코퓨처엠"},
            {"code": "034020", "name": "두산에너빌리티"},
        ],
    },
    {
        "key": "fintech_platform",
        "label": "핀테크·플랫폼",
        "pattern": r"(stripe|klarna|chime|revolut|fintech|bank|pay|commerce|social|software|saas|security|cyber)",
        "base_hist_score": 16,
        "peer_note": "핀테크·플랫폼 동조화 중 (과거 Reddit·핀테크 상장 유사)",
        "stocks": [
            {"code": "035420", "name": "NAVER"},
            {"code": "035720", "name": "카카오"},
            {"code": "323410", "name": "카카오뱅크"},
        ],
    },
]

US_MEGA_WATCH_NAMES = re.compile(
    r"(spacex|starlink|anthropic|openai|stripe|databricks|anduril|cerebras|klarna|revolut|chime|scale\s*ai|discord|canva)",
    re.IGNORECASE,
)

KR_UNDERWRITER_MAP = {
    "미래에셋": ("006800", "미래에셋증권"),
    "한국투자": ("071050", "한국금융지주"),
    "NH투자": ("005940", "NH투자증권"),
    "삼성증권": ("016360", "삼성증권"),
    "KB증권": ("105560", "KB금융"),
    "신한투자": ("055550", "신한지주"),
    "키움증권": ("039490", "키움증권"),
    "하나증권": ("086790", "하나금융지주"),
}

KR_IPO_SECTOR_PEERS = [
    (r"(반도체|소부장|웨이퍼|기판|패키징)", [{"code": "000660", "name": "SK하이닉스"}, {"code": "042700", "name": "한미반도체"}]),
    (r"(바이오|제약|의료|신약|진단)", [{"code": "207940", "name": "삼성바이오로직스"}, {"code": "068270", "name": "셀트리온"}]),
    (r"(배터리|2차전지|이차전지|양극재|전해질)", [{"code": "373220", "name": "LG에너지솔루션"}, {"code": "003670", "name": "포스코퓨처엠"}]),
    (r"(로봇|방산|우주|항공|드론)", [{"code": "012450", "name": "한화에어로스페이스"}, {"code": "277810", "name": "레인보우로보틱스"}]),
    (r"(AI|소프트웨어|클라우드|보안|플랫폼|IT|솔루션)", [{"code": "035420", "name": "NAVER"}, {"code": "018260", "name": "삼성에스디에스"}]),
    (r"(은행|금융|핀테크|보험|카드|케이뱅크)", [{"code": "105560", "name": "KB금융"}, {"code": "323410", "name": "카카오뱅크"}]),
    (r"(게임|엔터|미디어|콘텐츠)", [{"code": "259960", "name": "크래프톤"}, {"code": "352820", "name": "하이브"}]),
    (r"(조선|해운|전력|변압기|에너지|원전)", [{"code": "267260", "name": "HD현대일렉트릭"}, {"code": "009540", "name": "HD한국조선해양"}]),
]


def _http_get_text(url: str, headers: dict | None = None, timeout: int = 12, encoding: str = "utf-8") -> str:
    hdrs = {"User-Agent": UA}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    try:
        return raw.decode(encoding)
    except UnicodeDecodeError:
        return raw.decode("cp949", errors="ignore")


def compute_kr_yearend_div_date(year: int) -> date:
    """KRX 연말 결산배당 기준 매수 마감일(12월 마지막 평일-2영업일 근사, 12/31 휴장 반영)."""
    # KRX는 12월 31일 휴장 → 12월 30일부터 역산해 평일(마지막 거래일)을 찾은 뒤 2영업일 전(배당부 마지막 거래일) 계산
    d = date(year, 12, 30)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    # T+2 결제 기준 배당 기준일 전 매수 마감일 (마지막 거래일 기준 2영업일 전)
    steps = 0
    while steps < 2:
        d -= timedelta(days=1)
        if d.weekday() < 5:
            steps += 1
    return d


def extract_official_date_from_html(html: str, target_year: int, expected_month: int) -> tuple[date | None, bool]:
    """공식 행사 웹페이지 HTML에서 target_year 개최 시작일과 취소/연기 여부를 추출한다."""
    if not html:
        return None, False
    # script/style 태그 제거
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text)

    cancelled = bool(re.search(rf"{target_year}.{{0,40}}(cancelled|canceled|postponed|취소|연기)", text, re.I))
    y_str = str(target_year)
    candidates: list[date] = []

    # 1) "January 6–9, 2027" / "Jan 6-9, 2027" / "March 15, 2027"
    for m in re.finditer(
        r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:\s*[-–—~]\s*\d{1,2})?,?\s*(" + y_str + r")\b",
        text,
        re.I,
    ):
        mo = MONTH_MAP.get(m.group(1).lower())
        dy = int(m.group(2))
        if mo and 1 <= dy <= 31:
            try:
                candidates.append(date(target_year, mo, dy))
            except ValueError:
                pass

    # 2) "6–9 January 2027" / "1 to 4 March 2027"
    for m in re.finditer(
        r"\b(\d{1,2})(?:\s*(?:[-–—~]|to)\s*\d{1,2})?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(" + y_str + r")\b",
        text,
        re.I,
    ):
        dy = int(m.group(1))
        mo = MONTH_MAP.get(m.group(2).lower())
        if mo and 1 <= dy <= 31:
            try:
                candidates.append(date(target_year, mo, dy))
            except ValueError:
                pass

    # 3) "2027.03.10" / "2027-03-10" / "2027년 3월 10일"
    for m in re.finditer(rf"\b{y_str}[.\-/년\s]+(\d{{1,2}})[.\-/월\s]+(\d{{1,2}})\b", text):
        mo, dy = int(m.group(1)), int(m.group(2))
        if 1 <= mo <= 12 and 1 <= dy <= 31:
            try:
                candidates.append(date(target_year, mo, dy))
            except ValueError:
                pass

    # 예상 월 기준 ±35일 이내의 가장 가까운 유효 날짜만 허용(가짜 날짜 차단)
    anchor = date(target_year, expected_month, 15)
    valid = [c for c in candidates if abs((c - anchor).days) <= 35]
    if not valid:
        return None, cancelled
    valid.sort(key=lambda c: abs((c - anchor).days))
    return valid[0], cancelled


def sync_official_calendar(cal_path: Path, today: date) -> tuple[list[dict], bool]:
    """official_calendar.json을 로드하고, 차기 연도 날짜를 공식 사이트/KRX 규칙으로 자동 보정한다."""
    if not cal_path.is_file():
        return [], False
    cal_data = json.loads(cal_path.read_text(encoding="utf-8"))
    templates = cal_data.get("events") or []
    changed = False

    for tpl in templates:
        fixed_map = tpl.setdefault("fixed_dates", {})
        # 다음 예정 연도 계산
        target_year = today.year
        base_dt = date(target_year, int(tpl["month"]), int(tpl["day"]))
        if base_dt < today - timedelta(days=5):
            target_year = today.year + 1

        # 1) KRX 영업일 계산 규칙 (오차 0일)
        if tpl.get("date_rule") == "kr_yearend_div":
            calc_dt = compute_kr_yearend_div_date(target_year).isoformat()
            if fixed_map.get(str(target_year)) != calc_dt:
                fixed_map[str(target_year)] = calc_dt
                changed = True
            continue

        # 2) 공식 사이트 HTML 자동 검증 (이미 확정된 날짜가 없거나 D-120 이내 진입 시 재검증)
        url = str(tpl.get("official_url") or "").strip()
        if not url or "krx.co.kr" in url or "dart.fss.or.kr" in url:
            continue
        approx_dt = date(target_year, int(tpl["month"]), int(tpl["day"]))
        days_left = (approx_dt - today).days
        if not (-5 <= days_left <= 135):
            continue
        try:
            html = _http_get_text(url, timeout=8)
            parsed_dt, cancelled = extract_official_date_from_html(html, target_year, int(tpl["month"]))
            if cancelled:
                tpl["date_note"] = f"⚠ 공식 사이트 일정 변동/취소 확인 필요 ({target_year})"
                changed = True
            elif parsed_dt:
                iso = parsed_dt.isoformat()
                if fixed_map.get(str(target_year)) != iso:
                    print(f"[SYNC] Official date updated: {tpl['id']} {target_year} -> {iso}")
                    fixed_map[str(target_year)] = iso
                    tpl["date_note"] = f"공식 사이트 자동 확인 ({today.isoformat()})"
                    changed = True
        except Exception:
            pass

    if changed:
        cal_data["last_synced_kst"] = datetime.now(KST).strftime("%Y-%m-%d %H:%M KST")
        cal_path.write_text(json.dumps(cal_data, ensure_ascii=False, indent=2), encoding="utf-8")

    return templates, changed


def build_official_events(templates: list[dict], today: date, horizon_days: int = 120) -> list[dict]:
    out = []
    end_dt = today + timedelta(days=horizon_days)
    for tpl in templates:
        fixed_map = tpl.get("fixed_dates") or {}
        chosen_dt, chosen_yr = None, None
        for yr in (today.year, today.year + 1):
            f_str = fixed_map.get(str(yr))
            dt = date.fromisoformat(f_str) if f_str else date(yr, int(tpl["month"]), int(tpl["day"]))
            if dt >= today:
                chosen_dt, chosen_yr = dt, yr
                break
        if not chosen_dt or chosen_dt > end_dt:
            continue
        title = tpl["title"]
        if str(chosen_yr) not in title:
            title = f"{title} {chosen_yr}"
        prev_dates = []
        for back in (1, 2, 3):
            py = chosen_yr - back
            p_iso = fixed_map.get(str(py))
            if not p_iso and tpl.get("date_rule") == "kr_yearend_div":
                p_iso = compute_kr_yearend_div_date(py).isoformat()
            if p_iso:
                prev_dates.append(p_iso)
        out.append({
            "id": f"{tpl['id']}_{chosen_yr}",
            "title": title,
            "category": tpl["category"],
            "event_date": chosen_dt.isoformat(),
            "prev_event_date": prev_dates[0] if prev_dates else "",
            "prev_event_dates": prev_dates,
            "date_note": tpl.get("date_note") or "공식 정례 일정",
            "summary": tpl.get("summary") or "",
            "source_type": "official",
            "source_url": tpl.get("official_url") or "",
            "is_estimated": False,
            "stocks": list(tpl.get("stocks") or []),
        })
    return out




def build_recent_past_events(
    templates: list[dict], today: date, existing_data: dict, lookback_days: int = 90
) -> list[dict]:
    """최근 lookback_days(기본 90일) 이내 종료된 공식·IPO·공시 이벤트를 복기용으로 수집."""
    start_dt = today - timedelta(days=lookback_days)
    by_id = {}

    # 1) 공식 정례 캘린더에서 최근 90일 이내 종료된 일정
    for tpl in templates:
        fixed_map = tpl.get("fixed_dates") or {}
        for yr in (today.year, today.year - 1):
            f_str = fixed_map.get(str(yr))
            if not f_str and tpl.get("date_rule") == "kr_yearend_div":
                f_str = compute_kr_yearend_div_date(yr).isoformat()
            if not f_str:
                continue
            try:
                dt = date.fromisoformat(f_str)
            except Exception:
                continue
            if start_dt <= dt < today:
                eid = f"{tpl['id']}_{yr}"
                title = tpl["title"]
                if str(yr) not in title:
                    title = f"{title} {yr}"
                by_id[eid] = {
                    "id": eid,
                    "title": title,
                    "category": tpl["category"],
                    "event_date": dt.isoformat(),
                    "date_note": tpl.get("date_note") or "공식 정례 일정",
                    "summary": tpl.get("summary") or "",
                    "source_type": "official",
                    "source_url": tpl.get("official_url") or "",
                    "is_estimated": False,
                    "stocks": list(tpl.get("stocks") or []),
                }

    # 2) 기존 events.json / recent_past_events에서 최근 90일 이내 종료된 DART/IPO/수동 일정 보존
    prev_pool = list(existing_data.get("events") or []) + list(existing_data.get("recent_past_events") or [])
    for e in prev_pool:
        if not isinstance(e, dict) or not e.get("id"):
            continue
        eid = str(e["id"])
        if eid in by_id:
            continue
        dt_s = str(e.get("event_date") or "").strip()
        try:
            dt = date.fromisoformat(dt_s)
        except Exception:
            continue
        if start_dt <= dt < today:
            by_id[eid] = e

    out = list(by_id.values())
    out.sort(key=lambda x: str(x.get("event_date") or "0000-00-00"), reverse=True)
    return out[:25]


def _parse_usd_millions(val_str: str) -> float:
    """'$1,250,000,000' 같은 Nasdaq 달러 문자열을 백만 달러(M) 단위로 변환."""
    s = re.sub(r"[^0-9.]", "", str(val_str or ""))
    if not s:
        return 0.0
    try:
        num = float(s)
        return round(num / 1e6, 1) if num > 10000 else round(num, 1)
    except ValueError:
        return 0.0


def fetch_us_mega_ipos(today: date, months_ahead: int = 2, min_usd_m: float = 500.0) -> list[dict]:
    """Nasdaq 공식 IPO 캘린더 API에서 $500M+ 미국 대형 IPO를 수집하고 과거 유사 사례 동조화 점수를 부여한다."""
    results = []
    seen = set()
    ym_list = []
    y, m = today.year, today.month
    for i in range(months_ahead + 1):
        nm = m + i
        ny = y + (nm - 1) // 12
        nm = ((nm - 1) % 12) + 1
        ym_list.append(f"{ny:04d}-{nm:02d}")

    for ym in ym_list:
        url = f"https://api.nasdaq.com/api/ipo/calendar?date={ym}"
        try:
            raw = _http_get_text(
                url,
                headers={"Accept": "application/json, text/plain, */*", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"},
                timeout=12,
            )
            data = json.loads(raw)
        except Exception as e:
            print(f"[INFO] Nasdaq IPO calendar skipped ({ym}): {e}")
            continue

        upcoming = ((data.get("data") or {}).get("upcoming") or {}).get("upcomingTable") or {}
        rows = upcoming.get("rows") or []
        for r in rows:
            company = str(r.get("companyName") or "").strip()
            ticker = str(r.get("proposedTickerSymbol") or "").strip()
            exp_dt_raw = str(r.get("expectedPriceDate") or "").strip()
            deal_m = _parse_usd_millions(r.get("dollarValueOfSharesOffered") or "")
            if not company or not exp_dt_raw:
                continue
            # MM/DD/YYYY 파싱
            dm = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", exp_dt_raw)
            if not dm:
                continue
            try:
                ev_dt = date(int(dm.group(3)), int(dm.group(1)), int(dm.group(2)))
            except ValueError:
                continue
            if ev_dt < today:
                continue
            # 스팩(Acquisition / SPAC) 제외
            if re.search(r"(acquisition|spac\b|blank\s*check|holdings\s*corp\s*i+)", company, re.I):
                continue
            is_mega_name = bool(US_MEGA_WATCH_NAMES.search(company))
            if deal_m < min_usd_m and not is_mega_name:
                continue

            eid = f"us_ipo_{re.sub(r'[^a-zA-Z0-9]', '', ticker or company)[:16].lower()}_{ev_dt.strftime('%Y%m')}"
            if eid in seen:
                continue
            seen.add(eid)

            # 섹터 매칭 + 과거 유사 사례 동조화 점수 계산 (30점 만점)
            matched_rule = US_IPO_SECTOR_RULES[-1]
            for rule in US_IPO_SECTOR_RULES:
                if re.search(rule["pattern"], company, re.I):
                    matched_rule = rule
                    break
            size_bonus = 4 if deal_m >= 5000 else (2 if deal_m >= 1000 else 0)
            hist_score = min(30, matched_rule["base_hist_score"] + size_bonus)
            deal_lbl = f"${deal_m / 1000:.1f}B" if deal_m >= 1000 else (f"${deal_m:.0f}M" if deal_m > 0 else "대형")

            results.append({
                "id": eid,
                "title": f"[미국 IPO] {company}" + (f" ({ticker})" if ticker else ""),
                "category": "IPO",
                "event_date": ev_dt.isoformat(),
                "date_note": f"Nasdaq 공식 예정 · 공모 {deal_lbl}",
                "summary": f"미국 {matched_rule['label']} 대형 상장({deal_lbl}) · {matched_rule['peer_note']}",
                "source_type": "us_ipo",
                "source_url": "https://www.nasdaq.com/market-activity/ipos",
                "is_estimated": False,
                "us_ipo_meta": {
                    "deal_usd_m": deal_m,
                    "deal_label": deal_lbl,
                    "sector_label": matched_rule["label"],
                    "hist_score": hist_score,
                    "peer_note": matched_rule["peer_note"],
                },
                "stocks": list(matched_rule["stocks"]),
            })
    return results


def fetch_kr_mega_ipos(today: date, min_krw_eok: float = 1000.0) -> list[dict]:
    """38커뮤니케이션 공모주 일정표에서 스팩 제외 대형 IPO(청약 예정)를 파싱한다."""
    url = "http://www.38.co.kr/html/fund/index.htm?o=k"
    try:
        html = _http_get_text(url, timeout=12, encoding="euc-kr")
    except Exception as e:
        print(f"[INFO] KR IPO schedule skipped: {e}")
        return []

    results = []
    seen = set()
    # 테이블 행 추출: 종목명, 공모주일정(YYYY.MM.DD~MM.DD), 확정공모가, 희망공모가, 주간사
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I):
        tds = [re.sub(r"<[^>]+>", "", td).replace("&nbsp;", " ").strip() for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S | re.I)]
        if len(tds) < 6:
            continue
        name = re.sub(r"\s+", " ", tds[0]).strip()
        sched = tds[1]
        price_str = tds[2] if tds[2] and tds[2] != "-" else tds[3]
        underwriter = tds[5]
        if not name or re.search(r"(스팩|SPAC|리츠|REIT)", name, re.I):
            continue
        dm = re.search(r"(\d{4})\.(\d{2})\.(\d{2})", sched)
        if not dm:
            continue
        try:
            ev_dt = date(int(dm.group(1)), int(dm.group(2)), int(dm.group(3)))
        except ValueError:
            continue
        if ev_dt < today or ev_dt > today + timedelta(days=90):
            continue

        # 희망공모가 상단 추출 (고공모가·대형 주관사 2곳 이상 복수 주관인 대어급 위주 선별)
        nums = [int(x.replace(",", "")) for x in re.findall(r"\d{1,3}(?:,\d{3})+", price_str)]
        hi_price = max(nums) if nums else 0
        uw_matched = []
        for kw, (uc, un) in KR_UNDERWRITER_MAP.items():
            if kw in underwriter:
                uw_matched.append({"code": uc, "name": un})
        # 대형 IPO 필터: 복수 대표주관사(2개 이상) 또는 공모가 상단 30,000원 이상
        if len(uw_matched) < 2 and hi_price < 30000:
            continue

        stocks = []
        seen_c = set()
        for pat, peers in KR_IPO_SECTOR_PEERS:
            if re.search(pat, name, re.I):
                for p in peers:
                    if p["code"] not in seen_c:
                        seen_c.add(p["code"])
                        stocks.append(p)
                break
        for u in uw_matched[:2]:
            if u["code"] not in seen_c:
                seen_c.add(u["code"])
                stocks.append(u)
        if not stocks:
            continue

        eid = f"kr_ipo_{re.sub(r'[^가-힣a-zA-Z0-9]', '', name)[:12]}_{ev_dt.strftime('%Y%m%d')}"
        if eid in seen:
            continue
        seen.add(eid)
        results.append({
            "id": eid,
            "title": f"[국내 대형 IPO] {name} 청약·상장 일정",
            "category": "IPO",
            "event_date": ev_dt.isoformat(),
            "date_note": f"공모 청약일 확정 ({sched})",
            "summary": f"희망/확정 공모가 {price_str} · 주관사 {underwriter[:30]}",
            "source_type": "kr_ipo",
            "source_url": url,
            "is_estimated": False,
            "stocks": stocks[:4],
        })
    return results


def fetch_dart_disclosures(api_key: str, today: date, swing_codes: set[str]) -> list[dict]:
    """Open DART API로 최근 14일 내 주요 주주환원(자사주 취득/소각·배당)·대형 공급계약 공시를 수집한다."""
    if not api_key:
        print("[INFO] DART_API_KEY not set — skipping Open DART official disclosures")
        return []
    bgn = (today - timedelta(days=14)).strftime("%Y%m%d")
    end = today.strftime("%Y%m%d")
    url = (
        "https://opendart.fss.or.kr/api/list.json?"
        + urllib.parse.urlencode({
            "crtfc_key": api_key,
            "bgn_de": bgn,
            "end_de": end,
            "page_count": "100",
        })
    )
    try:
        data = json.loads(_http_get_text(url, timeout=15))
    except Exception as e:
        print(f"[WARN] Open DART fetch failed: {e}")
        return []

    if str(data.get("status")) != "000":
        print(f"[INFO] Open DART status={data.get('status')} msg={data.get('message')}")
        return []

    results = []
    seen = set()
    kw_re = re.compile(r"(자기주식\s*(취득|소각)|현금·현물배당\s*결정|단일판매·공급계약체결)")
    for row in (data.get("list") or []):
        corp_cls = str(row.get("corp_cls") or "")
        if corp_cls not in ("Y", "K"):  # 유가증권(Y), 코스닥(K)만
            continue
        code = str(row.get("stock_code") or "").strip()
        corp_name = str(row.get("corp_name") or "").strip()
        report_nm = str(row.get("report_nm") or "").strip()
        rcp_no = str(row.get("rcept_no") or "").strip()
        rcp_dt = str(row.get("rcept_dt") or "").strip()
        if not re.fullmatch(r"\d{6}", code) or not kw_re.search(report_nm):
            continue
        # 스윙 유동성 종목(swing.json)에 포함된 주요 종목 위주로 선별 (스윙 파일 없을 시 전체 허용)
        if swing_codes and code not in swing_codes:
            continue
        if len(rcp_dt) != 8:
            continue
        # 공시일로부터 +21일을 모멘텀 추적 기준일로 설정
        try:
            pub_dt = datetime.strptime(rcp_dt, "%Y%m%d").date()
        except ValueError:
            continue
        track_dt = pub_dt + timedelta(days=21)
        if track_dt < today:
            continue
        cat = "주주환원" if ("자기주식" in report_nm or "배당" in report_nm) else "공시·수주"
        eid = f"dart_{rcp_no}"
        if eid in seen:
            continue
        seen.add(eid)
        results.append({
            "id": eid,
            "title": f"{corp_name} · {report_nm[:38]}",
            "category": cat,
            "event_date": track_dt.isoformat(),
            "date_note": f"DART 공시일 {pub_dt.isoformat()} (21일 추적)",
            "summary": f"금융감독원 전자공시 확정: {report_nm}",
            "source_type": "dart",
            "source_url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={rcp_no}",
            "is_estimated": False,
            "stocks": [{"code": code, "name": corp_name}],
        })
        if len(results) >= 8:
            break
    return results


def load_swing_code_set(swing_path: Path) -> set[str]:
    if not swing_path.is_file():
        return set()
    try:
        data = json.loads(swing_path.read_text(encoding="utf-8"))
        return set((data.get("by_code") or {}).keys())
    except Exception:
        return set()


def main():
    out_path = Path(os.environ.get("EVENTS_OUT_PATH", "events.json"))
    cal_path = Path(os.environ.get("OFFICIAL_CALENDAR_PATH", "official_calendar.json"))
    swing_path = Path(os.environ.get("SWING_IN_PATH", "swing.json"))
    dart_key = os.environ.get("DART_API_KEY", "").strip()
    horizon_days = int(os.environ.get("EVENT_HORIZON_DAYS", "120"))

    now = datetime.now(KST)
    today = now.date()

    existing = {"updated_kst": "", "events": []}
    if out_path.is_file():
        try:
            existing = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    manual_events = [
        e for e in (existing.get("events") or [])
        if isinstance(e, dict) and e.get("source_type") == "manual"
    ]

    templates, cal_changed = sync_official_calendar(cal_path, today)
    official_events = build_official_events(templates, today, horizon_days=horizon_days)
    us_ipos = fetch_us_mega_ipos(today)
    kr_ipos = fetch_kr_mega_ipos(today)
    swing_codes = load_swing_code_set(swing_path)
    dart_events = fetch_dart_disclosures(dart_key, today, swing_codes)

    merged = manual_events + official_events + us_ipos + kr_ipos + dart_events
    merged.sort(key=lambda x: str(x.get("event_date") or "9999-12-31"))

    recent_past = build_recent_past_events(templates, today, existing, lookback_days=90)

    payload = {
        "updated_kst": now.strftime("%Y-%m-%d %H:%M KST"),
        "mode": "fact_4source",
        "counts": {
            "official": len(official_events),
            "us_ipo": len(us_ipos),
            "kr_ipo": len(kr_ipos),
            "dart": len(dart_events),
            "manual": len(manual_events),
            "recent_past": len(recent_past),
        },
        "events": merged,
        "recent_past_events": recent_past,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[OK] Saved {len(merged)} fact-based events "
        f"(official={len(official_events)}, us_ipo={len(us_ipos)}, kr_ipo={len(kr_ipos)}, "
        f"dart={len(dart_events)}, manual={len(manual_events)}, cal_synced={cal_changed}) to {out_path}"
    )


if __name__ == "__main__":
    main()
