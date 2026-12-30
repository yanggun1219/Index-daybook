#!/usr/bin/env python3
"""
지수 관측소 · 스윙/중장기(4~12주) 점수판 채점 엔진 (1+2단계 통합 모듈)

- 1단계 (v1_price_flow, 100점 만점):
  1) 추세 및 정배열 (30점): 20·60·120일선 정배열 + 현재가 이평선 상회
  2) 시장 대비 상대강도 RS (25점): 20일·60일 수익률 vs KODEX 200
  3) 신고가·매물대 위치 (15점): 52주 신고가 근접도 (-15% 이내 우대, 바닥권 소외주 감점)
  4) 장기 수급 연속성 (20점): 최근 20거래일 외인·기관 누적 순매수 금액 & 순매수 일수 비율
  5) 과열·리스크 필터 (10점 + 감점): KODEX 200 60일선 상회 상승장 보너스, 20일선 이격 과열 감점

- 2단계 (v2_consensus, 100점 만점):
  - 가격·수급 5개 항목을 75점 비중으로 스케일링 + 실적 컨센서스(영업이익·EPS 성장/상향/PER) 25점 합산
  - 컨센서스 데이터가 없는 종목은 자동으로 v1_price_flow(100점) 적용
"""

import math
from datetime import datetime, timezone, timedelta

KST = timezone(timedelta(hours=9))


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


def sma(values, n: int):
    if not values or len(values) < n or n <= 0:
        return None
    return sum(values[-n:]) / float(n)


def pct_return(values, n: int):
    if not values or len(values) <= n:
        return None
    base = values[-(n + 1)]
    cur = values[-1]
    if base <= 0:
        return None
    return ((cur / base) - 1.0) * 100.0


def score_trend_ma(closes):
    """1) 추세 및 정배열 (30점 만점)"""
    cur = closes[-1]
    ma10 = sma(closes, 10)
    ma20 = sma(closes, 20)
    ma60 = sma(closes, 60)
    ma120 = sma(closes, 120) if len(closes) >= 120 else sma(closes, len(closes))

    pts = 0.0
    # 현재가의 각 이평선 상회 여부 (최대 15점)
    if ma20 and cur >= ma20:
        pts += 5.0
    if ma60 and cur >= ma60:
        pts += 6.0
    if ma120 and cur >= ma120:
        pts += 4.0

    # 20·60·120일 정배열 여부 (최대 12점)
    aligned_full = bool(ma20 and ma60 and ma120 and ma20 > ma60 > ma120)
    if aligned_full:
        pts += 12.0
    else:
        if ma20 and ma60 and ma20 > ma60:
            pts += 6.0
        if ma60 and ma120 and ma60 > ma120:
            pts += 4.0

    # 60일선 기울기 (최근 10거래일 전 대비 상승 중이면 +3점)
    ma60_prev = sma(closes[:-10], 60) if len(closes) >= 70 else None
    if ma60 and ma60_prev and ma60 > ma60_prev:
        pts += 3.0

    above_ma60 = bool(ma60 and cur >= ma60)
    dist_ma60_pct = round(((cur / ma60) - 1.0) * 100.0, 2) if ma60 and ma60 > 0 else 0.0
    disp20_pct = round(((cur / ma20) - 1.0) * 100.0, 2) if ma20 and ma20 > 0 else 0.0

    return {
        "score": round(min(30.0, max(0.0, pts)), 1),
        "max": 30,
        "ma10": round(ma10, 1) if ma10 else None,
        "ma20": round(ma20, 1) if ma20 else None,
        "ma60": round(ma60, 1) if ma60 else None,
        "ma120": round(ma120, 1) if ma120 else None,
        "aligned_full": aligned_full,
        "above_ma60": above_ma60,
        "dist_ma60_pct": dist_ma60_pct,
        "disp20_pct": disp20_pct,
    }


