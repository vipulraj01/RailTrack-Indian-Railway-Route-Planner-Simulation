"""
RAILNET Priority Score Engine
==============================
Extracted from train-dashboard_v5_1.html (RAILNET v5.1)

Computes a priority score (1–100) for any Indian Railways train based on:
  1. Train Type Base Score    — static category weight (from TM_CATEGORY_SCORE)
  2. Speed Score              — reflects operational speed tier
  3. Service Score            — amenity / service class weight
  4. Delay Urgency Bonus      — current running delay (positive = late)
  5. Peak Hour Bonus          — 07:00–10:00 and 17:00–21:00 IST

Formula (before normalisation):
    raw_score = base + speed + service + delay_bonus + peak_bonus
    delay_bonus = min(floor(delay_minutes / 2), 40)   [capped at 40]
    peak_bonus  = 10 if peak hour else 0

Then normalised to strict 1–100:
    score = clamp(round((raw_score / MAX_RAW) * 100), 1, 100)
    MAX_RAW = 100 + 20 + 20 + 40 + 10 = 190  (Vande Bharat, 80 min late, peak hour)

Delay extraction mirrors renderDetail() / tmIngestTrain():
  - Use current station's delayDepartureMinutes (preferred)
  - Fallback to delayArrivalMinutes of current station
  - Fallback to last reported stop's departure/arrival delay
  - overallDelayMinutes is intentionally IGNORED (unreliable / destination ETA)
"""

from __future__ import annotations
import math
import datetime
from typing import Optional

# ──────────────────────────────────────────────────────────────────
# 1. CATEGORY SCORE TABLE  (from TM_CATEGORY_SCORE in dashboard)
# ──────────────────────────────────────────────────────────────────

CATEGORY_SCORES: dict[str, dict[str, int]] = {
    # ── Premium ──────────────────────────────────────────────────
    "Vande Bharat Express":    {"base": 100, "speed": 20, "service": 20},
    "Rajdhani Express":        {"base":  98, "speed": 16, "service": 18},
    "Shatabdi Express":        {"base":  95, "speed": 14, "service": 16},
    "Tejas Express":           {"base":  93, "speed": 18, "service": 15},
    "Duronto Express":         {"base":  92, "speed": 16, "service": 18},
    # ── Express ──────────────────────────────────────────────────
    "SuperFast Express":       {"base":  78, "speed": 10, "service":  8},
    "Superfast Express":       {"base":  78, "speed": 10, "service":  8},
    "Superfast":               {"base":  78, "speed": 10, "service":  8},
    "Jan Shatabdi Express":    {"base":  75, "speed": 10, "service": 10},
    "Sampark Kranti Express":  {"base":  72, "speed":  8, "service":  6},
    # ── Special ──────────────────────────────────────────────────
    "Humsafar Express":        {"base":  70, "speed": 10, "service": 12},
    "Garib Rath":              {"base":  65, "speed":  8, "service":  6},
    # ── Mail / Express ───────────────────────────────────────────
    "Mail Express":            {"base":  60, "speed":  6, "service":  4},
    "Mail/Express":            {"base":  60, "speed":  6, "service":  4},
    "Antyodaya Express":       {"base":  55, "speed":  4, "service":  2},
    # ── Suburban ─────────────────────────────────────────────────
    "EMU":                     {"base":  35, "speed":  2, "service":  5},
    "MEMU":                    {"base":  38, "speed":  3, "service":  3},
    "DEMU":                    {"base":  32, "speed":  2, "service":  2},
    # ── Passenger ────────────────────────────────────────────────
    "Passenger":               {"base":  20, "speed":  0, "service":  0},
}

# Maximum possible raw score (Vande Bharat + 80 min late + peak hour)
_MAX_RAW: int = 100 + 20 + 20 + 40 + 10   # = 190


# ──────────────────────────────────────────────────────────────────
# 2. CATEGORY LOOKUP  (fuzzy fallback, mirrors tmGetCategoryScores)
# ──────────────────────────────────────────────────────────────────

