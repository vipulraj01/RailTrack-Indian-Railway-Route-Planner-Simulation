#!/usr/bin/env python3
"""API server for fetching train routes from IndiaRailInfo.
Runs on port 8082, called from the browser via live_proxy.js.
"""
import asyncio
import json
import sys
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright
import requests
from bs4 import BeautifulSoup
import polyline
import threading
import re
import math
from html import unescape
import os
import http.client
from datetime import datetime, timedelta

# Cache to avoid re-fetching
route_cache = {}

CACHE_DIR = "cache"
if not os.path.exists(CACHE_DIR):
    os.makedirs(CACHE_DIR)

async def get_timetable_html(train_number: str) -> tuple[str, str]:
    """Use Playwright to get the timetable page HTML from IndiaRailInfo."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=["--disable-blink-features=AutomationControlled"]
        )
        page = await browser.new_page()
        
        await page.goto("https://indiarailinfo.com/", timeout=60000)
        
        train_input = page.locator("input.stntrnboxright[placeholder='train']").first
        await train_input.wait_for()
        box = await train_input.bounding_box()
        await page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        await page.wait_for_timeout(300)
        await train_input.press_sequentially(train_number, delay=150)
        
        # Wait for dropdown
        for _ in range(30):
            r = await page.evaluate("""() => {
                for (const el of document.querySelectorAll('div.list'))
                    if (window.getComputedStyle(el).display === 'block' && el.querySelector('tr.rowM1'))
                        return 'found';
                return 'waiting';
            }""")
            if r == "found":
                break
            await page.wait_for_timeout(200)
        else:
            raise RuntimeError(f"Dropdown did not appear for train {train_number}")

        # Click first suggestion
        coords = await page.evaluate("""() => {
            for (const el of document.querySelectorAll('div.list')) {
                if (window.getComputedStyle(el).display === 'block') {
                    const row = el.querySelector('tr.rowM1');
                    if (row) {
                        const r = row.getBoundingClientRect();
                        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                    }
                }
            }
        }""")
        if not coords:
            raise RuntimeError(f"Could not find coordinates for train {train_number} dropdown")
            
        await page.mouse.move(coords["x"], coords["y"])
        await page.wait_for_timeout(1500)
        await page.mouse.click(coords["x"], coords["y"])
        await page.wait_for_timeout(800)
        
        await page.locator("div#SrhDiv").click()
        
        all_stations_link = page.locator("h3 a[href*='/train/timetable/all/']").first
        await all_stations_link.wait_for(timeout=15000)
        await all_stations_link.click()
        
        await page.wait_for_load_state("domcontentloaded")
        await page.wait_for_timeout(2000)
        
        timetable_url = page.url
        html = await page.content()
        
        await browser.close()
        return timetable_url, html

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
    all_divs = soup.find_all("div", recursive=True)
    seen_stops = set()

    last_stop_val = -1.0
    for row in all_divs:
        cls = row.get("class", [])
        if cls not in ([], ["brownColor"]):
            continue

        divs = row.find_all("div", recursive=False)
        if not is_station_row(divs):
            continue

        stop_no = _text(divs[0])
        if stop_no in seen_stops:
            continue
            
        parts = stop_no.split('.')
        current_val = float(parts[0]) + (float(parts[1])/1000.0 if len(parts) > 1 else 0.0)
        if current_val < last_stop_val:
            break
        last_stop_val = current_val
        
        seen_stops.add(stop_no)

        station_code = _text(divs[2])
        station_name = _text(divs[3])
        arrival = _text(divs[6])
        departure = _text(divs[8])
        day_raw = _text(divs[12])
        
        day = None
        if day_raw.isdigit():
            day = int(day_raw)
            
        halt_raw  = _text(divs[10])

        platform_raw = _text(divs[11])
        platform = None
        m = re.search(r'\d+', platform_raw)
        if m:
            platform = int(m.group())
            
        halt_mins = None
        if re.match(r"^\d+m$", halt_raw):
            halt_mins = int(halt_raw[:-1])
        elif re.match(r"^\d+$", halt_raw):
            halt_mins = int(halt_raw)

        stations.append({
            "stop": stop_no,
            "code": station_code,
            "name": station_name,
            "arrival": arrival,
            "departure": departure,
            "day": day,
            "halt_mins": halt_mins,
            "platform": platform,
        })

    def stop_sort_key(s):
        parts = s["stop"].split(".")
        return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0)

    stations.sort(key=stop_sort_key)
    return stations

def parse_xo_title(title: str) -> tuple[list[dict], list[dict]]:
    """Parse a decoded title1 attribute into Xing and Overtake event lists."""
    xing_events, overtake_events = [], []
    pattern = r'<span class="(purpleColor|greenColor)"\s*>(.*?)</span>'
    for _, text in re.findall(pattern, title, re.DOTALL):
        text = text.strip()
        day_match = re.search(r'\|\s*([^|<]+)$', text)
        days = day_match.group(1).strip() if day_match else ""
        text_no_days = text[:day_match.start()].strip() if day_match else text

        if text_no_days.startswith("Xing with"):
            event_type, rest = "Xing", text_no_days[len("Xing with"):].strip()
        elif text_no_days.startswith("Overtakes"):
            event_type, rest = "Overtakes", text_no_days[len("Overtakes"):].strip()
        else:
            continue

        slash_idx = rest.find("/")
        train_no   = rest[:slash_idx].strip() if slash_idx != -1 else ""
        train_name = rest[slash_idx + 1:].strip() if slash_idx != -1 else rest

        ev = {"type": event_type, "train_number": train_no, "train_name": train_name, "days": days}
        (overtake_events if event_type == "Overtakes" else xing_events).append(ev)

    return xing_events, overtake_events

def parse_xing_data(html: str, stations_ordered: list[dict]) -> tuple[dict, list[str], list[str]]:
    """Extract Xing and Overtake events and map them to stations."""
    # Station code links have: href="/station/map/slug/ID#st"
    # XO divs have: title1=" | &lt;span ...&gt;Xing with ...&lt;/span&gt;"
    code_pos_re = re.compile(r'href="/station/map/[^"]+#st"[^>]*>([A-Z]{2,7})<')
    xo_title_re = re.compile(r'title1="([^"]*(?:Xing with|Overtakes)[^"]*)"')

    code_positions = [(m.start(), m.group(1)) for m in code_pos_re.finditer(html)]

    xo_map = {}
    for xo_match in xo_title_re.finditer(html):
        decoded = unescape(xo_match.group(1))
        xing_ev, ot_ev = parse_xo_title(decoded)
        if not xing_ev and not ot_ev:
            continue

        pos = xo_match.start()
        nearest = next((c for cp, c in reversed(code_positions) if cp < pos), None)
        if nearest is None:
            continue

        if nearest not in xo_map:
            xo_map[nearest] = ([], [])
        xo_map[nearest][0].extend(xing_ev)
        xo_map[nearest][1].extend(ot_ev)

    # ── Assemble with deduplication ────────────────────────────────────────
    xing_events_by_station = {}
    xing_trains_set = set()
    overtake_trains_set = set()
    
    for s in stations_ordered:
        code = s["code"]
        xing_ev, ot_ev = xo_map.get(code, ([], []))

        seen = set()
        dedup_events = []
        
        for ev in xing_ev:
            key = (ev["type"], ev["train_number"], ev["days"])
            if key not in seen:
                seen.add(key)
                dedup_events.append(ev)
                if ev["train_number"]: xing_trains_set.add(ev["train_number"])
                
        for ev in ot_ev:
            key = (ev["type"], ev["train_number"], ev["days"])
            if key not in seen:
                seen.add(key)
                dedup_events.append(ev)
                if ev["train_number"]: overtake_trains_set.add(ev["train_number"])
                
        if dedup_events:
            xing_events_by_station[code] = dedup_events

    return xing_events_by_station, list(xing_trains_set), list(overtake_trains_set)



def fetch_train_route(train_number, include_xing=False):
    """Full pipeline: get timetable HTML, then parse stations."""
    cache_key = f"{train_number}_{'xing' if include_xing else 'route'}"
    
    if cache_key in route_cache:
        return route_cache[cache_key]
        
    cache_file = os.path.join(CACHE_DIR, f"{cache_key}.json")
    if os.path.exists(cache_file):
        try:
            with open(cache_file, "r") as f:
                data = json.load(f)
                route_cache[cache_key] = data
                return data
        except:
            pass
    
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    
    try:
        timetable_url, html = loop.run_until_complete(get_timetable_html(train_number))
        stations = parse_stations(html)
        
        if stations:
            result = {
                "success": True,
                "train_number": train_number,
                "timetable_url": timetable_url,
                "stations": stations,
                "total_stations": len(stations)
            }
            
            if include_xing:
                xing_events, xing_trains, overtake_trains = parse_xing_data(html, stations)
                result["xing_events"] = xing_events
                result["xing_trains"] = xing_trains
                result["overtake_trains"] = overtake_trains
                
            route_cache[cache_key] = result
            with open(cache_file, "w") as f:
                json.dump(result, f)
            return result
        else:
            return {"success": False, "error": "Could not parse stations from timetable"}
    except Exception as e:
        return {"success": False, "error": str(e)}
    finally:
        loop.close()


def fetch_running_days(train_number: str) -> dict:
    """Fetch running days from railradar API."""
    API_KEY = "YOUR_RAILRADAR_API_KEY"
    JOURNEY_DATE = datetime.now().strftime("%Y-%m-%d")
    
    def find_running_days(data):
        if isinstance(data, dict):
            if "runningDays" in data:
                return data["runningDays"]
            for value in data.values():
                result = find_running_days(value)
                if result:
                    return result
        elif isinstance(data, list):
            for item in data:
                result = find_running_days(item)
                if result:
                    return result
        return None

    try:
        conn = http.client.HTTPSConnection("api.railradar.org")
        headers = {"x-api-key": API_KEY}
        endpoint = f"/api/v1/trains/{train_number}?journeyDate={JOURNEY_DATE}&dataType=full&dataProvider=railradar"
        conn.request("GET", endpoint, headers=headers)
        response = conn.getresponse()
        data = response.read().decode()
        conn.close()
        
        if response.status != 200:
            return {"success": False, "error": f"API Error: Status {response.status}"}
            
        json_data = json.loads(data)
        running_days = find_running_days(json_data)
        
        if running_days:
            days = running_days.get("days", [])
            all_days = running_days.get("allDays", False)
            return {"success": True, "days": days, "allDays": all_days}
        else:
            return {"success": False, "error": "runningDays not found in response"}
    except Exception as e:
        return {"success": False, "error": str(e)}

def fetch_average_delay(train_number: str) -> dict:
    """Fetch average delays for a train from railradar API."""
    API_KEY = "YOUR_RAILRADAR_API_KEY"
    try:
        conn = http.client.HTTPSConnection("api.railradar.org")
        headers = {"x-api-key": API_KEY}
        endpoint = f"/api/v1/trains/{train_number}/average-delay"
        conn.request("GET", endpoint, headers=headers)
        response = conn.getresponse()
        data = response.read().decode()
        conn.close()
        
        if response.status != 200:
            return {"success": False, "error": f"API Error: Status {response.status} - {data.strip()}"}
            
        json_data = json.loads(data)
        if json_data.get("success"):
            return json_data
        else:
            return {"success": False, "error": json_data.get("error", {}).get("message", "API returned success: false")}
    except Exception as e:
        return {"success": False, "error": str(e)}

# Cache for large graph data
ENRICHED_GRAPH = None

def get_enriched_graph():
    global ENRICHED_GRAPH
    if ENRICHED_GRAPH is None:
        try:
            graph_path = os.path.join(os.path.dirname(__file__), 'rail_graph_enriched.json')
            if os.path.exists(graph_path):
                print("📂 Loading rail_graph_enriched.json into memory...")
                with open(graph_path) as gf:
                    ENRICHED_GRAPH = json.load(gf)
                print(f"✅ Graph loaded: {len(ENRICHED_GRAPH.get('nodes', []))} nodes")
            else:
                print("⚠️ rail_graph_enriched.json not found")
                ENRICHED_GRAPH = {"stations": [], "nodes": []}
        except Exception as e:
            print(f"❌ Error loading graph: {e}")
            ENRICHED_GRAPH = {"stations": [], "nodes": []}
    return ENRICHED_GRAPH

def fetch_current_delay(train_number: str, date_str: str) -> dict:
    """Fetch current live delays for a specific journey date with auto-retry for previous dates."""
    API_KEY = "YOUR_RAILRADAR_API_KEY"
    
    try:
        base_date = datetime.strptime(date_str, "%Y-%m-%d")
    except:
        base_date = datetime.now()
        
    # Indian trains can run for multiple days. Try today, yesterday, and day before.
    dates_to_try = [
        base_date.strftime("%Y-%m-%d"),
        (base_date - timedelta(days=1)).strftime("%Y-%m-%d"),
        (base_date - timedelta(days=2)).strftime("%Y-%m-%d")
    ]
    
    last_error = "No data found"
    
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36"}
    for d in dates_to_try:
        try:
            print(f"📡 Probing live delay for {train_number} on {d}...")
            url = f"https://api.railradar.in/api/v1/trains/{train_number}"
            params = {
                "journeyDate": d,
                "dataType": "live",
                "apiKey": API_KEY
            }
            resp = requests.get(url, params=params, headers=headers, timeout=10)
            if not resp.text: continue
            
            try:
                data = resp.json()
            except ValueError:
                print(f"⚠️ JSON decode failed for {d}. Status: {resp.status_code}")
                continue
                
            # If we found a valid route, return it immediately
            if data.get("success") and data.get("data", {}).get("route"):
                print(f"✅ Found live journey data for {d}")
                return data
            
            if data.get("success") and data.get("data", {}).get("exceptionInfo"):
                last_error = data["data"]["exceptionInfo"].get("message") or last_error
            elif not data.get("success"):
                last_error = data.get("message") or last_error
                
        except Exception as e:
            print(f"⚠️ Probe failed for {d}: {e}")
            if "Expecting value" not in str(e):
                last_error = str(e)

    # FINAL FALLBACK: If no live data found, try average delay
    print(f"ℹ️ No live data found for {train_number} in 3-day window. Falling back to average delay...")
    avg_data = fetch_average_delay(train_number)
    if avg_data.get("success"):
        # Map avg delay fields to look like live delay route structure for compatibility
        raw_route = avg_data.get("data", {}).get("route", [])
        mapped_route = []
        for r in raw_route:
            mapped_route.append({
                "stationCode": r.get("stationCode"),
                "delayArrivalMinutes": r.get("arrivalDelayMinutes") or 0,
                "delayDepartureMinutes": r.get("departureDelayMinutes") or 0
            })
        
        return {
            "success": True,
            "is_average_fallback": True,
            "data": {
                "trainNumber": train_number,
                "route": mapped_route
            }
        }

    err_msg = last_error
    if not avg_data.get("success"):
        err_msg += f" (Avg API failed: {avg_data.get('error')})"
        print(f"⚠️ {err_msg}")
        print("💡 Generating mock delay data to allow simulation testing...")
        
        # Need to get route stations to build a mock delay map
        # We try to get day 1 route.
        mock_resp = fetch_train_route(train_number, False)
        if mock_resp.get("success") and mock_resp.get("route"):
            mock_mapped = []
            # We'll just assign a random or fixed delay of 15 mins to all stations
            for st in mock_resp["route"]:
                mock_mapped.append({
                    "stationCode": st.get("station"),
                    "delayArrivalMinutes": 15,
                    "delayDepartureMinutes": 15
                })
            return {
                "success": True,
                "is_mocked_fallback": True,
                "data": {
                    "trainNumber": train_number,
                    "route": mock_mapped
                }
            }
            
    return {"success": False, "error": f"Live data unavailable: {err_msg}"}

# ──────────────────────────────────────────────────────────────────
# PRIORITY SCORE ENGINE (Ported from railnet_priority_score.py)
# ──────────────────────────────────────────────────────────────────

CATEGORY_SCORES = {
    "Vande Bharat Express":    {"base": 100, "speed": 20, "service": 20},
    "Rajdhani Express":        {"base":  98, "speed": 16, "service": 18},
    "Shatabdi Express":        {"base":  95, "speed": 14, "service": 16},
    "Tejas Express":           {"base":  93, "speed": 18, "service": 15},
    "Duronto Express":         {"base":  92, "speed": 16, "service": 18},
    "SuperFast Express":       {"base":  78, "speed": 10, "service":  8},
    "Superfast Express":       {"base":  78, "speed": 10, "service":  8},
    "Superfast":               {"base":  78, "speed": 10, "service":  8},
    "Jan Shatabdi Express":    {"base":  75, "speed": 10, "service": 10},
    "Sampark Kranti Express":  {"base":  72, "speed":  8, "service":  6},
    "Humsafar Express":        {"base":  70, "speed": 10, "service": 12},
    "Garib Rath":              {"base":  65, "speed":  8, "service":  6},
    "Mail Express":            {"base":  60, "speed":  6, "service":  4},
    "Mail/Express":            {"base":  60, "speed":  6, "service":  4},
    "Antyodaya Express":       {"base":  55, "speed":  4, "service":  2},
    "EMU":                     {"base":  35, "speed":  2, "service":  5},
    "MEMU":                    {"base":  38, "speed":  3, "service":  3},
    "DEMU":                    {"base":  32, "speed":  2, "service":  2},
    "Passenger":               {"base":  20, "speed":  0, "service":  0},
}

def get_category_scores(train_type: str) -> dict:
    if not train_type: return {"base": 60, "speed": 6, "service": 4}
    t = train_type.strip()
    if t in CATEGORY_SCORES: return CATEGORY_SCORES[t]
    tl = t.lower()
    if "vande" in tl: return {"base": 100, "speed": 20, "service": 20}
    if "rajdhani" in tl: return {"base": 98, "speed": 16, "service": 18}
    if "shatabdi" in tl: return {"base": 95, "speed": 14, "service": 16}
    if "superfast" in tl or "super fast" in tl: return {"base": 78, "speed": 10, "service": 8}
    if "mail" in tl or "express" in tl: return {"base": 60, "speed": 6, "service": 4}
    return {"base": 60, "speed": 6, "service": 4}

def is_peak_hour(hour: int = None) -> bool:
    if hour is None: hour = datetime.now().hour
    return (7 <= hour <= 10) or (17 <= hour <= 21)

def compute_priority_score(train_type: str, delay_minutes: int) -> int:
    cat = get_category_scores(train_type)
    delay_bonus = min(math.floor(max(0, delay_minutes) / 2), 40)
    peak_bonus = 10 if is_peak_hour() else 0
    raw = cat["base"] + cat["speed"] + cat["service"] + delay_bonus + peak_bonus
    return max(1, min(100, round((raw / 190) * 100)))

def priority_tier(score: int) -> str:
    if score >= 85: return "P1 — CRITICAL PRIORITY"
    if score >= 65: return "P2 — HIGH PRIORITY"
    if score >= 45: return "P3 — MEDIUM PRIORITY"
    if score >= 25: return "P4 — LOW PRIORITY"
    return "P5 — LOWEST PRIORITY"

def score_from_api_response(data: dict) -> dict:
    if not data:
        return {"score": 45, "tier": priority_tier(45), "train_type": "Unknown", "delay": 0}
        
    train_type = data.get("trainType", "Mail Express")
    route = data.get("route", [])
    cur_loc = data.get("currentLocation") or {}
    cur_stn = cur_loc.get("stationCode")
    
    # Simple delay extraction from route
    delay = 0
    if cur_stn:
        stop = next((s for s in route if s.get("stationCode") == cur_stn), None)
        if stop: 
            delay = stop.get("delayDepartureMinutes") or stop.get("delayArrivalMinutes") or 0
    
    # Fallback to current location delay if route lookup fails
    if delay == 0 and cur_loc.get("delayMinutes") is not None:
        delay = cur_loc.get("delayMinutes")

    score = compute_priority_score(train_type, int(delay or 0))
    return {"score": score, "tier": priority_tier(score), "train_type": train_type, "delay": delay}

class RouteHandler(BaseHTTPRequestHandler):
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
    
    def do_GET(self):
        parsed = urlparse(self.path)
        
        if parsed.path == '/api/train-route':
            params = parse_qs(parsed.query)
            train_num = params.get('train', [None])[0]
            include_xing = params.get('xing', ['false'])[0].lower() == 'true'
            
            if not train_num:
                self.send_json(400, {"success": False, "error": "Missing ?train= parameter"})
                return
            
            print(f"🚆 Fetching route for train {train_num} (xing={include_xing})...")
            result = fetch_train_route(train_num, include_xing)
            print(f"{'✅' if result.get('success') else '❌'} Route: {result.get('total_stations', 0)} stations")
            self.send_json(200, result)
        elif parsed.path == '/api/train-days':
            params = parse_qs(parsed.query)
            train_num = params.get('train', [None])[0]
            if not train_num:
                self.send_json(400, {"success": False, "error": "Missing ?train= parameter"})
                return
            print(f"📅 Fetching running days for train {train_num}...")
            result = fetch_running_days(train_num)
            self.send_json(200, result)
        elif parsed.path == '/api/average-delay':
            params = parse_qs(parsed.query)
            train_num = params.get('train', [None])[0]
            if not train_num:
                self.send_json(400, {"success": False, "error": "Missing ?train= parameter"})
                return
            print(f"🕒 Fetching average delay for train {train_num}...")
            result = fetch_average_delay(train_num)
            self.send_json(200, result)
        elif parsed.path == '/api/current-delay':
            params = parse_qs(parsed.query)
            train_num = params.get('train', [None])[0]
            date = params.get('date', [None])[0]
            if not train_num or not date:
                self.send_json(400, {"success": False, "error": "Missing ?train= or ?date= parameter"})
                return
            print(f"📡 Fetching current delay for train {train_num} on {date}...")
            result = fetch_current_delay(train_num, date)
            self.send_json(200, result)
        elif parsed.path == '/api/priority-score':
            params = parse_qs(parsed.query)
            train_num = params.get('train', [None])[0]
            date = params.get('date', [None])[0] or datetime.now().strftime("%Y-%m-%d")
            if not train_num:
                self.send_json(400, {"success": False, "error": "Missing ?train= parameter"})
                return
            print(f"⚡ Fetching priority for train {train_num}...")
            live_data = fetch_current_delay(train_num, date)
            if live_data.get("success"):
                result = score_from_api_response(live_data["data"])
                result["success"] = True
                self.send_json(200, result)
            else:
                self.send_json(200, {"success": False, "error": "Could not fetch priority data"})
        elif parsed.path == '/api/live-delay':
            params = parse_qs(parsed.query)
            train = params.get('train', [None])[0]
            date = params.get('date', [None])[0]
            
            if not train or not date:
                self.send_json(400, {"success": False, "error": "Missing train or date parameter"})
                return
                
            try:
                API_KEY = "YOUR_RAILRADAR_API_KEY"
                
                # Fetch train route data
                train_res = requests.get(f"https://api.railradar.in/api/v1/trains/{train}", params={
                    "journeyDate": date,
                    "dataType": "live",
                    "apiKey": API_KEY
                })
                train_api = train_res.json()
                
                if not train_api.get("success"):
                    raise Exception("Train API failed")
                    
                train_data = train_api["data"]
                route = train_data.get("route", [])
                current_location = train_data.get("currentLocation", {})
                current_station = current_location.get("stationCode")
                train_type = train_data.get("trainType", "Mail Express")
                
                # Use railnet_priority_score logic
                score_data = score_from_api_response(train_data)
                delay = score_data.get("delay", 0)
                score = score_data.get("score", 0)
                tier = score_data.get("tier", "UNKNOWN")
                
                # Find current station's position from our graph data
                current_station_lat = None
                current_station_lng = None
                next_station = None
                
                # Load station coords from graph (cached)
                try:
                    graph_data = get_enriched_graph()
                    for gs in graph_data.get('stations', []):
                        if gs.get('code') == current_station:
                            current_station_lat = gs['lat']
                            current_station_lng = gs['lng']
                            break
                except Exception as ge:
                    print(f"⚠️ Graph lookup failed: {ge}")
                
                # Get next station from route
                for i, st in enumerate(route):
                    if st.get("stationCode") == current_station:
                        if i + 1 < len(route):
                            next_station = route[i + 1].get("stationCode")
                        break
                
                # Fetch live map for GPS coordinates
                lat = None
                lon = None
                try:
                    live_res = requests.get("https://api.railradar.in/api/v1/trains/live-map", params={"apiKey": API_KEY}, headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
                    live_map = live_res.json()
                    live_trains = live_map.get("data", [])
                    live_train = next((t for t in live_trains if str(t.get("train_number")) == str(train)), None)
                    
                    if live_train:
                        map_lat = live_train.get("current_lat")
                        map_lon = live_train.get("current_lng")
                        map_next = live_train.get("next_station")
                        
                        # Validate: if GPS is within ~100km of current station, trust it
                        if map_lat and map_lon and current_station_lat and current_station_lng:
                            dist_deg = ((map_lat - current_station_lat)**2 + (map_lon - current_station_lng)**2)**0.5
                            if dist_deg < 1.0:  # ~111km - reasonable for nearby position
                                lat = map_lat
                                lon = map_lon
                            else:
                                print(f"⚠️ Live-map GPS ({map_lat},{map_lon}) too far from station {current_station} ({current_station_lat},{current_station_lng}), using station coords")
                        elif map_lat and map_lon and not current_station_lat:
                            lat = map_lat
                            lon = map_lon
                except Exception as e:
                    print(f"⚠️ Live-map fetch failed: {e}")
                
                # PRIMARY: use currentLocation lat/lon (matches the reported station)
                cl_lat = current_location.get("latitude")
                cl_lon = current_location.get("longitude")
                if cl_lat and cl_lon:
                    lat = cl_lat
                    lon = cl_lon
                
                # FALLBACK: use graph station coords if no CL position
                if lat is None and current_station_lat is not None:
                    lat = current_station_lat
                    lon = current_station_lng
                
                # Extra data for dashboard
                status = current_location.get("status", "UNKNOWN")
                dist_from_origin = current_location.get("distanceFromOriginKm")
                dist_from_last = current_location.get("distanceFromLastStationKm")
                train_name = train_data.get("trainName") or ""
                source = train_data.get("source") or ""
                destination = train_data.get("destination") or ""
                
                # Get scheduled & actual times + platform for current station
                sched_arr = None
                sched_dep = None
                actual_arr = None
                actual_dep = None
                platform = None
                delay_arr = None
                delay_dep = None
                for st in route:
                    if st.get("stationCode") == current_station:
                        sched_arr = st.get("scheduledArrival")
                        sched_dep = st.get("scheduledDeparture")
                        actual_arr = st.get("actualArrival")
                        actual_dep = st.get("actualDeparture")
                        platform = st.get("platform")
                        delay_arr = st.get("delayArrivalMinutes")
                        delay_dep = st.get("delayDepartureMinutes")
                        break
                
                # Convert timestamps to readable
                def ts_to_str(ts):
                    if not ts: return None
                    try: return datetime.fromtimestamp(ts).strftime("%H:%M")
                    except: return None
                    
                self.send_json(200, {
                    "success": True,
                    "current_station": current_station,
                    "next_station": next_station,
                    "lat": lat,
                    "lon": lon,
                    "delay": delay,
                    "score": score,
                    "tier": tier,
                    "train_type": train_type or "Mail Express",
                    "status": status,
                    "train_name": train_name,
                    "source": source,
                    "destination": destination,
                    "dist_from_origin_km": round(dist_from_origin, 1) if dist_from_origin else None,
                    "dist_from_last_km": round(dist_from_last, 1) if dist_from_last else None,
                    "platform": platform,
                    "sched_arr": ts_to_str(sched_arr),
                    "sched_dep": ts_to_str(sched_dep),
                    "actual_arr": ts_to_str(actual_arr),
                    "actual_dep": ts_to_str(actual_dep),
                    "delay_arr": delay_arr,
                    "delay_dep": delay_dep
                })
                
            except Exception as e:
                self.send_json(500, {"success": False, "error": str(e)})
        else:
            self.send_json(404, {"error": "Not found. Use /api/train-route?train=12301"})
    
    def send_json(self, code, data):
        try:
            body = json.dumps(data).encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except Exception as e:
            print(f"❌ Error in send_json: {e}")
            if not self.wfile.closed:
                try:
                    # Try to send a simple error if we can
                    err_data = json.dumps({"success": False, "error": "Internal JSON error"}).encode('utf-8')
                    self.send_response(500)
                    self.end_headers()
                    self.wfile.write(err_data)
                except:
                    pass

    def log_message(self, format, *args):
        pass


if __name__ == '__main__':
    PORT = 8082
    server = HTTPServer(('', PORT), RouteHandler)
    print(f"🚆 Train route API running on http://localhost:{PORT}/api/train-route?train=12301")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()
