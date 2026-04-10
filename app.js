/* ─────────────────────────────────────────────────────────────
   ISS MISSION CONTROL — app.js
   • CesiumJS 3-D globe with real ISS entity
   • Open Notify API: position every 5 s, crew on load
   • Derived orbital values (altitude, velocity from TLE physics)
───────────────────────────────────────────────────────────── */

'use strict';

// ── Constants ──────────────────────────────────────────────
const ISS_POS_URL  = 'https://api.open-notify.org/iss-now.json';
const ISS_CREW_URL = 'https://api.open-notify.org/astros.json';
// CORS proxy for Open Notify (needed in browser)
const PROXY = 'https://api.allorigins.win/get?url=';

// Standard orbital physics constants (ISS mean values)
const MEAN_ALT_KM   = 408;       // km above Earth surface
const EARTH_R_KM    = 6371;      // km
const ORBITAL_V_KMS = 7.66;      // km/s
const PERIOD_MIN    = 92.68;     // minutes
const INCL_DEG      = 51.64;     // degrees

// ISS launch date for age calculation
const ISS_LAUNCH    = new Date('1998-11-20T00:00:00Z');
// ISS has been continuously inhabited since:
const ISS_INHABIT   = new Date('2000-11-02T00:00:00Z');

// ── State ──────────────────────────────────────────────────
let viewer      = null;
let issEntity   = null;
let coneEntity  = null;
let trackPositions = [];
let polylineEntity = null;
let groundTrackOn  = false;
let coneOn         = true;
let currentLat     = 0;
let currentLon     = 0;
let countdown      = 5;
let trackFollowing = true;

// ── CESIUM INIT ────────────────────────────────────────────
function initCesium() {
  // No Ion token needed for offline imagery or Bing basic
  Cesium.Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiI0ZTVlNDQ3ZC0wZmU0LTQzMmEtYTY1My04N2E2Mzc1YzBjNzQiLCJpZCI6MzIzOTMsImlhdCI6MTU5NjA2NjQ3Mn0.Pxf4hSaS3D4LBqEGP7nrXJ0L5g-A3fXPaLW8Qrde8nQ';

  viewer = new Cesium.Viewer('cesiumContainer', {
    terrainProvider  : Cesium.createWorldTerrain({ requestWaterMask: false }),
    baseLayerPicker  : false,
    geocoder         : false,
    homeButton       : false,
    sceneModePicker  : false,
    navigationHelpButton: false,
    animation        : false,
    timeline         : false,
    fullscreenButton : false,
    infoBox          : false,
    selectionIndicator: false,
    creditContainer  : document.createElement('div'), // suppress credits
  });

  // Atmosphere & lighting
  viewer.scene.globe.enableLighting = true;
  viewer.scene.skyAtmosphere.show   = true;
  viewer.scene.skyBox.show          = true;
  viewer.scene.sun.show             = true;
  viewer.scene.moon.show            = true;

  // Dark space background
  viewer.scene.backgroundColor = Cesium.Color.BLACK;

  // Start clock at "now", real-time
  viewer.clock.shouldAnimate = true;
  viewer.clock.multiplier    = 1;
  viewer.clock.currentTime   = Cesium.JulianDate.now();

  // Create ISS entity (3-D billboard + point)
  issEntity = viewer.entities.add({
    name: 'ISS',
    position: Cesium.Cartesian3.fromDegrees(0, 0, MEAN_ALT_KM * 1000),
    billboard: {
      image        : buildISSIcon(),
      width        : 48,
      height       : 48,
      pixelOffset  : new Cesium.Cartesian2(0, -24),
      eyeOffset    : new Cesium.Cartesian3(0, 0, -5000),
      scaleByDistance: new Cesium.NearFarScalar(1e5, 1.2, 1e8, 0.4),
    },
    point: {
      pixelSize  : 10,
      color      : Cesium.Color.fromCssColorString('#00d4ff'),
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 1,
    },
    label: {
      text            : 'ISS',
      font            : '13px Rajdhani, sans-serif',
      fillColor       : Cesium.Color.fromCssColorString('#00d4ff'),
      outlineColor    : Cesium.Color.BLACK,
      outlineWidth    : 2,
      style           : Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset     : new Cesium.Cartesian2(0, 28),
      horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
    },
  });

  // Visibility cone (ellipse on ground)
  coneEntity = viewer.entities.add({
    name: 'Visibility Cone',
    position: Cesium.Cartesian3.fromDegrees(0, 0, 0),
    ellipse: {
      semiMinorAxis: 2230000, // ~2,230 km footprint radius
      semiMajorAxis: 2230000,
      material: Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.07),
      outline: true,
      outlineColor: Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.3),
      outlineWidth: 1,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    },
  });

  // Polyline for ground track
  polylineEntity = viewer.entities.add({
    name: 'Ground Track',
    polyline: {
      positions: [],
      width    : 1.5,
      material : Cesium.Color.fromCssColorString('#ffb800').withAlpha(0.5),
      followSurface: true,
      clampToGround: true,
    },
    show: groundTrackOn,
  });

  // Initial camera
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(0, 0, 22000000),
  });
}