def get_category_scores(train_type: str) -> dict[str, int]:
    """
    Return {base, speed, service} for a given train type string.
    Exact match first, then substring fallback (case-insensitive).
    Default = Mail Express tier if unknown.
    """
    if not train_type:
        return {"base": 60, "speed": 6, "service": 4}

    t = train_type.strip()
    if t in CATEGORY_SCORES:
        return CATEGORY_SCORES[t]

    tl = t.lower()
    if "vande bharat" in tl or "vande" in tl:
        return {"base": 100, "speed": 20, "service": 20}
    if "rajdhani" in tl:
        return {"base":  98, "speed": 16, "service": 18}
    if "shatabdi" in tl:
        return {"base":  95, "speed": 14, "service": 16}
    if "tejas" in tl:
        return {"base":  93, "speed": 18, "service": 15}
    if "duronto" in tl:
        return {"base":  92, "speed": 16, "service": 18}
    if "superfast" in tl or "super fast" in tl:
        return {"base":  78, "speed": 10, "service":  8}
    if "jan shatabdi" in tl:
        return {"base":  75, "speed": 10, "service": 10}
    if "sampark" in tl:
        return {"base":  72, "speed":  8, "service":  6}
    if "humsafar" in tl:
        return {"base":  70, "speed": 10, "service": 12}
    if "garib rath" in tl or "garib" in tl:
        return {"base":  65, "speed":  8, "service":  6}
    if "antyodaya" in tl:
        return {"base":  55, "speed":  4, "service":  2}
    if "mail" in tl or "express" in tl:
        return {"base":  60, "speed":  6, "service":  4}
    if "memu" in tl:
        return {"base":  38, "speed":  3, "service":  3}
    if "emu" in tl or "local" in tl or "suburban" in tl:
        return {"base":  35, "speed":  2, "service":  5}
    if "demu" in tl:
        return {"base":  32, "speed":  2, "service":  2}
    if "passenger" in tl:
        return {"base":  20, "speed":  0, "service":  0}

    # Unknown — default to Mail Express
    return {"base": 60, "speed": 6, "service": 4}


# ──────────────────────────────────────────────────────────────────
# 3. DELAY EXTRACTION  (mirrors tmIngestTrain / renderDetail)
# ──────────────────────────────────────────────────────────────────

def extract_current_delay(route: list[dict], current_station_code: Optional[str] = None) -> int:
    """
    Extract the current running delay in minutes from a route array.

    Each stop dict (mirrors RailRadar API response) may contain:
        stationCode             : str
        delayDepartureMinutes   : int | None
        delayArrivalMinutes     : int | None
        actualDeparture         : unix_ts | None   (used to detect past stops)

    Priority (same as dashboard):
      1. Current station's delayDepartureMinutes
      2. Current station's delayArrivalMinutes
      3. Last stop with any delay data's departure delay
      4. Last stop with any delay data's arrival delay
      5. 0 (on time / unknown)

    Positive = late, Negative = early (sign convention fixed).
    overallDelayMinutes is intentionally NOT used — it reflects
    destination ETA, not current position delay.
    """
    if not route:
        return 0

    # Step 1 — try current station
    if current_station_code:
        cur_stop = next(
            (s for s in route if s.get("stationCode") == current_station_code), None
        )
        if cur_stop:
            d = cur_stop.get("delayDepartureMinutes")
            if d is None:
                d = cur_stop.get("delayArrivalMinutes")
            if d is not None:
                return int(d)

    # Step 2 — last stop that has any delay data
    last_d = None
    for s in route:
        if s.get("delayArrivalMinutes") is not None or s.get("delayDepartureMinutes") is not None:
            last_d = s

    if last_d:
        d = last_d.get("delayDepartureMinutes")
        if d is None:
            d = last_d.get("delayArrivalMinutes")
        if d is not None:
            return int(d)

    return 0


# ──────────────────────────────────────────────────────────────────
# 4. PEAK HOUR CHECK
# ──────────────────────────────────────────────────────────────────

def is_peak_hour(hour: Optional[int] = None) -> bool:
    """
    Returns True if the given hour (0–23, IST) falls in peak window:
    07:00–10:00 or 17:00–21:00  (mirrors dashboard tmPriScore)
    If hour is None, uses current IST time.
    """
    if hour is None:
        hour = datetime.datetime.now().hour
    return (7 <= hour <= 10) or (17 <= hour <= 21)


# ──────────────────────────────────────────────────────────────────
# 5. MAIN SCORING FUNCTION
# ──────────────────────────────────────────────────────────────────

def compute_priority_score(
    train_type: str,
    delay_minutes: int,
    current_hour: Optional[int] = None,
    *,
    verbose: bool = False,
) -> int:
    """
    Compute a normalised priority score in range [1, 100].

    Parameters
    ----------
    train_type      : e.g. "Rajdhani Express", "Mail Express", "Vande Bharat Express"
    delay_minutes   : current running delay in minutes (positive = late, use extract_current_delay())
    current_hour    : 0–23 IST; if None uses system clock
    verbose         : if True, prints a breakdown

    Returns
    -------
    int in [1, 100]
    """
    cat = get_category_scores(train_type)

    delay_bonus = min(math.floor(max(0, delay_minutes) / 2), 40)
    peak_bonus  = 10 if is_peak_hour(current_hour) else 0

    raw = cat["base"] + cat["speed"] + cat["service"] + delay_bonus + peak_bonus

    # Normalise to 1–100
    score = max(1, min(100, round((raw / _MAX_RAW) * 100)))

    if verbose:
        print(f"\n{'─'*52}")
        print(f"  Train Type   : {train_type}")
        print(f"  Base Score   : {cat['base']}")
        print(f"  Speed Score  : {cat['speed']}")
        print(f"  Service Score: {cat['service']}")
        print(f"  Delay Bonus  : +{delay_bonus}  (delay={delay_minutes}m, cap=40)")
        print(f"  Peak Bonus   : +{peak_bonus}  (hour={current_hour if current_hour is not None else datetime.datetime.now().hour})")
        print(f"  Raw Score    : {raw}  /  MAX={_MAX_RAW}")
        print(f"  PRIORITY SCORE ▶  {score} / 100")
        print(f"{'─'*52}\n")

    return score


