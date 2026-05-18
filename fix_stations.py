#!/usr/bin/env python3
"""
fix_stations.py — Fix station codes and platform assignments in rail_graph_enriched.json

Issues found:
1. 1,307 stations have numeric-only codes (e.g. "2", "7") — these are platform refs, not station codes
2. 2,758 stations missing codes entirely — many have codes available in OSM data
3. 1,584 stations have stop_positions but no numbered platform refs (like Varanasi Jn)
   — need to auto-assign platform numbers sequentially
4. Duplicate stations (multiple entries for same station name with different nids)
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

# ── Load data ──
print("Loading rail_graph_enriched.json...", flush=True)
t0 = time.time()
with open(f'{DIR}/rail_graph_enriched.json') as f:
    graph = json.load(f)
nodes = graph['nodes']
stations = graph['stations']
adj = graph['adj']
print(f"  {len(stations)} stations ({time.time()-t0:.1f}s)")

print("Loading india_rail_clean.geojson...", flush=True)
with open(f'{DIR}/india_rail_clean.geojson') as f:
    geo = json.load(f)
features = geo['features']
print(f"  {len(features)} features")

# ── Build spatial grid ──
CELL = 0.02
grid = defaultdict(list)
for i, n in enumerate(nodes):
    cx = int(n[0] / CELL)
    cy = int(n[1] / CELL)
    grid[(cx, cy)].append(i)

def find_nearest(lat, lng, max_km=0.1):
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

# ══════════════════════════════════════════
# FIX 1: Extract proper station codes from OSM
# ══════════════════════════════════════════
print("\n── FIX 1: Station codes from OSM ──", flush=True)

# Collect station codes from railway=station points (these are proper codes like BSB, PNBE etc)
osm_station_codes = {}  # name -> {code, lat, lng}
for f in features:
    if f['geometry']['type'] != 'Point': continue
    p = f.get('properties', {})
    rwy = p.get('railway', '')
    ref = p.get('ref', '')
    name = p.get('name', '')
    if rwy == 'station' and ref and not ref.isdigit() and len(ref) >= 2 and name:
        lng, lat = f['geometry']['coordinates']
        osm_station_codes[name] = {'code': ref, 'lat': lat, 'lng': lng}

# Also grab halt codes
for f in features:
    if f['geometry']['type'] != 'Point': continue
    p = f.get('properties', {})
    rwy = p.get('railway', '')
    ref = p.get('ref', '')
    name = p.get('name', '')
    if rwy == 'halt' and ref and not ref.isdigit() and len(ref) >= 2 and name:
        if name not in osm_station_codes:
            lng, lat = f['geometry']['coordinates']
            osm_station_codes[name] = {'code': ref, 'lat': lat, 'lng': lng}

print(f"  OSM station/halt codes available: {len(osm_station_codes)}")

# Count issues before fix
bad_numeric = sum(1 for s in stations if s.get('code') and s['code'].isdigit())
no_code = sum(1 for s in stations if not s.get('code'))
print(f"  Stations with numeric-only codes (platform refs): {bad_numeric}")
print(f"  Stations with no code: {no_code}")

# Apply fixes
codes_cleared = 0
codes_added = 0
for s in stations:
    # Clear numeric-only codes (these are platform refs, not station codes)
    if s.get('code') and s['code'].isdigit():
        s['code'] = ''
        codes_cleared += 1
    
    # Assign code from OSM if missing
    if not s.get('code'):
        osm = osm_station_codes.get(s['name'])
        if osm:
            # Verify it's close enough (within 5km)
            d = haversine(s['lat'], s['lng'], osm['lat'], osm['lng'])
            if d < 5.0:
                s['code'] = osm['code']
                codes_added += 1

print(f"  Cleared {codes_cleared} numeric codes")
print(f"  Added {codes_added} codes from OSM")

# ══════════════════════════════════════════
# FIX 2: Deduplicate stations
# ══════════════════════════════════════════
print("\n── FIX 2: Deduplicate stations ──", flush=True)

# Group by (name, code) — keep the entry with the most data
station_groups = defaultdict(list)
for i, s in enumerate(stations):
    key = (s['name'], s.get('code', ''))
    station_groups[key].append(i)

dupes_removed = 0
keep_indices = set()
for key, indices in station_groups.items():
    if len(indices) == 1:
        keep_indices.add(indices[0])
        continue
    
    # Score each: prefer one with code, platformNodes, sidingNodes
    def score(idx):
        s = stations[idx]
        sc = 0
        if s.get('code'): sc += 10
        if s.get('platformNodes'): sc += len(s['platformNodes'])
        if s.get('sidingNodes'): sc += 1
        return sc
    
    # Keep the best one, merge platform/siding data into it
    indices.sort(key=score, reverse=True)
    best_idx = indices[0]
    best = stations[best_idx]
    
    # Merge platformNodes and sidingNodes from duplicates
    for idx in indices[1:]:
        dup = stations[idx]
        if dup.get('platformNodes') and not best.get('platformNodes'):
            best['platformNodes'] = dup['platformNodes']
        if dup.get('sidingNodes') and not best.get('sidingNodes'):
            best['sidingNodes'] = dup['sidingNodes']
        if dup.get('code') and not best.get('code'):
            best['code'] = dup['code']
        dupes_removed += 1
    
    keep_indices.add(best_idx)

new_stations = [stations[i] for i in sorted(keep_indices)]
print(f"  Removed {dupes_removed} duplicate entries")
print(f"  Stations: {len(stations)} → {len(new_stations)}")

# ══════════════════════════════════════════
# FIX 3: Auto-assign platform numbers for unnamed stop_positions
# ══════════════════════════════════════════
print("\n── FIX 3: Auto-assign platform numbers ──", flush=True)

# Collect ALL stop_positions grouped by station name
stop_positions = defaultdict(list)  # name -> [(lat, lng, ref)]
for f in features:
    if f['geometry']['type'] != 'Point': continue
    p = f.get('properties', {})
    name = p.get('name', '')
    pt = p.get('public_transport', '')
    rwy = p.get('railway', '')
    if not name: continue
    if pt == 'stop_position' or rwy == 'stop':
        lng, lat = f['geometry']['coordinates']
        ref = p.get('ref', '')
        stop_positions[name].append({'lat': lat, 'lng': lng, 'ref': ref})

# For stations that have stop_positions but NO platformNodes yet, 
# auto-assign numbers if refs are missing
platforms_auto = 0
for s in new_stations:
    if s.get('platformNodes') and len(s['platformNodes']) > 0:
        continue  # already has platforms
    
    stops = stop_positions.get(s['name'], [])
    if len(stops) < 1:
        continue
    
    # Check if any stops have numeric refs
    numbered = [sp for sp in stops if sp['ref'] and sp['ref'].isdigit()]
    unnumbered = [sp for sp in stops if not sp['ref'] or not sp['ref'].isdigit()]
    
    # Sort all stops by position (latitude descending — platform 1 is usually nearest to station building)
    # This is a heuristic; actual order varies but sequential assignment is better than nothing
    all_stops = numbered + unnumbered
    
    # If we have some numbered ones, use those; for unnumbered, assign next numbers
    pf_nodes = []
    used_refs = set()
    
    # First, use numbered refs
    for sp in numbered:
        nid, d = find_nearest(sp['lat'], sp['lng'], max_km=0.1)
        if nid is not None:
            pf_nodes.append({'ref': sp['ref'], 'nid': nid, 'lat': round(sp['lat'], 5), 'lng': round(sp['lng'], 5)})
            used_refs.add(sp['ref'])
    
    # Then auto-assign numbers to unnumbered ones, sorted by position
    # Sort by distance from station center (perpendicular to track direction)
    unnumbered.sort(key=lambda sp: (sp['lat'], sp['lng']))
    next_num = max([int(r) for r in used_refs if r.isdigit()] + [0]) + 1
    
    for sp in unnumbered:
        nid, d = find_nearest(sp['lat'], sp['lng'], max_km=0.1)
        if nid is not None:
            ref = str(next_num)
            pf_nodes.append({'ref': ref, 'nid': nid, 'lat': round(sp['lat'], 5), 'lng': round(sp['lng'], 5)})
            next_num += 1
    
    if pf_nodes:
        pf_nodes.sort(key=lambda x: int(x['ref']))
        s['platformNodes'] = pf_nodes
        platforms_auto += 1

print(f"  Auto-assigned platforms for {platforms_auto} stations")

# ══════════════════════════════════════════
# Stats
# ══════════════════════════════════════════
final_with_code = sum(1 for s in new_stations if s.get('code'))
final_no_code = sum(1 for s in new_stations if not s.get('code'))
final_with_pf = sum(1 for s in new_stations if s.get('platformNodes'))
print(f"\n── Final stats ──")
print(f"  Stations: {len(new_stations)}")
print(f"  With code: {final_with_code}")
print(f"  Without code: {final_no_code}")
print(f"  With platform nodes: {final_with_pf}")

# Check specific stations
for name in ['Varanasi Junction', 'Allahabad Junction', 'New Delhi', 'Lucknow Charbagh', 'Lucknow Junction']:
    matches = [s for s in new_stations if s['name'] == name]
    for s in matches:
        pn = s.get('platformNodes', [])
        print(f"  {s['name']}: code={s.get('code','NONE')} platforms={len(pn)}")

# ── Write output ──
print("\nWriting updated rail_graph_enriched.json...", flush=True)
graph['stations'] = new_stations
t1 = time.time()
with open(f'{DIR}/rail_graph_enriched.json', 'w') as f:
    json.dump(graph, f, separators=(',', ':'))

import os
fsize = os.path.getsize(f'{DIR}/rail_graph_enriched.json') / 1024 / 1024
print(f"  Output: {fsize:.1f} MB ({time.time()-t1:.1f}s)")
print("DONE")
