// WardriveGo Display — Phase 0 HUD shell (simulated data) + Zero reachability probe.
// Real data replaces simulate() in Phase 1; the probe decides the transport.
'use strict';

const $ = id => document.getElementById(id);
const start = Date.now();
let count = 0, bt = 0, recent = [], live = false, liveRate = null, liveElapsed = null;
const SSIDS = ['NETGEAR-5G','xfinitywifi','ATT-WIFI-4821','HomeSweetHome','Linksys_2.4','TP-Link_9A3F','ORBI77','Fios-88231','SpectrumSetup-41','MySpectrumWiFi5G','BELL-204','Starlink'];
let BOARDS = [
  { name: 'Zero host (Quartermaster)', band: '2.4+BT', ok: true },
  { name: 'Seeed XIAO C5 (USB)', band: '2.4/5', ok: true },
  { name: 'T-Watch Ultra', band: '2.4', ok: true },
];

function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function render() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('count').textContent = count.toLocaleString();
  $('bt-count').textContent = bt.toLocaleString();
  $('elapsed').textContent = liveElapsed != null ? fmtElapsed(liveElapsed * 1000) : fmtElapsed(Date.now() - start);
  const mins = Math.max((Date.now() - start) / 60000, 0.1);
  $('rate').textContent = liveRate != null ? liveRate : Math.round(count / mins);
  const badge = $('sim-badge');
  badge.textContent = live ? 'LIVE' : 'SIM';
  badge.style.background = live ? '#69f0ae' : '#ff9100';
  if (recent.length) {
    const r = recent[0];
    $('last-seen').textContent = r.ssid + ' · ' + r.band + ' · ' + r.rssi + ' dBm';
  }
  $('recent-list').innerHTML = recent.slice(0, 7).map(r =>
    '<li><span>' + r.ssid + '</span><span class="band">' + r.band + '</span><span class="rssi">' + r.rssi + '</span></li>').join('');
  $('board-list').innerHTML = BOARDS.map(b =>
    '<li><span>' + b.name + '</span><span class="band">' + b.band + '</span><span class="' + (b.ok ? 'probe-ok' : 'probe-fail') + '">' + (b.ok ? 'LINKED' : 'DOWN') + '</span></li>').join('');
}

// Simulated drive: bursts like passing a subdivision, lulls like open road.
function simulate() {
  if (live) { render(); return; }
  const burst = Math.random() < 0.35;
  const n = burst ? 2 + Math.floor(Math.random() * 6) : (Math.random() < 0.5 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    count++;
    recent.unshift({
      ssid: SSIDS[Math.floor(Math.random() * SSIDS.length)],
      band: Math.random() < 0.55 ? '5G' : '2.4G',
      rssi: -40 - Math.floor(Math.random() * 50),
    });
  }
  if (Math.random() < 0.4) bt++;
  recent = recent.slice(0, 12);
  render();
}
setInterval(simulate, 2000);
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
      if (Array.isArray(d.boards) && d.boards.length) BOARDS = d.boards;
      const gps = $('gps');
      gps.textContent = d.gps ? 'GPS LOCK' : 'NO GPS';
      gps.className = 'pill ' + (d.gps ? 'ok' : 'bad');
      const linked = BOARDS.filter(b => b.ok).length;
      const bp = $('boards');
      bp.textContent = 'BOARDS ' + linked + '/' + BOARDS.length;
      bp.className = 'pill ' + (linked === BOARDS.length ? 'ok' : 'bad');
    } else {
      live = false;
    }
  } catch (e) {
    live = false;
  }
  render();
}
setInterval(pollRelay, 2000);
pollRelay();
