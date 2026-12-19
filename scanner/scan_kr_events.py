#!/usr/bin/env python3
"""
지수 관측소 · 주 1회 Gemini + 실시간 뉴스 RSS 기반 이벤트 레이더 자동 수집기
- Google News KR RSS로 최신 한국 증시 이벤트 기사를 수집해 컨텍스트로 제공
- swing.json 스캔 종목 목록을 참고해 대표 대형주·중형주가 일관되게 매칭되도록 유도
- 무료 티어 호환: gemini-3.6-flash 우선 호출 + JSON 모드 + thinkingLevel=LOW로 고속 응답
- Naver 증권 API로 AI가 출력한 6자리 종목코드와 종목명 일치 여부를 자동 검증·교정
- 누적 병합(Sticky Merge): 아직 끝나지 않은(D-0 이전) 기존 AI 이벤트와 관련주를 보존하고
  새로 수집된 동일 이벤트의 종목은 합집합으로 보강(지난 이벤트만 자동 정리)
"""

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from pathlib import Path

KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; IndexDaybookEventRadar/1.4)"

DEFAULT_MODELS = [
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
]

RSS_QUERIES = [
    "한국 증시 주주환원 배당 자사주 소각 일정",
    "CES MWC GTC 국내 증시 수혜주 일정",
    "코스피 코스닥 대형 IPO 상장 예정",
    "게임 신작 출시 쇼케이스 OR 엔터 컴백 투어 한국",
    "바이오 학회 발표 임상 일정 한국 제약",
]

_NAVER_CODE_CACHE: dict[str, str | None] = {}
_NAVER_SEARCH_CACHE: dict[str, tuple[str, str] | None] = {}


def _norm_name(s: str) -> str:
    return re.sub(r"[\s\(\)\[\]\.\-&·㈜]+", "", str(s or "")).lower()


def _title_tokens(s: str) -> set[str]:
    """이벤트 동일성 판별용 핵심 토큰 추출(연도/일반어 제외)."""
    stop = {"개최", "발표", "진행", "예정", "시즌", "글로벌", "한국", "국내", "증시", "주식", "컨퍼런스", "전시", "전시회"}
    raw = re.findall(r"[가-힣a-zA-Z0-9]+", str(s or "").lower())
    out = set()
    for t in raw:
        if len(t) < 2 or t.isdigit() or t in stop:
            continue
        if re.fullmatch(r"제\d+회", t):
            continue
        out.add(t)
    return out


def _days_between(d1: str, d2: str) -> int:
    try:
        dt1 = datetime.strptime(d1, "%Y-%m-%d")
        dt2 = datetime.strptime(d2, "%Y-%m-%d")
        return abs((dt1 - dt2).days)
    except Exception:
        return 999


def is_same_event(ev_a: dict, ev_b: dict) -> bool:
    """기존 이벤트와 새로 수집된 이벤트가 같은 일정인지 판별한다."""
    if not isinstance(ev_a, dict) or not isinstance(ev_b, dict):
        return False
    id_a = str(ev_a.get("id") or "").strip().lower()
    id_b = str(ev_b.get("id") or "").strip().lower()
    if id_a and id_b and id_a == id_b:
        return True
    da = str(ev_a.get("event_date") or "")
    db = str(ev_b.get("event_date") or "")
    if _days_between(da, db) > 7:
        return False
    na = _norm_name(ev_a.get("title") or "")
    nb = _norm_name(ev_b.get("title") or "")
    if na and nb and (na in nb or nb in na):
        return True
    ta = _title_tokens(ev_a.get("title") or "")
    tb = _title_tokens(ev_b.get("title") or "")
    if ta and tb and len(ta & tb) >= 1:
        # 날짜가 7일 이내이고 핵심 키워드가 겹치면 동일 이벤트로 간주
        if len(ta & tb) >= 2 or ev_a.get("category") == ev_b.get("category"):
            return True
    return False


