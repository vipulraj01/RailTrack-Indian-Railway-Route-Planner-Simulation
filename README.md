<![CDATA[<div align="center">

# 🚂 RAILTRACK

### Indian Railway Route Planner, Simulation & Delay Management System

[![Built with](https://img.shields.io/badge/Built%20with-OpenStreetMap-brightgreen?style=flat-square&logo=openstreetmap)](https://www.openstreetmap.org/)
[![Data](https://img.shields.io/badge/Data-IndiaRailInfo-blue?style=flat-square)](https://indiarailinfo.com/)
[![API](https://img.shields.io/badge/API-RailRadar-orange?style=flat-square)](https://railradar.in/)
[![License](https://img.shields.io/badge/License-MIT-yellow?style=flat-square)](#license)

*A full-stack railway operations toolkit featuring real-time route planning on OpenStreetMap data, timetable-driven train simulation, live delay tracking, and an intelligent priority-based delay management system for Indian Railways.*

</div>

---

## 🎯 Overview

RAILTRACK is an advanced railway simulation and operations management system built on top of India's complete railway network graph derived from **OpenStreetMap data**. It combines:

- **Graph-based route planning** (Dijkstra's algorithm on 400K+ rail nodes)
- **Timetable-driven journey simulation** with crossing/overtaking event detection
- **Live train tracking** via RailRadar API integration
- **Priority-based delay management** with tactical solver recommendations
- **Station platform & siding infrastructure** mapping

The system processes the entire Indian railway network — over **10,000+ stations**, **400,000+ track nodes**, platform-level detail, siding/yard infrastructure, and switch points.

---

## ✨ Features

### 🗺️ Route Planner (`railtrack.html`)
- **Shortest path routing** between any two stations using Dijkstra's algorithm on the enriched rail graph
- **Alternate route discovery** to find multiple path options
- **Via stops** — add intermediate waypoints with drag-to-reorder support
- **Platform selection** — choose departure/arrival platforms at stations with platform-level data
- **Siding & yard lookup** — find nearby sidings and yard tracks for any station
- **Station autocomplete** — search by station name or Indian Railway code
- **Quick route presets** — one-click popular routes
- **Map layers** — toggle track network, stations, platform dots, route visualization

### 🎬 Journey Simulation Engine (`journey_sim.js`)
- **Timetable-based simulation** — fetches real timetable data from IndiaRailInfo and simulates train movement along the actual route
- **Real-time playback** with adjustable speed (1x to 100x)
- **Interactive scrubbing** — click/drag the progress bar to jump to any point in the journey
- **Crossing & overtaking detection** — identifies where your train crosses or overtakes other trains
- **XO train visualization** — see crossing trains rendered on the map with live markers
- **Switch point tracking** — counts and highlights railway switch points along the route
- **Track type visualization** — color-coded segments showing main line, branch, siding, yard, crossover
- **Shortcut detection** — automatically detects shorter route alternatives

### 📡 Live Train Tracking
- **Real-time GPS tracking** of any Indian Railways train via RailRadar API
- **Live delay monitoring** with arrival/departure delay at each station
- **Multi-train tracking** — track multiple trains simultaneously on the map
- **Live delay management mode** — overlay real-time delays onto the simulation

### ⚡ Priority Engine (`railnet_priority_score.py`)
- **Priority scoring** (1–100) based on train category, current delay, and time of day
- **Train type classification** — Vande Bharat, Rajdhani, Shatabdi, Superfast, Mail/Express, Passenger, EMU, etc.
- **Delay urgency bonus** — delayed trains get higher priority scores
- **Peak hour weighting** — trains during rush hours (7–10 AM, 5–9 PM) get priority boost
- **5-tier classification** — P1 (Critical) through P5 (Lowest)

### 🕒 Delay Solver
- **Tactical delay recovery** — MPS (Maximum Permissible Speed) sprint analysis
- **Decision engine** — generates PASS/YIELD/HOLD orders for crossing trains based on priority scores
- **Siding utilization** — identifies available sidings for train parking during delays
- **Real-time priority comparison** between your train and crossing/overtaking traffic

### 🖥️ Delay Management Dashboard (`train-dashboard_v5_1.html`)
- **Full operations dashboard** with CRT-style dark UI
- **Station Delay Manager** — platform occupancy, dispatch queue, conflict detection
- **Train Manager** — route timeline, stop-by-stop delay tracking, tactical decisions
- **Live Map** — real-time visualization of all running trains across India
- **Simulation mode** — what-if scenarios for delay recovery strategies
- **Average delay analysis** — historical delay patterns with station-wise breakdown

---

## 🏗️ Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                        FRONTEND                              │
│                                                              │
│  railtrack.html          train-dashboard_v5_1.html           │
│  ┌──────────────┐        ┌──────────────────────┐            │
│  │ Route Planner│        │ Delay Management     │            │
│  │ Simulation   │        │ Live Tracking        │            │
│  │ Map Viz      │        │ Station Manager      │            │
│  └──────┬───────┘        └──────────┬───────────┘            │
│         │                           │                        │
│         └─────────┬─────────────────┘                        │
│                   │                                          │
│          journey_sim.js (Simulation Engine)                   │
└───────────────────┼──────────────────────────────────────────┘
                    │
        ┌───────────┼───────────┐
        ▼           ▼           ▼
┌──────────┐ ┌───────────┐ ┌──────────────┐
│route_api │ │live_proxy  │ │ Static Files │
│  :8082   │ │   :8081    │ │    :8080     │
│(Python)  │ │  (Node.js) │ │(http.server) │
└────┬─────┘ └─────┬─────┘ └──────┬───────┘
     │             │              │
     ▼             ▼              ▼
┌──────────┐ ┌──────────┐ ┌────────────────┐
│IndiaRail │ │RailRadar │ │rail_graph_     │
│Info      │ │Live API  │ │enriched.json   │
│(Scraper) │ │          │ │(~90MB graph)   │
└──────────┘ └──────────┘ └────────────────┘
```

---

## 🛠️ Tech Stack

| Component | Technology |
|-----------|-----------|
| **Frontend** | Vanilla HTML/CSS/JavaScript, Leaflet.js for maps |
| **Map Tiles** | CartoDB Dark, OpenRailwayMap overlay |
| **Backend API** | Python (http.server), Playwright (web scraping) |
| **CORS Proxy** | Node.js |
| **Graph Data** | OpenStreetMap → GeoJSON → Custom rail graph |
| **Live Data** | RailRadar API, IndiaRailInfo timetables |
| **Routing** | Dijkstra's algorithm on weighted rail graph |
| **Fonts** | Orbitron, Rajdhani, JetBrains Mono |

---

## 📦 Setup & Installation

### Prerequisites

- **Python 3.10+** with pip
- **Node.js 18+**
- **Playwright** (for timetable scraping)
- A **RailRadar API key** (get one from [railradar.in](https://railradar.in))

### 1. Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/railtrack.git
cd railtrack
```

### 2. Install Python Dependencies

```bash
pip install playwright requests beautifulsoup4 polyline
playwright install chromium
```

### 3. Configure API Keys

Replace `YOUR_RAILRADAR_API_KEY` in the following files with your actual API key:

- `route_api.py` (4 occurrences)
- `live_proxy.js` (1 occurrence)
- `train-dashboard_v5_1.html` (2 occurrences)
- `priortygpt.py` (1 occurrence)
- `delay_arr_dep.py` (1 occurrence)

You can do this quickly with:
```bash
sed -i 's/YOUR_RAILRADAR_API_KEY/your_actual_key_here/g' route_api.py live_proxy.js train-dashboard_v5_1.html priortygpt.py delay_arr_dep.py
```

### 4. Generate the Rail Graph (Data Pipeline)

The enriched rail graph (`rail_graph_enriched.json`, ~90MB) is required but not included in the repo due to size. To generate it:

#### Step 1: Download India OSM Data
Download the India PBF file from [Geofabrik](https://download.geofabrik.de/asia/india.html):
```bash
wget https://download.geofabrik.de/asia/india-latest.osm.pbf
```

#### Step 2: Extract Railway Data
Use `osmium` to filter railway features:
```bash
# Install osmium: brew install osmium-tool (macOS) or apt install osmium-tool (Linux)
osmium tags-filter india-latest.osm.pbf w/railway=rail w/railway=narrow_gauge n/railway=station n/railway=halt n/railway=switch n/public_transport=stop_position -o india_railways.osm.pbf

# Convert to GeoJSON
ogr2ogr -f GeoJSON india_rail_clean.geojson india_railways.osm.pbf lines points
```

#### Step 3: Build the Graph
```bash
python3 build_graph.py          # Creates rail_graph.json (~54MB)
python3 enrich_graph.py         # Creates rail_graph_enriched.json (~90MB)
python3 enrich_platforms.py     # Adds platform/siding data
python3 fix_stations.py         # Fixes station codes & deduplicates
```

### 5. Start the Servers

You need **3 servers** running simultaneously:

```bash
# Terminal 1: Static file server (serves the frontend + graph data)
python3 -m http.server 8080

# Terminal 2: Route API server (timetable scraping + delay data)
python3 route_api.py

# Terminal 3: CORS proxy for live train map
node live_proxy.js
```

### 6. Open in Browser

- **Route Planner & Simulation:** [http://localhost:8080/railtrack.html](http://localhost:8080/railtrack.html)
- **Delay Management Dashboard:** [http://localhost:8080/train-dashboard_v5_1.html](http://localhost:8080/train-dashboard_v5_1.html)

---

## 📁 Project Structure

```
railtrack/
├── railtrack.html              # Main route planner & simulation UI
├── journey_sim.js              # Journey simulation engine
├── train-dashboard_v5_1.html   # RAILNET delay management dashboard
├── route_api.py                # Backend API (timetable + delays + priority)
├── live_proxy.js               # CORS proxy for RailRadar live map
├── railnet_priority_score.py   # Priority scoring engine (standalone)
├── priortygpt.py               # CLI priority tracker tool
├── delay_arr_dep.py            # Delay arrival/departure utility
├── build_graph.py              # Step 1: Build base graph from GeoJSON
├── enrich_graph.py             # Step 2: Add switches, track types, platforms
├── enrich_platforms.py         # Step 3: Add platform-level & siding data
├── fix_stations.py             # Step 4: Fix codes, deduplicate stations
├── intermediate_station.py     # Interactive timetable parser CLI
├── .gitignore                  # Git ignore rules
└── README.md                   # This file
```

---

## 🚀 Usage Guide

### Route Planning

1. Open `railtrack.html` in your browser
2. Type a station name or code in the **FROM** field (e.g., "NDLS" or "New Delhi")
3. Select from the autocomplete dropdown
4. Do the same for the **TO** field
5. Optionally add via stops and select platforms
6. Click **FIND SHORTEST ROUTE** or **FIND ALTERNATE ROUTES**

### Train Simulation

1. Switch to the **SIMULATION** tab in the top nav
2. Enter a train number (e.g., `12301` for Rajdhani Express)
3. Select a running day from the dropdown
4. Click **▶ SIMULATE** to start timetable playback
5. Use the progress bar to scrub through the journey
6. Enable **DELAY** mode to overlay average delays
7. Enable **SOLVE DELAY** for tactical delay recovery suggestions

### Live Delay Management

1. In the Simulation tab, under **Live Delay Management**
2. Enter a train number and select a date
3. Click **⚙️ MANAGE** to fetch live delay data
4. The simulation will sync to real-time position with delay overlay

### Dashboard

1. Open `train-dashboard_v5_1.html`
2. Enter a train number in the search bar
3. The dashboard shows comprehensive delay analysis including:
   - Station-by-station delay breakdown
   - Running day analysis
   - Historical delay patterns
   - Live tracking with GPS position
   - Platform occupancy at stations

---

## 🔌 API Endpoints

The `route_api.py` server (port 8082) exposes:

| Endpoint | Description |
|----------|-------------|
| `GET /api/train-route?train=12301` | Fetch timetable & station sequence |
| `GET /api/train-route?train=12301&xing=true` | Include crossing/overtaking data |
| `GET /api/train-days?train=12301` | Get running days for a train |
| `GET /api/average-delay?train=12301` | Fetch average delay statistics |
| `GET /api/current-delay?train=12301&date=2024-01-15` | Live delay data |
| `GET /api/priority-score?train=12301` | Compute priority score |
| `GET /api/live-delay?train=12301&date=2024-01-15` | Full live tracking data |

The `live_proxy.js` server (port 8081) exposes:

| Endpoint | Description |
|----------|-------------|
| `GET /api/live-trains` | Proxied live train map from RailRadar |

---

## 📊 Priority Score System

The priority engine assigns scores from **1–100** based on:

| Factor | Weight | Description |
|--------|--------|-------------|
| **Base Score** | 20–100 | Train category (Vande Bharat=100, Passenger=20) |
| **Speed Score** | 0–20 | Operational speed tier |
| **Service Score** | 0–20 | Amenity/service class weight |
| **Delay Bonus** | 0–40 | +1 per 2 minutes of delay (capped at 40) |
| **Peak Bonus** | 0–10 | +10 during rush hours (7-10 AM, 5-9 PM) |

**Priority Tiers:**
| Score Range | Tier | Label |
|-------------|------|-------|
| 85–100 | P1 | CRITICAL PRIORITY |
| 65–84 | P2 | HIGH PRIORITY |
| 45–64 | P3 | MEDIUM PRIORITY |
| 25–44 | P4 | LOW PRIORITY |
| 1–24 | P5 | LOWEST PRIORITY |

---

## 🤝 Contributing

Contributions are welcome! Here are some areas that could use improvement:

- **Mobile responsive UI** — the current UI is optimized for desktop
- **Offline mode** — cache graph data in IndexedDB for offline route planning
- **Multi-language support** — Hindi and regional language station names
- **Historical delay analytics** — trend analysis and delay prediction
- **Train composition data** — coach positions and platform alignment

---

## 📄 License

This project is open source and available under the [MIT License](LICENSE).

---

## 🙏 Acknowledgements

- **[OpenStreetMap](https://www.openstreetmap.org/)** — Railway network geographic data
- **[IndiaRailInfo](https://indiarailinfo.com/)** — Train timetable data
- **[RailRadar](https://railradar.in/)** — Live train tracking API
- **[Leaflet.js](https://leafletjs.com/)** — Interactive map framework
- **[CartoDB](https://carto.com/)** — Dark map tiles
- **[OpenRailwayMap](https://www.openrailwaymap.org/)** — Railway-specific map tiles
- **[Playwright](https://playwright.dev/)** — Browser automation for data scraping

---

<div align="center">

**Built with ❤️ for Indian Railways enthusiasts**

*If you find this project useful, please ⭐ star the repo!*

</div>
]]>
