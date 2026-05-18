import requests
import time
import os
from datetime import datetime

from railnet_priority_score import (
    extract_current_delay,
    compute_priority_score,
    priority_tier
)

API_KEY = "YOUR_RAILRADAR_API_KEY"

# ─────────────────────────────────────────────
# INPUT
# ─────────────────────────────────────────────
TRAIN_NUMBER = input("Enter Train Number: ").strip()
JOURNEY_DATE = input("Enter Journey Date (YYYY-MM-DD): ").strip()

# ─────────────────────────────────────────────
# FUNCTION: GET TRAIN ROUTE DATA
# ─────────────────────────────────────────────
def get_train_data():
    url = f"https://api.railradar.in/api/v1/trains/{TRAIN_NUMBER}"
    params = {
        "journeyDate": JOURNEY_DATE,
        "dataType": "live",
        "apiKey": API_KEY
    }
    res = requests.get(url, params=params)
    return res.json()


# ─────────────────────────────────────────────
# FUNCTION: GET LIVE MAP DATA
# ─────────────────────────────────────────────
def get_live_map():
    url = "https://api.railradar.in/api/v1/trains/live-map"
    params = {"apiKey": API_KEY}
    headers = {"User-Agent": "Mozilla/5.0"}
    res = requests.get(url, params=params, headers=headers)
    return res.json()


# ─────────────────────────────────────────────
# ✅ FIXED: FIND TRAIN IN LIVE MAP
# ─────────────────────────────────────────────
def find_train_live(live_data, train_number):
    trains = live_data.get("data", [])

    for train in trains:
        # FIX → correct key
        if str(train.get("train_number")) == str(train_number):
            return train

    return None


# ─────────────────────────────────────────────
# FUNCTION: GET NEXT STATION (fallback)
# ─────────────────────────────────────────────
def get_next_station(route, current_station):
    for i, st in enumerate(route):
        if st["stationCode"] == current_station:
            if i + 1 < len(route):
                return route[i + 1]["stationCode"]
    return "END"


# ─────────────────────────────────────────────
# MAIN LOOP (REFRESH EVERY 30 SEC)
# ─────────────────────────────────────────────
while True:
    try:
        os.system("clear")

        print(f"🚆 LIVE TRAIN TRACKING — {TRAIN_NUMBER}")
        print(f"⏱️  {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
        print("────────────────────────────────────────")

        # ───── TRAIN ROUTE DATA ─────
        train_api = get_train_data()

        if not train_api.get("success"):
            print("❌ Train API failed")
            time.sleep(30)
            continue

        train_data = train_api["data"]

        route = train_data.get("route", [])
        current_location = train_data.get("currentLocation", {})
        current_station = current_location.get("stationCode")
        train_type = train_data.get("trainType", "Mail Express")

        # Delay
        delay = extract_current_delay(route, current_station)

        # Priority Score
        score = compute_priority_score(train_type, delay, verbose=False)
        tier = priority_tier(score)

        # Default next station (fallback)
        next_station = get_next_station(route, current_station)

        # ───── LIVE MAP DATA ─────
        live_map = get_live_map()
        live_train = find_train_live(live_map, TRAIN_NUMBER)

        if live_train:
            # ✅ FIX → correct keys
            lat = live_train.get("current_lat")
            lon = live_train.get("current_lng")

            # ✅ BETTER → use live next station
            next_station_live = live_train.get("next_station")

            if next_station_live:
                next_station = next_station_live
        else:
            lat, lon = None, None

        # ───────────────── OUTPUT ─────────────────
        print(f"📍 Current Station : {current_station}")
        print(f"➡️  Next Station   : {next_station}")

        if lat and lon:
            print(f"🌍 Location        : {lat:.5f}, {lon:.5f}")
        else:
            print("🌍 Location        : Not Available")

        print(f"⏳ Delay           : {delay} minutes")
        print(f"⚡ Priority Score  : {score}/100 ({tier})")

        print("\n🔄 Refreshing in 30 seconds...")

    except Exception as e:
        print("❌ Error:", str(e))

    time.sleep(30)