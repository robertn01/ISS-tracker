/* ─────────────────────────────────────────────────────────────
   ISS MISSION CONTROL — app.js
   Position source: api.wheretheiss.at  (HTTPS + CORS ✓)
   Crew source    : api.open-notify.org via corsproxy.io
   Globe          : CesiumJS with built-in Natural Earth imagery
                    (no Ion token required)
───────────────────────────────────────────────────────────── */

'use strict';

// ── API endpoints ──────────────────────────────────────────
// wheretheiss.at: native HTTPS, Access-Control-Allow-Origin: *
const WHERETHEISS_URL = 'https://api.wheretheiss.at/v1/satellites/25544';

// Open Notify crew — needs a CORS proxy from the browser
const CREW_DIRECT     = 'https://api.open-notify.org/astros.json';
const CREW_PROXIED    = 'https://corsproxy.io/?' + encodeURIComponent(CREW_DIRECT);
const CREW_ALLORIGINS = 'https://api.allorigins.win/get?url=' + encodeURIComponent(CREW_DIRECT);

// ── Orbital constants (ISS mean values) ───────────────────
const PERIOD_MIN  = 92.68;
const INCL_DEG    = 51.64;
const ISS_LAUNCH  = new Date('1998-11-20T00:00:00Z');

// ── App state ──────────────────────────────────────────────
let viewer         = null;
let issEntity      = null;
let coneEntity     = null;
let polylineEntity = null;
let trackPositions = [];
let groundTrackOn  = false;
let coneOn         = true;
let currentLat     = 0;
let currentLon     = 0;
let currentAlt     = 408;  // km — updated from API
let currentVel     = 7.66; // km/s
let countdown      = 5;
let trackFollowing = true;

// ── CESIUM INIT ────────────────────────────────────────────
function initCesium() {
  // Clear any stale Ion token — we use built-in assets only
  Cesium.Ion.defaultAccessToken = '';

  // Use Cesium's bundled Natural Earth II imagery — no token, no network call
  const imagery = new Cesium.TileMapServiceImageryProvider({
    url: Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
  });

  viewer = new Cesium.Viewer('cesiumContainer', {
    imageryProvider      : imagery,
    terrainProvider      : new Cesium.EllipsoidTerrainProvider(), // no Ion needed
    baseLayerPicker      : false,
    geocoder             : false,
    homeButton           : false,
    sceneModePicker      : false,
    navigationHelpButton : false,
    animation            : false,
    timeline             : false,
    fullscreenButton     : false,
    infoBox              : false,
    selectionIndicator   : false,
    creditContainer      : document.createElement('div'),
  });

  // Scene aesthetics
  viewer.scene.globe.enableLighting  = true;
  viewer.scene.skyAtmosphere.show    = true;
  viewer.scene.skyBox.show           = true;
  viewer.scene.sun.show              = true;
  viewer.scene.moon.show             = true;
  viewer.scene.backgroundColor       = Cesium.Color.BLACK;
  viewer.scene.globe.showGroundAtmosphere = true;

  // Real-time clock
  viewer.clock.shouldAnimate = true;
  viewer.clock.multiplier    = 1;
  viewer.clock.currentTime   = Cesium.JulianDate.now();

  // ISS entity — billboard + point + label
  issEntity = viewer.entities.add({
    name    : 'ISS',
    position: Cesium.Cartesian3.fromDegrees(0, 0, 408000),
    billboard: {
      image           : buildISSIcon(),
      width           : 48,
      height          : 48,
      pixelOffset     : new Cesium.Cartesian2(0, -24),
      eyeOffset       : new Cesium.Cartesian3(0, 0, -5000),
      scaleByDistance : new Cesium.NearFarScalar(1e5, 1.2, 1e8, 0.4),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    point: {
      pixelSize   : 10,
      color       : Cesium.Color.fromCssColorString('#00d4ff'),
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 1,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    label: {
      text             : 'ISS',
      font             : 'bold 13px sans-serif',
      fillColor        : Cesium.Color.fromCssColorString('#00d4ff'),
      outlineColor     : Cesium.Color.BLACK,
      outlineWidth     : 2,
      style            : Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset      : new Cesium.Cartesian2(0, 30),
      horizontalOrigin : Cesium.HorizontalOrigin.CENTER,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });

  // Visibility footprint ellipse on ground
  coneEntity = viewer.entities.add({
    name    : 'Visibility Footprint',
    position: Cesium.Cartesian3.fromDegrees(0, 0, 0),
    ellipse: {
      semiMinorAxis : 2230000,
      semiMajorAxis : 2230000,
      material      : Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.06),
      outline       : true,
      outlineColor  : Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.25),
      outlineWidth  : 1,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    },
  });

  // Ground track polyline
  polylineEntity = viewer.entities.add({
    name    : 'Ground Track',
    polyline: {
      positions    : new Cesium.CallbackProperty(() => trackPositions, false),
      width        : 1.5,
      material     : new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.15,
        color    : Cesium.Color.fromCssColorString('#ffb800').withAlpha(0.6),
      }),
      clampToGround: true,
    },
    show: groundTrackOn,
  });

  // Initial camera — full-Earth overview
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(0, 20, 22000000),
  });
}