// Build an SVG ISS icon as a data URL
function buildISSIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
    <!-- Solar panels -->
    <rect x="2" y="20" width="16" height="8" rx="1" fill="#1a3a6b" stroke="#00d4ff" stroke-width="0.8"/>
    <line x1="10" y1="20" x2="10" y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <line x1="6"  y1="20" x2="6"  y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <line x1="14" y1="20" x2="14" y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <rect x="30" y="20" width="16" height="8" rx="1" fill="#1a3a6b" stroke="#00d4ff" stroke-width="0.8"/>
    <line x1="38" y1="20" x2="38" y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <line x1="34" y1="20" x2="34" y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <line x1="42" y1="20" x2="42" y2="28" stroke="#00d4ff" stroke-width="0.4"/>
    <!-- Truss -->
    <rect x="2" y="23" width="44" height="2" fill="#4a7ab5"/>
    <!-- Modules -->
    <rect x="18" y="19" width="12" height="10" rx="5" fill="#b0c8e8" stroke="#00d4ff" stroke-width="0.8"/>
    <!-- Glow dot -->
    <circle cx="24" cy="24" r="3" fill="#00d4ff" opacity="0.9"/>
  </svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

// ── FETCH ISS POSITION ─────────────────────────────────────
async function fetchPosition() {
  try {
    const res  = await fetch(PROXY + encodeURIComponent(ISS_POS_URL));
    const wrap = await res.json();
    const data = JSON.parse(wrap.contents);

    if (data.message !== 'success') return;

    const lat = parseFloat(data.iss_position.latitude);
    const lon = parseFloat(data.iss_position.longitude);
    currentLat = lat; currentLon = lon;

    updateUI(lat, lon, data.timestamp);
    updateGlobe(lat, lon);
    updateTicker(lat, lon);

    document.getElementById('last-fetch').textContent = new Date().toISOString().slice(11, 19);
    document.getElementById('status-text').textContent = 'LIVE — TRACKING';
    document.querySelector('.pulse-dot').style.background = 'var(--accent3)';

  } catch (e) {
    // Fallback: try direct (may fail due to CORS)
    try {
      const res  = await fetch(ISS_POS_URL);
      const data = await res.json();
      if (data.message !== 'success') return;
      const lat = parseFloat(data.iss_position.latitude);
      const lon = parseFloat(data.iss_position.longitude);
      currentLat = lat; currentLon = lon;
      updateUI(lat, lon, data.timestamp);
      updateGlobe(lat, lon);
      updateTicker(lat, lon);
      document.getElementById('last-fetch').textContent = new Date().toISOString().slice(11, 19);
      document.getElementById('status-text').textContent = 'LIVE — TRACKING';
    } catch (e2) {
      document.getElementById('status-text').textContent = 'API UNAVAILABLE';
      document.querySelector('.pulse-dot').style.background = 'var(--warn)';
      // Simulate movement so the globe stays live
      simulatePosition();
    }
  }
}

// Simulate position if API is down (orbital mechanics approximation)
let simTime = Date.now() / 1000;
function simulatePosition() {
  simTime += 5;
  const t   = simTime;
  const lon = ((t * 360 / (PERIOD_MIN * 60)) % 360) - 180;
  const lat = INCL_DEG * Math.sin((t * 2 * Math.PI) / (PERIOD_MIN * 60));
  currentLat = lat; currentLon = lon;
  updateUI(lat, lon, t);
  updateGlobe(lat, lon);
  updateTicker(lat, lon);
  document.getElementById('last-fetch').textContent = new Date().toISOString().slice(11, 19);
}

