#!/usr/bin/env python3
"""
지수 관측소 · 스윙/중장기(4~12주) 점수판 배치 스캐너 (매일 장 마감 후 18:30 KST 1회)
- 코스피·코스닥 유동성 상위 ~120종목 + events.json 관련주 스캔
- 기존 네이버 siseJson 일봉(~260거래일), KODEX 200(069500) 벤치마크,
  오라클 /kis/investor(폴백: 네이버 /trend 20일), 네이버 연간 컨센서스 재활용
- 결과: swing.json (상위 40 + by_code 맵) 및 swing_consensus_hist.json 갱신
"""

import json
import os
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))
import swing_scoring as ss  # noqa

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


def fetch_json(url: str, timeout: float = 7.0):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("cp949", errors="ignore")
        return json.loads(text)


def fetch_text(url: str, timeout: float = 7.0) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def parse_num(val, default=0.0):
    if val is None:
        return default
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).replace(",", "").replace("%", "").replace("+", "").strip()
    if not s or s in ("-", "N/A", "nan"):
        return default
    try:
        return float(s)
    except ValueError:
        return default


def fetch_daily_rows(code: str, days_back: int = 430):
    now = datetime.now(KST)
    start_dt = (now - timedelta(days=days_back)).strftime("%Y%m%d")
    end_dt = now.strftime("%Y%m%d")
    url = f"https://api.finance.naver.com/siseJson.naver?symbol={code}&requestType=1&startTime={start_dt}&endTime={end_dt}&timeframe=day"
    raw = fetch_text(url, timeout=8.0)
    cleaned = raw.replace("'", '"').strip()
    parsed = json.loads(cleaned)
    rows = []
    for r in parsed[1:]:
        if not isinstance(r, list) or len(r) < 6:
            continue
        dt, o, h, l, c, v = str(r[0]).strip(), parse_num(r[1]), parse_num(r[2]), parse_num(r[3]), parse_num(r[4]), parse_num(r[5])
        if c > 0 and v >= 0:
            rows.append((dt, o, h, l, c, v))
    return rows


def fetch_kr_liquid_universe():
    """코스피·코스닥 일반 종목 시총·거래대금 상위 수집"""
    items = []
    for market, max_pages in (("KOSPI", 5), ("KOSDAQ", 3)):
        for page in range(1, max_pages + 1):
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
                if SKIP_NAME_RE.search(name) or ETF_NAME_RE.search(name):
                    continue
                close_p = parse_num(st.get("closePrice"))
                vol = parse_num(st.get("accumulatedTradingVolume"))
                tr_mil = parse_num(st.get("accumulatedTradingValue"))
                tr_eok = tr_mil / 100.0 if tr_mil > 0 else (close_p * vol) / 1e8
                if close_p < 3000:
                    continue
                items.append({
                    "code": code,
                    "name": name,
                    "market": market,
                    "price": close_p,
                    "tr_eok": tr_eok,
                })
            if len(stocks) < 100:
                break
    return items


def fetch_flow_20d(code: str):
    """20거래일 외인·기관 수급 (오라클 KIS 우선 -> 네이버 모바일 /trend 폴백)"""
    oracle_url = os.environ.get("ORACLE_RELAY_URL", "").strip().rstrip("/")
    oracle_sec = os.environ.get("ORACLE_RELAY_SECRET", "").strip()
    if oracle_url:
        try:
            oreq = urllib.request.Request(
                f"{oracle_url}/kis/investor?code={code}",
                headers={"X-Relay-Secret": oracle_sec, "User-Agent": "IndexDaybookSwing/1.0"},
            )
            with urllib.request.urlopen(oreq, timeout=5.0) as oresp:
                odata = json.loads(oresp.read().decode("utf-8", errors="replace"))
            orows = odata.get("rows") if isinstance(odata, dict) and odata.get("ok") else None
            if isinstance(orows, list) and len(orows) >= 10:
                return [
                    {
                        "date": str(r.get("date") or ""),
                        "frgnQty": parse_num(r.get("frgnQty")),
                        "orgnQty": parse_num(r.get("orgnQty")),
                    }
                    for r in orows[:20]
                ]
        except Exception:
            pass

    # 네이버 모바일 20거래일 수급 API 폴백
    try:
        arr = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/trend?pageSize=20&page=1", timeout=6.0)
        if isinstance(arr, list) and arr:
            out = []
            for d in arr[:20]:
                out.append({
                    "date": str(d.get("bizdate") or ""),
                    "frgnQty": parse_num(d.get("foreignerPureBuyQuant")),
                    "orgnQty": parse_num(d.get("organPureBuyQuant")),
                })
            return out
    except Exception:
        pass
    return []