// SVG icon rendered as base-64 data URL
function buildISSIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
    <rect x="2"  y="20" width="16" height="8" rx="1" fill="#1a3a6b" stroke="#00d4ff" stroke-width="0.8"/>
    <line x1="6"  y1="20" x2="6"  y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <line x1="10" y1="20" x2="10" y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <line x1="14" y1="20" x2="14" y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <rect x="30" y="20" width="16" height="8" rx="1" fill="#1a3a6b" stroke="#00d4ff" stroke-width="0.8"/>
    <line x1="34" y1="20" x2="34" y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <line x1="38" y1="20" x2="38" y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <line x1="42" y1="20" x2="42" y2="28" stroke="#00d4ff" stroke-width="0.5"/>
    <rect x="2"  y="23" width="44" height="2" fill="#4a7ab5"/>
    <rect x="18" y="19" width="12" height="10" rx="5" fill="#c8daf0" stroke="#00d4ff" stroke-width="0.8"/>
    <circle cx="24" cy="24" r="3.5" fill="#00d4ff" opacity="0.95"/>
    <circle cx="24" cy="24" r="5.5" fill="none" stroke="#00d4ff" stroke-width="0.5" opacity="0.4"/>
  </svg>`;
  return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
}

// ── FETCH ISS POSITION ─────────────────────────────────────
// Primary: wheretheiss.at (HTTPS, CORS enabled, returns altitude + velocity)
async function fetchPosition() {
  let lat, lon, alt, vel, vis;
  let success = false;

  // ── Attempt 1: wheretheiss.at ──────────────────────────
  try {
    const r    = await fetch(WHERETHEISS_URL, { cache: 'no-store' });
    const data = await r.json();
    lat  = parseFloat(data.latitude);
    lon  = parseFloat(data.longitude);
    alt  = parseFloat(data.altitude);        // km
    vel  = parseFloat(data.velocity) / 3600; // km/h → km/s
    vis  = data.visibility;                  // 'daylight' | 'eclipsed'
    success = true;
  } catch (_) {
    // fall through
  }

  if (!success) {
    // ── Attempt 2: simulate (physics approximation) ────
    simulatePosition();
    setStatus('SIMULATION MODE', 'warn');
    return;
  }

  currentLat = lat;
  currentLon = lon;
  currentAlt = alt;
  currentVel = vel;

  updatePanels(lat, lon, alt, vel, vis);
  updateGlobe(lat, lon, alt);
  updateTicker(lat, lon, alt, vel);

  document.getElementById('last-fetch').textContent = new Date().toISOString().slice(11, 19);
  setStatus('LIVE — TRACKING', 'live');
}

// ── SIMULATION FALLBACK ────────────────────────────────────
let simEpoch = Date.now() / 1000 - Math.random() * 5543; // random orbit phase
function simulatePosition() {
  simEpoch += 5;
  const t   = simEpoch;
  const lon = (((t * 360 / (PERIOD_MIN * 60)) % 360) + 360) % 360 - 180;
  const lat = INCL_DEG * Math.sin((t * 2 * Math.PI) / (PERIOD_MIN * 60));
  const alt = 408 + Math.sin(t * 0.00013) * 3;
  currentLat = lat; currentLon = lon; currentAlt = alt;
  updatePanels(lat, lon, alt, 7.66, null);
  updateGlobe(lat, lon, alt);
  updateTicker(lat, lon, alt, 7.66);
  document.getElementById('last-fetch').textContent = new Date().toISOString().slice(11, 19);
}

// ── UPDATE LEFT PANEL ──────────────────────────────────────
function updatePanels(lat, lon, alt, vel, vis) {
  const fmtLat = lat >= 0 ? lat.toFixed(4)+'° N' : Math.abs(lat).toFixed(4)+'° S';
  const fmtLon = lon >= 0 ? lon.toFixed(4)+'° E' : Math.abs(lon).toFixed(4)+'° W';

  document.getElementById('lat').textContent = fmtLat;
  document.getElementById('lon').textContent = fmtLon;
  document.getElementById('alt').textContent = alt.toFixed(1) + ' km';
  document.getElementById('vel').textContent = vel.toFixed(2) + ' km/s';

  // Day/night from API or derived
  const isDaytime = vis ? vis === 'daylight' : isDayAt(lat, lon);
  const dnEl = document.getElementById('daynight');
  dnEl.textContent = isDaytime ? 'DAY' : 'NIGHT';
  dnEl.style.color = isDaytime ? '#ffb800' : '#7a9abf';

  document.getElementById('land-sea').textContent = isLikelyLand(lat, lon) ? 'LAND' : 'OCEAN';
}

// ── UPDATE GLOBE ───────────────────────────────────────────
function updateGlobe(lat, lon, alt) {
  if (!viewer) return;

  const altM = alt * 1000; // km → m
  const pos  = Cesium.Cartesian3.fromDegrees(lon, lat, altM);

  issEntity.position  = pos;
  coneEntity.position = Cesium.Cartesian3.fromDegrees(lon, lat, 100);

  if (groundTrackOn) {
    trackPositions.push(Cesium.Cartesian3.fromDegrees(lon, lat, 5000));
    if (trackPositions.length > 500) trackPositions.shift();
  }

  viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date());

  if (trackFollowing) {
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, 7500000),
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
  let people = null;

  // Try corsproxy.io first
  try {
    const r    = await fetch(CREW_PROXIED, { cache: 'no-store' });
    const data = await r.json();
    if (data.message === 'success') people = data.people;
  } catch (_) {}

  // Try allorigins
  if (!people) {
    try {
      const r    = await fetch(CREW_ALLORIGINS, { cache: 'no-store' });
      const wrap = await r.json();
      const data = JSON.parse(wrap.contents);
      if (data.message === 'success') people = data.people;
    } catch (_) {}
  }

  if (people) {
    renderCrew(people.filter(p => p.craft === 'ISS'));
  } else {
    renderFallbackCrew();
  }
}

// Nationality / role lookup for known astronauts
const CREW_META = {
  'Suni Williams'       : { agency: 'NASA',      flag: '🇺🇸', role: 'Commander'       },
  'Butch Wilmore'       : { agency: 'NASA',      flag: '🇺🇸', role: 'Pilot'            },
  'Nick Hague'          : { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Aleksandr Gorbunov'  : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer'  },
  'Don Pettit'          : { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Aleksei Ovchinin'    : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Commander'        },
  'Ivan Vagner'         : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer'  },
  'Oleg Kononenko'      : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Commander'        },
  'Nikolai Chub'        : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer'  },
  'Tracy Caldwell Dyson': { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Mike Barratt'        : { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Matthew Dominick'    : { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Jeanette Epps'       : { agency: 'NASA',      flag: '🇺🇸', role: 'Mission Specialist'},
  'Alexander Grebenkin' : { agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer'  },
  "Loral O'Hara"        : { agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer'  },
  'Andreas Mogensen'    : { agency: 'ESA',       flag: '🇩🇰', role: 'Commander'        },
  'Satoshi Furukawa'    : { agency: 'JAXA',      flag: '🇯🇵', role: 'Flight Engineer'  },
  'Koichi Wakata'       : { agency: 'JAXA',      flag: '🇯🇵', role: 'Commander'        },
};

function renderCrew(people) {
  const list  = document.getElementById('crew-list');
  const count = document.getElementById('crew-count');
  count.textContent = people.length;
  list.innerHTML = '';
  people.forEach((p, i) => {
    const meta = CREW_META[p.name] || { agency: 'NASA', flag: '🌍', role: 'Flight Engineer' };
    const init = p.name.split(' ').map(w => w[0]).slice(0, 2).join('');
    const div  = document.createElement('div');
    div.className = 'crew-member';
    div.style.animationDelay = (i * 0.06) + 's';
    div.innerHTML = `
      <div class="crew-avatar">${init}</div>
      <div class="crew-info">
        <div class="crew-name">${p.name}</div>
        <div class="crew-role">${meta.role} · ${meta.agency}</div>
      </div>
      <div class="crew-flag" title="${meta.agency}">${meta.flag}</div>`;
    list.appendChild(div);
  });
}

function renderFallbackCrew() {
  const fallback = [
    { name: 'Anne McClain',          agency: 'NASA',      flag: '🇺🇸', role: 'Commander'      },
    { name: 'Nichole Mann',          agency: 'NASA',      flag: '🇺🇸', role: 'Pilot'           },
    { name: 'Don Pettit',            agency: 'NASA',      flag: '🇺🇸', role: 'Flight Engineer' },
    { name: 'Aleksei Ovchinin',      agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
    { name: 'Ivan Vagner',           agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
    { name: 'Kirill Peskov',         agency: 'Roscosmos', flag: '🇷🇺', role: 'Flight Engineer' },
    { name: 'Takuya Onishi',         agency: 'JAXA',      flag: '🇯🇵', role: 'Flight Engineer' },
  ];
  renderCrew(fallback.map(p => ({ name: p.name, craft: 'ISS', _meta: p })));
  // override meta for fallback entries
  const items = document.querySelectorAll('.crew-member');
  fallback.forEach((p, i) => {
    if (items[i]) {
      items[i].querySelector('.crew-role').textContent = `${p.role} · ${p.agency}`;
      items[i].querySelector('.crew-flag').textContent  = p.flag;
    }
  });
}

// ── CLOCKS ─────────────────────────────────────────────────
function updateClocks() {
  const now = new Date();
  document.getElementById('utc-clock').textContent = now.toISOString().slice(11, 19);

  const diffMs = now - ISS_LAUNCH;
  const days   = Math.floor(diffMs / 864e5);
  const hh     = String(Math.floor((diffMs % 864e5) / 36e5)).padStart(2, '0');
  const mm     = String(Math.floor((diffMs % 36e5) / 6e4)).padStart(2, '0');
  const ss     = String(Math.floor((diffMs % 6e4) / 1e3)).padStart(2, '0');
  document.getElementById('met-clock').textContent = `${days}d ${hh}:${mm}:${ss}`;

  document.getElementById('station-age').textContent =
    (diffMs / (365.25 * 864e5)).toFixed(1) + ' years';
}

function updateCountdown() {
  countdown--;
  if (countdown <= 0) { countdown = 5; fetchPosition(); }
  document.getElementById('next-update').textContent = countdown + 's';
}

function updateOrbitsToday() {
  const now      = new Date();
  const midnight = new Date(now.toDateString());
  document.getElementById('orbits-today').textContent =
    Math.floor((now - midnight) / 6e4 / PERIOD_MIN);
}

// ── TICKER ─────────────────────────────────────────────────
function updateTicker(lat, lon, alt, vel) {
  const fLat = lat >= 0 ? lat.toFixed(2)+'°N' : Math.abs(lat).toFixed(2)+'°S';
  const fLon = lon >= 0 ? lon.toFixed(2)+'°E' : Math.abs(lon).toFixed(2)+'°W';
  const crew = document.getElementById('crew-count').textContent || '--';
  document.getElementById('ticker-text').textContent =
    `ISS MISSION CONTROL  ·  LIVE POSITION: ${fLat}, ${fLon}  ·  `+
    `ALTITUDE: ${alt.toFixed(1)} km  ·  VELOCITY: ${vel.toFixed(2)} km/s  ·  `+
    `ORBITAL PERIOD: ${PERIOD_MIN} min  ·  INCLINATION: ${INCL_DEG}°  ·  `+
    `CREW ABOARD: ${crew}  ·  CONTINUOUSLY INHABITED SINCE NOV 2, 2000  ·  `+
    `~15.5 ORBITS PER DAY  ·  TRACKING POWERED BY WHERETHEISS.AT`;
}

// ── STATUS HELPERS ─────────────────────────────────────────
function setStatus(text, type) {
  document.getElementById('status-text').textContent = text;
  const dot = document.querySelector('.pulse-dot');
  dot.style.background = type === 'live' ? 'var(--accent3)'
                       : type === 'warn' ? 'var(--warn)'
                       : 'var(--danger)';
}

// ── HELPERS ────────────────────────────────────────────────
function isDayAt(lat, lon) {
  const now  = new Date();
  const doy  = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  const decl = 23.45 * Math.sin((2 * Math.PI / 365) * (doy - 81));
  const ha   = (now.getUTCHours() * 60 + now.getUTCMinutes()) / 4 + lon - 180;
  return (Math.sin(lat*Math.PI/180)*Math.sin(decl*Math.PI/180) +
          Math.cos(lat*Math.PI/180)*Math.cos(decl*Math.PI/180)*Math.cos(ha*Math.PI/180)) > 0;
}

function isLikelyLand(lat, lon) {
  if (lon > -80 && lon < 20  && lat > -55 && lat < 65)  return false; // Atlantic
  if (lon > 50  && lon < 180 && lat > -60 && lat < 10)  return false; // Indian/S.Pacific
  if (lon > -180 && lon < -80 && lat > -60 && lat < 60) return false; // E.Pacific
  return true;
}

// ── TOGGLE / VIEW CONTROLS ─────────────────────────────────
function toggleGroundTrack() {
  groundTrackOn = !groundTrackOn;
  document.getElementById('toggle-track').classList.toggle('active', groundTrackOn);
  if (polylineEntity) polylineEntity.show = groundTrackOn;
  if (!groundTrackOn) trackPositions = [];
}
function toggleCone() {
  coneOn = !coneOn;
  document.getElementById('toggle-cone').classList.toggle('active', coneOn);
  if (coneEntity) coneEntity.show = coneOn;
}
function toggleDaylight() {
  const on = document.getElementById('toggle-day').classList.toggle('active');
  if (viewer) viewer.scene.globe.enableLighting = on;
}
function toggleStars() {
  const on = document.getElementById('toggle-stars').classList.toggle('active');
  if (viewer) {
    viewer.scene.skyBox.show     = on;
    viewer.scene.backgroundColor = on
      ? Cesium.Color.BLACK
      : Cesium.Color.fromCssColorString('#040b14');
  }
}

function setView(mode) {
  document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
  event.target.classList.add('active');
  trackFollowing = false;

  if (mode === 'track') {
    trackFollowing = true;
    updateGlobe(currentLat, currentLon, currentAlt);
  } else if (mode === 'globe') {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(currentLon, 20, 22000000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
      duration: 1.8,
    });
  } else if (mode === 'map') {
    viewer.scene.morphTo2D(1.5);
  }
}

// ── BOOT ───────────────────────────────────────────────────
async function boot() {
  initCesium();
  updateClocks();
  updateOrbitsToday();

  // Kick off first position fetch immediately
  await fetchPosition();
  // Crew fetch in parallel (don't block position display)
  fetchCrew();

  setInterval(updateClocks,      1000);
  setInterval(updateCountdown,   1000);
  setInterval(updateOrbitsToday, 60000);
}

document.addEventListener('DOMContentLoaded', boot);