def merge_ai_events(existing_ai: list[dict], new_ai: list[dict], today_str: str, max_total: int = 20) -> list[dict]:
    """아직 끝나지 않은 기존 AI 이벤트를 보존하고, 동일 이벤트는 관련주를 합집합으로 병합한다."""
    active: list[dict] = []
    for ev in (existing_ai or []):
        if not isinstance(ev, dict):
            continue
        dt = str(ev.get("event_date") or "").strip()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", dt) or dt < today_str:
            continue
        active.append({
            **ev,
            "stocks": list(ev.get("stocks") or []),
        })

    for nev in (new_ai or []):
        matched = None
        for cur in active:
            if is_same_event(cur, nev):
                matched = cur
                break
        if matched is not None:
            # 기존 종목을 앞쪽에 보존하고 새 종목을 합집합으로 보강(최대 5종목)
            merged_stocks = []
            seen_codes = set()
            for st in list(matched.get("stocks") or []) + list(nev.get("stocks") or []):
                c = str(st.get("code") or "").strip()
                if not re.fullmatch(r"\d{6}", c) or c in seen_codes:
                    continue
                seen_codes.add(c)
                merged_stocks.append({"code": c, "name": str(st.get("name") or c).strip()})
                if len(merged_stocks) >= 5:
                    break
            matched["stocks"] = merged_stocks
            if nev.get("summary") and len(str(nev["summary"])) > len(str(matched.get("summary") or "")):
                matched["summary"] = nev["summary"]
        else:
            active.append(nev)

    active.sort(key=lambda x: str(x.get("event_date") or "9999-12-31"))
    return active[:max_total]


def load_swing_universe(swing_path: Path, limit: int = 60) -> list[str]:
    """swing.json에 집계된 스윙 스캔 종목 목록을 읽어 프롬프트 참고용 문자열 리스트로 반환한다."""
    if not swing_path.is_file():
        return []
    try:
        data = json.loads(swing_path.read_text(encoding="utf-8"))
        items = data.get("items") or []
        out = []
        seen = set()
        for it in items:
            c = str(it.get("code") or "").strip()
            n = str(it.get("name") or "").strip()
            if re.fullmatch(r"\d{6}", c) and n and c not in seen:
                seen.add(c)
                out.append(f"{n}({c})")
                if len(out) >= limit:
                    break
        return out
    except Exception:
        return []


def fetch_naver_stock_name(code: str) -> str | None:
    """네이버 증권에서 6자리 KRX 코드의 실제 한글 종목명을 조회한다."""
    if code in _NAVER_CODE_CACHE:
        return _NAVER_CODE_CACHE[code]
    url = f"https://m.stock.naver.com/api/stock/{code}/basic"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        nm = str(data.get("stockName") or "").strip() or None
        _NAVER_CODE_CACHE[code] = nm
        return nm
    except urllib.error.HTTPError as e:
        if e.code == 404:
            _NAVER_CODE_CACHE[code] = None
            return None
        return "__NET_ERR__"
    except Exception:
        return "__NET_ERR__"