def fetch_sector_and_consensus(code: str):
    """업종 + 네이버 연간 실적 컨센서스(영업이익·EPS 성장률, 선행 PER) 조회"""
    sector = "기타"
    try:
        integ = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/integration", timeout=6.0)
        for inf in (integ.get("totalInfos") or []):
            if inf.get("code") == "industryGroupKor" and inf.get("value"):
                sector = str(inf["value"]).strip()
                break
    except Exception:
        pass

    consensus = None
    try:
        fin = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/finance/annual", timeout=6.0)
        fi = fin.get("financeInfo") or {}
        cols = fi.get("trTitleList") or []
        rows = fi.get("rowList") or []
        if cols and rows:
            # 컨센서스(E) 열 또는 최근 2개 연간 열 추출
            keys = [c.get("key") for c in cols if c.get("key")]
            est_keys = [c.get("key") for c in cols if c.get("key") and str(c.get("isConsensus") or "").upper() in ("Y", "TRUE")]
            if len(est_keys) >= 2:
                k_cur, k_nxt = est_keys[0], est_keys[1]
            elif len(keys) >= 2:
                k_cur, k_nxt = keys[-2], keys[-1]
            else:
                k_cur = k_nxt = None

            if k_cur and k_nxt:
                def _row_vals(title_kw):
                    for r in rows:
                        if title_kw in str(r.get("title") or ""):
                            cmap = r.get("columns") or {}
                            v1 = parse_num((cmap.get(k_cur) or {}).get("value"), None)
                            v2 = parse_num((cmap.get(k_nxt) or {}).get("value"), None)
                            return v1, v2
                    return None, None

                op1, op2 = _row_vals("영업이익")
                eps1, eps2 = _row_vals("EPS")
                _, per2 = _row_vals("PER")

                op_yoy = ((op2 / op1) - 1.0) * 100.0 if (op1 and op2 and op1 > 0) else None
                eps_yoy = ((eps2 / eps1) - 1.0) * 100.0 if (eps1 and eps2 and eps1 > 0) else None
                if op_yoy is not None or eps_yoy is not None:
                    consensus = {
                        "op_yoy_pct": round(op_yoy, 1) if op_yoy is not None else None,
                        "eps_yoy_pct": round(eps_yoy, 1) if eps_yoy is not None else None,
                        "fwd_per": round(per2, 1) if (per2 is not None and per2 > 0) else None,
                        "op_next": round(op2, 1) if op2 is not None else None,
                        "eps_next": round(eps2, 1) if eps2 is not None else None,
                    }
    except Exception:
        pass
    return sector, consensus


def load_event_codes(events_path: Path):
    codes = {}
    if not events_path.is_file():
        return codes
    try:
        ed = json.loads(events_path.read_text(encoding="utf-8"))
        for ev in (list(ed.get("events") or []) + list(ed.get("recent_past_events") or [])):
            for st in (ev.get("stocks") or []):
                c = str(st.get("code") or "").strip()
                n = str(st.get("name") or c).strip()
                if re.fullmatch(r"\d{6}", c):
                    codes[c] = n
    except Exception:
        pass
    return codes



RECURRING_CATS = {"전시·컨퍼런스", "바이오·학회", "주주환원"}
RECURRING_TITLE_RE = re.compile(
    r"(CES|MWC|GTC|JP모건|ASCO|AACR|ESMO|결산|배당|주주환원|정기|컨퍼런스|박람회|전시)",
    re.IGNORECASE,
)


def _find_close_on_or_before(rows, target_yyyymmdd: str):
    """rows: [(dt, o, h, l, c, v), ...] 오름차순에서 target_yyyymmdd 이하 가장 가까운 종가 반환"""
    found = None
    for r in rows:
        dt = str(r[0])
        if dt <= target_yyyymmdd:
            found = r[4]
        else:
            break
    return found


