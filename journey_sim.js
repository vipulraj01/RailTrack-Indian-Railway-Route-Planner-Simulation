// ═══════════════════════════════════════════════════════════
//  JOURNEY SIMULATION ENGINE v2 — Platform-to-platform routing
//  with siding tracks for train parking
// ═══════════════════════════════════════════════════════════

let SWITCHES = null;
let journeyEvents = [];
let simState = { playing: false, speed: 1, progress: 0, animId: null, trainMarker: null, routeLL: [], startTime: 0, totalDist: 0, xoTrains: {}, liveMode: false, liveInterval: null, delayMode: false };
const SPEEDS = [1, 2, 5, 10, 20];
let speedIdx = 0;

// Selected platforms
let selPlatformFrom = null; // {ref, nid, lat, lng}
let selPlatformTo = null;

const TNAMES = { m: 'Main Line', b: 'Branch Line', y: 'Yard', s: 'Siding', c: 'Crossover', p: 'Spur', i: 'Industrial', x: 'Track' };
const TCOLORS = { m: '#00e5cc', b: '#5dade2', y: '#f39c12', s: '#e67e22', c: '#e74c3c', p: '#9b59b6', i: '#95a5a6', x: '#7f8c8d' };

// ── Platform Selection UI ──
function buildPlatformSelectors() {
  // Save current selections before rebuilding
  const savedFromRef = selPlatformFrom ? selPlatformFrom.ref : null;
  const savedToRef = selPlatformTo ? selPlatformTo.ref : null;

  // Only rebuild FROM selector if the station changed
  const existingFromSel = document.getElementById('pf-from');
  const existingToSel = document.getElementById('pf-to');

  // Check if FROM needs rebuild
  const fromWrap = document.getElementById('if')?.closest('.iw')?.parentNode;
  const needFromRebuild = !existingFromSel || (stFrom && stFrom.platformNodes && existingFromSel && existingFromSel.dataset.station !== stFrom.name);
  const needFromRemove = !stFrom || !stFrom.platformNodes || stFrom.platformNodes.length === 0;

  if (needFromRemove) {
    const old = existingFromSel?.closest('.pf-sel');
    if (old) old.remove();
  } else if (needFromRebuild && stFrom && stFrom.platformNodes && stFrom.platformNodes.length > 0) {
    const old = existingFromSel?.closest('.pf-sel');
    if (old) old.remove();
    const div = document.createElement('div');
    div.className = 'pf-sel';
    div.innerHTML = `<div class="il">◉ DEPARTURE PLATFORM</div>
      <select id="pf-from" class="pf-dd" data-station="${stFrom.name}" onchange="onPlatformSelect('from')">
        <option value="">Auto (nearest)</option>
        ${stFrom.platformNodes.map(p => `<option value="${p.ref}"${p.ref === savedFromRef ? ' selected' : ''}>${'Platform ' + p.ref}</option>`).join('')}
      </select>`;
    if (fromWrap) fromWrap.after(div);
    // Restore selection state
    if (savedFromRef) {
      selPlatformFrom = stFrom.platformNodes.find(p => p.ref === savedFromRef) || null;
    }
  }

  // Check if TO needs rebuild
  const needToRebuild = !existingToSel || (stTo && stTo.platformNodes && existingToSel && existingToSel.dataset.station !== stTo.name);
  const needToRemove = !stTo || !stTo.platformNodes || stTo.platformNodes.length === 0;
  const toWrap = document.getElementById('it')?.closest('.iw')?.parentNode;

  if (needToRemove) {
    const old = existingToSel?.closest('.pf-sel');
    if (old) old.remove();
  } else if (needToRebuild && stTo && stTo.platformNodes && stTo.platformNodes.length > 0) {
    const old = existingToSel?.closest('.pf-sel');
    if (old) old.remove();
    const div = document.createElement('div');
    div.className = 'pf-sel';
    div.innerHTML = `<div class="il">◉ ARRIVAL PLATFORM</div>
      <select id="pf-to" class="pf-dd" data-station="${stTo.name}" onchange="onPlatformSelect('to')">
        <option value="">Auto (nearest)</option>
        ${stTo.platformNodes.map(p => `<option value="${p.ref}"${p.ref === savedToRef ? ' selected' : ''}>${'Platform ' + p.ref}</option>`).join('')}
      </select>`;
    if (toWrap) toWrap.after(div);
    if (savedToRef) {
      selPlatformTo = stTo.platformNodes.find(p => p.ref === savedToRef) || null;
    }
  }
}

function onPlatformSelect(which) {
  const sel = document.getElementById(which === 'from' ? 'pf-from' : 'pf-to');
  if (!sel) return;
  const ref = sel.value;
  const st = which === 'from' ? stFrom : stTo;
  if (!ref || !st || !st.platformNodes) {
    if (which === 'from') selPlatformFrom = null; else selPlatformTo = null;
    return;
  }
  const pf = st.platformNodes.find(p => p.ref === ref);
  if (which === 'from') selPlatformFrom = pf || null;
  else selPlatformTo = pf || null;
}

// ── Journey Analysis ──
function analyzeJourney(path, from, to, totalDist) {
  journeyEvents = [];
  if (!ADJ || !path || path.length < 2) return journeyEvents;

  let cumDist = 0;
  let prevTrackType = '', prevTrackName = '';
  let switchCount = 0;

  // Departure
  const depPf = selPlatformFrom ? `Platform ${selPlatformFrom.ref}` : '';
  journeyEvents.push({
    type: 'depart', km: 0, station: from.name, code: from.code || '',
    platforms: from.platforms || null, platform: depPf, nodeIdx: 0
  });

  for (let i = 0; i < path.length - 1; i++) {
    const nA = path[i], nB = path[i + 1];
    const neighbors = ADJ[nA];
    let edgeDist = 0, trackType = 'x', trackName = '';
    if (neighbors) {
      for (const nb of neighbors) {
        if (nb[0] === nB) { edgeDist = nb[1]; trackType = nb[2] || 'x'; trackName = nb[3] || ''; break; }
      }
    }
    cumDist += edgeDist;

    if (SWITCHES && SWITCHES.has(nB)) {
      switchCount++;
      // Only log every Nth switch or those with track changes to avoid spam
      if (switchCount <= 5 || switchCount % 10 === 0) {
        journeyEvents.push({
          type: 'switch', km: Math.round(cumDist * 10) / 10, nodeIdx: i + 1,
          desc: 'Switch point #' + switchCount
        });
      }
    }

    if (trackType !== prevTrackType && prevTrackType !== '') {
      journeyEvents.push({
        type: 'track_change', km: Math.round(cumDist * 10) / 10, nodeIdx: i + 1,
        from: TNAMES[prevTrackType] || prevTrackType, to: TNAMES[trackType] || trackType,
        fromCode: prevTrackType, toCode: trackType
      });
    }

    if (trackName && trackName !== prevTrackName && prevTrackName !== '') {
      journeyEvents.push({
        type: 'line_change', km: Math.round(cumDist * 10) / 10, nodeIdx: i + 1,
        from: prevTrackName, to: trackName
      });
    }

    if (i > 0 && i < path.length - 2) {
      const st = STATIONS.find(s => s.nid === nB);
      if (st) {
        journeyEvents.push({
          type: 'station_pass', km: Math.round(cumDist * 10) / 10, nodeIdx: i + 1,
          station: st.name, code: st.code || '', platforms: st.platforms || null,
          hasSidings: !!(st.sidingNodes && st.sidingNodes.length > 0),
          sidingCount: st.sidingNodes ? st.sidingNodes.length : 0
        });
      }
    }
    prevTrackType = trackType; prevTrackName = trackName;
  }

  const arrPf = selPlatformTo ? `Platform ${selPlatformTo.ref}` : '';
  journeyEvents.push({
    type: 'arrive', km: Math.round(totalDist), station: to.name, code: to.code || '',
    platforms: to.platforms || null, platform: arrPf, nodeIdx: path.length - 1
  });

  return journeyEvents;
}

// ── Journey Panel ──
function buildJourneyPanel() {
  let old = document.getElementById('jp');
  if (old) old.remove();

  const jp = document.createElement('div');
  jp.id = 'jp';
  jp.className = 'jp';

  // Build platform info
  let pfInfo = '';
  if (selPlatformFrom || selPlatformTo) {
    pfInfo = `<div class="jstats" style="border-bottom:1px solid var(--border);padding-bottom:8px">
      ${selPlatformFrom ? `<div class="js-row"><span class="js-l">Depart</span><span class="js-v" style="color:#2ed573">Pf ${selPlatformFrom.ref}</span></div>` : ''}
      ${selPlatformTo ? `<div class="js-row"><span class="js-l">Arrive</span><span class="js-v" style="color:#ff4757">Pf ${selPlatformTo.ref}</span></div>` : ''}
    </div>`;
  }

  // Siding info for departure/arrival stations
  let sidingInfo = '';
  const fromSidings = stFrom && stFrom.sidingNodes ? stFrom.sidingNodes.length : 0;
  const toSidings = stTo && stTo.sidingNodes ? stTo.sidingNodes.length : 0;

  jp.innerHTML = `
    <div class="sec-head open" onclick="toggleSection(this)" style="border-bottom:none;padding-bottom:4px">Journey Simulation <span class="jbadge" id="jevt-count">0 events</span><span class="sec-arrow">▸</span></div>
    <div class="sec-body open">
    ${pfInfo}
    <div class="jctl">
      <button class="jbtn" id="j-play" onclick="simToggle()">▶ PLAY</button>
      <button class="jbtn jbtn-s" id="j-reset-live" onclick="simState.liveInterval ? liveSnapBack() : simReset()" style="background: ${simState.liveInterval ? 'rgba(46,204,113,0.25)' : ''}; color: ${simState.liveInterval ? '#2ecc71' : ''}">${simState.liveInterval ? '📡 LIVE' : '⟲'}</button>
      <button class="jbtn jbtn-s" id="j-delay-toggle" onclick="toggleCurrentDelay()" style="background: ${simState.delayMode ? 'rgba(243,156,18,0.25)' : ''}; color: ${simState.delayMode ? '#f39c12' : ''}; border-color: ${simState.delayMode ? '#f39c12' : ''}">🕒 DELAY</button>
      <button class="jbtn jbtn-s" id="j-solve-delay" onclick="toggleSolveDelay()" style="display: ${simState.delayMode ? 'block' : 'none'}; background: ${simState.solveDelayMode ? 'rgba(0,229,204,0.25)' : ''}; color: ${simState.solveDelayMode ? 'var(--teal)' : ''}; border-color: ${simState.solveDelayMode ? 'var(--teal)' : ''}">⚡ SOLVE DELAY</button>
    </div>
    <div style="display:flex; align-items:center; gap:8px; padding:6px 0;">
      <span style="font-size:10px; color:var(--text-light); white-space:nowrap;">Speed:</span>
      <input type="range" id="j-speed-slider" min="0" max="100" value="73" step="1" style="flex:1" oninput="simSpeedSlider(this.value)">
      <span id="j-speed-lbl" style="font-size:10px; color:var(--teal); min-width:65px; text-align:right; font-family:'JetBrains Mono',monospace;">1 sim hr/s</span>
    </div>
    <div class="jscrub-row">
      <div class="jprog-wrap" id="jprog-wrap"><div class="jprog-tooltip" id="jprog-tip">--:--</div><div class="jprog-track"><div class="jprog" id="jprog"><div class="jprog-thumb"></div></div></div></div>
      <div class="jscrub-time"><span id="jscrub-start">0 km</span><span id="jscrub-end">0 km</span></div>
    </div>
    <div class="jstats">
      <div class="js-row"><span class="js-l">Distance</span><span class="js-v" id="j-dist">0 km</span></div>
      <div class="js-row"><span class="js-l">Switches</span><span class="js-v" id="j-sw">0</span></div>
      <div class="js-row"><span class="js-l">Track Chg</span><span class="js-v" id="j-tc">0</span></div>
      <div class="js-row"><span class="js-l">Stations</span><span class="js-v" id="j-stn">0</span></div>
    </div>
    <div class="jstats" style="border-top:1px solid var(--border);padding-top:6px">
      <div class="js-row"><span class="js-l">⊞ Sidings (${stFrom ? stFrom.name.split(' ')[0] : ''})</span><span class="js-v" style="color:var(--amber)">${fromSidings}</span></div>
      <div class="js-row"><span class="js-l">⊞ Sidings (${stTo ? stTo.name.split(' ')[0] : ''})</span><span class="js-v" style="color:var(--amber)">${toSidings}</span></div>
    </div>
    <div class="jctl" style="gap:4px;padding-top:4px">
      <button class="jbtn jbtn-s" style="font-size:8px" onclick="showSidings('from')">Show ${stFrom ? stFrom.name.split(' ')[0] : ''} Sidings</button>
      <button class="jbtn jbtn-s" style="font-size:8px" onclick="showSidings('to')">Show ${stTo ? stTo.name.split(' ')[0] : ''} Sidings</button>
    </div>
    <div class="jevt-toggle" onclick="toggleEventLog()">
      <div class="tog" id="tg-evtlog"></div>
      <span class="jevt-toggle-label">Show All Events (Switches, Track Changes, Stations)</span>
    </div>
    <div class="jlog collapsed" id="jlog"></div>
    </div>
  `;
  const slot = document.getElementById('jp-slot');
  if (slot) slot.appendChild(jp);
  else { const rr = document.getElementById('rr'); rr.parentNode.insertBefore(jp, rr.nextSibling); }
}

function renderJourneyLog() {
  const log = document.getElementById('jlog');
  if (!log) return;
  const evtCount = document.getElementById('jevt-count');

  const sw = journeyEvents.filter(e => e.type === 'switch').length;
  const tc = journeyEvents.filter(e => e.type === 'track_change' || e.type === 'line_change').length;
  const stn = journeyEvents.filter(e => e.type === 'station_pass').length;

  document.getElementById('j-sw').textContent = sw;
  document.getElementById('j-tc').textContent = tc;
  document.getElementById('j-stn').textContent = stn;
  document.getElementById('j-dist').textContent = (simState.totalDist || 0) + ' km';
  if (evtCount) evtCount.textContent = journeyEvents.length + ' events';

  // Populate scrubber start/end labels
  const scrubStart = document.getElementById('jscrub-start');
  const scrubEnd = document.getElementById('jscrub-end');
  if (scrubStart) scrubStart.textContent = '0 km';
  if (scrubEnd) scrubEnd.textContent = (simState.totalDist || 0) + ' km';

  log.innerHTML = journeyEvents.map((e, i) => {
    let icon = '', color = '', text = '', sub = '';
    switch (e.type) {
      case 'depart':
        icon = '🟢'; color = '#2ed573'; text = `Depart: ${e.station}`;
        sub = e.platform || ''; break;
      case 'arrive':
        icon = '🔴'; color = '#ff4757'; text = `Arrive: ${e.station}`;
        sub = e.platform || ''; break;
      case 'switch':
        icon = '◆'; color = '#f39c12'; text = e.desc; sub = `${e.km} km`; break;
      case 'track_change':
        icon = '⇋'; color = '#e74c3c'; text = `${e.from} → ${e.to}`; sub = `${e.km} km`; break;
      case 'line_change':
        icon = '↔'; color = '#9b59b6'; text = `Line: ${e.to}`; sub = `${e.km} km`; break;
      case 'station_pass':
        icon = e.hasSidings ? '▣' : '▪'; color = '#ffb300';
        text = e.station + (e.code ? ' (' + e.code + ')' : '');
        sub = `${e.km} km` + (e.platforms ? ' · ' + e.platforms + 'pf' : '') + (e.hasSidings ? ' · ' + e.sidingCount + ' sidings' : '');
        break;
    }
    return `<div class="je" id="je-${i}" data-idx="${e.nodeIdx || 0}">
      <span class="je-ico" style="color:${color}">${icon}</span>
      <div class="je-body"><div class="je-txt">${text}</div>${sub ? `<div class="je-sub">${sub}</div>` : ''}</div>
      <span class="je-km">${e.km || 0}</span>
    </div>`;
  }).join('');

  log.querySelectorAll('.je').forEach(el => {
    el.onclick = () => {
      const idx = parseInt(el.dataset.idx) || 0;
      if (simState.routeLL[idx]) map.flyTo(simState.routeLL[idx], 14, { duration: 0.5 });
    };
  });
}

