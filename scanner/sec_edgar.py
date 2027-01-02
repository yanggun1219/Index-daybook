#!/usr/bin/env python3
"""
지수 관측소 · SEC EDGAR 공식 공시·내부자 매매 분석기 (무의존성 stdlib)
- 공식 SEC JSON API(company_tickers.json, data.sec.gov/submissions/CIK*.json) + Form 4 XML 파싱
- 핵심 시그널:
  1) 치명 공시 제외/경고: 상폐경고(8-K 3.01), 파산(1.03), 채무불이행(2.04), 회계재작성(4.02), 공시지연(NT 10-K/Q)
  2) 증자·악재 주의: 실제 신주발행/공모(424B5/S-1), 잠재 증자(S-3/F-3), 감사인교체(4.01), 계약해지(1.02), 자산손상(2.06)
  3) 내부자 자비 장내 매수/매도(Form 4): RSU·옵션·스톡그랜트 제외, 순수 장내매수(P)와 비계획(non-10b5-1) 장내매도(S)만 정밀 집계
  4) 최근 실적 발표(8-K 2.02) 팩트 확인
- SEC 정책 준수: User-Agent 헤더 명시 + 스레드 안전 초당 6회 속도 제한 (SEC 상한 10 req/s)
"""

from __future__ import annotations

import gzip
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone

SEC_USER_AGENT = os.environ.get(
    "SEC_USER_AGENT",
    "IndexDaybook research@indexdaybook.org",
)

_TICKER_MAP_LOCK = threading.Lock()
_TICKER_TO_CIK: dict[str, str] | None = None

_RATE_LOCK = threading.Lock()
_LAST_REQ_TS = 0.0
_MIN_INTERVAL = 1.0 / 6.0  # 초당 최대 6건 (SEC 10 req/s 제한 대비 안전 여유)

# SEC 8-K 공식 항목 코드 매핑
SEVERE_8K_ITEMS = {
    "1.03": "파산·회생(1.03)",
    "2.04": "채무가속·불이행(2.04)",
    "3.01": "상장폐지 경고(3.01)",
    "4.02": "회계 재작성(4.02)",
}

CAUTION_8K_ITEMS = {
    "1.02": "중요계약 해지(1.02)",
    "2.05": "구조조정 비용(2.05)",
    "2.06": "자산손상(2.06)",
    "4.01": "감사인 교체(4.01)",
}

LATE_FILING_FORMS = {"NT 10-K", "NT 10-Q", "NT 20-F", "NT 10-K/A", "NT 10-Q/A"}
ACTIVE_OFFERING_FORMS = {"424B5", "S-1", "F-1"}
SHELF_OFFERING_FORMS = {"S-3", "S-3ASR", "F-3", "F-3ASR"}


def _rate_limit_wait():
    global _LAST_REQ_TS
    with _RATE_LOCK:
        now = time.monotonic()
        wait = _MIN_INTERVAL - (now - _LAST_REQ_TS)
        if wait > 0:
            time.sleep(wait)
        _LAST_REQ_TS = time.monotonic()