def compute_event_history_map(events_path: Path, rows_by_code: dict) -> dict:
    """events.json 각 이벤트의 최근 3개년 실제 개막일 기준(D-30 -> D-3) 가중 수익률 계산 (50%:30%:20%)"""
    if not events_path.is_file():
        return {}
    try:
        data = json.loads(events_path.read_text(encoding="utf-8"))
        events = data.get("events") or []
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
            post_ymd = (p_dt + timedelta(days=5)).strftime("%Y%m%d")
            rets = []
            post_rets = []
            for st in (ev.get("stocks") or []):
                code = str(st.get("code") or "").strip()
                rows = rows_by_code.get(code)
                if not rows:
                    continue
                c0 = _find_close_on_or_before(rows, start_ymd)
                c1 = _find_close_on_or_before(rows, end_ymd)
                c2 = _find_close_on_or_before(rows, post_ymd)
                if c0 and c1 and c0 > 0:
                    rets.append(round(((c1 / c0) - 1.0) * 100.0, 2))
                if c1 and c2 and c1 > 0:
                    post_rets.append(round(((c2 / c1) - 1.0) * 100.0, 2))
            if rets:
                yearly.append({
                    "year": p_dt.year,
                    "date": p_str,
                    "avg_ret_pct": round(sum(rets) / len(rets), 2),
                    "post_ret_pct": round(sum(post_rets) / len(post_rets), 2) if post_rets else None,
                    "win_cnt": sum(1 for x in rets if x > 0),
                    "total_cnt": len(rets),
                    "window": f"{start_ymd[:4]}-{start_ymd[4:6]}-{start_ymd[6:]}~{end_ymd[4:6]}-{end_ymd[6:]}",
                })

        if yearly:
            ws = [weights_tpl[i] if i < len(weights_tpl) else 0.15 for i in range(len(yearly))]
            w_sum = sum(ws)
            w_avg = round(sum(y["avg_ret_pct"] * w for y, w in zip(yearly, ws)) / w_sum, 2)
            post_pairs = [(y["post_ret_pct"], w) for y, w in zip(yearly, ws) if y.get("post_ret_pct") is not None]
            post_w_avg = round(sum(r * w for r, w in post_pairs) / sum(w for _, w in post_pairs), 2) if post_pairs else None
            out[eid] = {
                "is_recurring": is_recurring,
                "avg_ret_pct": w_avg,
                "post_avg_ret_pct": post_w_avg,
                "post_years_win": sum(1 for y in yearly if (y.get("post_ret_pct") or 0) > 0) if post_pairs else 0,
                "win_cnt": yearly[0]["win_cnt"],
                "total_cnt": yearly[0]["total_cnt"],
                "years_cnt": len(yearly),
                "years_win": sum(1 for y in yearly if y["avg_ret_pct"] > 0),
                "yearly": yearly,
                "window": yearly[0]["window"],
                "prev_event_date": yearly[0]["date"],
                "prev_date_exact": prev_exact,
            }
        else:
            out[eid] = {
                "is_recurring": is_recurring,
                "avg_ret_pct": None,
                "win_cnt": 0,
                "total_cnt": 0,
                "years_cnt": 0,
                "years_win": 0,
                "yearly": [],
                "window": None,
            }
    return out


def compute_past_event_reviews(events_path: Path, rows_by_code: dict) -> dict:
    """recent_past_events(최근 90일 종료 이벤트)의 실제 D-30->D-3 및 행사 후(D-3->D+5) 복기 성적 계산"""
    if not events_path.is_file():
        return {}
    try:
        data = json.loads(events_path.read_text(encoding="utf-8"))
        past_evs = data.get("recent_past_events") or []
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
            code = str(st.get("code") or "").strip()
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

