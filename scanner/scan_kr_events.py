#!/usr/bin/env python3
"""
지수 관측소 · 주 1회 Gemini 웹검색 기반 이벤트 레이더 자동 수집기
- GEMINI_API_KEY + Google Search 그라운딩으로 향후 90일 내 한국 증시 주요 예정 이벤트 추출
- 사용자가 직접 등록한 manual 항목은 보존하고, AI 수집 항목에는 is_estimated=True 표기
"""

import json
import os
import re
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

KST = timezone(timedelta(hours=9))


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


def query_gemini_events(api_key: str, today_str: str, end_str: str):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    prompt = (
        f"오늘 날짜는 {today_str}입니다. 향후 90일({today_str} ~ {end_str}) 내에 예정된 "
        "한국 주식시장 관련 주요 투자 이벤트 8~10건을 웹 검색으로 확인해 JSON 배열로만 반환하세요.\n"
        "대상 카테고리: 주주환원(배당·자사주 소각), 글로벌 전시/컨퍼런스(CES·MWC·GTC 등), "
        "대형 IPO/상장, 게임 신작 출시/쇼케이스, 엔터 대형 컴백/투어, 바이오 주요 학회.\n"
        "각 항목은 반드시 아래 키만 가진 JSON 객체여야 합니다:\n"
        '{"id":"고유영문ID","title":"이벤트명","category":"주주환원|전시·컨퍼런스|IPO|신작·컴백|바이오·학회",'
        '"event_date":"YYYY-MM-DD","date_note":"확정 또는 추정 설명","summary":"핵심 근거 1줄",'
        '"stocks":[{"code":"6자리종목코드","name":"한글종목명"}]}\n'
        "규칙: 한국거래소 6자리 종목코드가 확실한 종목만 넣고(각 이벤트당 1~3종목), "
        "정확한 날짜가 미확정이면 해당 월 중순 추정일(YYYY-MM-15)을 적고 date_note에 '추정'이라고 명시하세요. "
        "JSON 배열 외의 다른 설명 문장은 쓰지 마세요."
    )
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "tools": [{"google_search": {}}],
        "generationConfig": {"temperature": 0.2},
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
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
            c = str(st.get("code") or "").strip()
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

    try:
        raw_ai = query_gemini_events(api_key, today_str, end_str)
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