def search_naver_stock_by_name(name: str) -> tuple[str, str] | None:
    """종목명으로 네이버 자동완성 API에서 정확한 6자리 KRX 코드를 찾는다."""
    key = _norm_name(name)
    if not key:
        return None
    if key in _NAVER_SEARCH_CACHE:
        return _NAVER_SEARCH_CACHE[key]
    url = (
        "https://ac.stock.naver.com/ac?"
        + urllib.parse.urlencode({"q": name, "target": "stock"})
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        for item in (data.get("items") or []):
            if str(item.get("nationCode") or "").upper() != "KOR":
                continue
            c = str(item.get("code") or "").strip()
            nm = str(item.get("name") or "").strip()
            if not re.fullmatch(r"\d{6}", c) or not nm:
                continue
            n_norm = _norm_name(nm)
            if n_norm == key or key in n_norm or n_norm in key:
                _NAVER_SEARCH_CACHE[key] = (c, nm)
                return (c, nm)
        _NAVER_SEARCH_CACHE[key] = None
        return None
    except Exception:
        return None


def verify_kr_stock(code: str, name: str) -> tuple[str, str] | None:
    """AI가 반환한 (code, name)이 실제 KRX 종목과 일치하는지 검증하고, 불일치 시 자동 교정 또는 제외한다."""
    actual = fetch_naver_stock_name(code)
    if actual == "__NET_ERR__":
        return (code, name)

    n_req = _norm_name(name)
    if actual:
        n_act = _norm_name(actual)
        if not n_req or n_req == n_act or n_req in n_act or n_act in n_req:
            return (code, actual)

    resolved = search_naver_stock_by_name(name)
    if resolved:
        print(f"[FIX] Stock code corrected: {name} ({code} -> {resolved[0]} {resolved[1]})")
        return resolved

    print(f"[DROP] Stock code/name mismatch removed: code={code} ai_name={name} actual={actual}")
    return None


def fetch_kr_event_rss(max_per_query: int = 6) -> list[str]:
    """Google News KR RSS에서 최신 한국 증시 이벤트 헤드라인을 수집한다."""
    headlines = []
    seen = set()
    for q in RSS_QUERIES:
        url = (
            "https://news.google.com/rss/search?"
            + urllib.parse.urlencode({"q": q, "hl": "ko", "gl": "KR", "ceid": "KR:ko"})
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=12) as resp:
                xml_bytes = resp.read()
            root = ET.fromstring(xml_bytes)
            cnt = 0
            for item in root.findall(".//item"):
                title = (item.findtext("title") or "").strip()
                pub = (item.findtext("pubDate") or "").strip()
                if not title or title in seen:
                    continue
                seen.add(title)
                headlines.append(f"- {title} ({pub[:16]})" if pub else f"- {title}")
                cnt += 1
                if cnt >= max_per_query:
                    break
        except Exception as e:
            print(f"[INFO] RSS fetch skipped ({q[:16]}): {e}")
    return headlines


def extract_json_block(text: str):
    if not text:
        return None
    m = re.search(r"```(?:json)?\s*(\{.*?\}|\[.*?\])\s*```", text, re.S)
    raw = m.group(1) if m else text.strip()
    try:
        return json.loads(raw)
    except Exception:
        s = raw.find("[")
        e = raw.rfind("]")
        if s != -1 and e > s:
            try:
                return json.loads(raw[s : e + 1])
            except Exception:
                return None
    return None


def _call_gemini(
    api_key: str,
    model: str,
    prompt: str,
    use_search: bool = False,
    use_thinking_low: bool = True,
):
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent?key={api_key}"
    )
    gen_cfg = {}
    if use_thinking_low:
        gen_cfg["thinkingConfig"] = {"thinkingLevel": "LOW"}
    if not use_search:
        gen_cfg["responseMimeType"] = "application/json"

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
    }
    if gen_cfg:
        payload["generationConfig"] = gen_cfg
    if use_search:
        payload["tools"] = [{"google_search": {}}]

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": UA},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))

    cands = data.get("candidates") or []
    if not cands:
        return []
    parts = (cands[0].get("content") or {}).get("parts") or []
    txt = "\n".join(
        str(p.get("text") or "")
        for p in parts
        if not p.get("thought")
    )
    parsed = extract_json_block(txt)
    if isinstance(parsed, dict) and isinstance(parsed.get("events"), list):
        return parsed["events"]
    return parsed if isinstance(parsed, list) else []