def main():
    out_path = Path(os.environ.get("SWING_OUT_PATH", "swing.json"))
    hist_path = Path(os.environ.get("SWING_CONSENSUS_HIST_PATH", "swing_consensus_hist.json"))
    events_path = Path(os.environ.get("EVENTS_PATH", "events.json"))

    prev_scores = {}
    if out_path.is_file():
        try:
            prev_j = json.loads(out_path.read_text(encoding="utf-8"))
            for c, obj in (prev_j.get("by_code") or {}).items():
                if isinstance(obj, dict) and obj.get("score") is not None:
                    prev_scores[c] = int(obj["score"])
        except Exception:
            pass

    prev_cons_map = {}
    if hist_path.is_file():
        try:
            prev_cons_map = json.loads(hist_path.read_text(encoding="utf-8"))
        except Exception:
            prev_cons_map = {}

    print("[1/3] Fetching KODEX 200 (069500) benchmark & liquid KR universe...")
    bench_rows = fetch_daily_rows("069500", days_back=1220)
    if len(bench_rows) < 65:
        print("[WARN] Benchmark rows insufficient — keeping existing swing.json")
        return
    bench_closes = [r[4] for r in bench_rows]
    bench_cur = bench_closes[-1]
    bench_ma60 = ss.sma(bench_closes, 60)
    bench_above_ma60 = bool(bench_ma60 and bench_cur >= bench_ma60)
    bench_dist60 = round(((bench_cur / bench_ma60) - 1.0) * 100.0, 2) if bench_ma60 else 0.0

    universe = fetch_kr_liquid_universe()
    if not universe:
        print("[WARN] Universe empty — keeping existing swing.json")
        return

    # 이벤트(예정+복기) 관련주 100% 우선 포함 + 시총 상위 70 + 거래대금 상위 60 (최대 150종목)
    by_cap = universe[:70]
    by_tr = sorted(universe, key=lambda x: x["tr_eok"], reverse=True)[:60]
    uni_by_code = {x["code"]: x for x in universe}
    cand_map = {}
    for ec, en in load_event_codes(events_path).items():
        cand_map[ec] = uni_by_code.get(ec) or {"code": ec, "name": en, "market": "KOSPI", "price": 0.0, "tr_eok": 0.0}
    for x in by_cap + by_tr:
        if x["code"] not in cand_map:
            cand_map[x["code"]] = x

    candidates = list(cand_map.values())[:150]
    print(f"[2/3] Scoring {len(candidates)} swing candidates (KODEX200 above 60MA: {bench_above_ma60})...")

    new_cons_map = dict(prev_cons_map)

    def _process(item):
        code = item["code"]
        try:
            rows = fetch_daily_rows(code, days_back=1220)
            if len(rows) < 65:
                return None
            flow_rows = fetch_flow_20d(code)
            sector, consensus = fetch_sector_and_consensus(code)
            tr_eok = item["tr_eok"] if item["tr_eok"] > 0 else (rows[-1][4] * rows[-1][5]) / 1e8
            res = ss.compute_swing_score(
                code=code,
                name=item["name"],
                sector=sector,
                rows=rows,
                bench_closes=bench_closes,
                bench_above_ma60=bench_above_ma60,
                flow_rows=flow_rows,
                tr_eok=tr_eok,
                consensus=consensus,
                prev_score=prev_scores.get(code),
                prev_consensus=prev_cons_map.get(code),
            )
            return res, consensus, rows
        except Exception:
            return None

    scored = []
    rows_by_code = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(_process, c) for c in candidates]
        for f in as_completed(futs):
            out = f.result()
            if not out:
                continue
            res, cons, rows = out
            if res:
                scored.append(res)
                rows_by_code[res["code"]] = rows
            if res and cons:
                new_cons_map[res["code"]] = cons

    if not scored:
        print("[WARN] 0 swing items scored — keeping existing swing.json")
        return

    scored.sort(key=lambda x: (x["score"], x["metrics"].get("rs60_pct") or 0), reverse=True)
    by_code = {x["code"]: x for x in scored}
    now_kst = datetime.now(KST)

    payload = {
        "scan_date": now_kst.strftime("%Y-%m-%d"),
        "updated_kst": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "market_regime": {
            "benchmark": "KODEX 200 (069500)",
            "price": int(round(bench_cur)),
            "ma60": round(bench_ma60, 1) if bench_ma60 else None,
            "above_ma60": bench_above_ma60,
            "dist_ma60_pct": bench_dist60,
            "label": "★ 상승장 (코스피 60일선 상회)" if bench_above_ma60 else "▼ 조정장 (코스피 60일선 하회)",
        },
        "scanned_count": len(scored),
        "items": scored[:40],
        "by_code": by_code,
        "event_history": compute_event_history_map(events_path, rows_by_code),
        "past_reviews": compute_past_event_reviews(events_path, rows_by_code),
    }

    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    # 주 1회(금요일) 또는 파일 미존재 시 컨센서스 스냅샷 갱신
    if (not hist_path.is_file()) or now_kst.weekday() == 4:
        hist_path.write_text(json.dumps(new_cons_map, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[3/3] Saved {len(payload['items'])} top swing items (total {len(scored)}) to {out_path}")


if __name__ == "__main__":
    main()