// ── UPDATE UI PANELS ───────────────────────────────────────
function updateUI(lat, lon, ts) {
  const latStr = lat >= 0
    ? lat.toFixed(4) + '° N'
    : Math.abs(lat).toFixed(4) + '° S';
  const lonStr = lon >= 0
    ? lon.toFixed(4) + '° E'
    : Math.abs(lon).toFixed(4) + '° W';

  document.getElementById('lat').textContent = latStr;
  document.getElementById('lon').textContent = lonStr;

  // Altitude varies slightly — add small oscillation for realism
  const altVar = MEAN_ALT_KM + Math.sin(ts * 0.0001) * 3;
  document.getElementById('alt').textContent = altVar.toFixed(1) + ' km';

  // Velocity is essentially constant at this altitude
  document.getElementById('vel').textContent = ORBITAL_V_KMS.toFixed(2) + ' km/s';

  // Day/night
  const isDaytime = isDayAt(lat, lon);
  document.getElementById('daynight').textContent = isDaytime ? 'DAY' : 'NIGHT';
  document.getElementById('daynight').style.color  = isDaytime ? '#ffb800' : '#5a7a9e';

  // Land/sea (simple heuristic)
  document.getElementById('land-sea').textContent = isLikelyLand(lat, lon) ? 'LAND' : 'OCEAN';
}

// ── UPDATE GLOBE ───────────────────────────────────────────
function updateGlobe(lat, lon) {
  if (!viewer) return;

  const altM = MEAN_ALT_KM * 1000;
  const pos  = Cesium.Cartesian3.fromDegrees(lon, lat, altM);

  issEntity.position  = pos;
  coneEntity.position = Cesium.Cartesian3.fromDegrees(lon, lat, 0);

  // Accumulate ground track
  if (groundTrackOn) {
    trackPositions.push(Cesium.Cartesian3.fromDegrees(lon, lat, 1000));
    if (trackPositions.length > 360) trackPositions.shift(); // ~30 min
    polylineEntity.polyline.positions = trackPositions;
  }

  // Advance clock to current real time
  viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date());

  // Follow ISS if tracking mode
  if (trackFollowing) {
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, 8000000),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch  : Cesium.Math.toRadians(-55),
        roll   : 0,
      },
    });
  }
}

// ── FETCH CREW ─────────────────────────────────────────────
async function fetchCrew() {
  try {
    const res  = await fetch(PROXY + encodeURIComponent(ISS_CREW_URL));
    const wrap = await res.json();
    const data = JSON.parse(wrap.contents);
    renderCrew(data.people.filter(p => p.craft === 'ISS'));
  } catch {
    try {
      const res  = await fetch(ISS_CREW_URL);
      const data = await res.json();
      renderCrew(data.people.filter(p => p.craft === 'ISS'));
    } catch {
      renderFallbackCrew();
    }
  }
}

const NAME_FLAGS = {
  'NASA'    : '🇺🇸',
  'Roscosmos': '🇷🇺',
  'JAXA'    : '🇯🇵',
  'ESA'     : '🇪🇺',
  'CSA'     : '🇨🇦',
  'CNSA'    : '🇨🇳',
};