def query_gemini_events(
    api_key: str,
    today_str: str,
    end_str: str,
    headlines: list[str],
    swing_universe: list[str],
):
    news_block = ""
    if headlines:
        news_block = (
            "\n\n[최신 한국 증시 뉴스 헤드라인]\n"
            + "\n".join(headlines[:28])
            + "\n"
        )
    swing_block = ""
    if swing_universe:
        swing_block = (
            "\n[스윙 점수판 집계 종목 참고 목록 (관련 이벤트라면 아래 종목을 우선 포함)]\n"
            + ", ".join(swing_universe[:60])
            + "\n"
        )

    prompt = (
        f"오늘 날짜는 {today_str}입니다. 아래 최신 뉴스와 공개된 정기 일정을 바탕으로 "
        f"향후 90일({today_str} ~ {end_str}) 내에 예정된 한국 주식시장 관련 주요 투자 이벤트 8~10건을 "
        "JSON 배열로만 반환하세요.\n"
        "대상 카테고리: 주주환원(배당·자사주 소각), 글로벌 전시/컨퍼런스(CES·MWC·GTC 등), "
        "대형 IPO/상장, 게임 신작 출시/쇼케이스, 엔터 대형 컴백/투어, 바이오 주요 학회.\n"
        "각 항목은 반드시 아래 키만 가진 JSON 객체여야 합니다:\n"
        '{"id":"고유영문ID","title":"이벤트명","category":"주주환원|전시·컨퍼런스|IPO|신작·컴백|바이오·학회",'
        '"event_date":"YYYY-MM-DD","date_note":"확정 또는 추정 설명","summary":"핵심 근거 1줄",'
        '"stocks":[{"code":"6자리종목코드","name":"한글종목명"}]}\n'
        "규칙:\n"
        "1) 한국거래소 6자리 숫자 종목코드와 한글 종목명이 100% 확실한 상장 종목만 넣으세요(각 이벤트당 2~3종목 권장).\n"
        "2) 전시·컨퍼런스·바이오 학회 등 업종 공통 이벤트에는 아래 [스윙 점수판 집계 종목 참고 목록]의 대표 대형주를 우선 연결하세요.\n"
        "3) 특정 기업 단독 공시·자사주·실적 이벤트에는 반드시 그 기업 본인의 정확한 종목코드만 넣고, 코드를 확신할 수 없는 중소형주 이벤트는 제외하세요.\n"
        "4) 정확한 날짜가 미확정이면 해당 월 중순 추정일(YYYY-MM-15)을 적고 date_note에 '추정'이라고 명시하세요.\n"
        "5) JSON 배열 외의 다른 설명 문장은 쓰지 마세요."
        + swing_block
        + news_block
    )

    custom_model = os.environ.get("GEMINI_MODEL", "").strip()
    use_search_env = os.environ.get("USE_GEMINI_SEARCH", "").strip() == "1"
    models = ([custom_model] if custom_model else []) + [
        m for m in DEFAULT_MODELS if m != custom_model
    ]

    last_err = None
    for model in models:
        attempts = [
            (True, True),
            (False, True),
        ] if use_search_env else [
            (False, True),
        ]
        for use_search, use_low in attempts:
            mode_label = "search" if use_search else ("rss-low" if use_low else "rss-default")
            for retry in range(2):
                try:
                    raw = _call_gemini(
                        api_key,
                        model,
                        prompt,
                        use_search=use_search,
                        use_thinking_low=use_low,
                    )
                    if raw:
                        print(f"[INFO] Gemini succeeded with model={model} mode={mode_label} raw_count={len(raw)}")
                        return raw
                    print(f"[INFO] Empty/unparseable response from model={model} mode={mode_label}")
                    break
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="replace").strip().replace("\n", " ")[:240]
                    except Exception:
                        pass
                    last_err = f"HTTP {e.code} ({model}/{mode_label}): {err_body or e.reason}"
                    print(f"[WARN] {last_err}")
                    if e.code == 400 and use_low and retry == 0:
                        use_low = False
                        mode_label = "rss-default"
                        continue
                    if e.code == 503 and retry == 0:
                        time.sleep(5)
                        continue
                    break
                except Exception as e:
                    last_err = f"{model}/{mode_label}: {e}"
                    print(f"[WARN] Gemini call error {last_err}")
                    break

    if last_err:
        raise RuntimeError(last_err)
    return []