def score_relative_strength(closes, bench_closes):
    """2) 시장 대비 상대강도 RS (25점 만점): 최근 20일·60일 수익률 vs KODEX 200"""
    s20 = pct_return(closes, 20)
    s60 = pct_return(closes, 60)
    b20 = pct_return(bench_closes, 20)
    b60 = pct_return(bench_closes, 60)

    rs20 = (s20 - b20) if (s20 is not None and b20 is not None) else 0.0
    rs60 = (s60 - b60) if (s60 is not None and b60 is not None) else 0.0

    # 20일 초과수익 (최대 12점): -10% -> 0점, 0% -> 6점, +12% 이상 -> 12점
    p20 = max(0.0, min(12.0, 6.0 + rs20 * 0.50))
    # 60일 초과수익 (최대 13점): -15% -> 0점, 0% -> 6.5점, +20% 이상 -> 13점
    p60 = max(0.0, min(13.0, 6.5 + rs60 * 0.325))

    return {
        "score": round(min(25.0, max(0.0, p20 + p60)), 1),
        "max": 25,
        "rs20_pct": round(rs20, 2),
        "rs60_pct": round(rs60, 2),
        "ret20_pct": round(s20, 2) if s20 is not None else None,
        "ret60_pct": round(s60, 2) if s60 is not None else None,
    }


def score_high_position(closes, highs):
    """3) 신고가·매물대 위치 (15점 만점): 52주 신고가 근접도"""
    cur = closes[-1]
    win = highs[-252:] if len(highs) >= 252 else highs
    hi52 = max(win) if win else cur
    dd52_pct = ((cur / hi52) - 1.0) * 100.0 if hi52 > 0 else 0.0

    if dd52_pct >= -5.0:
        pts = 15.0
    elif dd52_pct >= -10.0:
        pts = 13.5
    elif dd52_pct >= -15.0:
        pts = 11.5
    elif dd52_pct >= -22.0:
        pts = 8.0
    elif dd52_pct >= -30.0:
        pts = 4.5
    elif dd52_pct >= -40.0:
        pts = 2.0
    else:
        pts = 0.0  # 바닥권 소외주

    return {
        "score": round(pts, 1),
        "max": 15,
        "hi52": int(round(hi52)),
        "dd52_pct": round(dd52_pct, 2),
    }


def score_flow_continuity(flow_rows, cur_price: float, tr_eok: float):
    """4) 장기 수급 연속성 (20점 만점): 최근 20거래일 외인·기관 누적 순매수 금액 & 순매수 일수 비율"""
    rows = (flow_rows or [])[:20]
    n_days = len(rows)
    if n_days == 0:
        return {
            "score": 8.0,  # 수급 미수신 시 중립 하단 기본값
            "max": 20,
            "days": 0,
            "net_eok": 0.0,
            "pos_days": 0,
            "pos_ratio_pct": 0.0,
        }

    net_qty = 0.0
    pos_days = 0
    both_days = 0
    for r in rows:
        fq = float(r.get("frgnQty") or 0.0)
        oq = float(r.get("orgnQty") or 0.0)
        tot_q = fq + oq
        net_qty += tot_q
        if tot_q > 0:
            pos_days += 1
        if fq > 0 and oq > 0:
            both_days += 1

    net_eok = (net_qty * cur_price) / 1e8 if cur_price > 0 else 0.0
    pos_ratio = pos_days / float(n_days)

    # 순매수 일수 비율 (최대 10점): 50% -> 5점, 75%+ -> 10점
    day_pts = max(0.0, min(10.0, (pos_ratio - 0.25) / 0.50 * 10.0))

    # 누적 순매수 금액 (최대 8점): 일평균 거래대금 대비 비율 + 절대금액 병행
    base_tr = max(20.0, float(tr_eok or 20.0))
    rel_net = net_eok / base_tr  # 20일 누적 순매수 / 1일 거래대금
    if net_eok <= 0:
        amt_pts = max(0.0, 2.0 + rel_net * 2.0)
    else:
        amt_pts = min(8.0, 2.5 + min(4.0, rel_net * 2.2) + min(1.5, math.log10(max(1.0, net_eok)) * 0.6))

    # 쌍끌이 일수 보너스 (최대 2점)
    both_pts = min(2.0, (both_days / float(n_days)) * 5.0)

    return {
        "score": round(min(20.0, max(0.0, day_pts + amt_pts + both_pts)), 1),
        "max": 20,
        "days": n_days,
        "net_eok": round(net_eok, 1),
        "pos_days": pos_days,
        "pos_ratio_pct": round(pos_ratio * 100.0, 1),
    }