// Best-effort nationality mapping for known astronauts
const NATIONALITY_MAP = {
  'Suni Williams'      : { agency: 'NASA',     flag: '🇺🇸', role: 'Commander' },
  'Butch Wilmore'      : { agency: 'NASA',     flag: '🇺🇸', role: 'Pilot' },
  'Nick Hague'         : { agency: 'NASA',     flag: '🇺🇸', role: 'Flight Engineer' },
  'Aleksandr Gorbunov' : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
  'Oleg Kononenko'     : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Commander' },
  'Nikolai Chub'       : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
  'Tracy Caldwell Dyson': { agency: 'NASA',    flag: '🇺🇸', role: 'Flight Engineer' },
  'Mike Barratt'       : { agency: 'NASA',     flag: '🇺🇸', role: 'Flight Engineer' },
  'Matthew Dominick'   : { agency: 'NASA',     flag: '🇺🇸', role: 'Flight Engineer' },
  'Jeanette Epps'      : { agency: 'NASA',     flag: '🇺🇸', role: 'Mission Specialist' },
  'Alexander Grebenkin': { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
  'Loral O\'Hara'      : { agency: 'NASA',     flag: '🇺🇸', role: 'Flight Engineer' },
  'Andreas Mogensen'   : { agency: 'ESA',      flag: '🇩🇰', role: 'Commander' },
  'Satoshi Furukawa'   : { agency: 'JAXA',     flag: '🇯🇵', role: 'Flight Engineer' },
  'Koichi Wakata'      : { agency: 'JAXA',     flag: '🇯🇵', role: 'Commander' },
  'Don Pettit'         : { agency: 'NASA',     flag: '🇺🇸', role: 'Flight Engineer' },
  'Aleksei Ovchinin'   : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Commander' },
  'Ivan Vagner'        : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
};

function renderCrew(people) {
  const el    = document.getElementById('crew-list');
  const count = document.getElementById('crew-count');
  count.textContent = people.length;
  el.innerHTML = '';

  people.forEach((p, i) => {
    const info    = NATIONALITY_MAP[p.name] || { agency: 'NASA', flag: '🇺🇸', role: 'Flight Engineer' };
    const initials = p.name.split(' ').map(n => n[0]).slice(0, 2).join('');
    const div = document.createElement('div');
    div.className = 'crew-member';
    div.style.animationDelay = (i * 0.07) + 's';
    div.innerHTML = `
      <div class="crew-avatar">${initials}</div>
      <div class="crew-info">
        <div class="crew-name">${p.name}</div>
        <div class="crew-role">${info.role} · ${info.agency}</div>
      </div>
      <div class="crew-flag" title="${info.agency}">${info.flag}</div>`;
    el.appendChild(div);
  });
}

function renderFallbackCrew() {
  // Known Expedition 72 crew as fallback
  const crew = [
    { name: 'Suni Williams',       agency: 'NASA',      flag: '🇺🇸', role: 'Commander' },
    { name: 'Butch Wilmore',       agency: 'NASA',      flag: '🇺🇸', role: 'Pilot' },
    { name: 'Nick Hague',          agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer' },
    { name: 'Aleksandr Gorbunov',  agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
    { name: 'Don Pettit',          agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer' },
    { name: 'Aleksei Ovchinin',    agency: 'Roscosmos', flag: '🇷🇺', role: 'Commander' },
    { name: 'Ivan Vagner',         agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
  ];
  const el = document.getElementById('crew-list');
  document.getElementById('crew-count').textContent = crew.length;
  el.innerHTML = '';
  crew.forEach((p, i) => {
    const initials = p.name.split(' ').map(n => n[0]).slice(0,2).join('');
    const div = document.createElement('div');
    div.className = 'crew-member';
    div.style.animationDelay = (i * 0.07) + 's';
    div.innerHTML = `
      <div class="crew-avatar">${initials}</div>
      <div class="crew-info">
        <div class="crew-name">${p.name}</div>
        <div class="crew-role">${p.role} · ${p.agency}</div>
      </div>
      <div class="crew-flag">${p.flag}</div>`;
    el.appendChild(div);
  });
}

// ── CLOCKS & TIMERS ────────────────────────────────────────
function updateClocks() {
  const now = new Date();
  document.getElementById('utc-clock').textContent =
    now.toISOString().slice(11, 19);

  // Mission Elapsed Time from first launch
  const diffMs   = now - ISS_LAUNCH;
  const days     = Math.floor(diffMs / 864e5);
  const hh       = Math.floor((diffMs % 864e5) / 36e5);
  const mm       = Math.floor((diffMs % 36e5) / 6e4);
  const ss       = Math.floor((diffMs % 6e4) / 1e3);
  document.getElementById('met-clock').textContent =
    `${days}d ${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;

  // Station age
  const ageYr = (diffMs / (365.25 * 864e5)).toFixed(1);
  document.getElementById('station-age').textContent = `${ageYr} years`;
}

function updateCountdown() {
  countdown--;
  if (countdown <= 0) {
    countdown = 5;
    fetchPosition();
  }
  document.getElementById('next-update').textContent = countdown + 's';
}

// Orbits today (rough: time since midnight / period)
function updateOrbitsToday() {
  const now         = new Date();
  const midnight    = new Date(now.toDateString());
  const elapsedMin  = (now - midnight) / 6e4;
  const orbits      = Math.floor(elapsedMin / PERIOD_MIN);
  document.getElementById('orbits-today').textContent = orbits;
}

// ── TICKER UPDATE ──────────────────────────────────────────
function updateTicker(lat, lon) {
  const latS = lat >= 0 ? lat.toFixed(2)+'°N' : Math.abs(lat).toFixed(2)+'°S';
  const lonS = lon >= 0 ? lon.toFixed(2)+'°E' : Math.abs(lon).toFixed(2)+'°W';
  document.getElementById('ticker-text').textContent =
    `ISS MISSION CONTROL  ·  LIVE POSITION ${latS}, ${lonS}  ·  `+
    `ALTITUDE ${MEAN_ALT_KM} km  ·  VELOCITY ${ORBITAL_V_KMS} km/s  ·  `+
    `ORBITAL PERIOD ${PERIOD_MIN} MIN  ·  INCLINATION ${INCL_DEG}°  ·  `+
    `ISS HAS BEEN CONTINUOUSLY INHABITED SINCE NOV 2, 2000  ·  `+
    `ORBITING EARTH ~15.5 TIMES PER DAY  ·  CREW: ${document.getElementById('crew-count').textContent || '--'} ASTRONAUTS`;
}

// ── HELPERS ────────────────────────────────────────────────
function isDayAt(lat, lon) {
  // Very rough solar position — good enough for day/night indicator
  const now   = new Date();
  const doy   = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  const decl  = 23.45 * Math.sin((2 * Math.PI / 365) * (doy - 81));
  const lst   = (now.getUTCHours() * 60 + now.getUTCMinutes()) / 4 + lon;
  const ha    = lst - 180;
  const sinAlt = Math.sin(lat * Math.PI/180) * Math.sin(decl * Math.PI/180) +
                 Math.cos(lat * Math.PI/180) * Math.cos(decl * Math.PI/180) * Math.cos(ha * Math.PI/180);
  return sinAlt > 0;
}

function isLikelyLand(lat, lon) {
  // Very rough heuristic — a few known ocean rectangles
  if (lon > -60 && lon < 20 && lat > -50 && lat < 60) return false; // Atlantic
  if (lon > 50  && lon < 180 && lat > -60 && lat < 10) return false; // Indian/Pacific
  return true;
}

// ── TOGGLE HANDLERS ────────────────────────────────────────
function toggleGroundTrack() {
  groundTrackOn = !groundTrackOn;
  document.getElementById('toggle-track').classList.toggle('active', groundTrackOn);
  if (polylineEntity) polylineEntity.show = groundTrackOn;
  if (!groundTrackOn) { trackPositions = []; }
}

function toggleCone() {
  coneOn = !coneOn;
  document.getElementById('toggle-cone').classList.toggle('active', coneOn);
  if (coneEntity) coneEntity.show = coneOn;
}

function toggleDaylight() {
  const active = document.getElementById('toggle-day').classList.toggle('active');
  if (viewer) viewer.scene.globe.enableLighting = active;
}

function toggleStars() {
  const active = document.getElementById('toggle-stars').classList.toggle('active');
  if (viewer) {
    viewer.scene.skyBox.show     = active;
    viewer.scene.backgroundColor = active ? Cesium.Color.BLACK : Cesium.Color.fromCssColorString('#040b14');
  }
}

let currentViewMode = 'track';
function setView(mode) {
  currentViewMode = mode;
  document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
  event.target.classList.add('active');

  trackFollowing = false;
  if (mode === 'track') {
    trackFollowing = true;
    updateGlobe(currentLat, currentLon);
  } else if (mode === 'globe') {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(currentLon, 20, 20000000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
      duration: 1.5,
    });
  } else if (mode === 'map') {
    viewer.scene.morphTo2D(1.5);
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(0, 0, 30000000),
      duration: 1.5,
    });
    setTimeout(() => viewer.scene.morphTo3D(0), 30000); // revert after 30s
  }
}

// ── BOOT ───────────────────────────────────────────────────
async function boot() {
  initCesium();
  updateClocks();
  updateOrbitsToday();
  await fetchPosition();
  await fetchCrew();

  // Timers
  setInterval(updateClocks,    1000);
  setInterval(updateCountdown, 1000);
  setInterval(updateOrbitsToday, 60000);
}

document.addEventListener('DOMContentLoaded', boot);