function toggleEventLog() {
  const log = document.getElementById('jlog');
  const tog = document.getElementById('tg-evtlog');
  if (!log) return;
  const isHidden = log.classList.contains('collapsed');
  log.classList.toggle('collapsed');
  if (tog) tog.classList.toggle('on', isHidden);

  // Also toggle detail markers on the map (switch points, colored track segments)
  if (simDetailLayer) {
    if (isHidden) {
      // Was hidden, now showing
      map.addLayer(simDetailLayer);
    } else {
      // Was visible, now hiding
      map.removeLayer(simDetailLayer);
    }
  }
}

// ── Show sidings on map ──
let sidingLayer = null;
function showSidings(which, directStation) {
  if (sidingLayer) { sidingLayer.remove(); sidingLayer = null; }
  // Accept direct station object for standalone lookup, or 'from'/'to' for journey panel
  const st = directStation || (which === 'from' ? stFrom : stTo);
  if (!st) return;

  sidingLayer = L.layerGroup().addTo(map);

  // Show siding/yard tracks
  if (st.sidingNodes) {
    for (const sd of st.sidingNodes) {
      const col = sd.type === 'y' ? '#f39c12' : '#e67e22';
      L.circleMarker([sd.lat, sd.lng], {
        radius: 5, fillColor: col, color: col, weight: 1, fillOpacity: 0.8
      }).bindTooltip(
        `<b>${sd.type === 'y' ? 'Yard' : 'Siding'} Track</b><br>${sd.dist}m from station<br>Node: ${sd.nid}`,
        { className: 'dtt', direction: 'top' }
      ).addTo(sidingLayer);
    }
  }

  // Show platform nodes
  if (st.platformNodes) {
    for (const pf of st.platformNodes) {
      L.circleMarker([pf.lat, pf.lng], {
        radius: 6, fillColor: '#2ed573', color: '#fff', weight: 2, fillOpacity: 0.9
      }).bindTooltip(
        `<b>Platform ${pf.ref}</b><br>Node: ${pf.nid}`,
        { className: 'dtt', direction: 'top' }
      ).addTo(sidingLayer);
    }
  }

  // Show station center marker
  L.circleMarker([st.lat, st.lng], {
    radius: 8, fillColor: '#ff6b35', color: '#fff', weight: 2, fillOpacity: 0.9
  }).bindTooltip(
    `<b>${st.name}</b>${st.code ? '<br>' + st.code : ''}<br>Platforms: ${st.platformNodes ? st.platformNodes.length : 'N/A'}<br>Sidings: ${st.sidingNodes ? st.sidingNodes.length : 'N/A'}`,
    { className: 'dtt', direction: 'top', permanent: true }
  ).addTo(sidingLayer);

  map.flyTo([st.lat, st.lng], 15, { duration: 0.8 });
}

// ── Color-coded route segments ──
let simDetailLayer = null; // separate layer for switch points & colored track segments

function renderColoredRoute(path) {
  lRoute.clearLayers();
  if (simDetailLayer) { map.removeLayer(simDetailLayer); simDetailLayer = null; }
  if (!path || path.length < 2) return;

  let segments = []; let curType = 'x', curCoords = [];
  for (let i = 0; i < path.length - 1; i++) {
    const nA = path[i], nB = path[i + 1];
    const ndA = NODES[nA], ndB = NODES[nB];
    let trackType = 'x';
    const neighbors = ADJ[nA];
    if (neighbors) { for (const nb of neighbors) { if (nb[0] === nB) { trackType = nb[2] || 'x'; break; } } }
    if (trackType !== curType && curCoords.length > 0) {
      segments.push({ type: curType, coords: [...curCoords] });
      curCoords = [curCoords[curCoords.length - 1]];
    }
    if (curCoords.length === 0) curCoords.push([ndA[1], ndA[0]]);
    curCoords.push([ndB[1], ndB[0]]);
    curType = trackType;
  }
  if (curCoords.length > 0) segments.push({ type: curType, coords: curCoords });

  const allLL = path.map(n => { const nd = NODES[n]; return [nd[1], nd[0]]; });
  
  const mainCol = simState.isShorten ? '#f39c12' : '#3498db';
  const mainDash = simState.isShorten ? '5, 10' : '';
  const mainWeight = simState.isShorten ? 4 : 3;

  // Base route glow — always visible
  L.polyline(allLL, { color: '#ff6b35', weight: 10, opacity: .08 }).addTo(lRoute);
  // Simple single-color route line — always visible
  L.polyline(allLL, { color: mainCol, weight: mainWeight, opacity: .9, dashArray: mainDash }).addTo(lRoute);

  // Keep the normal route visible as a faded line if shortcut is taken
  if (simState.originalTrace && simState.originalTrace.fullPath) {
    const pLL = simState.originalTrace.fullPath.map(n => { const nd = NODES[n]; return [nd[1], nd[0]]; });
    L.polyline(pLL, { color: '#3498db', weight: 3, opacity: 0.4 }).addTo(lRoute);
  } else if (simState.isShorten && simState.primaryTrace && simState.primaryTrace.fullPath) {
    const pLL = simState.primaryTrace.fullPath.map(n => { const nd = NODES[n]; return [nd[1], nd[0]]; });
    L.polyline(pLL, { color: '#3498db', weight: 3, opacity: 0.4 }).addTo(lRoute);
  }

  // Show the dashed shortcut option if it exists and the toggle is ON, and we haven't taken it yet!
  const isToggleOn = document.getElementById('sim-tg-shorten') && document.getElementById('sim-tg-shorten').classList.contains('on');
  if (!simState.isShorten && simState.hasShortcut && simState.altTrace && isToggleOn) {
    const altLL = simState.altTrace.fullPath.map(n => { const nd = NODES[n]; return [nd[1], nd[0]]; });
    L.polyline(altLL, { color: '#f39c12', weight: 4, opacity: 0.9, dashArray: '5, 10' }).addTo(lRoute);
  }

  // Detail layer — colored segments + switch points (hidden by default)
  simDetailLayer = L.layerGroup();
  for (const seg of segments) {
    const col = TCOLORS[seg.type] || '#7f8c8d';
    L.polyline(seg.coords, { color: col, weight: 3.5, opacity: .9 }).addTo(simDetailLayer);
  }

  if (SWITCHES) {
    for (const nid of path) {
      if (SWITCHES.has(nid)) {
        const nd = NODES[nid];
        L.circleMarker([nd[1], nd[0]], {
          radius: 3, fillColor: '#f39c12', color: '#f39c12', weight: 1, fillOpacity: 0.8
        }).bindTooltip('Switch Point', { className: 'dtt', direction: 'top' }).addTo(simDetailLayer);
      }
    }
  }
  // Don't add to map by default — user can toggle via "Show All Events"
  simState.routeLL = allLL;
}

// ── Train Animation ──
function createTrainMarker() {
  if (simState.liveMode) return; // Don't create start-position marker in live mode
  if (simState.trainMarker) { simState.trainMarker.remove(); simState.trainMarker = null; }
  if (!simState.routeLL || simState.routeLL.length === 0) return;
  simState.trainMarker = L.marker(simState.routeLL[0], {
    icon: L.divIcon({ html: `<div class="train-dot-wrap"><div class="train-dot"></div><div class="train-ring"></div><div class="train-ring"></div><div class="train-ring"></div></div>`, className: 'train-marker', iconSize: [28, 28], iconAnchor: [14, 14] }),
    zIndexOffset: 1000
  }).addTo(map);
}

function getPositionAtProgress(p) {
  const ll = simState.routeLL;
  if (!ll || ll.length < 2) return ll ? ll[0] : null;
  let dists = [0];
  for (let i = 1; i < ll.length; i++) {
    dists.push(dists[i - 1] + Math.sqrt((ll[i][0] - ll[i - 1][0]) ** 2 + (ll[i][1] - ll[i - 1][1]) ** 2));
  }
  const targetD = p * dists[dists.length - 1];
  for (let i = 1; i < dists.length; i++) {
    if (dists[i] >= targetD) {
      const t = (dists[i] - dists[i - 1]) > 0 ? (targetD - dists[i - 1]) / (dists[i] - dists[i - 1]) : 0;
      return [ll[i - 1][0] + (ll[i][0] - ll[i - 1][0]) * t, ll[i - 1][1] + (ll[i][1] - ll[i - 1][1]) * t];
    }
  }
  return ll[ll.length - 1];
}

function getDistanceArray() {
  const ll = simState.routeLL;
  let dists = [0];
  if (!ll) return dists;
  for (let i = 1; i < ll.length; i++) {
    dists.push(dists[i - 1] + Math.sqrt((ll[i][0] - ll[i - 1][0]) ** 2 + (ll[i][1] - ll[i - 1][1]) ** 2));
  }
  return dists;
}

function getNodeIndexAtProgress(p) {
  const ll = simState.routeLL;
  if (!ll || ll.length < 2) return 0;
  const dists = getDistanceArray();
  const targetD = p * dists[dists.length - 1];
  for (let i = 1; i < dists.length; i++) { if (dists[i] >= targetD) return i - 1; }
  return ll.length - 1;
}

function simToggle() { simState.playing ? simPause() : simPlay(); }

function simPlay() {
  if (!simState.routeLL || simState.routeLL.length < 2) return;
  if (!simState.trainMarker) createTrainMarker();
  simState.playing = true;

  if (simState.mode === 'timetable') {
    simState.lastRealTime = performance.now();
    if (!simState.speedMult) simState.speedMult = 3600; // Default to 1 hr/s if not set
    
    // Live mode: shift keyframes by delay and start from current real time
    if (simState.liveInterval && simState.liveDelay !== undefined && simState.keyframes && simState.keyframes.length > 0) {
      // Build delayed keyframes (original scheduled + delay offset)
      if (!simState.originalKeyframes) {
        simState.originalKeyframes = simState.keyframes.map(k => ({...k}));
      }
      const delayMins = simState.liveDelay;
      simState.keyframes = simState.originalKeyframes.map(k => ({...k, t: k.t + delayMins}));
      simState.ttStartTime = simState.keyframes[0].t;
      simState.ttEndTime = simState.keyframes[simState.keyframes.length - 1].t;
      
      // Set current time to actual real time relative to the selected start date
      // ONLY if we haven't already sought to a specific time via the slider
      if (simState.ttCurrentTime === undefined || simState.ttCurrentTime >= simState.ttEndTime || simState.ttCurrentTime === simState.ttStartTime) {
        const now = new Date();
        const tDateStr = document.getElementById('live-delay-date').value;
        const startDate = new Date(tDateStr + "T00:00:00");
        const diffMs = now - startDate;
        simState.ttCurrentTime = diffMs / 60000;
      }
      
      simState.livePlayMode = true;
      // syncXoTrains will be called in animLoop
    } else if (simState.ttCurrentTime === undefined || simState.ttCurrentTime >= simState.ttEndTime) {
      simState.ttCurrentTime = simState.ttStartTime;
    }
  } else {
    simState.startTime = performance.now() - (simState.progress * 30000 / simState.speed);
  }

  document.getElementById('j-play').textContent = '⏸ PAUSE';
  document.getElementById('j-play').style.background = 'linear-gradient(135deg,#e74c3c,#c0392b)';
  animLoop();
}

function simPause() {
  simState.playing = false;
  if (simState.animId) { cancelAnimationFrame(simState.animId); simState.animId = null; }
  document.getElementById('j-play').textContent = '▶ PLAY';
  document.getElementById('j-play').style.background = '';
}

function simReset() {
  simPause(); simState.progress = 0;
  if (simState.mode === 'timetable' && simState.keyframes && simState.keyframes.length > 0) {
    simState.ttCurrentTime = simState.ttStartTime;
    const clock = document.getElementById('sim-clock');
    if (clock && !simState.liveInterval) clock.textContent = formatTtTime(simState.ttStartTime);
  }
  const pb = document.getElementById('jprog'); if (pb) pb.style.width = '0%';
  if (simState.trainMarker && simState.routeLL.length > 0 && !simState.liveInterval) simState.trainMarker.setLatLng(simState.routeLL[0]);
  document.querySelectorAll('.je').forEach(el => el.classList.remove('je-active', 'je-passed'));
  syncXoTrains();
}

async function toggleCurrentDelay() {
  if (simState.mode !== 'timetable') {
    alert("Delay simulation is only available in Timetable mode.");
    return;
  }

  simState.delayMode = !simState.delayMode;
  const btn = document.getElementById('j-delay-toggle');
  if (btn) {
    btn.style.background = simState.delayMode ? 'rgba(243,156,18,0.25)' : '';
    btn.style.color = simState.delayMode ? '#f39c12' : '';
    btn.style.borderColor = simState.delayMode ? '#f39c12' : '';
  }

  if (simState.delayMode) {
    await applyAverageDelay();
  } else {
    // Restore original keyframes
    if (simState.originalKeyframes) {
      simState.keyframes = simState.originalKeyframes.map(k => ({ ...k }));
      simState.ttStartTime = simState.keyframes[0].t;
      simState.ttEndTime = simState.keyframes[simState.keyframes.length - 1].t;
    }
  }

  // Update clock and marker
  simSeekTo(simState.progress);
  const feedPanel = document.getElementById('live-delay-feed');
  if (feedPanel && !simState.delayMode) feedPanel.style.display = 'none';
  const pPanel = document.getElementById('priority-panel');
  const tPanel = document.getElementById('traffic-crossings-panel');
  // Panels remain visible permanently per user request
  const solveBtn = document.getElementById('j-solve-delay');
  if (solveBtn) solveBtn.style.display = simState.delayMode ? 'block' : 'none';
  if (!simState.delayMode) simState.solveDelayMode = false;
}

function toggleSolveDelay() {
  simState.solveDelayMode = !simState.solveDelayMode;
  const btn = document.getElementById('j-solve-delay');
  if (btn) {
    btn.style.background = simState.solveDelayMode ? 'rgba(0,229,204,0.25)' : '';
    btn.style.color = simState.solveDelayMode ? 'var(--teal)' : '';
    btn.style.borderColor = simState.solveDelayMode ? 'var(--teal)' : '';
  }
  
  const solverBox = document.getElementById('solver-decisions-box');
  // Solver Box remains visible permanently per user request
  
  if (simState.solveDelayMode) {
    // Reset solver tracking state
    simState.solverTotalRecovered = 0;
    simState.lastRecoveryLog = 0;
    simState.solverFullyRecovered = false;
    simState.isSprinting = false;
    simState.lastSprintProgress = undefined;
    
    addDecisionLog("Tactical Delay Solver Activated. Recovering delay via MPS sprint...", 'info');
    // Run initial solver scan
    runDelaySolverScan();
  } else {
    addDecisionLog("Delay Solver Deactivated. Resuming standard operations.", 'info');
    // Clear solver list
    const list = document.getElementById('solver-list');
    if (list) list.innerHTML = '<div class="solver-empty">Enable SOLVE DELAY to generate tactical orders</div>';
  }
}

async function fetchTrainPriority(trainNum) {
  if (!trainNum) return null;
  try {
    const date = document.getElementById('live-delay-date')?.value || new Date().toISOString().split('T')[0];
    const baseUrl = (typeof ROUTE_API !== 'undefined') ? ROUTE_API.replace('/api/train-route', '') : 'http://localhost:8082';
    console.log(`⚡ [PriorityEngine] Fetching for ${trainNum} on ${date}...`);
    
    const resp = await fetch(`${baseUrl}/api/priority-score?train=${trainNum}&date=${date}`);
    const json = await resp.json();
    
    if (json.success) {
      if (!simState.priorityData) simState.priorityData = {};
      simState.priorityData[trainNum] = json;
      console.log(`✅ [PriorityEngine] Data received for ${trainNum}:`, json);
      return json;
    } else {
      console.warn(`⚠️ [PriorityEngine] API returned error for ${trainNum}:`, json.error);
    }
  } catch (e) {
    console.error("❌ [PriorityEngine] Fetch failed for", trainNum, e);
  }
  return null;
}

function getCurrentSimDistance() {
  if (!simState.keyframes || simState.keyframes.length === 0) return 0;
  const t = simState.ttCurrentTime;
  const kf = simState.keyframes;
  if (t <= kf[0].t) return kf[0].d;
  if (t >= kf[kf.length - 1].t) return kf[kf.length - 1].d;
  for (let i = 0; i < kf.length - 1; i++) {
    if (t >= kf[i].t && t <= kf[i+1].t) {
      const span = kf[i+1].t - kf[i].t;
      if (span <= 0) return kf[i].d;
      const p = (t - kf[i].t) / span;
      return kf[i].d + p * (kf[i+1].d - kf[i].d);
    }
  }
  return 0;
}

