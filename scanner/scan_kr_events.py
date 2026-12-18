#!/usr/bin/env python3
"""
지수 관측소 · 주 1회 Gemini + 실시간 뉴스 RSS 기반 이벤트 레이더 자동 수집기
- Google News KR RSS로 최신 한국 증시 이벤트 기사를 수집해 컨텍스트로 제공
- 최신 Gemini 모델(gemini-4-hydrogen 등) 자동 순회 + Google Search 그라운딩 우선 시도,
  무료 티어 등에서 검색 도구 제한 시 RSS 컨텍스트 기반 모드로 자동 폴백
- 사용자가 직접 등록한 manual 항목은 보존하고, AI 수집 항목에는 is_estimated=True 표기
"""

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from pathlib import Path

KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; IndexDaybookEventRadar/1.1)"

DEFAULT_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
]

RSS_QUERIES = [
    "한국 증시 주주환원 배당 자사주 소각 일정",
    "CES MWC GTC 국내 증시 수혜주 일정",
    "코스피 코스닥 대형 IPO 상장 예정",
    "게임 신작 출시 쇼케이스 OR 바이오 학회 발표 한국",
]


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


def _call_gemini(api_key: str, model: str, prompt: str, use_search: bool):
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent?key={api_key}"
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
    }
    if use_search:
        payload["tools"] = [{"google_search": {}}]

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": UA},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))

    cands = data.get("candidates") or []
    if not cands:
        return []
    parts = (cands[0].get("content") or {}).get("parts") or []
    txt = "\n".join(str(p.get("text") or "") for p in parts)
    parsed = extract_json_block(txt)
    if isinstance(parsed, dict) and isinstance(parsed.get("events"), list):
        return parsed["events"]
    return parsed if isinstance(parsed, list) else []


def query_gemini_events(api_key: str, today_str: str, end_str: str, headlines: list[str]):
    news_block = ""
    if headlines:
        news_block = (
            "\n\n[참고용 최신 한국 증시 뉴스 헤드라인]\n"
            + "\n".join(headlines[:24])
            + "\n"
        )

    prompt = (
        f"오늘 날짜는 {today_str}입니다. 향후 90일({today_str} ~ {end_str}) 내에 예정된 "
        "한국 주식시장 관련 주요 투자 이벤트 8~10건을 확인해 JSON 배열로만 반환하세요.\n"
        "대상 카테고리: 주주환원(배당·자사주 소각), 글로벌 전시/컨퍼런스(CES·MWC·GTC 등), "
        "대형 IPO/상장, 게임 신작 출시/쇼케이스, 엔터 대형 컴백/투어, 바이오 주요 학회.\n"
        "각 항목은 반드시 아래 키만 가진 JSON 객체여야 합니다:\n"
        '{"id":"고유영문ID","title":"이벤트명","category":"주주환원|전시·컨퍼런스|IPO|신작·컴백|바이오·학회",'
        '"event_date":"YYYY-MM-DD","date_note":"확정 또는 추정 설명","summary":"핵심 근거 1줄",'
        '"stocks":[{"code":"6자리종목코드","name":"한글종목명"}]}\n'
        "규칙: 한국거래소 6자리 숫자 종목코드가 확실한 상장 종목만 넣고(각 이벤트당 1~3종목), "
        "정확한 날짜가 미확정이면 해당 월 중순 추정일(YYYY-MM-15)을 적고 date_note에 '추정'이라고 명시하세요. "
        "JSON 배열 외의 다른 설명 문장은 쓰지 마세요."
        + news_block
    )

    custom_model = os.environ.get("GEMINI_MODEL", "").strip()
    models = ([custom_model] if custom_model else []) + [
        m for m in DEFAULT_MODELS if m != custom_model
    ]

    last_err = None
    for model in models:
        for use_search in (True, False):
            mode_label = "search" if use_search else "rss-only"
            try:
                raw = _call_gemini(api_key, model, prompt, use_search=use_search)
                if raw:
                    print(f"[INFO] Gemini succeeded with model={model} mode={mode_label} raw_count={len(raw)}")
                    return raw
                print(f"[INFO] Empty/unparseable response from model={model} mode={mode_label}")
            except urllib.error.HTTPError as e:
                err_body = ""
                try:
                    err_body = e.read().decode("utf-8", errors="replace").strip().replace("\n", " ")[:240]
                except Exception:
                    pass
                last_err = f"HTTP {e.code} ({model}/{mode_label}): {err_body or e.reason}"
                print(f"[WARN] {last_err}")
                if e.code == 404:
                    # 모델 자체가 없는 경우 search=False 재시도 없이 다음 모델로 이동
                    break
            except Exception as e:
                last_err = f"{model}/{mode_label}: {e}"
                print(f"[WARN] Gemini call error {last_err}")

    if last_err:
        raise RuntimeError(last_err)
    return []


def sanitize_events(raw_list, today_str: str):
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
        for st in (ev.get("stocks") or []):
            if not isinstance(st, dict):
                continue
            c = re.sub(r"^[Aa]", "", str(st.get("code") or "").strip())
            n = str(st.get("name") or c).strip()
            if re.fullmatch(r"\d{6}", c):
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

    manual_events = [
        e for e in (existing.get("events") or [])
        if isinstance(e, dict) and e.get("source_type") == "manual"
    ]

    if not api_key:
        print("[INFO] GEMINI_API_KEY not set — preserving existing events.json")
        return

    headlines = fetch_kr_event_rss()
    print(f"[INFO] Collected {len(headlines)} KR RSS headlines for grounding")

    try:
        raw_ai = query_gemini_events(api_key, today_str, end_str, headlines)
        ai_events = sanitize_events(raw_ai, today_str)
    except Exception as e:
        print(f"[WARN] Gemini event fetch failed: {e} — keeping existing events.json")
        return

    if not ai_events:
        print("[WARN] Gemini returned 0 valid events — keeping existing events.json")
        return

    merged = manual_events + ai_events
    merged.sort(key=lambda x: x.get("event_date") or "9999-12-31")
    payload = {
        "updated_kst": now.strftime("%Y-%m-%d %H:%M KST"),
        "events": merged,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] Saved {len(ai_events)} AI events + {len(manual_events)} manual events to {out_path}")


if __name__ == "__main__":
    main()
