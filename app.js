// WardriveGo Display HUD — live relay data only; NOT CONNECTED when stale.
'use strict';
const HUD_VERSION = 1798848588;

const $ = id => document.getElementById(id);
const start = Date.now();
let alertData = null;
let alertShownFor = null;
let count = 0, bt = 0, recent = [], live = false, liveRate = null, liveElapsed = null, gpsOk = false;
let BOARDS = [];

function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function render() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('count').textContent = live ? count.toLocaleString() : '—';
  $('bt-count').textContent = live ? bt.toLocaleString() : '—';
  $('elapsed').textContent = live && liveElapsed != null ? fmtElapsed(liveElapsed * 1000) : '—';
  $('rate').textContent = live && liveRate != null ? liveRate : '—';
  const badge = $('sim-badge');
  badge.textContent = live ? 'LIVE' : 'NOT CONNECTED';
  badge.style.background = live ? '#69f0ae' : '#ff5252';
  if (!live) {
    $('last-seen').textContent = 'waiting for Zero via companion…';
    $('gps').textContent = 'NO GPS'; $('gps').className = 'pill bad';
    $('boards').textContent = 'BOARDS —'; $('boards').className = 'pill bad';
  } else if (recent.length) {
    const r = recent[0];
    $('last-seen').textContent = r.ssid + ' · ' + r.band + ' · ' + r.rssi + ' dBm';
  }
  $('recent-list').innerHTML = recent.slice(0, 7).map(r =>
    '<li><span>' + r.ssid + '</span><span class="band">' + r.band + '</span><span class="rssi">' + r.rssi + '</span></li>').join('');
  // Pre-drive / in-drive alerts: one line, worst problem first.
  const alertEl = $('alert'); if (!alertEl) { $('board-list').innerHTML=''; return; }
  const down = BOARDS.filter(b => !b.ok).length;
  if (!live) { alertEl.textContent = '⚠ START COMPANION + SHARING'; alertEl.className = 'bad'; }
  else if (!gpsOk) { alertEl.textContent = '⚠ NO GPS FIX — WAIT BEFORE DRIVING'; alertEl.className = 'warn'; }
  else if (down) { alertEl.textContent = '⚠ ' + down + ' BOARD DOWN'; alertEl.className = 'warn'; }
  else if (liveRate === 0) { alertEl.textContent = '⚠ NO NEW NETWORKS — SCANNING?'; alertEl.className = 'warn'; }
  else { alertEl.textContent = '✓ READY'; alertEl.className = 'good'; }
  renderAlert();
  $('board-list').innerHTML = BOARDS.map(b =>
    '<li><span>' + b.name + '</span><span class="band">' + b.band + '</span><span class="' + (b.ok ? 'probe-ok' : 'probe-fail') + '">' + (b.ok ? 'LINKED' : 'DOWN') + '</span></li>').join('');
}

setInterval(render, 2000);
render();

// Screen navigation: buttons take focus; Neural Band swipe moves focus, pinch clicks.
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    $(btn.dataset.screen).classList.add('active');
    btn.classList.add('active');
    if (btn.dataset.screen === 'screen-probe') runProbe();
  });
});
document.querySelector('.nav-btn').focus();

// ---- Reachability probe ----
// Question: can this HTTPS page, rendered through the phone, fetch the Zero?
// Targets: cp0 tailnet IP over https (cert will mismatch — a TLS error still
// proves reachability), plain http (mixed-content will likely block it — that
// block is itself the answer), and ?probe=<url> override for Tailscale Serve names.
const params = new URLSearchParams(location.search);
const TARGETS = [
  { label: 'cp0 Serve status.json', url: 'https://cp0.tail031d66.ts.net/status.json' },
  { label: 'cp0 Serve no-cors', url: 'https://cp0.tail031d66.ts.net/status.json', noCors: true },
  { label: 'public control example.com', url: 'https://example.com/', noCors: true },
  { label: 'same-origin app.js', url: 'app.js' },
];
if (params.get('probe')) TARGETS.unshift({ label: 'custom probe URL', url: params.get('probe') });

async function probeOne(t) {
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(t.url, { signal: ctl.signal, cache: 'no-store', mode: t.noCors ? 'no-cors' : 'cors' });
    clearTimeout(timer);
    return { ...t, ok: true, detail: 'HTTP ' + res.status + ' · ' + (Date.now() - t0) + 'ms' };
  } catch (e) {
    const ms = Date.now() - t0;
    const why = e.name === 'AbortError' ? 'timeout 4s' : 'blocked/unreachable';
    return { ...t, ok: false, detail: why + ' · ' + ms + 'ms' };
  }
}