function updatePriorityFeed() {
  const log = document.getElementById('priority-log');
  const mainScore = document.getElementById('p-main-score');
  const mainTier = document.getElementById('p-main-tier');
  if (!log || !simState.delayMode) return;

  const mainTrainNum = simState.ttData?.train_number || simState.simNum;
  if (!simState.priorityData) simState.priorityData = {};
  
  const mainP = simState.priorityData[mainTrainNum];
  if (mainP) {
    if (mainScore) mainScore.textContent = mainP.score;
    if (mainTier) mainTier.textContent = mainP.tier;
  } else {
    if (mainTrainNum && !simState.priorityFetching) {
      simState.priorityFetching = true;
      fetchTrainPriority(mainTrainNum).then(() => {
        simState.priorityFetching = false;
        updatePriorityFeed();
      });
    }
  }

  const entries = [];
  const processed = new Set();
  
  const currentD = getCurrentSimDistance();
  const radarRange = 40; // 40km radar

  for (const code in simState.xoEvents) {
    let stWp = simState.stations[code];
    if (!stWp) {
      const altCode = code.toUpperCase().trim();
      stWp = simState.stations[altCode];
    }
    if (!stWp || stWp.d === undefined) continue;
    
    const stationD = stWp.d;
    const arrT = parseTtTime(stWp.tt.arrival, stWp.tt.day);
    if (isNaN(stationD)) continue;

    const distDiff = stationD - currentD;
    const isCrossed = currentD >= stationD;
    const isCrossing = !isCrossed && Math.abs(distDiff) < 0.2; // Within 200m

    // Filter Logic:
    // - If it's NOT crossed yet, only show if within radar (40km)
    // - If it IS crossed, ALWAYS SHOW IT (persistent history)
    if (!isCrossed && distDiff > radarRange) continue;

    const evs = simState.xoEvents[code];
    evs.forEach(ev => {
      const key = `${code}_${ev.train_number}`;
      if (processed.has(key)) return;
      processed.add(key);

      const xoP = simState.priorityData?.[ev.train_number];
      const xoScore = xoP ? xoP.score : '--';
      
      let statusText = 'APPROACHING';
      let statusColor = 'var(--amber)';
      let borderStyle = 'border-left: 3px solid var(--amber); background: rgba(255,179,0,0.05);';
      let distInfo = `<span style="color:var(--amber); font-size:9px; margin-left:8px;">${(distDiff * 1000).toFixed(0)}m to go</span>`;

      if (isCrossed) {
        statusText = 'CROSSED';
        statusColor = 'var(--green)';
        borderStyle = 'border-left: 3px solid var(--green); background: rgba(46,213,115,0.03);';
        distInfo = `<span style="color:var(--green); font-size:9px; margin-left:8px;">SUCCESS</span>`;
      } else if (isCrossing) {
        statusText = 'CROSSING';
        statusColor = 'var(--teal)';
        borderStyle = 'border-left: 3px solid var(--teal); background: rgba(0,229,204,0.08);';
        distInfo = `<span style="color:var(--teal); font-size:9px; margin-left:8px; font-weight:bold;">NOW</span>`;
      }

      entries.push({
        d: stationD,
        isCrossed: isCrossed,
        html: `
          <div class="p-entry" style="${borderStyle}">
            <div class="p-time">
              <span>${formatTtTime(arrT)} @ ${code} ${distInfo}</span>
              <span style="color:${statusColor}; font-weight:bold;">${statusText}</span>
            </div>
            <div class="p-msg">
              ${isCrossed ? 'Crossed' : (isCrossing ? 'Crossing' : 'Detecting')} <b>${ev.train_number}</b> 
              <span class="p-vs">VS</span>
              Score: <b style="color:var(--amber)">${xoScore}</b>
            </div>
          </div>
        `
      });
    });
  }

  if (entries.length === 0) {
    log.innerHTML = '<div style="padding:15px; color:var(--dim); font-size:10px; text-align:center;">SCANNING LIVE TRACKS...</div>';
    return;
  }

  // Stable Sort: Order by station distance along the journey.
  // This ensures trains "stay where they are" in the timeline list.
  const sortedEntries = entries.sort((a, b) => a.d - b.d);
  
  log.innerHTML = sortedEntries.slice(0, 50).map(e => e.html).join('');
}

async function syncAllXoPriorities() {
  const btn = document.getElementById('p-sync-all');
  if (!btn || !simState.xoEvents) return;
  
  const originalText = btn.textContent;
  btn.textContent = 'SYNCING...';
  btn.classList.add('loading');

  const trainNums = new Set();
  // Include main train
  if (simState.ttData?.train_number) trainNums.add(simState.ttData.train_number);
  
  // Include all XO trains from events
  for (const code in simState.xoEvents) {
    simState.xoEvents[code].forEach(ev => {
      if (ev.train_number) trainNums.add(ev.train_number);
    });
  }

  const promises = Array.from(trainNums).map(num => fetchTrainPriority(num));
  
  try {
    await Promise.all(promises);
    updatePriorityFeed();
    // Refresh solver decisions if active
    if (simState.solveDelayMode) runDelaySolverScan();
    btn.textContent = 'SYNC COMPLETE';
    setTimeout(() => {
      btn.textContent = originalText;
      btn.classList.remove('loading');
    }, 2000);
  } catch (e) {
    console.error("Sync failed:", e);
    btn.textContent = 'SYNC FAILED';
    btn.classList.remove('loading');
    setTimeout(() => btn.textContent = originalText, 2000);
  }
}

function updateLiveFeed() {
  const feed = document.getElementById('live-feed-log');
  if (!feed || !simState.delayMode || !simState.keyframes) return;

  const entries = [];
  const processed = new Set();

  for (let i = 0; i < simState.keyframes.length; i++) {
    const k = simState.keyframes[i];
    if (k.t > simState.ttCurrentTime) break;
    if (!k.wp || !k.wp.tt) continue;

    const stName = k.wp.st?.name || k.wp.name || 'Station';
    const stCode = k.wp.st?.code || k.wp.code || '';
    
    // Determine if arrival or departure keyframe
    const arrT = parseTtTime(k.wp.tt.arrival, k.wp.tt.day);
    const isArr = k.t === (arrT + (k.delayAmount || 0));
    const type = isArr ? 'ARRIVED' : 'DEPARTED';
    const key = `${stCode}_${type}`;

    if (processed.has(key)) continue;
    processed.add(key);

    const delay = k.delayAmount || 0;
    const delayClass = delay > 0 ? 'late' : 'ontime';
    const delayTxt = delay > 0 ? `${delay} min delay` : 'on time';

    entries.push({
      t: k.t,
      html: `
        <div class="feed-entry">
          <div class="feed-time">
            <span>${formatTtTime(k.t)}</span>
            <span>${stCode}</span>
          </div>
          <div class="feed-msg">
            ${type} at <b>${stName}</b>
            <span class="feed-delay ${delayClass}">(${delayTxt})</span>
          </div>
        </div>
      `
    });
  }

  if (entries.length === 0) {
    feed.innerHTML = '<div style="padding:15px; color:var(--dim); font-size:10px; text-align:center;">WAITING FOR NEXT STATION...</div>';
    return;
  }

  entries.sort((a, b) => b.t - a.t);
  feed.innerHTML = entries.slice(0, 10).map(e => e.html).join('');
}

async function applyAverageDelay() {
  const trainNumRaw = document.getElementById('sim-tr-num')?.value || 
                   document.getElementById('train-num')?.value || 
                   simState.ttData?.train_number;
  if (!trainNumRaw) return;
  const trainNum = String(trainNumRaw).trim();

  try {
    const btn = document.getElementById('j-delay-toggle');
    if (btn) btn.textContent = '⌛ ...';

    const date = document.getElementById('live-delay-date')?.value || new Date().toISOString().split('T')[0];
    const url = `http://localhost:8082/api/current-delay?train=${trainNum}&date=${date}`;
    console.log(`📡 [Simulation] Fetching live delays: ${url}`);
    
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Server responded with ${resp.status}`);
    
    const text = await resp.text();
    if (!text) throw new Error("Empty response from delay API server");
    
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      console.error("JSON Parse Error. Raw text:", text);
      throw new Error("Invalid JSON response from delay API server");
    }

    if (json.success && json.data && json.data.route) {
      if (json.is_average_fallback) {
        console.warn("⚠️ Using historical average delay data as fallback.");
        addDecisionLog("NOTICE: Live feed unavailable. Using historical average delay data.", 'info');
      }
      const delays = json.data.route;
      
      // Store original keyframes if not already stored
      if (!simState.originalKeyframes) {
        simState.originalKeyframes = simState.keyframes.map(k => ({ ...k }));
      }

      // Map delay by station code
      const delayMap = {};
      delays.forEach(d => {
        delayMap[d.stationCode] = {
          arr: parseInt(d.delayArrivalMinutes) || 0,
          dep: parseInt(d.delayDepartureMinutes) || 0
        };
      });

      // Apply delays to keyframes with propagation
      let lastKnownDelay = 0;
      simState.keyframes = simState.originalKeyframes.map(k => {
        const newK = { ...k };
        const d = delayMap[k.wp?.code];
        
        if (d) {
          const arrT = parseTtTime(k.wp.tt.arrival, k.wp.tt.day);
          if (k.t === arrT) {
            newK.delayAmount = d.arr;
          } else {
            newK.delayAmount = d.dep;
          }
          lastKnownDelay = newK.delayAmount;
        } else {
          newK.delayAmount = lastKnownDelay;
        }
        
        newK.t += newK.delayAmount;
        newK.isDelayed = true;
        return newK;
      });

      // Recalculate start/end times
      simState.ttStartTime = simState.keyframes[0].t;
      simState.ttEndTime = simState.keyframes[simState.keyframes.length - 1].t;
      
      if (btn) btn.textContent = '🕒 DELAY';
      const feedPanel = document.getElementById('live-delay-feed');
      if (feedPanel) feedPanel.style.display = 'block';
      const pPanel = document.getElementById('priority-panel');
      const tPanel = document.getElementById('traffic-crossings-panel');
      if (pPanel) pPanel.style.display = 'block';
      if (tPanel) tPanel.style.display = 'block';
      
      fetchTrainPriority(trainNum).then(() => {
        updatePriorityFeed();
      });
      updateLiveFeed();
    } else {
      throw new Error(json.error || "No delay data found for this train");
    }
  } catch (err) {
    console.error("Failed to apply average delay:", err);
    alert("Simulation Delay Error: " + err.message);
    simState.delayMode = false;
    const feedPanel = document.getElementById('live-delay-feed');
    if (feedPanel) feedPanel.style.display = 'none';
    const pPanel = document.getElementById('priority-panel');
    const tPanel = document.getElementById('traffic-crossings-panel');
    // Panels remain visible permanently
    const btn = document.getElementById('j-delay-toggle');
    if (btn) {
      btn.textContent = '🕒 DELAY';
      btn.style.background = '';
      btn.style.color = '';
      btn.style.borderColor = '';
    }
  }
}

function simSpeedSlider(val) {
  // Map 0-100 to exponential scale (1x to 72000x)
  let mult = Math.pow(72000, val / 100);
  simState.speedMult = mult;
  simState.speed = mult / 3600; // Synchronize for non-timetable modes
  
  let txt = "";
  if (mult < 60) txt = Math.round(mult) + "× real time";
  else if (mult < 3600) txt = Math.round(mult / 60) + " sim mins/s";
  else txt = (mult / 3600).toFixed(1) + " sim hrs/s";
  
  const lbl = document.getElementById('j-speed-lbl');
  if (lbl) lbl.textContent = txt;

  // Adjust startTime to keep progress smooth for non-timetable modes
  if (simState.playing && simState.mode !== 'timetable') {
    simState.startTime = performance.now() - (simState.progress * 30000 / simState.speed);
  }
}

function animLoop() {
  if (!simState.playing) return;

  let mapProgress = 0;
  if (simState.mode === 'timetable') {
    const now = performance.now();
    const dtReal = now - simState.lastRealTime;
    simState.lastRealTime = now;

    // Set default if not exists
    if (!simState.speedMult) simState.speedMult = 3600;

    // simState.speedMult represents how many simulation seconds pass per real second
    // dtSim is in minutes
    const dtSim = (dtReal / 1000) * (simState.speedMult / 60);
    simState.ttCurrentTime += dtSim;

    if (simState.ttCurrentTime > simState.ttEndTime) {
      simState.ttCurrentTime = simState.ttEndTime;
      simState.progress = 1;
    } else {
      simState.progress = (simState.ttCurrentTime - simState.ttStartTime) / Math.max(1, simState.ttEndTime - simState.ttStartTime);
    }

    const clock = document.getElementById('sim-clock');
    if (clock && (!simState.liveInterval || simState.livePlayMode)) {
      if (simState.livePlayMode) {
        // Show delayed timetable time during live playback
        clock.textContent = `▶ ${formatTtTime(simState.ttCurrentTime)} (+${simState.liveDelay || 0}m delay)`;
      } else if (simState.delayMode) {
        // Find current delay from keyframes
        let currentDelay = 0;
        const kf = simState.keyframes;
        for (let i = 0; i < kf.length - 1; i++) {
          if (simState.ttCurrentTime >= kf[i].t && simState.ttCurrentTime <= kf[i + 1].t) {
            currentDelay = kf[i].delayAmount || 0;
            break;
          }
        }
        // Store current delay for reference elsewhere
        simState.currentDelay = currentDelay;
        
        if (simState.solveDelayMode && currentDelay > 0) {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (+${Math.round(currentDelay)}m delay ↓ SOLVING)`;
          clock.style.color = 'var(--teal)';
        } else if (currentDelay <= 0 && simState.solveDelayMode) {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (ON TIME ✓)`;
          clock.style.color = 'var(--green)';
        } else {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (+${Math.round(currentDelay)}m current delay)`;
          clock.style.color = '';
        }
      } else {
        clock.textContent = formatTtTime(simState.ttCurrentTime);
        clock.style.color = '';
      }
    }
    
    if (simState.delayMode) {
      updateLiveFeed();
      updatePriorityFeed();
    }
    
    // Run solver recovery tick if active
    if (simState.solveDelayMode && simState.delayMode) {
      solverRecoveryTick(dtSim);
    }
    
    let targetD = 0;
    const kf = simState.keyframes;
    for (let i = 0; i < kf.length - 1; i++) {
      if (simState.ttCurrentTime >= kf[i].t && simState.ttCurrentTime <= kf[i + 1].t) {
        const span = Math.max(0.001, kf[i + 1].t - kf[i].t);
        const p = (simState.ttCurrentTime - kf[i].t) / span;
        targetD = kf[i].d + p * (kf[i + 1].d - kf[i].d);
        break;
      }
    }
    if (simState.ttCurrentTime >= kf[kf.length - 1].t) targetD = kf[kf.length - 1].d;

    const dists = getDistanceArray();
    const maxD = dists[dists.length - 1];
    mapProgress = targetD / Math.max(0.001, maxD);
  } else {
    const elapsed = performance.now() - simState.startTime;
    const fallbackSpeed = simState.speedMult ? simState.speedMult / 3600 : 1;
    simState.progress = Math.min(elapsed / (30000 / fallbackSpeed), 1);
    mapProgress = simState.progress;
  }

  const pos = getPositionAtProgress(mapProgress);
  if (pos && simState.trainMarker && (!simState.liveInterval || simState.livePlayMode)) simState.trainMarker.setLatLng(pos);

  if (simState.mode === 'timetable') {
    syncXoTrains();
    simOvertakeCheck();
  }

  const pb = document.getElementById('jprog'); if (pb) pb.style.width = (simState.progress * 100) + '%';

  const nodeIdx = getNodeIndexAtProgress(mapProgress);
  
  const isShortenToggleOn = document.getElementById('sim-tg-shorten') && document.getElementById('sim-tg-shorten').classList.contains('on');

  if (simState.shortcutNodeIdx !== -1 && simState.activeShortcut) {
    const promptIdx = simState.activeShortcut.promptIdx;
    if (nodeIdx < promptIdx) {
      simState.shortcutPassed = false;
      simState.shortcutPrompted = false;
    } else if (nodeIdx >= promptIdx) {
      if (!simState.shortcutPassed) {
        simState.shortcutPassed = true;
        if (isShortenToggleOn) {
          simState.shortcutPrompted = true;
          simPause();
          showShortcutPrompt();
          return;
        }
      }
    }
  }

  let activeEl = null;
  document.querySelectorAll('.je').forEach(el => {
    const eidx = parseInt(el.dataset.idx) || 0;
    el.classList.toggle('je-passed', eidx <= nodeIdx);
    el.classList.remove('je-active');
    if (eidx <= nodeIdx) activeEl = el;
  });
  if (activeEl) {
    activeEl.classList.add('je-active'); activeEl.classList.remove('je-passed');
    activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  if (simState.progress >= 1) { simPause(); return; }
  simState.animId = requestAnimationFrame(animLoop);
}