def score_regime_overheat(disp20_pct: float, bench_above_ma60: bool):
    """5) 과열·리스크 필터 (10점 + 감점)"""
    base = 10.0 if bench_above_ma60 else 2.0
    penalty = 0.0
    overheated = False

    if disp20_pct > 25.0:
        penalty = -15.0
        overheated = True
    elif disp20_pct > 18.0:
        penalty = -10.0
        overheated = True
    elif disp20_pct > 15.0:
        penalty = -6.0
        overheated = True
    elif disp20_pct > 12.0:
        penalty = -2.0

    return {
        "score": round(base + penalty, 1),
        "max": 10,
        "bench_bull": bool(bench_above_ma60),
        "penalty": penalty,
        "overheated": overheated,
    }


def score_consensus_fundamental(consensus, prev_consensus=None):
    """
    2단계 실적 컨센서스 모듈 (25점 만점)
    consensus 예시: {
      "op_yoy_pct": 24.5,   # 영업이익 성장률(올해/내년 추정)
      "eps_yoy_pct": 28.0,  # EPS 성장률
      "fwd_per": 12.4,      # 선행 PER
      "op_next": 45000,     # 차기년 예상 영업이익(억원)
      "eps_next": 6200,     # 차기년 예상 EPS(원)
    }
    """
    if not isinstance(consensus, dict):
        return None

    op_yoy = consensus.get("op_yoy_pct")
    eps_yoy = consensus.get("eps_yoy_pct")
    fwd_per = consensus.get("fwd_per")
    if op_yoy is None and eps_yoy is None:
        return None

    pts = 0.0
    # 1) 영업이익 성장 (최대 10점)
    if op_yoy is not None:
        if op_yoy >= 30.0:
            pts += 10.0
        elif op_yoy >= 15.0:
            pts += 8.0
        elif op_yoy >= 5.0:
            pts += 5.5
        elif op_yoy >= 0.0:
            pts += 3.0
        else:
            pts += 0.5

    # 2) EPS 성장 (최대 8점)
    if eps_yoy is not None:
        if eps_yoy >= 25.0:
            pts += 8.0
        elif eps_yoy >= 10.0:
            pts += 6.0
        elif eps_yoy >= 0.0:
            pts += 3.5
        else:
            pts += 0.5
    elif op_yoy is not None:
        pts += min(6.0, max(1.0, pts * 0.6))

    # 3) 밸류에이션(선행 PER) 적정성 (최대 4점)
    if fwd_per is not None and fwd_per > 0:
        if 4.0 <= fwd_per <= 18.0:
            pts += 4.0
        elif fwd_per <= 30.0:
            pts += 2.5
        elif fwd_per <= 50.0:
            pts += 1.0
    else:
        pts += 2.0

    # 4) 주간 컨센서스 리비전 보너스 (최대 3점, 전주 스냅샷 존재 시 자동 활성화)
    rev_pct = None
    if isinstance(prev_consensus, dict):
        cur_op = consensus.get("op_next")
        prv_op = prev_consensus.get("op_next")
        if cur_op and prv_op and prv_op > 0:
            rev_pct = ((cur_op / prv_op) - 1.0) * 100.0
            if rev_pct >= 3.0:
                pts += 3.0
            elif rev_pct >= 0.5:
                pts += 2.0
            elif rev_pct >= -0.5:
                pts += 1.0
            else:
                pts -= 1.5
    else:
        # 첫 주(스냅샷 축적 전)에는 성장 양호 시 중립 기본점 1.5점 부여
        if (op_yoy or 0) > 0:
            pts += 1.5

    return {
        "score": round(min(25.0, max(0.0, pts)), 1),
        "max": 25,
        "op_yoy_pct": round(op_yoy, 1) if op_yoy is not None else None,
        "eps_yoy_pct": round(eps_yoy, 1) if eps_yoy is not None else None,
        "fwd_per": round(fwd_per, 1) if fwd_per is not None else None,
        "rev_pct": round(rev_pct, 2) if rev_pct is not None else None,
    }


