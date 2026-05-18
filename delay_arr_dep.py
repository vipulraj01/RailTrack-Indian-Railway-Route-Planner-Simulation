import http.client
import json

API_KEY = "YOUR_RAILRADAR_API_KEY"

TRAIN_NUMBER = input("Enter Train Number: ").strip()

conn = http.client.HTTPSConnection("api.railradar.org")

headers = {
    "x-api-key": API_KEY
}

endpoint = f"/api/v1/trains/{TRAIN_NUMBER}/average-delay"

conn.request("GET", endpoint, headers=headers)

response = conn.getresponse()
data = response.read().decode()

print("\nStatus:", response.status)

try:
    json_data = json.loads(data)

    # ✅ Check success
    if not json_data.get("success"):
        print("❌ API returned failure")
    else:
        route = json_data.get("data", {}).get("route", [])

        print("\n📊 Train Delay (Arrival / Departure):\n")

        for station in route:
            station_code = station.get("stationCode", "N/A")
            arrival_delay = station.get("arrivalDelayMinutes", "N/A")
            departure_delay = station.get("departureDelayMinutes", "N/A")

            print(f"{station_code} → Arrival Delay: {arrival_delay} min | Departure Delay: {departure_delay} min")

except json.JSONDecodeError:
    print("❌ Failed to parse JSON")
    print("Raw response:", data)

conn.close()