// ── Main integration ──
function onRouteComputed(path, from, to, dist) {
  simState.mode = 'normal';
  simState.totalDist = Math.round(dist);
  simState.progress = 0; simState.playing = false;
  renderColoredRoute(path);
  analyzeJourney(path, from, to, dist);
  buildJourneyPanel();
  renderJourneyLog();
  createTrainMarker();
  setTimeout(initScrubber, 50);
}

function parseTtTime(timeStr, day) {
  if (!timeStr || !timeStr.includes(':')) return null;
  const parts = timeStr.split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = (parseInt(day, 10) || 1) - 1;
  return d * 24 * 60 + h * 60 + m;
}

function formatTtTime(mins) {
  if (mins == null || isNaN(mins)) return "--:--";
  const d = Math.floor(mins / (24 * 60)) + 1;
  const h = Math.floor((mins % (24 * 60)) / 60);
  const m = Math.floor(mins % 60);
  return `Day ${d}, ${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function onTimetableRouteComputed(path, targetWaypoints, dist, num, ttData, primaryTrace, altTrace, hasShortcut, savedKm, isShorten, preserveTime = false) {
  let savedTime = simState.ttCurrentTime;
  let savedD = 0;
  if (preserveTime && savedTime !== undefined && simState.keyframes && simState.keyframes.length > 0) {
    const kf = simState.keyframes;
    for (let i = 0; i < kf.length - 1; i++) {
      if (savedTime >= kf[i].t && savedTime <= kf[i+1].t) {
        const span = Math.max(0.001, kf[i+1].t - kf[i].t);
        const p = (savedTime - kf[i].t) / span;
        savedD = kf[i].d + p * (kf[i+1].d - kf[i].d);
        break;
      }
    }
    if (savedTime >= kf[kf.length - 1].t) savedD = kf[kf.length - 1].d;
  }
  
  simState.mode = 'timetable';
  simState.isShorten = isShorten;
  simState.totalDist = Math.round(dist);
  simState.progress = 0;
  simState.playing = false;
  simState.delayMode = false;
  simState.originalKeyframes = null;

  stFrom = targetWaypoints[0].st || targetWaypoints[0];
  stTo = targetWaypoints[targetWaypoints.length - 1].st || targetWaypoints[targetWaypoints.length - 1];

  renderColoredRoute(path);
  analyzeJourney(path, targetWaypoints[0].st || targetWaypoints[0], targetWaypoints[targetWaypoints.length - 1].st || targetWaypoints[targetWaypoints.length - 1], dist);
  buildJourneyPanel();

  const sh = document.getElementById('jp').querySelector('.sec-head');
  if (sh) sh.innerHTML = `Timetable Simulation: ${num} <span class="jbadge" id="jevt-count">0 events</span><span class="sec-arrow">▸</span>`;

  const dists = getDistanceArray();
  let keyframes = [];
  let lastIdx = 0;

  for (const wp of targetWaypoints) {
    let idx = -1;
    for (let i = lastIdx; i < path.length; i++) {
      if (wp.targetNids && wp.targetNids.some(t => String(t) === String(path[i]))) { idx = i; break; }
    }
    if (idx === -1) {
      for (let i = 0; i < path.length; i++) {
        if (wp.targetNids && wp.targetNids.some(t => String(t) === String(path[i]))) { idx = i; break; }
      }
    }

      if (idx !== -1) {
        lastIdx = idx;
        let d = dists[idx];
        wp.d = d; // Store distance in waypoint object

        const arr = parseTtTime(wp.tt.arrival, wp.tt.day);
      let dep = parseTtTime(wp.tt.departure, wp.tt.day);
      if (dep === null && arr !== null && wp.tt.halt_mins) dep = arr + parseInt(wp.tt.halt_mins, 10);

      if (arr !== null) keyframes.push({ t: arr, d: d, idx: idx, wp: wp });
      if (dep !== null && dep !== arr) keyframes.push({ t: dep, d: d, idx: idx, wp: wp });
      if (arr === null && dep !== null) keyframes.push({ t: dep, d: d, idx: idx, wp: wp });
    }
  }

  let maxT = -1;
  let cleaned = [];
  for (const k of keyframes) {
    if (k.t >= maxT) {
      cleaned.push(k);
      maxT = k.t;
    }
  }
  simState.keyframes = cleaned;
  if (cleaned.length > 0) {
    simState.ttStartTime = cleaned[0].t;
    simState.ttEndTime = cleaned[cleaned.length - 1].t;
    simState.ttCurrentTime = simState.ttStartTime;
  }

  simState.ttData = ttData || {};
  simState.xoEvents = ttData.xing_events || {};
  simState.priorityHistory = []; // Clear history for new simulation
  simState.stations = {};
  targetWaypoints.forEach(wp => { if (wp.code) simState.stations[wp.code] = wp; });

  if (preserveTime && savedTime !== undefined && simState.keyframes && simState.keyframes.length > 0) {
    const kf = simState.keyframes;
    let newTime = kf[0].t;
    for (let i = 0; i < kf.length - 1; i++) {
      if (savedD >= kf[i].d && savedD <= kf[i+1].d) {
        const spanD = Math.max(0.001, kf[i+1].d - kf[i].d);
        const p = (savedD - kf[i].d) / spanD;
        newTime = kf[i].t + p * (kf[i+1].t - kf[i].t);
        break;
      }
    }
    if (savedD >= kf[kf.length - 1].d) newTime = kf[kf.length - 1].t;
    
    simState.ttCurrentTime = newTime;
    simState.progress = (simState.ttCurrentTime - simState.ttStartTime) / Math.max(1, simState.ttEndTime - simState.ttStartTime);
  }

  if (!isShorten && hasShortcut && primaryTrace && altTrace) {
    let shortcuts = [];
    let inDiv = false;
    let pStartIdx = -1;
    let aStartIdx = -1;
    let lastAIdx = 0;
    
    // Scan through primaryTrace to find all continuous divergence blocks
    for (let i = 0; i < primaryTrace.fullPath.length; i++) {
      const pNode = NODES[primaryTrace.fullPath[i]];
      let isNear = false;
      let matchAIdx = -1;
      let startA = Math.max(0, lastAIdx - 150);
      let endA = Math.min(altTrace.fullPath.length - 1, lastAIdx + 1500);
      for (let j = startA; j <= endA; j++) {
        const aNode = NODES[altTrace.fullPath[j]];
        const d2 = Math.pow(pNode[1] - aNode[1], 2) + Math.pow(pNode[0] - aNode[0], 2);
        if (d2 < 0.001) {
          isNear = true;
          matchAIdx = j;
          break;
        }
      }
      
      if (isNear) {
        if (inDiv) {
          // Divergence ended! We found a complete shortcut segment!
          if (i - pStartIdx > 15) { // Ensure it's a significant divergence
            // Walk backwards to find EXACT junction split
            let exactPStart = pStartIdx;
            let exactAStart = aStartIdx;
            for (let k = pStartIdx; k >= Math.max(0, pStartIdx - 200); k--) {
               const pNid = primaryTrace.fullPath[k];
               let foundA = -1;
               for (let j = Math.max(0, aStartIdx - 200); j <= Math.min(altTrace.fullPath.length - 1, aStartIdx + 50); j++) {
                  if (altTrace.fullPath[j] === pNid) { foundA = j; break; }
               }
               if (foundA !== -1) { exactPStart = k; exactAStart = foundA; break; }
            }
            
            // Walk forwards to find EXACT junction reconvergence
            let exactPEnd = i;
            let exactAEnd = matchAIdx;
            for (let k = i; k <= Math.min(primaryTrace.fullPath.length - 1, i + 200); k++) {
               const pNid = primaryTrace.fullPath[k];
               let foundA = -1;
               for (let j = Math.max(0, matchAIdx - 50); j <= Math.min(altTrace.fullPath.length - 1, matchAIdx + 200); j++) {
                  if (altTrace.fullPath[j] === pNid) { foundA = j; break; }
               }
               if (foundA !== -1) { exactPEnd = k; exactAEnd = foundA; break; }
            }
            
            shortcuts.push({
              promptIdx: Math.max(0, exactPStart - 5),
              pStart: exactPStart,
              pEnd: exactPEnd,
              aStart: exactAStart,
              aEnd: exactAEnd
            });
          }
          inDiv = false;
        }
        lastAIdx = matchAIdx;
      } else {
        if (!inDiv) {
          inDiv = true;
          pStartIdx = i;
          aStartIdx = lastAIdx;
        }
      }
    }
    
    if (inDiv && primaryTrace.fullPath.length - pStartIdx > 15) {
       // Walk backwards to find EXACT junction split
       let exactPStart = pStartIdx;
       let exactAStart = aStartIdx;
       for (let k = pStartIdx; k >= Math.max(0, pStartIdx - 200); k--) {
          const pNid = primaryTrace.fullPath[k];
          let foundA = -1;
          for (let j = Math.max(0, aStartIdx - 200); j <= Math.min(altTrace.fullPath.length - 1, aStartIdx + 50); j++) {
             if (altTrace.fullPath[j] === pNid) { foundA = j; break; }
          }
          if (foundA !== -1) { exactPStart = k; exactAStart = foundA; break; }
       }

       // Find where they exactly match near the destination
       let exactPEnd = primaryTrace.fullPath.length - 1;
       let exactAEnd = altTrace.fullPath.length - 1;
       for (let k = primaryTrace.fullPath.length - 1; k >= Math.max(0, primaryTrace.fullPath.length - 200); k--) {
          const pNid = primaryTrace.fullPath[k];
          let foundA = -1;
          for (let j = altTrace.fullPath.length - 1; j >= Math.max(0, altTrace.fullPath.length - 200); j--) {
             if (altTrace.fullPath[j] === pNid) { foundA = j; break; }
          }
          if (foundA !== -1) { exactPEnd = k; exactAEnd = foundA; break; }
       }

       shortcuts.push({
          promptIdx: Math.max(0, exactPStart - 5),
          pStart: exactPStart,
          pEnd: exactPEnd,
          aStart: exactAStart,
          aEnd: exactAEnd
       });
    }
    
    simState.shortcuts = shortcuts;
    if (shortcuts.length > 0) {
      simState.shortcutNodeIdx = shortcuts[0].promptIdx;
      simState.activeShortcut = shortcuts[0];
    } else {
      simState.shortcutNodeIdx = -1;
      simState.activeShortcut = null;
    }
    
    simState.shortcutPrompted = false;
    simState.shortcutPassed = false;
    simState.altTrace = altTrace;
    simState.primaryTrace = primaryTrace;
    if (!simState.originalTrace) {
      simState.originalTrace = JSON.parse(JSON.stringify(primaryTrace)); // Deep copy to preserve original map trace
    }
    simState.hasShortcut = hasShortcut;
    simState.savedKm = savedKm;
    simState.simNum = num;
  } else {
    simState.shortcutNodeIdx = -1;
    simState.activeShortcut = null;
    if (!isShorten) simState.shortcuts = [];
  }

  // Clear any existing XO markers only if not preserving time
  if (!preserveTime) {
    for (const t in simState.xoTrains) {
      if (simState.xoTrains[t].marker) simState.xoTrains[t].marker.remove();
    }
    simState.xoTrains = {};
  }



  renderJourneyLog();
  createTrainMarker();

  const jpctl = document.querySelector('.jctl');
  if (jpctl && cleaned.length > 0) {
    const clockDiv = document.createElement('div');
    clockDiv.id = 'sim-clock';
    clockDiv.style.fontFamily = "'JetBrains Mono', monospace";
    clockDiv.style.fontSize = "12px";
    clockDiv.style.color = "var(--amber)";
    clockDiv.style.marginLeft = "auto";
    
    if (simState.liveInterval || simState.liveMode) {
      // Live mode: show current real time
      const now = new Date();
      clockDiv.textContent = `🔴 LIVE ${now.toLocaleTimeString('en-IN', {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
      // Keep updating the clock every second
      simState.liveClockTimer = setInterval(() => {
        const el = document.getElementById('sim-clock');
        if (el) {
          const t = new Date();
          el.textContent = `🔴 LIVE ${t.toLocaleTimeString('en-IN', {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
        }
      }, 1000);
    } else {
      clockDiv.textContent = formatTtTime(simState.ttStartTime);
    }
    jpctl.appendChild(clockDiv);

    // Update scrubber labels
    const scrubStart = document.getElementById('jscrub-start');
    const scrubEnd = document.getElementById('jscrub-end');
    if (simState.liveInterval || simState.liveMode) {
      if (scrubStart) scrubStart.textContent = targetWaypoints[0]?.tt?.departure || '—';
      if (scrubEnd) scrubEnd.textContent = targetWaypoints[targetWaypoints.length - 1]?.tt?.arrival || '—';
    } else {
      if (scrubStart) scrubStart.textContent = formatTtTime(simState.ttStartTime);
      if (scrubEnd) scrubEnd.textContent = formatTtTime(simState.ttEndTime);
    }
  }

  // Build XO Panel
  if (ttData && (ttData.xing_trains || ttData.overtake_trains)) {
    const xing = ttData.xing_trains || [];
    const overtake = ttData.overtake_trains || [];

    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const simDaySelect = document.getElementById('sim-tr-day');
    let startDayOfWeekStr = simDaySelect ? simDaySelect.value : 'Mon';
    // Also check live date dropdown for day-of-week
    const liveDateSel = document.getElementById('live-delay-date');
    if (liveDateSel && liveDateSel.value && simState.liveInterval) {
      const liveDate = new Date(liveDateSel.value);
      // JS getDay(): 0=Sun,1=Mon,...6=Sat → dayNames: 0=Mon,...6=Sun
      const jsDow = liveDate.getDay(); // 0=Sun
      const mapped = jsDow === 0 ? 6 : jsDow - 1; // Convert to Mon=0 index
      startDayOfWeekStr = dayNames[mapped];
    }
    let startDayIdx = dayNames.indexOf(startDayOfWeekStr);
    if (startDayIdx === -1) startDayIdx = 0;

    const trainInteractions = {};
    const validXoTrains = new Set();

    if (ttData.xing_events) {
      for (let i = 0; i < targetWaypoints.length; i++) {
        const wp = targetWaypoints[i];
        const code = wp.tt.code;
        if (!ttData.xing_events[code]) continue;
        
        const arr = parseTtTime(wp.tt.arrival, wp.tt.day);
        let dep = parseTtTime(wp.tt.departure, wp.tt.day);
        if (dep === null && arr !== null && wp.tt.halt_mins) dep = arr + parseInt(wp.tt.halt_mins, 10);
        const tc = (arr !== null ? arr : dep);
        if (tc === null) continue;

        const dayOffset = Math.floor(tc / (24 * 60)); 
        const crossingDayOfWeek = dayNames[(startDayIdx + dayOffset) % 7];

        for (const ev of ttData.xing_events[code]) {
          const tNum = ev.train_number;
          if (!tNum) continue;
          
          const daysStr = ev.days || '';
          const isDaily = daysStr.toLowerCase().includes('daily');
          let runsToday = isDaily;
          
          if (!runsToday) {
            const iriDayMap = {
              'Mon': ['M', 'Mo', 'Mon'],
              'Tue': ['T', 'Tu', 'Tue'],
              'Wed': ['W', 'We', 'Wed'],
              'Thu': ['Th', 'Thu'],
              'Fri': ['F', 'Fr', 'Fri'],
              'Sat': ['S', 'Sa', 'Sat'],
              'Sun': ['Su', 'Sun']
            };
            const possible = iriDayMap[crossingDayOfWeek] || [];
            const trainDaysArr = daysStr.split(',').map(d => d.trim());
            runsToday = possible.some(p => trainDaysArr.includes(p));
          }
          
          if (runsToday) {
             validXoTrains.add(tNum);
             if (!trainInteractions[tNum] || tc < trainInteractions[tNum].time) {
               trainInteractions[tNum] = { time: tc, code: code };
             }
          }
        }
      }
    }

    let allXoTrains = [];
    for (const xt of xing) {
      if (validXoTrains.has(xt)) {
        allXoTrains.push({ num: xt, type: 'xing', interactionTime: trainInteractions[xt] ? trainInteractions[xt].time : Infinity, code: trainInteractions[xt] ? trainInteractions[xt].code : null });
      }
    }
    for (const ot of overtake) {
      if (validXoTrains.has(ot)) {
        allXoTrains.push({ num: ot, type: 'overtake', interactionTime: trainInteractions[ot] ? trainInteractions[ot].time : Infinity, code: trainInteractions[ot] ? trainInteractions[ot].code : null });
      }
    }
    allXoTrains.sort((a, b) => a.interactionTime - b.interactionTime);

    const actualTotalXO = allXoTrains.length;

    if (actualTotalXO > 0) {
      const jp = document.getElementById('jp').querySelector('.sec-body');
      const xoContainer = document.createElement('div');
      xoContainer.className = 'jxo-container';

      const toggleBtn = document.createElement('div');
      toggleBtn.className = 'jevt-toggle';
      toggleBtn.style.display = 'flex';
      toggleBtn.style.justifyContent = 'space-between';
      toggleBtn.style.alignItems = 'center';
      toggleBtn.style.paddingRight = '10px';
      
      toggleBtn.innerHTML = `
        <div style="display:flex; align-items:center; gap:4px; flex:1" onclick="
          const list = document.getElementById('jxo-list');
          const tog = document.getElementById('tg-xolog');
          const isHidden = list.classList.contains('collapsed');
          list.classList.toggle('collapsed');
          if (tog) tog.classList.toggle('on', isHidden);
          simState.xoMasterHidden = !isHidden;
          if (typeof syncXoTrains === 'function') syncXoTrains();
        ">
          <div class="tog on" id="tg-xolog"></div>
          <span class="jevt-toggle-label">Show Xing & Overtaking Trains (${actualTotalXO})</span>
        </div>
        <button class="jbtn jbtn-s" id="btn-load-all-xo" onclick="event.stopPropagation(); loadAllXoTrains(${actualTotalXO})" style="background:var(--teal); color:#000; font-size:9px; padding:2px 6px;">Load All</button>
      `;

      const listDiv = document.createElement('div');
      listDiv.id = 'jxo-list';
      listDiv.className = 'jxo-list';

      let html = '';
      for (const item of allXoTrains) {
        const typeClass = item.type === 'xing' ? 'jxo-xing' : 'jxo-overtake';
        const typeName = item.type === 'xing' ? 'Xing' : 'Overtake';
        const timeStr = item.interactionTime !== Infinity ? formatTtTime(item.interactionTime).replace('Day ', 'D') : '';
        const isLoaded = simState.xoTrains && simState.xoTrains[item.num];
        const btnClass = isLoaded ? 'jxo-btn active' : 'jxo-btn';
        const btnText = isLoaded ? 'Loaded' : 'Load';
        html += `<div class="jxo-item ${typeClass}" id="xo-${item.num}">
          <div class="jxo-item-left">
            <div class="jxo-marker"></div>
            <div style="display:flex; flex-direction:column; gap:2px">
              <div><span class="jxo-no">${item.num}</span> <span class="jxo-name">${typeName}</span></div>
              ${timeStr ? `<div style="font-size:9px; color:var(--amber); font-family:'JetBrains Mono', monospace;">Interact: ${timeStr}</div>` : ''}
            </div>
          </div>
          <button class="${btnClass}" data-num="${item.num}" data-type="${item.type}" data-interact="${item.interactionTime}" data-code="${item.code || ''}" onclick="loadXoTrain('${item.num}', '${item.type}', event)">${btnText}</button>
        </div>`;
      }

      listDiv.innerHTML = html;
      xoContainer.appendChild(toggleBtn);
      xoContainer.appendChild(listDiv);

      const logEl = document.getElementById('jlog');
      if (logEl) jp.insertBefore(xoContainer, logEl);
      else jp.appendChild(xoContainer);
    }
  }

  if (!preserveTime && simState.routeLL && simState.routeLL.length > 0 && !simState.liveMode) {
    map.fitBounds(L.latLngBounds(simState.routeLL), { padding: [50, 50] });
    // Zoom into the start station after a brief moment so the user sees where it begins
    setTimeout(() => {
      if (!simState.liveInterval) map.flyTo(simState.routeLL[0], 12, { duration: 1.5 });
    }, 800);
  }

  // Attach scrubber after panel is built
  setTimeout(initScrubber, 50);
}

// ═══════════════════════════════════════════════════════════
//  INTERACTIVE SCRUBBER — click & drag the progress bar
// ═══════════════════════════════════════════════════════════

let _scrubbing = false;
let _wasPlaying = false;

function initScrubber() {
  const wrap = document.getElementById('jprog-wrap');
  if (!wrap) return;
  // Prevent duplicate listeners
  if (wrap._scrubberAttached) return;
  wrap._scrubberAttached = true;

  // ── Mouse events ──
  wrap.addEventListener('mousedown', onScrubStart);
  wrap.addEventListener('mousemove', onScrubHover);

  // ── Touch events ──
  wrap.addEventListener('touchstart', onScrubStart, { passive: false });
}

function getScrubRatio(e) {
  const wrap = document.getElementById('jprog-wrap');
  if (!wrap) return 0;
  const rect = wrap.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onScrubHover(e) {
  if (_scrubbing) return;
  const ratio = getScrubRatio(e);
  updateScrubTooltip(ratio);
}

function onScrubStart(e) {
  if (!simState.routeLL || simState.routeLL.length < 2) return;
  e.preventDefault();
  _scrubbing = true;
  _wasPlaying = simState.playing;
  if (simState.playing) simPause();

  const wrap = document.getElementById('jprog-wrap');
  if (wrap) wrap.classList.add('scrubbing');

  const ratio = getScrubRatio(e);
  simSeekTo(ratio);

  // Global move/up listeners
  if (e.touches) {
    document.addEventListener('touchmove', onScrubMove, { passive: false });
    document.addEventListener('touchend', onScrubEnd);
    document.addEventListener('touchcancel', onScrubEnd);
  } else {
    document.addEventListener('mousemove', onScrubMove);
    document.addEventListener('mouseup', onScrubEnd);
  }
}

function onScrubMove(e) {
  if (!_scrubbing) return;
  e.preventDefault();
  const ratio = getScrubRatio(e);
  simSeekTo(ratio);
}

function onScrubEnd() {
  _scrubbing = false;
  const wrap = document.getElementById('jprog-wrap');
  if (wrap) wrap.classList.remove('scrubbing');

  document.removeEventListener('mousemove', onScrubMove);
  document.removeEventListener('mouseup', onScrubEnd);
  document.removeEventListener('touchmove', onScrubMove);
  document.removeEventListener('touchend', onScrubEnd);
  document.removeEventListener('touchcancel', onScrubEnd);

  // Resume playback if it was playing before scrub
  if (_wasPlaying && simState.progress < 1) {
    simPlay();
  }
}

function simSeekTo(ratio) {
  ratio = Math.max(0, Math.min(1, ratio));
  simState.progress = ratio;

  let mapProgress = ratio;

  if (simState.mode === 'timetable' && simState.keyframes && simState.keyframes.length > 0) {
    // Map ratio → sim time
    simState.ttCurrentTime = simState.ttStartTime + ratio * (simState.ttEndTime - simState.ttStartTime);

    // Compute map progress from keyframes (distance-based)
    const kf = simState.keyframes;
    let targetD = 0;
    for (let i = 0; i < kf.length - 1; i++) {
      if (simState.ttCurrentTime >= kf[i].t && simState.ttCurrentTime <= kf[i + 1].t) {
        const span = Math.max(0.001, kf[i + 1].t - kf[i].t);
        const p = (simState.ttCurrentTime - kf[i].t) / span;
        targetD = kf[i].d + p * (kf[i + 1].d - kf[i].d);
        break;
      }
    }
    if (simState.ttCurrentTime >= kf[kf.length - 1].t) targetD = kf[kf.length - 1].d;

    const dists = getDistanceArray();
    const maxD = dists[dists.length - 1];
    mapProgress = targetD / Math.max(0.001, maxD);

    // Update clock display
    const clock = document.getElementById('sim-clock');
    if (clock && (!simState.liveInterval || simState.livePlayMode || _scrubbing)) {
      if (simState.liveInterval || simState.livePlayMode) {
        clock.textContent = `▶ ${formatTtTime(simState.ttCurrentTime)} (+${simState.liveDelay || 0}m delay)`;
      } else if (simState.delayMode) {
        let currentDelay = 0;
        const kf = simState.keyframes;
        for (let i = 0; i < kf.length - 1; i++) {
          if (simState.ttCurrentTime >= kf[i].t && simState.ttCurrentTime <= kf[i + 1].t) {
            currentDelay = kf[i].delayAmount || 0;
            break;
          }
        }
        if (simState.solveDelayMode && currentDelay > 0) {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (+${Math.round(currentDelay)}m delay ↓ SOLVING)`;
          clock.style.color = 'var(--teal)';
        } else if (currentDelay <= 0 && simState.solveDelayMode) {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (ON TIME ✓)`;
          clock.style.color = 'var(--green)';
        } else {
          clock.textContent = `${formatTtTime(simState.ttCurrentTime)} (+${Math.round(currentDelay)}m current delay)`;
          clock.style.color = '';
        }
      } else {
        clock.textContent = formatTtTime(simState.ttCurrentTime);
      }
    }

    syncXoTrains();
    if (simState.delayMode) {
      updateLiveFeed();
      updatePriorityFeed();
    }
  }


  // Update train marker position (skip in live mode UNLESS in playback mode or scrubbing)
  const pos = getPositionAtProgress(mapProgress);
  if (pos && simState.trainMarker && (!simState.liveInterval || simState.livePlayMode || _scrubbing)) {
    simState.trainMarker.setLatLng(pos);
  }

  // Update progress bar
  const pb = document.getElementById('jprog');
  if (pb) pb.style.width = (ratio * 100) + '%';

  // Update tooltip
  updateScrubTooltip(ratio);

  // Update event log highlights
  const nodeIdx = getNodeIndexAtProgress(mapProgress);
  let activeEl = null;
  document.querySelectorAll('.je').forEach(el => {
    const eidx = parseInt(el.dataset.idx) || 0;
    el.classList.toggle('je-passed', eidx <= nodeIdx);
    el.classList.remove('je-active');
    if (eidx <= nodeIdx) activeEl = el;
  });
  if (activeEl) {
    activeEl.classList.add('je-active');
    activeEl.classList.remove('je-passed');
    activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Fix startTime for non-timetable mode so resuming is seamless
  if (simState.mode !== 'timetable') {
    simState.startTime = performance.now() - (simState.progress * 30000 / simState.speed);
  } else {
    simState.lastRealTime = performance.now();
  }
}

function updateScrubTooltip(ratio) {
  const tip = document.getElementById('jprog-tip');
  if (!tip) return;

  if (simState.mode === 'timetable' && simState.keyframes && simState.keyframes.length > 0) {
    const t = simState.ttStartTime + ratio * (simState.ttEndTime - simState.ttStartTime);
    tip.textContent = formatTtTime(t);
  } else {
    const distKm = Math.round(ratio * (simState.totalDist || 0));
    const pct = Math.round(ratio * 100);
    tip.textContent = distKm + ' km · ' + pct + '%';
  }

  // Position tooltip at scrub position
  const wrap = document.getElementById('jprog-wrap');
  if (wrap) {
    tip.style.left = (ratio * 100) + '%';
  }
}

// ── XO Trains Integration ──
async function loadXoTrain(trainNum, type, event) {
  const btn = event.target || event;
  if (btn.classList && (btn.classList.contains('loading') || btn.classList.contains('active'))) return;

  if (btn.classList) {
    btn.classList.add('loading');
    btn.textContent = 'Loading...';
  }

  try {
    const resp = await fetch(`${ROUTE_API}?train=${trainNum}`);
    const json = await resp.json();

    if (json.success && json.stations) {
      // Map to nodes
      const rawWaypoints = [];
      for (const st of json.stations) {
        if (st.code && (st.code.startsWith('XX-') || st.code.startsWith('YY-'))) continue;
        const nameLow = st.name.toLowerCase();
        if (nameLow.includes('cabin') || nameLow.includes('marshalling') ||
          nameLow.includes('flyover') || nameLow.includes('outer cabin') ||
          nameLow.includes('advance starter')) continue;

        let candidates = [];
        if (st.code) candidates = STATIONS.filter(s => s.code === st.code);
        if (candidates.length === 0) candidates = STATIONS.filter(s => s.name.toLowerCase() === st.name.toLowerCase());

        if (candidates.length > 0) {
          const mapSt = candidates[0];
          let useNid = mapSt.nid;
          if (st.platform && mapSt.platformNodes) {
             const pf = mapSt.platformNodes.find(p => p.ref === String(st.platform));
             if (pf && ADJ[pf.nid] && ADJ[pf.nid].length > 0) useNid = pf.nid;
          }
          let nids = [useNid];
          if (!st.platform && st.halt_mins !== null) {
             if (mapSt.platformNodes) nids.push(...mapSt.platformNodes.map(n => n.nid));
             if (mapSt.sidingNodes) nids.push(...mapSt.sidingNodes.map(n => n.nid));
          }
          if (rawWaypoints.length === 0 || rawWaypoints[rawWaypoints.length - 1].nid !== useNid) {
             rawWaypoints.push({ nid: useNid, stNid: mapSt.nid, st: mapSt, lat: mapSt.lat, lng: mapSt.lng, name: mapSt.name, code: mapSt.code || st.code, targetNids: nids, tt: st });
          }
        }
      }

      // Synchronize with Main Train
      let interactTime = parseFloat(btn.getAttribute('data-interact') || '0');
      let crossingCode = btn.getAttribute('data-code') || null;

      // Filter out passing stations to prevent graph disconnections from breaking the route tracing
      const filteredWaypoints = rawWaypoints.filter((wp, idx) => {
        return idx === 0 || 
               idx === rawWaypoints.length - 1 || 
               wp.tt.halt_mins !== null || 
               wp.code === crossingCode;
      });

      if (filteredWaypoints.length < 2) throw new Error("Not enough mapped stations");

      // Trace route for exact track-snapping
      const trace = await traceRoute(filteredWaypoints, false, null, null);
      if (!trace || trace.fullPath.length < 2) throw new Error("Could not trace route");
      const fullPath = trace.fullPath;
      const targetWaypoints = trace.targetWaypoints;

      // Fetch priority score for XO train
      let xoScore = 45;
      try {
        const pData = await fetchTrainPriority(trainNum);
        if (pData) xoScore = pData.score;
      } catch(e) { console.warn("Priority fetch failed for XO", trainNum); }
      if (simState.delayMode) updatePriorityFeed();

      // Calculate path distances for interpolation
      let dists = [0];
      for (let i = 1; i < fullPath.length; i++) {
        const p1 = NODES[fullPath[i-1]], p2 = NODES[fullPath[i]];
        dists.push(dists[i-1] + Math.sqrt((p2[0]-p1[0])**2 + (p2[1]-p1[1])**2));
      }

      let timeOffset = 0;
      let xoLocalTime = null;
      if (crossingCode) {
        const wp = targetWaypoints.find(w => w.code === crossingCode);
        if (wp) {
           const arr = parseTtTime(wp.tt.arrival, wp.tt.day);
           const dep = parseTtTime(wp.tt.departure, wp.tt.day);
           xoLocalTime = (arr !== null ? arr : dep);
        }
      }
      if (xoLocalTime === null) {
        const firstWp = targetWaypoints[0];
        const arr = parseTtTime(firstWp.tt.arrival, firstWp.tt.day);
        const dep = parseTtTime(firstWp.tt.departure, firstWp.tt.day);
        xoLocalTime = (arr !== null ? arr : dep);
      }
      if (xoLocalTime !== null && !isNaN(interactTime)) {
         timeOffset = interactTime - xoLocalTime;
      }

      // Build keyframes snapped to fullPath
      let keyframes = [];
      let lastIdx = 0;
      for (const wp of targetWaypoints) {
         let idx = -1;
         for (let i = lastIdx; i < fullPath.length; i++) {
           if (wp.targetNids && wp.targetNids.some(t => String(t) === String(fullPath[i]))) { idx = i; break; }
         }
         if (idx === -1) {
           for (let i = 0; i < fullPath.length; i++) {
             if (wp.targetNids && wp.targetNids.some(t => String(t) === String(fullPath[i]))) { idx = i; break; }
           }
         }

         if (idx !== -1) {
           lastIdx = idx;
           let arr = parseTtTime(wp.tt.arrival, wp.tt.day);
           let dep = parseTtTime(wp.tt.departure, wp.tt.day);
           if (dep === null && arr !== null && wp.tt.halt_mins) dep = arr + parseInt(wp.tt.halt_mins, 10);
           
           if (arr !== null) keyframes.push({ t: arr + timeOffset, d: dists[idx] });
           if (dep !== null && dep !== arr) keyframes.push({ t: dep + timeOffset, d: dists[idx] });
           if (arr === null && dep !== null) keyframes.push({ t: dep + timeOffset, d: dists[idx] });
         }
      }

      let cleaned = [];
      let maxT = -Infinity;
      for (const k of keyframes) {
        if (k.t >= maxT) {
          if (cleaned.length > 0 && cleaned[cleaned.length-1].t === k.t) continue;
          cleaned.push(k);
          maxT = k.t;
        }
      }

      if (cleaned.length < 2) throw new Error("Not enough timing data");

      // Create marker
      const color = type === 'xing' ? '#e74c3c' : '#9b59b6';
      const iconHtml = `<div style="width:10px;height:10px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 6px ${color};position:relative;">
                          <div class="xo-marker-label">${trainNum}</div>
                        </div>`;
      const icon = L.divIcon({ className: '', html: iconHtml, iconSize: [10, 10], iconAnchor: [5, 5] });
      const marker = L.marker([0, 0], { icon }).bindTooltip(trainNum + " (" + type + ")", { direction: 'top', className: 'dtt' });

      simState.xoTrains[trainNum] = {
        type, keyframes: cleaned, fullPath, dists, marker, visible: false, score: xoScore
      };
      
      // Immediately sync after loading to ensure it's on map if it should be
      syncXoTrains();

      if (btn.classList) {
        btn.classList.remove('loading');
        btn.classList.add('active');
        btn.textContent = 'Loaded';
      }

      syncXoTrains(); // update immediately

    } else {
      throw new Error("Failed to load");
    }
  } catch (err) {
    console.error(err);
    if (btn.classList) {
      btn.classList.remove('loading');
      btn.textContent = 'Error';
      setTimeout(() => { btn.textContent = 'Load'; }, 2000);
    }
  }
}

function syncXoTrains() {
  try {
    if (simState.mode !== 'timetable' || simState.ttCurrentTime == null) return;
  const t = simState.ttCurrentTime;
  const masterHidden = !!simState.xoMasterHidden;

  for (const num in simState.xoTrains) {
    const xo = simState.xoTrains[num];
    const kf = xo.keyframes;

    // Hide if out of bounds or master hidden
    if (masterHidden || t < kf[0].t || t > kf[kf.length - 1].t) {
      if (xo.visible) {
        xo.marker.remove();
        xo.visible = false;
      }
      continue;
    }

    // Find interpolation
    let pos = null;
    for (let i = 0; i < kf.length - 1; i++) {
      if (t >= kf[i].t && t <= kf[i + 1].t) {
        const span = Math.max(0.001, kf[i + 1].t - kf[i].t);
        const p = (t - kf[i].t) / span;
        
        if (xo.fullPath && xo.dists && kf[i].d !== undefined && kf[i+1].d !== undefined) {
           const targetD = kf[i].d + p * (kf[i+1].d - kf[i].d);
           for (let j = 1; j < xo.dists.length; j++) {
             if (xo.dists[j] >= targetD) {
               const segSpan = Math.max(0.0001, xo.dists[j] - xo.dists[j-1]);
               const frac = (targetD - xo.dists[j-1]) / segSpan;
               const p1 = NODES[xo.fullPath[j-1]];
               const p2 = NODES[xo.fullPath[j]];
               pos = [p1[1] + frac * (p2[1]-p1[1]), p1[0] + frac * (p2[0]-p1[0])]; // [lat, lng]
               break;
             }
           }
           if (!pos) pos = [NODES[xo.fullPath[xo.fullPath.length-1]][1], NODES[xo.fullPath[xo.fullPath.length-1]][0]];
        }
        break;
      }
    }
    
    if (t >= kf[kf.length - 1].t) {
       pos = xo.fullPath ? [NODES[xo.fullPath[xo.fullPath.length-1]][1], NODES[xo.fullPath[xo.fullPath.length-1]][0]] : null;
    }

    if (pos) {
      xo.marker.setLatLng(pos);
      if (!xo.visible) {
        xo.marker.addTo(map);
        xo.visible = true;
      }
    }
  }
  } catch(e) { console.warn("syncXoTrains error", e); }
}

async function loadAllXoTrains(totalCount) {
  const btnLoadAll = document.getElementById('btn-load-all-xo');
  if (!btnLoadAll || btnLoadAll.disabled) return;
  
  const buttons = Array.from(document.querySelectorAll('.jxo-btn:not(.active)'));
  if (buttons.length === 0) return;
  
  btnLoadAll.disabled = true;
  let loaded = totalCount - buttons.length;
  
  const estTimePerTrain = 1000; // estimated ms per train request
  
  for (let i = 0; i < buttons.length; i++) {
    const btn = buttons[i];
    const num = btn.getAttribute('data-num');
    const type = btn.getAttribute('data-type');
    if (!num || !type) continue;
    
    const remaining = buttons.length - i;
    const estRemainingTime = Math.ceil((remaining * estTimePerTrain) / 1000);
    
    btnLoadAll.textContent = `Loading ${loaded}/${totalCount} (${estRemainingTime}s)`;
    
    try {
      await loadXoTrain(num, type, { target: btn });
      loaded++;
    } catch(e) {
      console.error(e);
    }
  }
  
  btnLoadAll.textContent = `All Loaded (${loaded}/${totalCount})`;
  btnLoadAll.style.background = 'var(--dim)';
  btnLoadAll.style.color = '#fff';
}

function showShortcutPrompt() {
  const div = document.createElement('div');
  div.id = 'shortcut-prompt';
  div.style.cssText = 'position:absolute;bottom:30px;right:30px;background:#0d1520;border:1px solid #f39c12;padding:24px;z-index:9999;border-radius:8px;box-shadow:0 0 30px rgba(0,0,0,0.8);text-align:center;color:#fff;font-family:"Inter",sans-serif;width:400px;';
  div.innerHTML = `
    <div style="color:#f39c12;font-size:20px;font-weight:bold;margin-bottom:12px;">⚡ SHORTCUT AVAILABLE</div>
    <div style="font-size:14px;line-height:1.4;margin-bottom:20px;color:var(--dim);">The train is about to diverge from the main tracks to loop through passing stations. You can save <b>${simState.savedKm.toFixed(1)} km</b> by skipping them and staying straight.</div>
    <div style="display:flex;justify-content:center;gap:10px;">
      <button onclick="handleShortcutChoice(false)" style="padding:10px 16px;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:#fff;cursor:pointer;border-radius:4px;transition:all 0.2s;">Continue Original Route</button>
      <button onclick="handleShortcutChoice(true)" style="padding:10px 16px;background:#f39c12;border:none;color:#000;font-weight:bold;cursor:pointer;border-radius:4px;transition:all 0.2s;box-shadow:0 0 10px rgba(243,156,18,0.4);">Take Shortcut</button>
    </div>
  `;
  document.body.appendChild(div);
}

window.handleShortcutChoice = function(takeShortcut) {
  const p = document.getElementById('shortcut-prompt');
  if (p) p.remove();
  
  if (takeShortcut && simState.activeShortcut) {
    const sc = simState.activeShortcut;
    const pTrace = simState.primaryTrace;
    const aTrace = simState.altTrace;
    
    let newFullPath = [];
    
    // Add start of primary trace
    for (let i = 0; i < sc.pStart; i++) newFullPath.push(pTrace.fullPath[i]);
    
    // Bridge gap between primary start and alt start if needed
    const pLastStart = pTrace.fullPath[sc.pStart - 1] || aTrace.fullPath[sc.aStart];
    const aFirstStart = aTrace.fullPath[sc.aStart];
    if (pLastStart !== aFirstStart && typeof trainRouteDijkstra !== 'undefined') {
       let res = trainRouteDijkstra(pLastStart, [aFirstStart], 50000, 20.0);
       if (res && res.path && res.path.length > 1) {
          for (let i = 1; i < res.path.length - 1; i++) newFullPath.push(res.path[i]);
       }
    }
    
    // Add alt trace shortcut segment
    for (let i = sc.aStart; i < sc.aEnd; i++) newFullPath.push(aTrace.fullPath[i]);
    
    // Bridge gap between alt end and primary end if needed
    const aLastEnd = aTrace.fullPath[sc.aEnd - 1];
    const pFirstEnd = pTrace.fullPath[sc.pEnd];
    if (aLastEnd !== pFirstEnd && typeof trainRouteDijkstra !== 'undefined') {
       let res = trainRouteDijkstra(aLastEnd, [pFirstEnd], 50000, 20.0);
       if (res && res.path && res.path.length > 1) {
          for (let i = 1; i < res.path.length - 1; i++) newFullPath.push(res.path[i]);
       }
    }
    
    // Add rest of primary trace
    for (let i = sc.pEnd; i < pTrace.fullPath.length; i++) newFullPath.push(pTrace.fullPath[i]);
    
    let skippedNodes = new Set(pTrace.fullPath.slice(sc.pStart, sc.pEnd));
    let aNodes = new Set(aTrace.fullPath);
    let newWaypoints = pTrace.targetWaypoints.filter(wp => !skippedNodes.has(wp.nid) || aNodes.has(wp.nid));
    
    let newTrace = {
      fullPath: newFullPath,
      targetWaypoints: newWaypoints,
      distKm: pTrace.distKm - (simState.savedKm / (simState.shortcuts ? simState.shortcuts.length : 1))
    };
    
    if(document.getElementById('sim-tg-shorten')) document.getElementById('sim-tg-shorten').classList.add('on');
    if(document.getElementById('tg-shorten')) document.getElementById('tg-shorten').classList.add('on');
    
    // We pass isShorten=false so it re-runs divergence detection to find the NEXT shortcut!
    onTimetableRouteComputed(newTrace.fullPath, newTrace.targetWaypoints, newTrace.distKm, simState.simNum, simState.ttData, newTrace, aTrace, true, simState.savedKm, false, true);
    setTimeout(simPlay, 100);
  } else {
    // Rejected: Move to the next shortcut in the list!
    if (simState.shortcuts && simState.shortcuts.length > 1) {
       simState.shortcuts.shift();
       simState.shortcutNodeIdx = simState.shortcuts[0].promptIdx;
       simState.activeShortcut = simState.shortcuts[0];
       simState.shortcutPassed = false;
       simState.shortcutPrompted = false;
    } else {
       simState.shortcutNodeIdx = -1;
       simState.activeShortcut = null;
    }
    simPlay();
  }
}

// ── Priority Overtake Engine ──
function addDecisionLog(msg, type='info', p1=null, p2=null) {
  const box = document.getElementById('decision-panel');
  const log = document.getElementById('decision-log');
  if (!box || !log) return;
  box.style.display = 'block';
  
  // Clear scanning placeholder if present
  if (log.innerHTML.includes('SCANNING LIVE TRACKS')) log.innerHTML = '';
  
  const entry = document.createElement('div');
  entry.className = 'decision-entry';
  const time = (simState.mode === 'timetable' && simState.ttCurrentTime) ? formatTtTime(simState.ttCurrentTime) : new Date().toLocaleTimeString();
  
  let tag = '';
  if (type === 'wait') tag = '<span class="decision-tag decision-wait">YIELD</span>';
  if (type === 'pass') tag = '<span class="decision-tag decision-pass">OVERTAKE</span>';
  
  const pInfo = (p1 !== null && p2 !== null) ? `<div style="font-size:8px; color:var(--dim); margin-top:2px;">Priority: P${Math.ceil((100-p1)/20)} (${p1}) vs P${Math.ceil((100-p2)/20)} (${p2})</div>` : '';
  
  entry.innerHTML = `
    <div class="decision-time"><span>${time}</span><span style="color:var(--teal); font-weight:bold;">${type.toUpperCase()}</span></div>
    <div class="decision-msg">${tag}${msg}</div>
    ${pInfo}
  `;
  log.prepend(entry);
  if (log.children.length > 20) log.lastElementChild.remove();
}

function findNearestSidingStation(fromIdx, direction = 1) {
  if (!simState.routeLL) return null;
  const nodes = simState.routeLL;
  const start = fromIdx;
  const end = direction > 0 ? nodes.length : 0;
  
  for (let i = start; direction > 0 ? i < end : i > end; i += direction) {
    const nid = nodes[i];
    const st = STATIONS_BY_NID[nid];
    if (st && st.sidingNodes && st.sidingNodes.length > 0) {
      return { st, idx: i };
    }
  }
  return null;
}

function simOvertakeCheck() {
  if (simState.mode !== 'timetable' || !simState.playing || !simState.liveInterval) return;
  if (!simState.trainMarker) return; // Safety check
  if (!simState.lastOvertakeCheck) simState.lastOvertakeCheck = 0;
  if (performance.now() - simState.lastOvertakeCheck < 2000) return; // Every 2s real time
  simState.lastOvertakeCheck = performance.now();

  const mainPos = simState.trainMarker.getLatLng();
  if (!mainPos) return;
  const mainScore = simState.liveScore || 50;
  const mainNum = simState.simNum || simState.ttData?.train_number || '??';
  const mainProgress = simState.progress;
  const mainMins = simState.ttCurrentTime;
  
  if (!simState.overtakeHandled) simState.overtakeHandled = new Set();

  for (const num in simState.xoTrains) {
    const xo = simState.xoTrains[num];
    if (!xo.visible || !xo.marker || simState.overtakeHandled.has(num)) continue;
    
    const xoPos = xo.marker.getLatLng();
    if (!xoPos) continue;
    const dist = mainPos.distanceTo(xoPos);
    
    // Check if within 15km
    if (dist < 15000) {
      const xoScore = xo.score || 45;
      
      if (mainScore < xoScore) {
        // Main train yields to higher priority
        const siding = findNearestSidingStation(getNodeIndexAtProgress(mainProgress), 1);
        if (siding) {
           addDecisionLog(`Main Train (${simState.simNum}) yielding to P${xoScore} Train ${num} at ${siding.st.name} siding.`, 'wait', mainScore, xoScore);
           simState.overtakeHandled.add(num);
           applySidingWait(5);
        }
      } else if (mainScore > xoScore) {
        // Main train has priority. If Solve Delay is ON, we force the other train to wait.
        if (simState.solveDelayMode) {
          const siding = findNearestSidingStation(getNodeIndexAtProgress(mainProgress), 1);
          const sidingName = siding ? siding.st.name : 'nearest halt';
          addDecisionLog(`SOLVER: Train ${num} (P${xoScore}) → Wait at ${sidingName} siding. Train ${mainNum} (P${mainScore}) passes.`, 'pass', mainScore, xoScore);
          
          // Implement "Parking" the other train
          if (xo.keyframes) {
            xo.isParked = true;
            // Shift its future keyframes forward by 10 mins to simulate waiting in siding
            for (let kf of xo.keyframes) {
              if (kf.t > mainMins) kf.t += 10;
            }
          }
          
          simState.overtakeHandled.add(num);
          
          // Delay Recovery for main train
          if (simState.liveDelay > 1) {
            const recovery = Math.min(simState.liveDelay, 5);
            simState.liveDelay -= recovery;
            applySidingWait(-recovery);
            addDecisionLog(`SOLVER: Delay reduced by ${recovery}m after tactical overtake of ${num}.`, 'info');
          }
          
          // Refresh solver decisions panel
          runDelaySolverScan();

        } else {
          // Normal overtake without forcing siding
          addDecisionLog(`Train ${simState.simNum} overtaking lower priority Train ${num}.`, 'pass', mainScore, xoScore);
          simState.overtakeHandled.add(num);
        }
      }
    }
  }

  // --- High-Speed Sprint Logic ---
  if (simState.solveDelayMode && simState.liveDelay > 0) {
    // 1. Check for ANY train ahead (within 20km)
    let trainAhead = false;
    for (const num in simState.xoTrains) {
      const xo = simState.xoTrains[num];
      if (!xo.visible || !xo.marker) continue;
      const xoPos = xo.marker.getLatLng();
      const dist = mainPos.distanceTo(xoPos);
      // If a train is within 20km, we consider the track "busy"
      if (dist < 20000) {
        trainAhead = true;
        break;
      }
    }

    // 2. Check for nearby halt/passing stations (within 5km)
    const curDist = simState.progress * simState.totalDist;
    const nextStn = journeyEvents.find(e => e.type === 'station_pass' && e.km > curDist && e.km < curDist + 5);

    if (!trainAhead && !nextStn) {
      // SPRINT POSSIBLE
      if (simState.lastSprintProgress === undefined) simState.lastSprintProgress = simState.progress;
      
      const deltaProgress = simState.progress - simState.lastSprintProgress;
      if (deltaProgress > 0) {
        const deltaDist = deltaProgress * simState.totalDist;
        // Maths: 
        // V_timetable (avg) ~ 80 km/h (1.33 min/km)
        // V_mps ~ 130 km/h (0.46 min/km)
        // Time saved per km = 1.33 - 0.46 = 0.87 min/km? 
        // Wait, 60/80 = 0.75 min/km. 60/130 = 0.46 min/km.
        // Saved = 0.75 - 0.46 = 0.29 min per km covered.
        const recovery = deltaDist * 0.29; 
        
        if (recovery > 0.01) { // Apply in chunks
          simState.liveDelay = Math.max(0, simState.liveDelay - recovery);
          applySidingWait(-recovery);
          simState.lastSprintProgress = simState.progress;
          
          if (!simState.isSprinting) {
            addDecisionLog("MPS SPRINT: Track clear. Increasing to Max Permitted Speed.", 'info');
            simState.isSprinting = true;
          }
        }
      }
    } else {
      if (simState.isSprinting) {
        addDecisionLog("RESUMING NORMAL SPEED: Approaching station or traffic.", 'info');
        simState.isSprinting = false;
      }
      simState.lastSprintProgress = simState.progress;
    }
  } else {
    simState.isSprinting = false;
    simState.lastSprintProgress = undefined;
  }
}

function applySidingWait(waitMins) {
  if (!simState.keyframes) return;
  const t = simState.ttCurrentTime;
  for (let kf of simState.keyframes) {
    if (kf.t > t) kf.t += waitMins;
  }
  simState.ttEndTime += waitMins;
}

// ── Solver Recovery Tick — runs every frame when solver is ON ──
// Gradually recovers delay by shifting future keyframes back toward original schedule
function solverRecoveryTick(dtSimMins) {
  if (!simState.originalKeyframes || !simState.keyframes) return;
  if (!dtSimMins || dtSimMins <= 0) return;
  
  const curTime = simState.ttCurrentTime;

  // Find the current keyframe index (which segment are we in?)
  let curKfIdx = -1;
  for (let i = 0; i < simState.keyframes.length - 1; i++) {
    if (curTime >= simState.keyframes[i].t && curTime <= simState.keyframes[i + 1].t) {
      curKfIdx = i;
      break;
    }
  }
  if (curKfIdx < 0) return;

  // Check: is there any delay left on future keyframes?
  let maxFutureDelay = 0;
  for (let i = curKfIdx + 1; i < simState.keyframes.length; i++) {
    if ((simState.keyframes[i].delayAmount || 0) > maxFutureDelay) {
      maxFutureDelay = simState.keyframes[i].delayAmount;
    }
  }
  if (maxFutureDelay <= 0) return; // Already on time

  // === Recovery calculation ===
  // Distance covered this tick (km)
  const totalDist = simState.totalDist || 0;
  if (totalDist <= 0) return;
  
  // Distance between current segment keyframes
  const kfA = simState.keyframes[curKfIdx];
  const kfB = simState.keyframes[curKfIdx + 1];
  const segDistKm = Math.abs((kfB.d || 0) - (kfA.d || 0)) * 1000; // d is in "graph units" (roughly km)
  
  // Distance covered this tick based on progress change
  const progressDelta = dtSimMins / Math.max(0.001, simState.ttEndTime - simState.ttStartTime);
  const distCoveredKm = progressDelta * totalDist;
  
  if (distCoveredKm <= 0) return;

  // Time savings from MPS sprint: 
  // Normal: 60/80 = 0.75 min/km. MPS: 60/130 = 0.46 min/km.
  // Saving = 0.29 min per km at MPS
  // We apply a scaled recovery rate so that delay actually decreases visibly
  const recoveryRate = 0.29; // minutes saved per km
  let recoveryMins = distCoveredKm * recoveryRate;
  
  // Cap recovery to not exceed remaining delay
  recoveryMins = Math.min(recoveryMins, maxFutureDelay);
  
  if (recoveryMins < 0.001) return; // Too small to matter

  // Apply: reduce delayAmount and shift .t on ALL future keyframes
  let totalRecovered = 0;
  for (let i = curKfIdx + 1; i < simState.keyframes.length; i++) {
    const kf = simState.keyframes[i];
    const origKf = simState.originalKeyframes[i];
    if (!origKf) continue;
    
    const currentDelay = kf.delayAmount || 0;
    if (currentDelay <= 0) continue;
    
    const reduction = Math.min(recoveryMins, currentDelay);
    kf.delayAmount = Math.max(0, currentDelay - reduction);
    
    // Shift time back toward original
    const newT = origKf.t + kf.delayAmount;
    kf.t = newT;
    
    totalRecovered = Math.max(totalRecovered, reduction);
  }

  // Recalculate end time
  simState.ttEndTime = simState.keyframes[simState.keyframes.length - 1].t;
  
  // Track cumulative recovery
  if (!simState.solverTotalRecovered) simState.solverTotalRecovered = 0;
  simState.solverTotalRecovered += totalRecovered;
  
  // Log milestones
  if (!simState.lastRecoveryLog) simState.lastRecoveryLog = 0;
  const logInterval = 5; // Log every 5 minutes of recovery
  if (Math.floor(simState.solverTotalRecovered / logInterval) > Math.floor(simState.lastRecoveryLog / logInterval)) {
    const rounded = Math.round(simState.solverTotalRecovered);
    addDecisionLog(`SOLVER: ${rounded}m total delay recovered. Current delay: ${Math.round(maxFutureDelay - totalRecovered)}m`, 'info');
    simState.lastRecoveryLog = simState.solverTotalRecovered;
  }
  
  // Check if fully recovered
  if (maxFutureDelay - totalRecovered <= 0.5 && !simState.solverFullyRecovered) {
    simState.solverFullyRecovered = true;
    addDecisionLog("✅ DELAY FULLY RECOVERED — Train is back on schedule!", 'pass');
  }
}

// ── Delay Solver Decision Scanner ──
function runDelaySolverScan() {
  const list = document.getElementById('solver-list');
  const countEl = document.getElementById('solver-count');
  const summaryEl = document.getElementById('solver-summary');
  if (!list) return;

  const mainNum = simState.simNum || simState.ttData?.train_number || '??';
  const mainScore = simState.liveScore || simState.priorityData?.[mainNum]?.score || 50;
  const mainProgress = simState.progress || 0;
  
  // Gather all XO trains with their priority data
  const trainEntries = [];
  
  // From xoEvents (timetable-based XO data)
  if (simState.xoEvents) {
    for (const stationCode in simState.xoEvents) {
      const evs = simState.xoEvents[stationCode];
      evs.forEach(ev => {
        const num = ev.train_number;
        if (!num || num === mainNum) return;
        
        const pData = simState.priorityData?.[num];
        const score = pData?.score ?? null;
        const tier = pData?.tier ?? null;
        const trainType = pData?.train_type ?? ev.train_name ?? 'Unknown';
        
        // Check if already added (dedup by train number)
        if (trainEntries.find(e => e.num === num)) return;
        
        trainEntries.push({
          num,
          score,
          tier,
          trainType,
          eventType: ev.type, // "Xing" or "Overtakes"
          stationCode,
          trainName: ev.train_name || ''
        });
      });
    }
  }
  
  // Also check loaded XO train markers
  if (simState.xoTrains) {
    for (const num in simState.xoTrains) {
      const xo = simState.xoTrains[num];
      if (!trainEntries.find(e => e.num === num)) {
        const pData = simState.priorityData?.[num];
        trainEntries.push({
          num,
          score: pData?.score ?? xo.score ?? null,
          tier: pData?.tier ?? null,
          trainType: pData?.train_type ?? 'Unknown',
          eventType: 'Xing',
          stationCode: '',
          trainName: ''
        });
      } else {
        // Update score if we have it from marker
        const existing = trainEntries.find(e => e.num === num);
        if (existing && (existing.score === null) && xo.score) {
          existing.score = xo.score;
        }
      }
    }
  }

  if (trainEntries.length === 0) {
    list.innerHTML = '<div class="solver-empty">No XO trains detected. Sync priorities first.</div>';
    if (countEl) countEl.textContent = '0 ORDERS';
    if (summaryEl) summaryEl.style.display = 'none';
    return;
  }

  let passCount = 0, yieldCount = 0, holdCount = 0;
  let html = '';

  const currentDist = simState.progress * (simState.totalDist || 0);

  // Helper to get distance of a station from origin
  function getStDist(code) {
    if (!code || !simState.keyframes) return Infinity;
    const kf = simState.keyframes.find(k => k.wp && (k.wp.code === code || k.wp.st === code));
    return kf ? kf.d : Infinity;
  }

  // Calculate approaching distance for sorting
  for (const tr of trainEntries) {
    if (tr.stationCode) {
      const d = getStDist(tr.stationCode);
      if (d !== Infinity) {
        tr.distDiff = d - currentDist;
      } else {
        tr.distDiff = Infinity;
      }
    } else {
      tr.distDiff = Infinity;
    }
  }

  // Sort by closest approaching (positive distance first, then closest behind)
  trainEntries.sort((a, b) => {
    if (a.distDiff >= 0 && b.distDiff >= 0) return a.distDiff - b.distDiff;
    if (a.distDiff < 0 && b.distDiff < 0) return b.distDiff - a.distDiff;
    return a.distDiff >= 0 ? -1 : 1;
  });

  for (const tr of trainEntries) {
    const trScore = tr.score;
    let action, cardClass, actionClass, directive, sidingHtml = '';

    if (trScore === null) {
      // Score unknown — HOLD (need sync)
      action = 'HOLD';
      cardClass = 'equal';
      actionClass = 'hold';
      directive = `Train <b>${tr.num}</b> — Priority unknown. Sync required.`;
      holdCount++;
    } else if (mainScore > trScore) {
      // OUR train has HIGHER priority → the OTHER train must give way
      action = 'GIVE PASS';
      cardClass = 'give-pass';
      actionClass = 'pass';
      
      // Find nearest siding/station for the OTHER train to wait at
      const sidingInfo = findNearestSidingForSolver(tr.stationCode);
      directive = `Train <b>${tr.num}</b> (P${trScore}) should give pass to Train <b>${mainNum}</b> (P${mainScore})`;
      
      if (sidingInfo) {
        sidingHtml = `<div class="solver-siding">⊞ Wait at: <b>${sidingInfo.name}</b> (${sidingInfo.code}) — ${sidingInfo.sidingCount} siding${sidingInfo.sidingCount > 1 ? 's' : ''} available</div>`;
      }
      passCount++;
    } else if (mainScore < trScore) {
      // OTHER train has HIGHER priority → WE must yield
      action = 'MUST YIELD';
      cardClass = 'must-yield';
      actionClass = 'yield';
      directive = `Train <b>${mainNum}</b> (P${mainScore}) must yield to Train <b>${tr.num}</b> (P${trScore})`;
      yieldCount++;
    } else {
      // Equal priority — HOLD
      action = 'HOLD';
      cardClass = 'equal';
      actionClass = 'hold';
      directive = `Train <b>${tr.num}</b> (P${trScore}) — Equal priority. Awaiting dispatch decision.`;
      holdCount++;
    }

    const eventLabel = tr.eventType === 'Overtakes' ? 'OVERTAKE' : 'CROSSING';
    const typeInfo = tr.trainType ? tr.trainType : '';

    html += `
      <div class="solver-card ${cardClass}">
        <div class="solver-directive">${directive}</div>
        ${sidingHtml}
        <div class="solver-meta">
          <span>${eventLabel} ${tr.stationCode ? '@ ' + tr.stationCode : ''} ${typeInfo ? '• ' + typeInfo : ''}</span>
          <span class="solver-action ${actionClass}">${action}</span>
        </div>
      </div>
    `;
  }

  list.innerHTML = html;
  const totalOrders = passCount + yieldCount + holdCount;
  if (countEl) countEl.textContent = `${totalOrders} ORDER${totalOrders !== 1 ? 'S' : ''}`;
  
  if (summaryEl) {
    summaryEl.style.display = 'flex';
    const pc = document.getElementById('solver-pass-count');
    const yc = document.getElementById('solver-yield-count');
    const hc = document.getElementById('solver-hold-count');
    if (pc) pc.textContent = passCount;
    if (yc) yc.textContent = yieldCount;
    if (hc) hc.textContent = holdCount;
  }
}

// Helper: find best siding station near a given station code for the solver
function findNearestSidingForSolver(stationCode) {
  if (!stationCode || !STATIONS) return null;
  
  const targetSt = STATIONS.find(s => s.code === stationCode);
  if (!targetSt) return null;
  
  // Search nearby stations with sidings
  let bestSiding = null;
  let bestDist = Infinity;
  
  for (const st of STATIONS) {
    if (!st.sidingNodes || st.sidingNodes.length === 0) continue;
    
    // Calculate rough distance using lat/lng
    const dlat = st.lat - targetSt.lat;
    const dlng = st.lng - targetSt.lng;
    const dist = Math.sqrt(dlat * dlat + dlng * dlng) * 111; // Rough km
    
    if (dist < bestDist && dist < 100) { // Within 100km
      bestDist = dist;
      bestSiding = {
        name: st.name,
        code: st.code,
        distKm: Math.round(dist * 10) / 10,
        sidingCount: st.sidingNodes.length
      };
    }
  }
  
  // If no siding found, just return the station itself as a halt point
  if (!bestSiding) {
    return {
      name: targetSt.name,
      code: targetSt.code,
      distKm: 0,
      sidingCount: 0
    };
  }
  
  return bestSiding;
}

// Helper: snap a lat/lng to nearest point on a traced route
function snapToRoute(lat, lng, routeLL) {
  let bestIdx = 0, bestDist = Infinity;
  for (let i = 0; i < routeLL.length; i++) {
    const d = Math.pow(routeLL[i][0] - lat, 2) + Math.pow(routeLL[i][1] - lng, 2);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return { pos: routeLL[bestIdx], idx: bestIdx };
}

// Snap the train back to live position on demand
async function liveSnapBack() {
  simPause(); // Stop any playback
  simState.livePlayMode = false;
  
  // Restore original keyframes if they were shifted
  if (simState.originalKeyframes) {
    simState.keyframes = simState.originalKeyframes.map(k => ({...k}));
    simState.ttStartTime = simState.keyframes[0].t;
    simState.ttEndTime = simState.keyframes[simState.keyframes.length - 1].t;
    simState.originalKeyframes = null;
  simState.overtakeHandled = new Set();
  simState.liveDelay = simState.initialLiveDelay || simState.liveDelay; // Restore original delay if known
  }
  
  const tNum = document.getElementById('live-delay-num').value.trim();
  const tDate = document.getElementById('live-delay-date').value;
  const infoBox = document.getElementById('live-delay-info');
  if (!tNum || !tDate || !simState.routeLL || simState.routeLL.length === 0) return;
  
  const btn = document.getElementById('j-reset-live');
  if (btn) { btn.textContent = '📡 ...'; btn.disabled = true; }
  
  await refreshLivePosition(tNum, tDate, simState.routeLL, simState.primaryTrace, simState.liveWaypoints || [], infoBox);
  
  // Sync XO trains and clock to current real-world time
  const now = new Date();
  const startDate = new Date(tDate + "T00:00:00");
  const diffMs = now - startDate;
  simState.ttCurrentTime = diffMs / 60000;
  
  const clock = document.getElementById('sim-clock');
  if (clock) clock.textContent = formatTtTime(simState.ttCurrentTime);
  syncXoTrains();

  // Zoom to the live position when user explicitly clicks 📡 LIVE
  if (simState.trainMarker) map.setView(simState.trainMarker.getLatLng(), 10);
  
  if (btn) { btn.textContent = '📡 LIVE'; btn.disabled = false; }
}
// Helper: fetch live data and update marker + info box
async function refreshLivePosition(tNum, tDate, routeLL, primaryTrace, waypoints, infoBox) {
  try {
    const liveRes = await fetch(`http://localhost:8082/api/live-delay?train=${tNum}&date=${tDate}`);
    if (!liveRes.ok) return;
    const liveData = await liveRes.json();
    if (!liveData.success) return;
    console.log(`[LIVE REFRESH] station=${liveData.current_station} lat=${liveData.lat} lon=${liveData.lon} delay=${liveData.delay}`);
    
    // Store delay and score for live playback mode
    if (simState.initialLiveDelay === undefined) simState.initialLiveDelay = liveData.delay || 0;
    if (!simState.livePlayMode) {
      simState.liveDelay = liveData.delay || 0;
    }
    simState.liveScore = liveData.score || 50;

    let pos = null;
    let rawLat = liveData.lat, rawLon = liveData.lon;

    // Use live GPS coordinates directly for marker position (most accurate)
    if (rawLat && rawLon) {
      pos = [rawLat, rawLon];
      // Calculate progress along route for scrubber (approximate)
      const snapped = snapToRoute(rawLat, rawLon, routeLL);
      simState.progress = snapped.idx / routeLL.length;
    }

    // Fallback: use current_station code to find station position
    if (!pos && liveData.current_station && waypoints.length > 0) {
      const stWp = waypoints.find(w => w.code === liveData.current_station || (w.tt && w.tt.code === liveData.current_station));
      if (stWp) {
        pos = [stWp.lat, stWp.lng];
        const snapped = snapToRoute(stWp.lat, stWp.lng, routeLL);
        simState.progress = snapped.idx / routeLL.length;
      }
    }

    if (!pos) return;

    const iconHTML = `<div class="train-dot-wrap"><div class="train-dot"></div><div class="train-ring"></div><div class="train-ring"></div><div class="train-ring"></div><div style="position:absolute; left:20px; top:-5px; background:#e74c3c; color:#fff; font-size:10px; padding:2px 4px; border-radius:4px; font-weight:bold; white-space:nowrap; box-shadow:0 0 5px rgba(0,0,0,0.5);">🚂 ${tNum} (Live)</div></div>`;
    const icon = L.divIcon({ html: iconHTML, className: 'train-marker', iconSize: [28, 28], iconAnchor: [14, 14] });
    if (simState.trainMarker) {
       // Only move marker from GPS if we are NOT in active playback mode
       if (!simState.livePlayMode) {
          simState.trainMarker.setLatLng(pos);
       }
       simState.trainMarker.setIcon(icon);
    } else {
       simState.trainMarker = L.marker(pos, { icon, zIndexOffset: 1000 }).addTo(map);
    }
    // Don't change zoom — only move marker, user controls the view

    // Update info box
    const scoreColor = liveData.score >= 80 ? '#e74c3c' : (liveData.score >= 50 ? '#f39c12' : '#2ecc71');
    const delayColor = liveData.delay > 30 ? '#e74c3c' : (liveData.delay > 10 ? '#f39c12' : '#2ecc71');
    const statusEmoji = liveData.status === 'DEPARTED' ? '🚀' : (liveData.status === 'ARRIVED' ? '🛑' : '🔄');
    const statusColor = liveData.status === 'DEPARTED' ? '#2ecc71' : (liveData.status === 'ARRIVED' ? '#e74c3c' : '#f39c12');
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-IN', {hour:'2-digit', minute:'2-digit', second:'2-digit'});
    const r = (v) => v || '—';
    
    infoBox.style.display = 'block';
    infoBox.innerHTML = `
      <div style="font-weight:bold; font-size:13px; margin-bottom:2px; display:flex; justify-content:space-between; align-items:center;">
        <span>🚆 LIVE: ${tNum}${liveData.train_name ? ' — '+liveData.train_name : ''}</span>
        <span style="font-size:10px; background:${statusColor}22; color:${statusColor}; padding:2px 6px; border-radius:8px; border:1px solid ${statusColor}44;">${statusEmoji} ${r(liveData.status)}</span>
      </div>
      ${liveData.source || liveData.destination ? `<div style="font-size:10px; color:#888; margin-bottom:6px;">${r(liveData.source)} → ${r(liveData.destination)}</div>` : ''}
      
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:3px 12px; margin-bottom:6px;">
        <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">📍 Current Stn:</span> <span style="font-weight:bold;">${r(liveData.current_station)}</span></div>
        <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">➡️ Next Stn:</span> <span>${r(liveData.next_station)}</span></div>
      </div>
      
      <div style="border-top:1px solid rgba(255,255,255,0.08); padding-top:5px; margin-bottom:5px;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:3px 12px;">
          <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">Sched Arr:</span> <span>${r(liveData.sched_arr)}</span></div>
          <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">Actual Arr:</span> <span style="color:${liveData.delay_arr > 10 ? '#e74c3c' : '#2ecc71'}">${r(liveData.actual_arr)}</span></div>
          <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">Sched Dep:</span> <span>${r(liveData.sched_dep)}</span></div>
          <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">Actual Dep:</span> <span style="color:${liveData.delay_dep > 10 ? '#e74c3c' : '#2ecc71'}">${r(liveData.actual_dep)}</span></div>
        </div>
      </div>
      
      ${liveData.platform ? `<div style="display:flex; justify-content:space-between; margin-bottom:3px;"><span style="color:#aaa;">🔢 Platform:</span> <span style="font-weight:bold; color:#3498db;">${liveData.platform}</span></div>` : ''}
      
      <div style="border-top:1px solid rgba(255,255,255,0.08); padding-top:5px; display:grid; grid-template-columns:1fr 1fr; gap:3px 12px; margin-bottom:5px;">
        <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">⏳ Delay:</span> <span style="font-weight:bold; color:${delayColor}">${liveData.delay} min</span></div>
        <div style="display:flex; justify-content:space-between;"><span style="color:#aaa;">⚡ Score:</span> <span style="font-weight:bold; color:${scoreColor}">${liveData.score}/100</span></div>
      </div>
      
      <div style="background:${scoreColor}15; border:1px solid ${scoreColor}33; border-radius:6px; padding:4px 8px; text-align:center; margin-bottom:5px;">
        <span style="font-weight:bold; color:${scoreColor}; font-size:11px;">${liveData.tier}</span>
      </div>
      
      <div style="border-top:1px solid rgba(255,255,255,0.08); padding-top:5px; display:grid; grid-template-columns:1fr 1fr; gap:3px 12px; font-size:10px; margin-bottom:5px;">
        <div style="display:flex; justify-content:space-between;"><span style="color:#666;">From Origin:</span> <span style="color:#aaa;">${liveData.dist_from_origin_km ? liveData.dist_from_origin_km+' km' : '—'}</span></div>
        <div style="display:flex; justify-content:space-between;"><span style="color:#666;">From Last Stn:</span> <span style="color:#aaa;">${liveData.dist_from_last_km ? liveData.dist_from_last_km+' km' : '—'}</span></div>
      </div>
      
      <div style="border-top:1px solid rgba(255,255,255,0.08); padding-top:4px; font-size:10px;">
        <div style="display:flex; justify-content:space-between; margin-bottom:2px;"><span style="color:#666;">🌍 Location:</span> <span style="color:#888;">${pos[0].toFixed(5)}, ${pos[1].toFixed(5)}</span></div>
        <div style="display:flex; justify-content:space-between; align-items:center;"><span style="color:#666;">🔄 Updated: ${timeStr}</span> <span id="live-countdown" style="color:#2ecc71; font-weight:bold;">30s</span></div>
      </div>
    `;
    // Start countdown timer
    if (simState.liveCountdownTimer) clearInterval(simState.liveCountdownTimer);
    simState.liveCountdownSec = 30;
    simState.liveCountdownTimer = setInterval(() => {
      simState.liveCountdownSec--;
      const el = document.getElementById('live-countdown');
      if (el) {
        if (simState.liveCountdownSec <= 0) {
          el.textContent = '⏳ refreshing...';
          el.style.color = '#f39c12';
        } else {
          el.textContent = simState.liveCountdownSec + 's';
          el.style.color = simState.liveCountdownSec <= 5 ? '#f39c12' : '#2ecc71';
        }
      }
    }, 1000);

    // If not in playback mode, sync simulation state to real-world time
    if (!simState.livePlayMode) {
      const startDateStr = document.getElementById('live-delay-date').value;
      const startDate = new Date(startDateStr + "T00:00:00");
      const diffMs = new Date() - startDate;
      simState.ttCurrentTime = diffMs / 60000;
      
      const clock = document.getElementById('sim-clock');
      if (clock) clock.textContent = formatTtTime(simState.ttCurrentTime);
      syncXoTrains();
    }
  } catch (e) { console.error('Live refresh error:', e); }
}

async function startLiveDelayMgmt() {
  const tNum = document.getElementById('live-delay-num').value.trim();
  const tDate = document.getElementById('live-delay-date').value;
  const btn = document.getElementById('live-delay-btn');
  const pbar = document.getElementById('live-delay-pbar');
  const pstatus = document.getElementById('live-delay-pstatus');
  const pwrap = document.getElementById('live-delay-progress-wrap');
  const infoBox = document.getElementById('live-delay-info');

  if (!tNum || !tDate) {
    alert("Please enter both Train Number and Date.");
    return;
  }

  // Clear any previous live refresh interval
  if (simState.liveInterval) { clearInterval(simState.liveInterval); simState.liveInterval = null; }
  simState.liveMode = true;

  btn.disabled = true;
  btn.textContent = '⚙️ LOADING...';
  pwrap.style.display = 'block';
  pbar.style.width = '10%';
  pstatus.textContent = 'Getting timetable...';
  infoBox.style.display = 'none';
  
  if (simState.trainMarker) { map.removeLayer(simState.trainMarker); simState.trainMarker = null; }

  try {
    const daysOfWeek = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const dayStr = daysOfWeek[new Date(tDate).getDay()];

    const rRes = await fetch(`http://localhost:8082/api/train-route?train=${tNum}&day=${dayStr}&xing=true`);
    if (!rRes.ok) throw new Error("Could not fetch timetable");
    const rData = await rRes.json();
    if (!rData.success) throw new Error(rData.error || "Timetable failed");

    const waypoints = [];
    const resolved = [];
    for (let i = 0; i < rData.stations.length; i++) {
      const st = rData.stations[i];
      if (st.code && (st.code.startsWith('XX-') || st.code.startsWith('YY-'))) continue;
      const nameLow = st.name.toLowerCase();
      if (nameLow.includes('cabin') || nameLow.includes('marshalling') || 
          nameLow.includes('flyover') || nameLow.includes('outer cabin') ||
          nameLow.includes('advance starter')) continue;
      
      let candidates = [];
      if (st.code) candidates = STATIONS.filter(s => s.code === st.code);
      if (candidates.length === 0) candidates = STATIONS.filter(s => s.name.toLowerCase() === st.name.toLowerCase());
      resolved.push({ tt: st, candidates, idx: i });
    }
    
    for (let i = 0; i < resolved.length; i++) {
      const r = resolved[i];
      if (r.candidates.length === 0) continue;
      
      let mapSt = r.candidates[0];
      if (r.candidates.length > 1) {
        let refLat = null, refLng = null;
        if (waypoints.length > 0) {
          refLat = waypoints[waypoints.length - 1].lat;
          refLng = waypoints[waypoints.length - 1].lng;
        } else {
          for (let j = i + 1; j < resolved.length && j <= i + 5; j++) {
            if (resolved[j].candidates.length === 1) {
              refLat = resolved[j].candidates[0].lat;
              refLng = resolved[j].candidates[0].lng;
              break;
            }
          }
        }
        if (refLat !== null) {
          let bestDist = Infinity;
          for (const c of r.candidates) {
            const d = (c.lat - refLat) ** 2 + (c.lng - refLng) ** 2;
            if (d < bestDist) { bestDist = d; mapSt = c; }
          }
        }
      }
      
      let useNid = mapSt.nid;
      if (r.tt.platform && mapSt.platformNodes) {
        const pf = mapSt.platformNodes.find(p => p.ref === String(r.tt.platform));
        if (pf && ADJ[pf.nid] && ADJ[pf.nid].length > 0) useNid = pf.nid;
      }
      
      let targetNids = [useNid];
      if (!r.tt.platform) {
        if (mapSt.platformNodes) targetNids.push(...mapSt.platformNodes.map(n=>n.nid));
        if (mapSt.sidingNodes) targetNids.push(...mapSt.sidingNodes.map(n=>n.nid));
      }
      
      if (waypoints.length === 0 || waypoints[waypoints.length - 1].nid !== useNid) {
        waypoints.push({
          nid: useNid, stNid: mapSt.nid,
          st: mapSt,
          lat: mapSt.lat, lng: mapSt.lng,
          name: mapSt.name, code: mapSt.code || r.tt.code,
          targetNids: targetNids,
          tt: r.tt
        });
      }
    }

    pbar.style.width = '30%';
    pstatus.textContent = 'Tracing physical route...';
    
    const isShorten = document.getElementById('live-tg-shorten') && document.getElementById('live-tg-shorten').classList.contains('on');
    let targetWaypoints = waypoints;
    if (isShorten) {
      targetWaypoints = waypoints.filter((wp, idx) => {
        if (idx === 0 || idx === waypoints.length - 1) return true;
        const tt = wp.tt;
        if (tt.arrival === tt.departure && !tt.halt_mins) return false;
        if (tt.halt_mins !== null && parseInt(tt.halt_mins) === 0) return false;
        return true;
      });
    }

    if (lRoute) lRoute.clearLayers();
    const primaryTrace = await traceRoute(targetWaypoints, false, pbar, pstatus);
    
    // Force altTrace to use the EXACT same ending node to prevent straight-line breaks!
    if (primaryTrace && primaryTrace.fullPath && primaryTrace.fullPath.length > 0) {
       targetWaypoints[0].targetNids = [primaryTrace.fullPath[0]];
       targetWaypoints[targetWaypoints.length - 1].targetNids = [primaryTrace.fullPath[primaryTrace.fullPath.length - 1]];
    }
    
    pbar.style.width = '50%';
    pstatus.textContent = 'Checking for shortcuts...';
    let altTrace = await traceRoute(targetWaypoints, true, pbar, pstatus);
    
    let savedKm = primaryTrace.distKm - altTrace.distKm;
    let hasShortcut = savedKm > 0.5;
    
    onTimetableRouteComputed(primaryTrace.fullPath, targetWaypoints, primaryTrace.distKm, tNum, rData, primaryTrace, altTrace, hasShortcut, savedKm, false);
    
    // Store references for liveSnapBack
    simState.primaryTrace = primaryTrace;
    simState.liveWaypoints = waypoints;
    
    // Update live-shortcut-info
    const liveSimInfo = document.getElementById('live-shortcut-info');
    const liveSimText = document.getElementById('live-shortcut-text');
    if (liveSimInfo && liveSimText) {
      if (hasShortcut) {
        liveSimInfo.style.display = 'block';
        liveSimText.innerHTML = `Alternate non-stop path available.<br>Distance saved: <b>${savedKm.toFixed(1)} km</b>`;
      } else {
        liveSimInfo.style.display = 'none';
      }
    }

    // Register route so Route-Only Stations toggle works
    const routeLL = simState.routeLL;
    if (typeof trainRoutes !== 'undefined') {
      trainRoutes.set(tNum, {
        coords: routeLL, rawCoords: [], polyline: null, altPolyline: null, color: '#3498db', visible: true,
        hasShortcut: hasShortcut, savedKm: savedKm,
        name: tNum, totalPoints: 0,
        snappedPoints: primaryTrace.targetWaypoints.length, waypointCount: primaryTrace.targetWaypoints.length,
        stationList: primaryTrace.targetWaypoints
      });
    }

    pbar.style.width = '70%';
    pstatus.textContent = 'Fetching live location...';

    // Show Decision Panel and reset log
    const dBox = document.getElementById('decision-panel');
    const dLog = document.getElementById('decision-log');
    if (dBox) dBox.style.display = 'block';
    if (dLog) dLog.innerHTML = '<div style="padding:15px; color:var(--dim); font-size:10px; text-align:center;">SCANNING LIVE TRACKS...</div>';

    // First live fetch — directly to live position, no start flash
    await refreshLivePosition(tNum, tDate, routeLL, primaryTrace, waypoints, infoBox);
    // Zoom to live position once on initial load
    if (simState.trainMarker) map.setView(simState.trainMarker.getLatLng(), 10);

    pbar.style.width = '100%';
    pstatus.textContent = '✔ Live tracking active — refreshing every 30s';
    setTimeout(() => { pwrap.style.display = 'none'; }, 2000);

    // Start 30-second auto-refresh
    simState.liveInterval = setInterval(() => {
      refreshLivePosition(tNum, tDate, routeLL, primaryTrace, waypoints, infoBox);
    }, 30000);

  } catch (err) {
    pstatus.textContent = '❌ ' + err.message;
    console.error(err);
  } finally {
    simState.liveMode = false;
    btn.disabled = false;
    btn.textContent = '⚙️ MANAGE';
  }
}
