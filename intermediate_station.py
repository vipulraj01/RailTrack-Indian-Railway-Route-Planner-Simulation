import asyncio
import json
import re
from playwright.async_api import async_playwright
from bs4 import BeautifulSoup


# ─────────────────────────────────────────────
# Step 1: Navigate to the timetable page
# ─────────────────────────────────────────────
async def get_timetable_html(train_number: str) -> tuple[str, str]:
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=["--disable-blink-features=AutomationControlled"]
        )
        page = await browser.new_page()

        print("🌐 Opening indiarailinfo...")
        await page.goto("https://indiarailinfo.com/", timeout=60000)

        train_input = page.locator("input[placeholder='train']")
        await train_input.wait_for()
        await train_input.click()
        await page.keyboard.press("Control+A")
        await page.keyboard.press("Backspace")
        await train_input.type(train_number, delay=80)

        await page.wait_for_timeout(1500)
        await page.keyboard.press("ArrowDown")
        await page.keyboard.press("Enter")

        await page.click("#SrhDiv")

        all_stations_link = page.locator("h3 a[href*='/train/timetable/all/']").first
        await all_stations_link.wait_for(timeout=15000)
        await all_stations_link.click()

        await page.wait_for_load_state("domcontentloaded")
        await page.wait_for_timeout(2000)

        timetable_url = page.url
        html = await page.content()

        await browser.close()
        return timetable_url, html


# ─────────────────────────────────────────────
# Step 2: Parse station rows (positional)
# ─────────────────────────────────────────────
#
# Column layout (0-indexed child divs):
#  [0]  stop number         e.g. "1", "1.1", "2"
#  [1]  track type
#  [2]  station code        e.g. "NDLS"  (bold for first/last)
#  [3]  station name        e.g. "New Delhi" (bold for first/last)
#  [4]  flags / empty
#  [5]  pink span / empty
#  [6]  arrival             blank for origin
#  [7]  "-" separator
#  [8]  departure           blank for terminus
#  [9]  "-" separator
#  [10] halt mins           blank for origin/terminus
#  [11] day                 e.g. "6"
#  [12] platform            e.g. "1"
#  [13] distance km
#  [14] speed kmh
#  [15] elevation           e.g. "214m"
#  [16] zone                e.g. "NR"
#  [17] address
#
# KEY: origin/terminus rows have class="" (empty), NOT class="brownColor"
# Intermediate rows have class="brownColor"
# We must select BOTH.

def _text(div) -> str:
    return div.get_text(strip=True) if div else ""

STOP_RE = re.compile(r"^\d+(\.\d+)?$")

def is_station_row(divs) -> bool:
    """Return True if this list of child divs looks like a station row."""
    if len(divs) < 16:
        return False
    stop = _text(divs[0])
    code = _text(divs[2])
    return bool(STOP_RE.match(stop)) and bool(code)


