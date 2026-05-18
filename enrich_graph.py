#!/usr/bin/env python3
"""
enrich_graph.py — Enrich rail_graph.json with:
  1. Switch node IDs (from OSM switch points)
  2. Track type + name on each edge (from GeoJSON LineString properties)
  3. Platform counts on stations (from GeoJSON Point properties)

Output: rail_graph_enriched.json
"""

import json, math, time, sys
from collections import defaultdict

DIR = '/Users/vipulraj/Downloads/Tracks'

def haversine(lat1, lon1, lat2, lon2):
    R = 6371
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat/2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon/2)**2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))

PREC = 5
def nk(lng, lat):
    return (round(lng, PREC), round(lat, PREC))

# ── Step 1: Load graph ──
print("Loading rail_graph.json...", flush=True)
t0 = time.time()
with open(f'{DIR}/rail_graph.json') as f:
    graph = json.load(f)

nodes = graph['nodes']  # [[lng, lat], ...]
stations = graph['stations']
adj = graph['adj']  # { "nodeId": [[targetId, dist], ...] }
print(f"  {len(nodes)} nodes, {len(stations)} stations, {len(adj)} adj entries ({time.time()-t0:.1f}s)")

# Build node coordinate -> node ID lookup
print("Building coordinate index...", flush=True)
coord_to_nid = {}
for i, n in enumerate(nodes):
    key = nk(n[0], n[1])
    coord_to_nid[key] = i

# ── Step 2: Load GeoJSON ──
print("Loading india_rail_clean.geojson...", flush=True)
t1 = time.time()
with open(f'{DIR}/india_rail_clean.geojson') as f:
    geo = json.load(f)
features = geo['features']
print(f"  {len(features)} features ({time.time()-t1:.1f}s)")

# ── Step 3: Find switch nodes ──
print("Finding switch nodes...", flush=True)
switch_nids = set()
switch_coords = []  # for spatial lookup
for f in features:
    if f['geometry']['type'] != 'Point':
        continue
    p = f.get('properties', {})
    if p.get('railway') == 'switch' or p.get('railway:switch') or p.get('railway:turnout_side'):
        lng, lat = f['geometry']['coordinates']
        key = nk(lng, lat)
        if key in coord_to_nid:
            switch_nids.add(coord_to_nid[key])
        else:
            switch_coords.append((lng, lat))

# For switch points that didn't exactly match a node, find nearest node within 50m
print(f"  Exact matches: {len(switch_nids)}, need spatial lookup: {len(switch_coords)}")
SNAP_DIST = 0.05  # 50 meters in km
snap_count = 0
for slng, slat in switch_coords:
    best_nid = None
    best_d = SNAP_DIST
    # Check nearby coordinates (within ±0.001 degrees ≈ 100m)
    for dlng in range(-2, 3):
        for dlat in range(-2, 3):
            test_key = (round(slng + dlng * 0.0001, PREC), round(slat + dlat * 0.0001, PREC))
            if test_key in coord_to_nid:
                nid = coord_to_nid[test_key]
                nd = haversine(slat, slng, nodes[nid][1], nodes[nid][0])
                if nd < best_d:
                    best_d = nd
                    best_nid = nid
    if best_nid is not None:
        switch_nids.add(best_nid)
        snap_count += 1

print(f"  Total switch nodes: {len(switch_nids)} (snapped {snap_count} extra)")

# ── Step 4: Tag edges with track type and name ──
print("Building edge metadata from GeoJSON lines...", flush=True)

# Map: (from_nid, to_nid) -> { type, name }
# Service type codes: m=main, y=yard, s=siding, c=crossover, x=other
TYPE_MAP = {
    'yard': 'y', 'siding': 's', 'crossover': 'c',
    'spur': 'p', 'sand_drag': 'x', 'safety_siding': 's',
}

edge_meta = {}  # (nid_a, nid_b) -> (type_code, track_name)
lines_processed = 0

for f in features:
    if f['geometry']['type'] != 'LineString':
        continue
    props = f.get('properties', {})
    service = props.get('service', '')
    usage = props.get('usage', '')
    name = props.get('name', '')
    plines = props.get('passenger_lines', '')

    # Determine track type code
    if service in TYPE_MAP:
        tcode = TYPE_MAP[service]
    elif usage == 'main':
        tcode = 'm'
    elif usage == 'branch':
        tcode = 'b'
    elif usage == 'industrial':
        tcode = 'i'
    else:
        tcode = 'x'

    # For each consecutive pair of coordinates in this line
    coords = f['geometry']['coordinates']
    for i in range(len(coords) - 1):
        ka = nk(coords[i][0], coords[i][1])
        kb = nk(coords[i+1][0], coords[i+1][1])
        nid_a = coord_to_nid.get(ka)
        nid_b = coord_to_nid.get(kb)
        if nid_a is not None and nid_b is not None:
            edge_key = (min(nid_a, nid_b), max(nid_a, nid_b))
            edge_meta[edge_key] = (tcode, name[:60] if name else '')

    lines_processed += 1
    if lines_processed % 20000 == 0:
        print(f"  Processed {lines_processed} lines...", flush=True)

print(f"  Edge metadata for {len(edge_meta)} edges")

# ── Step 5: Add platform counts to stations ──
print("Adding platform counts...", flush=True)
# Build station code -> platform count from GeoJSON
platform_data = {}
for f in features:
    if f['geometry']['type'] != 'Point':
        continue
    p = f.get('properties', {})
    platforms = p.get('platforms')
    ref = p.get('ref', '')
    name = p.get('name', '')
    if platforms and (ref or name):
        try:
            pcount = int(platforms)
        except (ValueError, TypeError):
            continue
        if ref:
            platform_data[ref] = pcount
        if name:
            platform_data[name] = pcount

# Apply to stations
platform_added = 0
for st in stations:
    pcount = platform_data.get(st.get('code', '')) or platform_data.get(st.get('name', ''))
    if pcount:
        st['platforms'] = pcount
        platform_added += 1

print(f"  Added platform count to {platform_added} stations")

# ── Step 6: Build enriched adjacency list ──
print("Building enriched adjacency...", flush=True)
# New adj format: { "nodeId": [[targetId, dist, typeCode, trackName], ...] }
enriched_adj = {}
for nid_str, neighbors in adj.items():
    nid = int(nid_str)
    new_neighbors = []
    for nb in neighbors:
        target = nb[0]
        dist = nb[1]
        edge_key = (min(nid, target), max(nid, target))
        meta = edge_meta.get(edge_key, ('x', ''))
        new_neighbors.append([target, dist, meta[0], meta[1]])
    enriched_adj[nid_str] = new_neighbors

# ── Step 7: Write output ──
print("Writing rail_graph_enriched.json...", flush=True)
t2 = time.time()
output = {
    'nodes': nodes,
    'adj': enriched_adj,
    'stations': stations,
    'switches': sorted(switch_nids)
}
with open(f'{DIR}/rail_graph_enriched.json', 'w') as f:
    json.dump(output, f, separators=(',', ':'))

import os
fsize = os.path.getsize(f'{DIR}/rail_graph_enriched.json') / 1024 / 1024
print(f"  Output: {fsize:.1f} MB ({time.time()-t2:.1f}s)")
print(f"DONE — {len(switch_nids)} switches, {len(edge_meta)} edge metadata, {platform_added} platform stations")