let probing = false;
async function runProbe() {
  if (probing) return;
  probing = true;
  $('probe-status').textContent = 'probing… online=' + navigator.onLine;
  const results = [];
  for (const t of TARGETS) results.push(await probeOne(t));
  $('probe-list').innerHTML = results.map(r =>
    '<li><span>' + r.label + '</span><span class="' + (r.ok ? 'probe-ok' : 'probe-fail') + '">' +
    (r.ok ? 'OK ' : 'FAIL ') + r.detail + '</span></li>').join('');
  const anyOk = results.some(r => r.ok);
  $('probe-status').textContent = anyOk
    ? 'ZERO REACHABLE — live data path exists'
    : 'zero not reachable from lens (yet)';
  probing = false;
}
// Probe once at load too, so the answer is waiting on the Probe screen.
runProbe();


// ---- Live relay polling (pi5) ----
// Phone companion POSTs Zero status to the relay over cell; lens polls here.
const RELAY_URL = params.get('relay') || 'https://wardrive.lunarhop.space/status.json';
async function pollRelay() {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3500);
    const res = await fetch(RELAY_URL, { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(timer);
    const d = await res.json();
    if (d && typeof d.count === 'number' && d.age_s != null && d.age_s < 15) {
      live = true;
      count = d.count; bt = d.bt || 0;
      liveRate = d.rate != null ? d.rate : null;
      liveElapsed = d.elapsed_s != null ? d.elapsed_s : null;
      if (Array.isArray(d.recent)) recent = d.recent;
      alertData = (d.alert && typeof d.alert === 'object') ? d.alert : null;
      if (Array.isArray(d.boards) && d.boards.length) BOARDS = d.boards;
      gpsOk = !!d.gps;
      const gps = $('gps');
      gps.textContent = d.gps ? ('GPS LOCK' + (d.speed_mph != null ? ' · ' + d.speed_mph + ' MPH' : '')) : 'NO GPS';
      gps.className = 'pill ' + (d.gps ? 'ok' : 'bad');
      const linked = BOARDS.filter(b => b.ok).length;
      const bp = $('boards');
      bp.textContent = 'BOARDS ' + linked + '/' + BOARDS.length;
      bp.className = 'pill ' + (linked === BOARDS.length ? 'ok' : 'bad');
      $('probe-status').textContent = 'relay OK count=' + d.count + ' age=' + d.age_s;
    } else {
      live = false; alertData = null;
      $('probe-status').textContent = 'relay stale/no data age=' + (d && d.age_s);
    }
  } catch (e) {
    live = false; alertData = null;
    $('probe-status').textContent = 'relay fetch failed: ' + e.name;
  }
  render();
}
setInterval(pollRelay, 2000);
pollRelay();

// ---- Drive-watch alert overlay (Flock/ALPR/Axon/etc from Quartermaster) ----
const ALERT_ICONS = { flock:'📷', alpr:'📷', camera:'📷', ring:'🔔', axon:'🚔',
  glasses:'🕶️', drone:'🛸', skimmer:'💳', airtag:'📍', raven:'📡', adult:'🍆', listener:'🔊', karr:'🚨', mine:'⭐' };
function renderAlert() {
  const a = live ? alertData : null;
  const screen = $('screen-alert');
  if (!a || !a.category) {
    if (alertShownFor) {
      alertShownFor = null;
      document.body.classList.remove('alerting');
      document.querySelectorAll('.screen').forEach(x => x.classList.remove('active'));
      $('screen-hud').classList.add('active');
    }
    return;
  }
  const key = a.category + ':' + (a.label || '') + ':' + a.fold;
  if (alertShownFor !== key) {
    alertShownFor = key;
    $('alert-icon').textContent = ALERT_ICONS[a.category] || '⚠️';
    $('alert-title').textContent = (a.summary ? a.fold + ' ALERTS' :
      (a.label || a.category).toUpperCase()) + (a.fold > 1 && !a.summary ? ' ×' + a.fold : '');
    $('alert-detail').textContent = a.summary && a.kinds ? a.kinds.join(' · ') :
      (a.category.toUpperCase() + (a.confidence ? ' · ' + a.confidence + ' confidence' : ''));
    document.querySelectorAll('.screen').forEach(x => x.classList.remove('active'));
    screen.classList.add('active');
    document.body.classList.add('alerting');
  }
  $('alert-rssi').textContent = a.rssi != null ? a.rssi + ' dBm' : '';
}

// Self-update: if a newer HUD is published, reload once with a fresh URL
// so the glasses webview cache can never strand us on old code again.
async function checkVersion() {
  try {
    const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const d = await res.json();
    if (d && d.version > HUD_VERSION && !location.search.includes('v=' + d.version)) {
      location.replace(location.pathname + '?v=' + d.version);
    }
  } catch (e) { /* offline: keep running current version */ }
}
setInterval(checkVersion, 60000);
checkVersion();