def parse_stations(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    stations = []

    # Collect ALL top-level candidate divs — both class="brownColor" and class=""
    # We look at every div whose first child div contains a numeric stop number.
    # Using CSS: divs that are direct children of the timetable container.
    # Safest: grab all divs with exactly the right column count and stop pattern.

    all_divs = soup.find_all("div", recursive=True)

    seen_stops = set()

    for row in all_divs:
        # Only look at divs whose class is exactly "" (empty) or "brownColor"
        cls = row.get("class", [])
        if cls not in ([], ["brownColor"]):
            continue

        divs = row.find_all("div", recursive=False)
        if not is_station_row(divs):
            continue

        stop_no = _text(divs[0])
        # Deduplicate (nested divs can match twice)
        if stop_no in seen_stops:
            continue
        seen_stops.add(stop_no)

        station_code = _text(divs[2])
        station_name = _text(divs[3])

        arrival   = _text(divs[6])
        departure = _text(divs[8])
        halt_raw  = _text(divs[10])
        # Platform logic:
        #   origin/terminus (class=""):      div[11] = platform (e.g. "6"), div[12] = day
        #   halting intermediate:            div[11] = blank,   div[12] = platform
        #   non-halting intermediate:        div[11] = blank,   div[12] = day  → NO platform
        _is_origin_terminus = (row.get("class", []) == [])
        _pf11 = _text(divs[11])
        _pf12 = _text(divs[12])
        if _is_origin_terminus:
            platform = _pf11   # the "6" slot
        else:
            # Only populate platform for halting stops (halt_raw non-empty)
            # For non-halting, div[12] is a day counter — ignore it
            platform = _pf12 if halt_raw.strip() not in ("", "\xa0") else ""
        dist_div  = divs[13]
        speed_raw = _text(divs[14])
        elev_raw  = _text(divs[15])
        zone      = _text(divs[16]) if len(divs) > 16 else ""

        # Distance: prefer title1 "Official Km: X", fallback to div text
        dist_km = None
        t1 = dist_div.get("title1", "")
        m = re.search(r"Official Km:\s*([\d.]+)", t1)
        if m:
            dist_km = float(m.group(1))
        else:
            raw = _text(dist_div)
            if re.match(r"^\d+(\.\d+)?$", raw):
                dist_km = float(raw)

        speed_kmh = int(speed_raw) if re.match(r"^\d+$", speed_raw) else None

        elev_m = None
        if re.match(r"^\d+m$", elev_raw):
            elev_m = int(elev_raw[:-1])

        halt_mins = None
        if re.match(r"^\d+m$", halt_raw):
            halt_mins = int(halt_raw[:-1])
        elif re.match(r"^\d+$", halt_raw):
            halt_mins = int(halt_raw)

        arrival   = arrival   if arrival   not in ("", "-") else None
        departure = departure if departure not in ("", "-") else None
        platform  = int(platform) if re.match(r"^\d+$", platform) else None
        zone      = zone if zone else None

        stations.append({
            "stop":         stop_no,
            "code":         station_code,
            "name":         station_name,
            "arrival":      arrival,
            "departure":    departure,
            "halt_mins":    halt_mins,
            "platform":     platform,
            "distance_km":  dist_km,
            "speed_kmh":    speed_kmh,
            "elevation_m":  elev_m,
            "zone":         zone,
        })

    # Sort by stop number so origin (1) appears first
    def stop_sort_key(s):
        parts = s["stop"].split(".")
        return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0)

    stations.sort(key=stop_sort_key)
    return stations


# ─────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────
async def main():
    train_number = input("Enter Train Number: ").strip()

    print("\n⏳ Fetching timetable page...")
    timetable_url, html = await get_timetable_html(train_number)
    print(f"✅ Timetable URL: {timetable_url}")

    print("\n⏳ Parsing stations...")
    stations = parse_stations(html)

    if not stations:
        print("❌ No station data found. The page structure may have changed.")
        return

    print(f"\n✅ Found {len(stations)} stations\n")

    header = f"{'Stop':<6} {'Code':<6} {'Name':<28} {'Arr':<7} {'Dep':<7} {'Halt':>5} {'PF':>3} {'Km':>7} {'Spd':>5} {'Elev':>6}  Zone"
    print(header)
    print("─" * len(header))
    for s in stations:
        print(
            f"{s['stop']:<6} "
            f"{s['code']:<6} "
            f"{s['name']:<28} "
            f"{s['arrival'] or '-':<7} "
            f"{s['departure'] or '-':<7} "
            f"{str(s['halt_mins'] or '-'):>5} "
            f"{str(s['platform'] or '-'):>3} "
            f"{str(s['distance_km'] or '-'):>7} "
            f"{str(s['speed_kmh'] or '-'):>5} "
            f"{str(s['elevation_m'] or '-'):>6}  "
            f"{s['zone'] or '-'}"
        )

    out_file = f"stations_{train_number}.json"
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(stations, f, indent=2, ensure_ascii=False)
    print(f"\n💾 Saved to {out_file}")


asyncio.run(main())