def priority_tier(score: int) -> str:
    """Map 1–100 score to human-readable tier (P1–P5)."""
    if score >= 85: return "P1 — CRITICAL PRIORITY"
    if score >= 65: return "P2 — HIGH PRIORITY"
    if score >= 45: return "P3 — MEDIUM PRIORITY"
    if score >= 25: return "P4 — LOW PRIORITY"
    return           "P5 — LOWEST PRIORITY"


# ──────────────────────────────────────────────────────────────────
# 6. CONVENIENCE WRAPPER — from raw RailRadar API response
# ──────────────────────────────────────────────────────────────────

def score_from_api_response(api_data: dict, verbose: bool = False) -> dict:
    """
    Compute priority score directly from a RailRadar API response dict.

    api_data should have:
        trainType           : str
        currentLocation     : { stationCode: str, ... }
        route               : [ { stationCode, delayDepartureMinutes, ... }, ... ]

    Returns dict with keys: delay_minutes, score, tier
    """
    train_type = api_data.get("trainType", "Mail Express")
    route      = api_data.get("route", [])
    loc        = api_data.get("currentLocation", {})
    cur_stn    = loc.get("stationCode") if isinstance(loc, dict) else None

    delay  = extract_current_delay(route, cur_stn)
    score  = compute_priority_score(train_type, delay, verbose=verbose)
    tier   = priority_tier(score)

    return {"delay_minutes": delay, "score": score, "tier": tier}


# ──────────────────────────────────────────────────────────────────
# 7. DEMO / TEST
# ──────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    print("=" * 52)
    print("  RAILNET PRIORITY SCORE ENGINE — TEST RUN")
    print("=" * 52)

    test_cases = [
        # (train_type,              delay_min, hour,  label)
        ("Vande Bharat Express",    0,          9,  "VB — on time, peak"),
        ("Rajdhani Express",        0,         14,  "Rajdhani — on time, off-peak"),
        ("Rajdhani Express",       45,         18,  "Rajdhani — 45m late, peak"),
        ("Duronto Express",        30,         22,  "Duronto — 30m late, off-peak"),
        ("Shatabdi Express",       15,          8,  "Shatabdi — 15m late, peak"),
        ("SuperFast Express",       0,         11,  "SuperFast — on time"),
        ("Humsafar Express",       20,         19,  "Humsafar — 20m late, peak"),
        ("Garib Rath",             10,         13,  "Garib Rath — 10m late"),
        ("Mail Express",            0,         10,  "Mail — on time, peak"),
        ("Mail Express",           60,         17,  "Mail — 60m late, peak"),
        ("Antyodaya Express",      25,         16,  "Antyodaya — 25m late"),
        ("EMU",                     0,          8,  "EMU — on time, peak"),
        ("MEMU",                    5,         12,  "MEMU — 5m late"),
        ("DEMU",                    0,         20,  "DEMU — on time"),
        ("Passenger",               0,         15,  "Passenger — on time"),
        ("Passenger",              80,         18,  "Passenger — 80m late, peak"),
    ]

    print(f"\n{'TYPE':<28} {'DELAY':>6} {'HOUR':>5} {'SCORE':>7} {'TIER'}")
    print("-" * 80)
    for train_type, delay, hour, label in test_cases:
        score = compute_priority_score(train_type, delay, hour)
        tier  = priority_tier(score)
        print(f"  {label:<28} {delay:>4}m  {hour:>3}h   {score:>5}/100  {tier}")

    print("\n" + "=" * 52)
    print("  VERBOSE EXAMPLE — Rajdhani 45m late at 18:00")
    print("=" * 52)
    compute_priority_score("Rajdhani Express", 45, 18, verbose=True)

    # ── Delay extraction demo ──────────────────────────────────
    print("=" * 52)
    print("  DELAY EXTRACTION — extract_current_delay() DEMO")
    print("=" * 52)

    sample_route = [
        {"stationCode": "NGP", "delayDepartureMinutes": 5,  "actualDeparture": 1000},
        {"stationCode": "WR",  "delayDepartureMinutes": 8,  "actualDeparture": 1100},
        {"stationCode": "PUNE","delayDepartureMinutes": 12, "actualDeparture": None},  # current
        {"stationCode": "MADGAON", "delayDepartureMinutes": None},
    ]
    current_stn = "PUNE"
    delay = extract_current_delay(sample_route, current_stn)
    score = compute_priority_score("Rajdhani Express", delay)
    print(f"\n  Current station : {current_stn}")
    print(f"  Extracted delay : {delay} minutes")
    print(f"  Priority score  : {score}/100  — {priority_tier(score)}\n")