def _sec_get_bytes(url: str, timeout: float = 10.0) -> bytes:
    _rate_limit_wait()
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept": "application/json, application/xml, text/xml, */*",
            "Accept-Encoding": "gzip",
        },
    )
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding", "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
                    try:
                        raw = gzip.decompress(raw)
                    except Exception:
                        pass
                return raw
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 503) and attempt == 0:
                time.sleep(1.2)
                continue
            raise
    return b""


def _sec_get_json(url: str, timeout: float = 10.0) -> dict:
    raw = _sec_get_bytes(url, timeout=timeout)
    if not raw:
        return {}
    return json.loads(raw.decode("utf-8", errors="replace"))


def load_ticker_cik_map() -> dict[str, str]:
    """SEC 공식 티커->10자리 CIK 매핑 로드 (프로세스 내 1회 캐시)."""
    global _TICKER_TO_CIK
    with _TICKER_MAP_LOCK:
        if _TICKER_TO_CIK is not None:
            return _TICKER_TO_CIK
        mapping: dict[str, str] = {}
        try:
            data = _sec_get_json("https://www.sec.gov/files/company_tickers.json", timeout=14.0)
            if isinstance(data, dict):
                for row in data.values():
                    if not isinstance(row, dict):
                        continue
                    tk = str(row.get("ticker") or "").strip().upper()
                    cik = row.get("cik_str")
                    if tk and cik is not None:
                        cik_s = str(int(cik)).zfill(10)
                        mapping[tk] = cik_s
                        # BRK-B / BRK.B 양쪽 호환
                        if "-" in tk:
                            mapping[tk.replace("-", ".")] = cik_s
                        elif "." in tk:
                            mapping[tk.replace(".", "-")] = cik_s
        except Exception as exc:
            print(f"      [INFO] SEC ticker map unavailable ({exc}) — skipping SEC audit")
        _TICKER_TO_CIK = mapping
        return _TICKER_TO_CIK


def _fmt_usd_compact(amount: float) -> str:
    v = abs(float(amount or 0))
    if v >= 1_000_000:
        return f"${v / 1_000_000:.1f}M"
    if v >= 1_000:
        return f"${v / 1_000:.0f}K"
    return f"${v:.0f}"


def _xml_text(parent, path: str) -> str:
    if parent is None:
        return ""
    el = parent.find(path)
    if el is None or el.text is None:
        return ""
    return el.text.strip()


def _parse_form4_xml(xml_bytes: bytes) -> dict:
    """Form 4 XML에서 순수 장내 매수(P) 및 비계획 장내 매도(S) 금액 추출."""
    out = {
        "owner": "",
        "is_officer_or_dir": False,
        "is_10b5_1": False,
        "buy_usd": 0.0,
        "sell_usd": 0.0,
        "discretionary_sell_usd": 0.0,
    }
    try:
        root = ET.fromstring(xml_bytes)
    except Exception:
        return out

    # Reporting owner 정보
    owner_name = _xml_text(root, ".//reportingOwner/reportingOwnerId/rptOwnerName")
    is_dir = _xml_text(root, ".//reportingOwner/reportingOwnerRelationship/isDirector").lower() in ("1", "true")
    is_off = _xml_text(root, ".//reportingOwner/reportingOwnerRelationship/isOfficer").lower() in ("1", "true")
    out["owner"] = owner_name
    out["is_officer_or_dir"] = is_dir or is_off

    # 10b5-1 사전 계획 매매 여부 (2023년 이후 Form 4 표준 필드)
    aff_10b5 = _xml_text(root, ".//aff10b5One").lower() in ("1", "true")
    if not aff_10b5:
        for fn in root.findall(".//footnotes/footnote"):
            txt = (fn.text or "").lower()
            if "10b5-1" in txt or "10b5‑1" in txt:
                aff_10b5 = True
                break
    out["is_10b5_1"] = aff_10b5

    for tx in root.findall(".//nonDerivativeTable/nonDerivativeTransaction"):
        code = _xml_text(tx, ".//transactionCoding/transactionCode").upper()
        if code not in ("P", "S"):
            continue
        shares_s = _xml_text(tx, ".//transactionAmounts/transactionShares/value")
        price_s = _xml_text(tx, ".//transactionAmounts/transactionPricePerShare/value")
        try:
            shares = float(shares_s)
            price = float(price_s)
        except (TypeError, ValueError):
            continue
        if shares <= 0 or price <= 0:
            continue
        usd = shares * price
        if code == "P":
            out["buy_usd"] += usd
        elif code == "S":
            out["sell_usd"] += usd
            if not aff_10b5:
                out["discretionary_sell_usd"] += usd

    return out


def _normalize_sec_items(raw_items) -> list[str]:
    if isinstance(raw_items, list):
        return [str(x).strip() for x in raw_items if str(x).strip()]
    if isinstance(raw_items, str):
        return [s.strip() for s in re.split(r"[,;\s]+", raw_items) if s.strip()]
    return []


def audit_us_ticker_sec(
    ticker: str,
    lookback_days: int = 21,
    form4_days: int = 30,
    max_form4: int = 4,
    today: date | None = None,
) -> dict | None:
    """
    단일 미국 종목의 최근 SEC 공식 공시(8-K, 증자/공모, 공시지연, Form 4 내부자 매매)를 점검한다.
    실패하거나 CIK 미매칭 시 None 반환 (기존 스캐너 동작에 영향 없음).
    """
    tk = str(ticker or "").strip().upper()
    if not tk:
        return None
    cik_map = load_ticker_cik_map()
    cik = cik_map.get(tk) or cik_map.get(tk.replace(".", "-"))
    if not cik:
        return None

    ref_today = today or datetime.now(timezone.utc).date()
    cut_recent = ref_today - timedelta(days=lookback_days)
    cut_f4 = ref_today - timedelta(days=form4_days)
    cut_earn = ref_today - timedelta(days=10)

    try:
        sub = _sec_get_json(f"https://data.sec.gov/submissions/CIK{cik}.json", timeout=10.0)
    except Exception:
        return None

    recent = ((sub.get("filings") or {}).get("recent")) or {}
    forms = recent.get("form") or []
    dates = recent.get("filingDate") or []
    accs = recent.get("accessionNumber") or []
    docs = recent.get("primaryDocument") or []
    items_arr = recent.get("items") or []

    n = min(len(forms), len(dates), len(accs))
    if n == 0:
        return None

    cik_int = str(int(cik))
    severe_flags: list[str] = []
    caution_flags: list[str] = []
    dilution_forms: list[str] = []
    has_earnings_8k = False
    earnings_date = ""
    primary_url = f"https://www.sec.gov/edgar/browse/?CIK={cik}"
    flag_url = ""

    form4_targets: list[tuple[str, str, str]] = []  # (filing_date, acc_nodash, raw_xml_doc)

    for i in range(n):
        f_date_s = str(dates[i] or "")
        try:
            f_dt = datetime.strptime(f_date_s, "%Y-%m-%d").date()
        except ValueError:
            continue
        if f_dt < min(cut_recent, cut_f4):
            break

        form = str(forms[i] or "").strip().upper()
        acc_raw = str(accs[i] or "").strip()
        acc_nodash = acc_raw.replace("-", "")
        doc = str(docs[i] or "").strip() if i < len(docs) else ""
        # XSLT 경로(예: xslF345X05/form4.xml)가 붙어 있으면 원본 XML 경로로 변환
        raw_doc = doc.split("/")[-1] if doc else ""
        index_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{acc_raw}-index.htm" if (acc_nodash and acc_raw) else primary_url
        doc_url = (
            index_url
            if raw_doc.lower().endswith(".xml")
            else (f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{raw_doc}" if (acc_nodash and raw_doc) else index_url)
        )

        # 1) 최근 공시 점검 (lookback_days 이내)
        if f_dt >= cut_recent:
            if form in LATE_FILING_FORMS:
                lbl = f"공시지연({form})"
                if lbl not in severe_flags:
                    severe_flags.append(lbl)
                    flag_url = flag_url or doc_url
            elif form in ACTIVE_OFFERING_FORMS:
                if form not in dilution_forms:
                    dilution_forms.append(form)
                lbl = f"유상증자·공모({form})"
                if lbl not in caution_flags:
                    caution_flags.append(lbl)
                    flag_url = flag_url or doc_url
            elif form in SHELF_OFFERING_FORMS:
                if form not in dilution_forms:
                    dilution_forms.append(form)
                lbl = f"증자등록({form})"
                if lbl not in caution_flags:
                    caution_flags.append(lbl)
                    flag_url = flag_url or doc_url
            elif form in ("8-K", "8-K/A"):
                its = _normalize_sec_items(items_arr[i] if i < len(items_arr) else [])
                for code in its:
                    if code in SEVERE_8K_ITEMS:
                        lbl = SEVERE_8K_ITEMS[code]
                        if lbl not in severe_flags:
                            severe_flags.append(lbl)
                            flag_url = flag_url or doc_url
                    elif code in CAUTION_8K_ITEMS:
                        lbl = CAUTION_8K_ITEMS[code]
                        if lbl not in caution_flags:
                            caution_flags.append(lbl)
                            flag_url = flag_url or doc_url
                    elif code == "2.02" and f_dt >= cut_earn and not has_earnings_8k:
                        has_earnings_8k = True
                        earnings_date = f_date_s
                        if not flag_url:
                            flag_url = doc_url

        # 2) Form 4 수집 대상 (form4_days 이내, 최대 max_form4건)
        if form == "4" and f_dt >= cut_f4 and len(form4_targets) < max_form4 and acc_nodash and raw_doc.lower().endswith(".xml"):
            form4_targets.append((f_date_s, acc_raw, acc_nodash, raw_doc))

    # Form 4 XML 파싱 (순수 장내 매수/매도만 집계)
    buy_usd = 0.0
    sell_usd = 0.0
    disc_sell_usd = 0.0
    buy_owners: set[str] = set()
    disc_sell_owners: set[str] = set()
    latest_buy_date = ""
    buy_url = ""
    sell_url = ""

    for f_date_s, acc_raw, acc_nodash, raw_doc in form4_targets:
        xml_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{raw_doc}"
        view_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{acc_raw}-index.htm"
        try:
            xml_bytes = _sec_get_bytes(xml_url, timeout=8.0)
        except Exception:
            continue
        parsed = _parse_form4_xml(xml_bytes)
        owner = parsed["owner"] or f_date_s
        if parsed["buy_usd"] > 0:
            buy_usd += parsed["buy_usd"]
            buy_owners.add(owner)
            if not latest_buy_date:
                latest_buy_date = f_date_s
                buy_url = view_url
        if parsed["sell_usd"] > 0:
            sell_usd += parsed["sell_usd"]
        if parsed["discretionary_sell_usd"] > 0:
            disc_sell_usd += parsed["discretionary_sell_usd"]
            disc_sell_owners.add(owner)
            if not sell_url:
                sell_url = view_url

    # 최종 상태 · 점수 보정 · 한국어 배지 산출
    status = "CLEAN"
    score_adj = 0
    exclude = False
    badge = ""
    summary_parts: list[str] = []

    has_active_offering = any(f in ACTIVE_OFFERING_FORMS for f in dilution_forms)
    has_shelf_only = bool(dilution_forms) and not has_active_offering
    strong_insider_buy = (buy_usd >= 100_000) or (len(buy_owners) >= 2 and buy_usd >= 50_000)
    heavy_disc_sell = (disc_sell_usd >= 5_000_000 and buy_usd == 0) or (len(disc_sell_owners) >= 3 and disc_sell_usd >= 2_000_000 and buy_usd == 0)

    if severe_flags:
        status = "DANGER"
        score_adj = -18
        exclude = True
        badge = f"공시위험 · {severe_flags[0]}"
        summary_parts.append(f"치명 공시 감지: {', '.join(severe_flags[:2])}")
    elif has_active_offering:
        status = "CAUTION"
        score_adj = -10
        badge = f"증자주의 · {dilution_forms[0]}"
        summary_parts.append(f"최근 {lookback_days}일 내 공모/신주발행 공시({', '.join(dilution_forms[:2])})")
    elif caution_flags:
        status = "CAUTION"
        score_adj = -6 if not has_shelf_only else -4
        badge = f"공시주의 · {caution_flags[0]}"
        summary_parts.append(f"주의 공시: {', '.join(caution_flags[:2])}")
    elif heavy_disc_sell:
        status = "CAUTION"
        score_adj = -5
        badge = f"임원매도 {_fmt_usd_compact(disc_sell_usd)}"
        summary_parts.append(f"최근 {form4_days}일 비계획 임원 장내매도 {_fmt_usd_compact(disc_sell_usd)} ({len(disc_sell_owners)}명)")
        if sell_url:
            flag_url = sell_url
    elif strong_insider_buy:
        status = "POSITIVE"
        score_adj = 5 if (buy_usd >= 500_000 or len(buy_owners) >= 2) else 3
        badge = f"내부자 매수 {_fmt_usd_compact(buy_usd)}"
        summary_parts.append(
            f"최근 {form4_days}일 내부자 장내매수 {_fmt_usd_compact(buy_usd)} ({len(buy_owners)}명"
            + (f" · {latest_buy_date}" if latest_buy_date else "")
            + ")"
        )
        if buy_url:
            flag_url = buy_url
    elif has_earnings_8k:
        status = "INFO"
        score_adj = 0
        badge = f"실적공시({earnings_date[5:]})"
        summary_parts.append(f"최근 8-K 실적 공시 ({earnings_date})")

    # 긍정/주의 공존 시 보조 정보 덧붙이기
    if status == "CAUTION" and strong_insider_buy:
        summary_parts.append(f"내부자 매수 {_fmt_usd_compact(buy_usd)} 병행")
    elif status == "POSITIVE" and has_earnings_8k:
        summary_parts.append(f"실적 8-K({earnings_date[5:]})")

    return {
        "status": status,
        "score_adj": score_adj,
        "exclude": exclude,
        "badge": badge,
        "summary": " · ".join(summary_parts),
        "insider_buy_usd": int(round(buy_usd)),
        "insider_buy_cnt": len(buy_owners),
        "insider_sell_usd": int(round(disc_sell_usd)),
        "insider_sell_cnt": len(disc_sell_owners),
        "has_earnings_8k": has_earnings_8k,
        "dilution_forms": dilution_forms,
        "risk_flags": severe_flags + caution_flags,
        "filing_url": flag_url or primary_url,
        "checked_date": ref_today.isoformat(),
    }


if __name__ == "__main__":
    import sys

    test_tickers = sys.argv[1:] or ["NVDA", "AAPL", "TSLA", "PLTR", "COIN"]
    t0 = time.time()
    for tk in test_tickers:
        res = audit_us_ticker_sec(tk)
        print(f"{tk:6s} -> {json.dumps(res, ensure_ascii=False)}")
    print(f"Elapsed: {time.time() - t0:.2f}s")