def sanitize_events(raw_list, today_str: str, verify_stocks: bool = True):
    cleaned = []
    seen = set()
    for idx, ev in enumerate(raw_list or []):
        if not isinstance(ev, dict):
            continue
        title = str(ev.get("title") or "").strip()
        dt = str(ev.get("event_date") or "").strip()
        if not title or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", dt):
            continue
        if dt < today_str:
            continue
        stocks = []
        seen_codes = set()
        for st in (ev.get("stocks") or []):
            if not isinstance(st, dict):
                continue
            c = re.sub(r"^[Aa]", "", str(st.get("code") or "").strip())
            n = str(st.get("name") or c).strip()
            if not re.fullmatch(r"\d{6}", c):
                continue
            if verify_stocks:
                verified = verify_kr_stock(c, n)
                if not verified:
                    continue
                c, n = verified
            if c in seen_codes:
                continue
            seen_codes.add(c)
            stocks.append({"code": c, "name": n})
        if not stocks:
            continue
        eid = re.sub(r"[^a-zA-Z0-9_-]", "", str(ev.get("id") or f"ai_{idx}")) or f"ai_{idx}"
        if eid in seen:
            eid = f"{eid}_{idx}"
        seen.add(eid)
        cleaned.append({
            "id": eid,
            "title": title[:60],
            "category": str(ev.get("category") or "기타")[:20],
            "event_date": dt,
            "date_note": str(ev.get("date_note") or "AI 추정")[:30],
            "summary": str(ev.get("summary") or "")[:140],
            "source_type": "ai",
            "is_estimated": True,
            "stocks": stocks[:4],
        })
    cleaned.sort(key=lambda x: x["event_date"])
    return cleaned


def main():
    out_path = Path(os.environ.get("EVENTS_OUT_PATH", "events.json"))
    swing_path = Path(os.environ.get("SWING_IN_PATH", "swing.json"))
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    now = datetime.now(KST)
    today_str = now.strftime("%Y-%m-%d")
    end_str = (now + timedelta(days=90)).strftime("%Y-%m-%d")

    existing = {"updated_kst": "", "events": []}
    if out_path.is_file():
        try:
            existing = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    existing_events = existing.get("events") or []
    manual_events = [
        e for e in existing_events
        if isinstance(e, dict) and e.get("source_type") == "manual"
    ]
    existing_ai_events = [
        e for e in existing_events
        if isinstance(e, dict) and e.get("source_type") != "manual"
    ]

    if not api_key:
        print("[INFO] GEMINI_API_KEY not set — preserving existing events.json")
        return

    headlines = fetch_kr_event_rss()
    swing_universe = load_swing_universe(swing_path)
    print(f"[INFO] Collected {len(headlines)} KR RSS headlines, {len(swing_universe)} swing reference stocks")

    try:
        raw_ai = query_gemini_events(api_key, today_str, end_str, headlines, swing_universe)
        new_ai_events = sanitize_events(raw_ai, today_str, verify_stocks=True)
    except Exception as e:
        print(f"[WARN] Gemini event fetch failed: {e} — keeping existing events.json")
        return

    if not new_ai_events:
        print("[WARN] Gemini returned 0 valid events — keeping existing events.json")
        return

    merged_ai = merge_ai_events(existing_ai_events, new_ai_events, today_str)
    merged = manual_events + merged_ai
    merged.sort(key=lambda x: x.get("event_date") or "9999-12-31")
    payload = {
        "updated_kst": now.strftime("%Y-%m-%d %H:%M KST"),
        "events": merged,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[OK] Saved {len(merged_ai)} AI events (kept+merged from {len(existing_ai_events)} prev + {len(new_ai_events)} new) "
        f"+ {len(manual_events)} manual events to {out_path}"
    )


if __name__ == "__main__":
    main()
