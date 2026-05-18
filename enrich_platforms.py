#!/usr/bin/env python3
"""
enrich_platforms.py — Add platform-level data to rail_graph_enriched.json
Uses spatial index for fast lookup. Adds to each station:
  - platformNodes: [{ref:"1", nid:12345, lat:..., lng:...}, ...]
  - sidingNodes: [{nid:..., lat:..., lng:..., type:"s"|"y", dist:123}, ...]
"""

import json, math, time
from collections import defaultdict

DIR = '/Users/vipulraj/Downloads/Tracks'

def haversine(lat1, lon1, lat2, lon2):
    R = 6371
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat/2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon/2)**2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))

PREC = 5
def nk(lng, lat): return (round(lng, PREC), round(lat, PREC))

# Load enriched graph
print("Loading rail_graph_enriched.json...", flush=True)
t0 = time.time()
with open(f'{DIR}/rail_graph_enriched.json') as f:
    graph = json.load(f)

nodes = graph['nodes']
stations = graph['stations']
adj = graph['adj']
print(f"  {len(nodes)} nodes, {len(stations)} stations ({time.time()-t0:.1f}s)")

# Build spatial grid index for fast node lookup (cell size ~0.02 deg ≈ 2km)
print("Building spatial grid index...", flush=True)
CELL = 0.02
grid = defaultdict(list)  # (cx, cy) -> [(nid, lng, lat), ...]
for i, n in enumerate(nodes):
    cx = int(n[0] / CELL)
    cy = int(n[1] / CELL)
    grid[(cx, cy)].append(i)

def find_nearest(lat, lng, max_km=0.1):
    """Find nearest node within max_km using grid index."""
    cx0 = int(lng / CELL)
    cy0 = int(lat / CELL)
    best_nid = None
    best_d = max_km
    for dx in range(-1, 2):
        for dy in range(-1, 2):
            for nid in grid.get((cx0+dx, cy0+dy), []):
                d = haversine(nodes[nid][1], nodes[nid][0], lat, lng)
                if d < best_d:
                    best_d = d
                    best_nid = nid
    return best_nid, best_d

def find_nearby(lat, lng, max_km=2.0):
    """Find all nodes within max_km using grid index."""
    cx0 = int(lng / CELL)
    cy0 = int(lat / CELL)
    r = int(max_km / (CELL * 111)) + 1  # cells to search
    result = []
    for dx in range(-r, r+1):
        for dy in range(-r, r+1):
            for nid in grid.get((cx0+dx, cy0+dy), []):
                d = haversine(nodes[nid][1], nodes[nid][0], lat, lng)
                if d < max_km:
                    result.append((nid, d))
    return result

# Load GeoJSON for platform points
print("Loading india_rail_clean.geojson...", flush=True)
t1 = time.time()
with open(f'{DIR}/india_rail_clean.geojson') as f:
    geo = json.load(f)
features = geo['features']
print(f"  {len(features)} features ({time.time()-t1:.1f}s)")

# ── Step 1: Extract platform stop positions ──
print("Extracting platform stop positions...", flush=True)
station_platforms = defaultdict(list)
for f in features:
    if f['geometry']['type'] != 'Point':
        continue
    p = f.get('properties', {})
    name = p.get('name', '')
    ref = p.get('ref', '')
    if not name or not ref or not ref.isdigit():
        continue
    lng, lat = f['geometry']['coordinates']
    station_platforms[name].append({'ref': ref, 'lat': lat, 'lng': lng})

print(f"  Found platform data for {len(station_platforms)} stations ({sum(len(v) for v in station_platforms.values())} points)")

# ── Step 2: Enrich stations ──
print("Enriching stations with platforms and sidings...", flush=True)
platform_added = 0
siding_added = 0
t2 = time.time()

for idx, st in enumerate(stations):
    if idx % 2000 == 0 and idx > 0:
        print(f"  Processed {idx}/{len(stations)} stations...", flush=True)
    
    st_lat = st['lat']
    st_lng = st['lng']
    
    # Platform nodes
    pf_data = station_platforms.get(st['name'], [])
    if pf_data:
        pf_nodes = []
        for pf in pf_data:
            nid, d = find_nearest(pf['lat'], pf['lng'], max_km=0.1)
            if nid is not None:
                pf_nodes.append({'ref': pf['ref'], 'nid': nid,
                                 'lat': round(pf['lat'], 5), 'lng': round(pf['lng'], 5)})
        if pf_nodes:
            pf_nodes.sort(key=lambda x: int(x['ref']))
            st['platformNodes'] = pf_nodes
            platform_added += 1
    
    # Siding/yard nodes within 2km
    nearby = find_nearby(st_lat, st_lng, max_km=2.0)
    siding_nodes = []
    seen = set()
    for nid, d in nearby:
        if nid in seen:
            continue
        nbs = adj.get(str(nid), [])
        for nb in nbs:
            t = nb[2] if len(nb) > 2 else 'x'
            if t in ('s', 'y') and nid not in seen:
                siding_nodes.append({
                    'nid': nid,
                    'lat': round(nodes[nid][1], 5),
                    'lng': round(nodes[nid][0], 5),
                    'type': t,
                    'dist': round(d * 1000)
                })
                seen.add(nid)
                break
    
    if siding_nodes:
        siding_nodes.sort(key=lambda x: x['dist'])
        st['sidingNodes'] = siding_nodes[:15]
        siding_added += 1

print(f"  Enrichment done ({time.time()-t2:.1f}s)")
print(f"  Stations with platform nodes: {platform_added}")
print(f"  Stations with siding data: {siding_added}")

# ── Step 3: Write output ──
print("Writing updated rail_graph_enriched.json...", flush=True)
t3 = time.time()
with open(f'{DIR}/rail_graph_enriched.json', 'w') as f:
    json.dump(graph, f, separators=(',', ':'))

import os
fsize = os.path.getsize(f'{DIR}/rail_graph_enriched.json') / 1024 / 1024
print(f"  Output: {fsize:.1f} MB ({time.time()-t3:.1f}s)")
print(f"DONE")