def compute_swing_score(
    code: str,
    name: str,
    sector: str,
    rows,
    bench_closes,
    bench_above_ma60: bool,
    flow_rows=None,
    tr_eok: float = 0.0,
    consensus=None,
    prev_score=None,
    prev_consensus=None,
):
    """종목 1건의 스윙/중장기 점수(0~100) + 상태 라벨 + 매수/손절 기준가 산출"""
    if not rows or len(rows) < 60:
        return None

    closes = [float(r[4]) for r in rows]
    highs = [float(r[2]) for r in rows]
    cur = closes[-1]
    prev_c = closes[-2] if len(closes) >= 2 else cur
    day_pct = round(((cur / prev_c) - 1.0) * 100.0, 2) if prev_c > 0 else 0.0

    t_res = score_trend_ma(closes)
    rs_res = score_relative_strength(closes, bench_closes)
    hi_res = score_high_position(closes, highs)
    fl_res = score_flow_continuity(flow_rows, cur, tr_eok)
    ov_res = score_regime_overheat(t_res["disp20_pct"], bench_above_ma60)
    fn_res = score_consensus_fundamental(consensus, prev_consensus)

    # 스윙 전용 '조용한 매집' 시그널 (비과열 20일 이격 +8% 이내 + 60일선 위 + 20일 기관성 순유입 + 최근 10일 매집봉 2.2배↑)
    quiet_accum = False
    quiet_accum_vol = 0.0
    if (
        t_res["above_ma60"]
        and t_res["disp20_pct"] <= 8.0
        and fl_res["net_eok"] > 0
        and fl_res["pos_ratio_pct"] >= 50.0
        and len(rows) >= 25
    ):
        vols = [float(r[5]) if len(r) >= 6 else 0.0 for r in rows]
        opens = [float(r[1]) if len(r) >= 2 else float(r[4]) for r in rows]
        best_vr = 0.0
        for idx in range(max(20, len(rows) - 10), len(rows)):
            base_v = sum(vols[idx - 20 : idx]) / 20.0
            if base_v <= 0:
                continue
            vr = vols[idx] / base_v
            dp = ((closes[idx] / closes[idx - 1]) - 1.0) * 100.0 if closes[idx - 1] > 0 else 0.0
            if vr >= 2.2 and -1.5 <= dp <= 4.5 and closes[idx] >= opens[idx] * 0.99:
                if vr > best_vr:
                    best_vr = vr
        if best_vr >= 2.2:
            quiet_accum = True
            quiet_accum_vol = round(best_vr, 1)

    accum_bonus = 4.0 if quiet_accum else 0.0

    # 매물대(Volume Profile POC · 최근 90거래일 거래량 집중 가격) & 변동성 스퀴즈(BB/ATR) 계산
    poc_price = None
    poc_dist_pct = None
    poc_role = ""
    poc_bonus = 0.0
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
                poc_raw = vp_lo + (max_bi + 0.5) * step
                poc_price = krx_round(poc_raw, "nearest")
                poc_dist_pct = round(((cur / poc_price) - 1.0) * 100.0, 2) if poc_price > 0 else 0.0
                if poc_dist_pct >= 1.0:
                    poc_role = "지지"
                    poc_bonus = 2.0
                elif poc_dist_pct <= -1.0:
                    poc_role = "저항"
                else:
                    poc_role = "매물집중"
        # 20일 볼린저 밴드폭 vs 14일 변동성 스퀴즈 감지
        c20 = closes[-20:]
        m20_s = sum(c20) / 20.0
        if m20_s > 0:
            sd20 = (sum((x - m20_s) ** 2 for x in c20) / 20.0) ** 0.5
            bb_w_pct = (4.0 * sd20 / m20_s) * 100.0
            if bb_w_pct <= 11.5 and t_res["above_ma60"] and abs(t_res["disp20_pct"]) <= 5.0:
                is_squeeze = True

    raw_pf = t_res["score"] + rs_res["score"] + hi_res["score"] + fl_res["score"] + ov_res["score"] + accum_bonus + poc_bonus
    pf_clamped = max(0.0, min(100.0, raw_pf))

    if fn_res is not None:
        # 2단계 프로파일: 가격·수급 75% + 실적 컨센서스 25점
        total = int(round(max(0.0, min(100.0, pf_clamped * 0.75 + fn_res["score"]))))
        profile = "v2_consensus"
    else:
        total = int(round(pf_clamped))
        profile = "v1_price_flow"

    score_delta = (total - int(prev_score)) if prev_score is not None else None
    sharp_drop = bool(score_delta is not None and score_delta <= -15)

    # 상태 라벨 (색약 대응 기호+텍스트 병기)
    if (not t_res["above_ma60"]) or sharp_drop:
        status_code = "EXIT"
        status_label = "▼ 추세 이탈"
        exit_reason = "60일선 이탈" if not t_res["above_ma60"] else f"점수 급락({score_delta:+d}점)"
    elif ov_res["overheated"] and total >= 55:
        status_code = "OVERHEAT"
        status_label = "▲ 과열 주의"
        exit_reason = f"20일선 이격 {t_res['disp20_pct']:+.1f}%"
    elif total >= 75 and t_res["above_ma60"]:
        status_code = "BUY"
        status_label = "★ 진입 고려"
        exit_reason = ""
    elif total >= 60 and t_res["above_ma60"]:
        status_code = "HOLD"
        status_label = "● 추세 유지"
        exit_reason = ""
    else:
        status_code = "WATCH"
        status_label = "○ 관망"
        exit_reason = ""

    # 종목별 14일 ATR% + 시장 장세(bench_above_ma60) 맞춤 20일선 추가매수 구간 & 60일선 손절 기준가
    tr_pcts = []
    recent_r = rows[-15:]
    for i in range(1, len(recent_r)):
        prev_cl = float(recent_r[i - 1][4])
        hi_v = float(recent_r[i][2])
        lo_v = float(recent_r[i][3])
        if prev_cl > 0 and hi_v > 0 and lo_v > 0:
            tr = max(hi_v - lo_v, abs(hi_v - prev_cl), abs(lo_v - prev_cl))
            tr_pcts.append((tr / prev_cl) * 100.0)
    atr14_pct = (sum(tr_pcts) / len(tr_pcts)) if tr_pcts else 2.5
    atr14_pct = max(1.2, min(6.5, atr14_pct))

    ma20 = t_res["ma20"] or cur
    ma60 = t_res["ma60"] or cur * 0.94
    lo_buf = min(4.5, max(1.0, atr14_pct * (0.80 if not bench_above_ma60 else 0.65)))
    hi_buf = min(3.5, max(1.0, atr14_pct * (0.42 if not bench_above_ma60 else 0.55)))
    stop_buf = min(3.8, max(0.8, atr14_pct * (0.45 if not bench_above_ma60 else 0.55)))
    add_lo = krx_round(ma20 * (1.0 - lo_buf / 100.0), "down")
    add_hi = krx_round(ma20 * (1.0 + hi_buf / 100.0), "up")
    if add_hi <= add_lo:
        add_hi = krx_round(add_lo + krx_tick(add_lo), "up")
    stop_ma60 = krx_round(ma60 * (1.0 - stop_buf / 100.0), "down")

    # 1차 분할 익절가 (50% 수익 확정): 직전 52주 고점 저항 vs 손익비 2R (잔여 50%는 20일선 종가 이탈 트레일링)
    risk_pct = ((cur - stop_ma60) / cur) * 100.0 if (cur > 0 and stop_ma60 < cur) else (atr14_pct * 2.5)
    risk_pct = max(4.5, min(14.0, risk_pct))
    tp_2r_raw = cur * (1.0 + max(9.0, min(28.0, risk_pct * 2.0)) / 100.0)
    dd52_val = hi_res.get("dd52_pct")
    hi52_px = (cur / (1.0 + dd52_val / 100.0)) if (dd52_val is not None and dd52_val > -90.0) else 0.0
    if hi52_px >= cur * 1.07 and hi52_px <= tp_2r_raw * 1.03:
        tp1_price = krx_round(hi52_px, "down")
        tp1_note = "52주 고점 저항"
    else:
        tp1_price = krx_round(tp_2r_raw, "up")
        tp1_note = "위험대비 2배(2R)"
    if tp1_price <= cur:
        tp1_price = krx_round(cur * 1.10, "up")
    tp1_pct = round(((tp1_price / cur) - 1.0) * 100.0, 1) if cur > 0 else 0.0

    return {
        "code": code,
        "name": name,
        "sector": sector,
        "price": int(round(cur)),
        "pct": day_pct,
        "tr_eok": int(round(tr_eok)),
        "score": total,
        "score_delta": score_delta,
        "profile": profile,
        "status": status_code,
        "status_label": status_label,
        "exit_reason": exit_reason,
        "quiet_accum": quiet_accum,
        "quiet_accum_vol": quiet_accum_vol,
        "is_squeeze": is_squeeze,
        "poc_price": poc_price,
        "poc_role": poc_role,
        "add_buy_lo": add_lo,
        "add_buy_hi": add_hi,
        "tp1_price": tp1_price,
        "tp1_pct": tp1_pct,
        "tp1_note": tp1_note,
        "stop_ma60": stop_ma60,
        "breakdown": {
            "trend": t_res["score"],
            "rs": rs_res["score"],
            "high52": hi_res["score"],
            "flow": fl_res["score"],
            "regime": ov_res["score"],
            "consensus": fn_res["score"] if fn_res else None,
        },
        "metrics": {
            "ma10": t_res["ma10"],
            "ma20": t_res["ma20"],
            "ma60": t_res["ma60"],
            "ma120": t_res["ma120"],
            "aligned_full": t_res["aligned_full"],
            "above_ma60": t_res["above_ma60"],
            "dist_ma60_pct": t_res["dist_ma60_pct"],
            "disp20_pct": t_res["disp20_pct"],
            "atr14_pct": round(atr14_pct, 2),
            "rs20_pct": rs_res["rs20_pct"],
            "rs60_pct": rs_res["rs60_pct"],
            "dd52_pct": hi_res["dd52_pct"],
            "flow_days": fl_res["days"],
            "flow_pos_days": fl_res["pos_days"],
            "flow_net_eok": fl_res["net_eok"],
            "quiet_accum": quiet_accum,
            "quiet_accum_vol": quiet_accum_vol,
            "poc_price": poc_price,
            "poc_dist_pct": poc_dist_pct,
            "poc_role": poc_role,
            "is_squeeze": is_squeeze,
            "op_yoy_pct": fn_res["op_yoy_pct"] if fn_res else None,
            "eps_yoy_pct": fn_res["eps_yoy_pct"] if fn_res else None,
            "fwd_per": fn_res["fwd_per"] if fn_res else None,
            "rev_pct": fn_res["rev_pct"] if fn_res else None,
        },
    }
