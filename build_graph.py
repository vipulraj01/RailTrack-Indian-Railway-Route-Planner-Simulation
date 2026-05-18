import json, math, struct
from collections import defaultdict

print("Loading GeoJSON...", flush=True)
with open('/Users/vipulraj/Downloads/Tracks/india_rail_clean.geojson') as f:
    data = json.load(f)

features = data['features']
lines  = [f for f in features if f['geometry']['type'] == 'LineString']
points = [f for f in features if f['geometry']['type'] == 'Point' and (f.get('properties') or {}).get('name')]

print(f"Lines: {len(lines)}, Stations: {len(points)}", flush=True)

def haversine(lat1,lon1,lat2,lon2):
    R=6371; dlat=math.radians(lat2-lat1); dlon=math.radians(lon2-lon1)
    a=math.sin(dlat/2)**2+math.cos(math.radians(lat1))*math.cos(math.radians(lat2))*math.sin(dlon/2)**2
    return R*2*math.atan2(math.sqrt(a),math.sqrt(1-a))

PREC=5
def nk(lng,lat): return (round(lng,PREC),round(lat,PREC))

print("Building graph...", flush=True)
adj = defaultdict(list)
nodes = set()
for feat in lines:
    coords = feat['geometry']['coordinates']
    for i in range(len(coords)-1):
        a=nk(coords[i][0],coords[i][1]); b=nk(coords[i+1][0],coords[i+1][1])
        d=round(haversine(a[1],a[0],b[1],b[0]),3)
        adj[a].append((b,d)); adj[b].append((a,d))
        nodes.add(a); nodes.add(b)

print(f"Nodes: {len(nodes)}, Edges: {sum(len(v) for v in adj.values())}", flush=True)

node_list = sorted(nodes)
nid = {n:i for i,n in enumerate(node_list)}

print("Snapping stations...", flush=True)
node_arr = list(node_list)
stations=[]
for feat in points:
    p=feat.get('properties') or {}
    name=p.get('name',''); 
    if not name: continue
    lng,lat=feat['geometry']['coordinates']
    best=None; bd=999
    for nd in node_arr:
        d=haversine(lat,lng,nd[1],nd[0])
        if d<bd: bd=d; best=nd
    if bd<5:
        stations.append({'name':name,'code':p.get('ref',''),'lat':round(lat,5),'lng':round(lng,5),'nid':nid[best],'sd':round(bd,2)})

print(f"Snapped: {len(stations)}", flush=True)

print("Writing output...", flush=True)
out={'nodes':[[n[0],n[1]] for n in node_list],'adj':{nid[n]:[[nid[nb],d] for nb,d in neighbors] for n,neighbors in adj.items()},'stations':stations}
with open('/Users/vipulraj/Downloads/Tracks/rail_graph.json','w') as f:
    json.dump(out,f,separators=(',',':'))

import os
print(f"File: {os.path.getsize('/Users/vipulraj/Downloads/Tracks/rail_graph.json')/1024/1024:.1f} MB")
print("DONE")
