/* Canvas presentation and accessible HTML controls. No network dependencies. */
/* Pure wording and arithmetic for the 3D mode, testable without a browser. */
(function (root) {
  'use strict';
  const meters = value => Math.round(Math.abs(value));
  const DISTRICTS = { downtown: 'Innenstadt', harbor: 'Hafenviertel', oldtown: 'Altstadt', garden: 'Gartenstadt', industrial: 'Industriegebiet' };
  const WEATHER = { clear: 'klar', cloudy: 'bewölkt', rain: 'Regen', fog: 'Nebel' };
  const BANANAS = { normal: 'Normal', heavy: 'Schwer', split: 'Split' };
  // Where the last throw came down, seen by the thrower. Empty when nothing is known.
  function missText(entry) {
    if (!entry) return '';
    if (!entry.impact) return entry.along >= 3 ? `${meters(entry.along)} m zu weit, aus der Stadt geflogen` : 'aus der Stadt geflogen';
    if (!Number.isFinite(entry.along) || !Number.isFinite(entry.across)) return '';
    const parts = [];
    if (meters(entry.along) >= 3) parts.push(`${meters(entry.along)} m zu ${entry.along > 0 ? 'weit' : 'kurz'}`);
    if (meters(entry.across) >= 3) parts.push(`${meters(entry.across)} m nach ${entry.across > 0 ? 'rechts' : 'links'}`);
    return parts.length ? parts.join(' · ') : 'haarscharf daneben';
  }
  // Compact form for the reminder next to the controls.
  function shortMiss(entry) {
    const parts = [];
    if (entry?.impact && Math.abs(entry.along) >= 3) parts.push(`${meters(entry.along)} m zu ${entry.along > 0 ? 'weit' : 'kurz'}`);
    if (entry?.impact && Math.abs(entry.across) >= 3) parts.push(`${meters(entry.across)} m ${entry.across > 0 ? 'rechts' : 'links'}`);
    return parts.join(', ') || missText(entry) || 'daneben';
  }
  function impactText(entry) {
    const type = entry?.impact?.type;
    if (type === 'building') return entry.along < -45 ? 'Ein Haus stand im Weg.' : 'Fassade getroffen.';
    if (type === 'ground') return 'Auf der Straße eingeschlagen.';
    if (type === 'water') return 'Ins Wasser geplumpst.';
    if (type === 'prop') return 'Dachaufbau erwischt.';
    return '';
  }
  // Only shown with the aiming aid: a direction to try, never a finished solution.
  function correctionText(entry, distance) {
    if (!entry?.impact || !Number.isFinite(entry.along) || !(distance > 0)) return '';
    const hints = [], degrees = Math.round(Math.atan2(entry.across, Math.max(60, distance + entry.along)) * 180 / Math.PI);
    if (degrees) hints.push(`${Math.abs(degrees)}° nach ${degrees > 0 ? 'links' : 'rechts'}`);
    if (entry.impact.type === 'building' && entry.along < -45) hints.push('höher zielen');
    else if (Math.abs(entry.along) >= 8) hints.push(entry.along > 0 ? 'weniger Stärke' : 'mehr Stärke');
    return hints.length ? `Tipp: ${hints.join(', ')}.` : '';
  }
  // Wind split along the line to the opponent: ahead > 0 helps, side > 0 pushes right.
  function windParts(wind, windZ, from, to) {
    const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz) || 1;
    return { speed: Math.hypot(wind, windZ), ahead: (wind * dx + windZ * dz) / length, side: (windZ * dx - wind * dz) / length };
  }
  function windText({ speed, ahead, side }) {
    if (speed < .5) return 'windstill';
    const parts = [];
    if (meters(ahead)) parts.push(`${ahead > 0 ? 'Rückenwind' : 'Gegenwind'} ${meters(ahead)}`);
    if (meters(side)) parts.push(`nach ${side > 0 ? 'rechts' : 'links'} ${meters(side)}`);
    return parts.join(' · ');
  }
  // Screen rotation of the wind needle for a camera orbiting at `yaw` (0 = away from the viewer).
  function windRotation(wind, windZ, yaw) {
    const forward = -wind * Math.sin(yaw) - windZ * Math.cos(yaw), right = wind * Math.cos(yaw) - windZ * Math.sin(yaw);
    return Math.round(Math.atan2(right, forward) * 180 / Math.PI);
  }
  // Damage measured in complete storeys, ignoring setbacks that were never built.
  function destroyedFloors(buildings) {
    return buildings.reduce((sum, b) => sum + Math.max(0, (b.removed?.size ?? 0) - (b.removed0?.length ?? 0)) / (b.nx * b.nz), 0);
  }
  const emptyStats = () => ({ round: 0, damage: 0, players: [0, 1].map(() => ({ throws: 0, best: null, floors: 0 })) });
  function validStats(stats) {
    return Boolean(stats) && Number.isFinite(stats.round) && Number.isFinite(stats.damage) && Array.isArray(stats.players) && stats.players.length === 2 &&
      stats.players.every(p => p && Number.isInteger(p.throws) && Number.isFinite(p.floors) && (p.best === null || Number.isFinite(p.best)));
  }
  function recordThrow(stats, player, { round, damage, miss }) {
    if (stats.round !== round) { stats.round = round; stats.damage = 0; }
    const own = stats.players[player];
    own.throws++; own.floors += Math.max(0, damage - stats.damage); stats.damage = damage;
    if (Number.isFinite(miss)) own.best = own.best === null ? miss : Math.min(own.best, miss);
  }
  // Field notes: one short line per event kind; higher priority wins when several happen at once.
  function eventNote(event, count = 1) {
    switch (event.type) {
      case 'fall': {
        const floors = Math.round((event.from - event.to) / 8);
        return floors >= 6 || !Number.isFinite(floors) ? { text: 'ABSTURZ!', priority: 9 } : floors > 0 ? { text: `${floors} ${floors === 1 ? 'ETAGE' : 'ETAGEN'} TIEFER!`, priority: 6 } : null;
      }
      case 'gastank': return count > 1 ? { text: `KETTENREAKTION ×${count}!`, priority: 8 } : { text: 'GASTANK EXPLODIERT!', priority: 6 };
      case 'crate': return { text: `KISTE! ${{ heavy: 'SCHWERE BANANE', split: 'SPLITBANANE' }[event.banana] || 'SPEZIALBANANE'} +1`, priority: 7 };
      case 'airship': return { text: 'LUFTSCHIFF GETROFFEN! SPEZIALBANANEN', priority: 8 };
      // A handful of loose bricks is no news.
      case 'collapse': return event.count < 24 ? null : { text: 'EINSTURZ!', priority: 5 };
      case 'watertank': return { text: 'WASSERTANK GEPLATZT!', priority: 4 };
      case 'crane': return { text: 'KRAN GEFÄLLT!', priority: 4 };
      case 'sun': return { text: 'SONNENLADUNG!', priority: 3 };
      case 'nearmiss': return { text: Number.isFinite(event.distance) ? `BEINAHE! ${Math.max(1, meters(event.distance))} m VORBEI` : 'BEINAHE!', priority: 2 };
      default: return null;
    }
  }
  const api = { DISTRICTS, WEATHER, BANANAS, missText, shortMiss, impactText, correctionText, windParts, windText, windRotation, destroyedFloors, emptyStats, validStats, recordThrow, eventNote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GorillaReport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
if (typeof window !== 'undefined' && window.document) (() => {
  'use strict';
  const { Game, WIDTH, HEIGHT, FLOOR, launchVector } = window.Gorillas;
  const { drawGorilla, drawExplosion, drawBanana } = window.GorillaVisuals;
  let game = new Game(), mode = '2d', renderer3d = null, rendererError = '', renderBlocked = false;
  const sound = new window.GorillaSound();
  const scenery = new window.GorillaScenery();
  const $ = id => document.getElementById(id);
  const classic = new window.ClassicUI(sound, () => { started = false; populateSettings(); $('settings-close').hidden = true; $('settings').showModal(); saveSession(); });
  $('classic-intro').addEventListener('click', () => classic.advance('v'));
  const canvas = $('game'), ctx = canvas.getContext('2d');
  const city = document.createElement('canvas'); city.width = WIDTH; city.height = HEIGHT;
  const cityCtx = city.getContext('2d');
  const palette = [ ['#667b78', '#81918a'], ['#b78377', '#c69583'], ['#797986', '#94909a'], ['#445e64', '#60787c'] ];
  const colors = ['#f3854e', '#b9d4b6'];
  let drawnRound = 0, drawnTerrain = -1, previousPhase = '', previousTime = 0, uiDirty = true, ambientTimer = 3.5;
  const welcome = new window.GorillaWelcome($('welcome-art'), $('welcome-3d'));
  let winnerPortrait3d = null, winnerPortraitFailed = false;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sessionKey = 'gorillas-session-v1';
  const report = window.GorillaReport;
  const coarsePointer = matchMedia('(pointer: coarse)').matches;
  // View preferences outlive a single match; follow is off when the system asks for less motion.
  const prefs = { trace: true, follow: !reducedMotion };
  const FIELDS = ['angle', 'direction', 'power'];
  let bananaType = 'normal', cpuPlan = null, stats = report.emptyStats(), lastEventId = 0, eventGame = null, ambienceTimer = 0;
  let closestPass = Infinity, toasts = [], toastAge = 0, toastDuration = 0, missNoteAge = Infinity, missEntry = null, eventCounts = {}, sirenRound = '';
  let started = false, savedInputs = null, savedCamera = null, saveTimer = 0, finale = null, savedFinaleAge = 0, sceneryTime = 0;
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey));
    const candidate = saved?.mode === '3d' ? new window.Gorillas3D.Game3D() : new Game();
    if (saved?.mode === 'classic' && saved.classicOptions) {
      const original = new window.GorillasClassic.ClassicGame(saved.classicOptions);
      game.options = { ...game.options, ...original.options }; mode = 'classic';
      sound.enabled = saved.sound !== false;
    } else if (saved && candidate.restore(saved.game)) {
      game = candidate; mode = saved.mode === 'classic' ? 'classic' : saved.mode === '3d' ? '3d' : '2d';
      started = mode !== 'classic' && saved.screen !== 'welcome'; savedInputs = saved.inputs; savedFinaleAge = saved.finaleAge || 0;
      sound.enabled = saved.sound !== false;
      savedCamera = saved.camera;
      if (report.validStats(saved.stats)) stats = saved.stats;
      if (saved.prefs) { prefs.trace = saved.prefs.trace !== false; prefs.follow = saved.prefs.follow === true; }
      if (Object.hasOwn(report.BANANAS, saved.banana)) bananaType = saved.banana;
      // A reload must not hand the computer a second look at its throw.
      const plan = saved.cpuPlan?.to;
      if (isCpuTurn() && plan && FIELDS.every(id => Number.isFinite(plan[id]))) cpuPlan = { age: 0, from: null, to: plan };
    }
  } catch { /* Storage may be unavailable or an older save invalid. */ }
  function saveSession() {
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ mode, classicOptions: mode === 'classic' ? game.options : undefined, game: game.snapshot(), inputs: [$('angle').value, $('power').value, $('direction').value], camera: mode === '3d' ? renderer3d?.camera.snapshot() : null, sound: sound.enabled, stats, prefs, banana: bananaType, cpuPlan: cpuPlan?.to ? { to: cpuPlan.to } : null, screen: started ? 'game' : 'welcome', finaleAge: finale?.age || 0 })); } catch { /* Playing also works without storage. */ }
  }
  function populateSettings() {
    for (let i = 0; i < 2; i++) $(`setting-name-${i}`).value = game.options.names[i];
    $('setting-target').value = game.options.target; $('setting-gravity').value = game.options.gravity;
    $('setting-aim-assist').checked = game.options.aimAssist;
    $('setting-replay').checked = game.options.replay !== false;
    $('setting-cpu').value = game.options.cpu || '';
    $(`mode-${mode}`).checked = true; updateModeDescription();
  }
  function isCpuTurn() { return mode === '3d' && game.phase === 'aiming' && game.turn === 1 && Boolean(game.options.cpu); }
  // Inputs belong to a person who is actually on turn.
  function canAim() { return mode !== 'classic' && game.phase === 'aiming' && !isCpuTurn() && !$('settings').open; }
  function updateModeDescription() {
    const original = $('mode-classic').checked;
    const previewMode = original ? 'classic' : $('mode-3d').checked ? '3d' : '2d';
    welcome.setMode(previewMode);
    $('settings').dataset.preview = previewMode;
    $('welcome-title').textContent = original ? 'Zurück auf Anfang.' : previewMode === '3d' ? 'Die ganze Stadt.' : 'Eine Skyline. Euer Duell.';
    $('welcome-caption').textContent = original ? 'CLASSIC · EGA-PIXEL / 1990' : previewMode === '3d' ? '3D · WINKEL + RICHTUNG + STÄRKE' : '2D · WINKEL + STÄRKE';
    $('setting-aim-assist').closest('label').hidden = original;
    $('setting-target-label').textContent = original ? 'Runden insgesamt' : 'Gewonnene Runden zum Sieg';
    for (const id of ['setting-name-0', 'setting-name-1']) $(id).maxLength = original ? 10 : 18;
    $('setting-gravity').min = original ? '0.000001' : '0.5';
    $('setting-gravity').max = original ? '' : '30';
    $('setting-gravity').step = original ? 'any' : '0.1';
    if (!original && !$('setting-gravity').checkValidity()) $('setting-gravity').value = 9.8;
    $('settings-note').textContent = original ? 'Originalregeln: feste Rundenzahl, Namen bis 10 Zeichen, beliebige positive Gravitation. Winkel und Stärke werden nacheinander mit Enter bestätigt.' : 'Ein Treffer gewinnt die Runde. Gravitation: Erde 9,8 · Mond 1,6. Sonnenkontakt lädt die Banane auf: 20 % mehr Explosionsradius. Ein neues Match beginnt bei 0 : 0.';
    $('replay-option').hidden = $('cpu-option').hidden = $('rules-3d').hidden = previewMode !== '3d';
    if (previewMode === '3d') $('settings-note').textContent = 'Ein direkter Treffer gewinnt die Runde. Gravitation: Erde 9,8 · Mond 1,6. Fliegt die Banane durch die Sonne, reißt sie einen deutlich größeren Krater. Der Uhrzeitregler ändert nur das Licht, nie den Flug. Ein neues Match beginnt bei 0 : 0.';
    $('mode-description').textContent = original ? 'Classic: QBasic Gorillas von 1990. Originale EGA-Pixel, ursprüngliche Spielregeln und PC-Lautsprecher-Melodien.' : $('mode-3d').checked ? rendererError || 'Werft durch eine räumliche Stadt, die ihr zerlegen könnt: zu zweit an einem Gerät oder gegen den Computer. Richtung 0° zeigt genau zum Gegner.' : 'Das Originalgefühl: Winkel und Stärke bestimmen euren Wurf.';
  }
  function ensure3D() {
    try {
      if (renderer3d?.lost) throw new Error('Die 3D-Grafik wurde unterbrochen. Bitte lade die Seite neu oder wähle 2D.');
      if (!renderer3d) renderer3d = new window.GorillaCity3D($('game3d'), $('hud3d'));
      if (savedCamera) { renderer3d.camera.restore(savedCamera); savedCamera = null; }
      renderer3d.setFollow?.(prefs.follow);
      rendererError = ''; return true;
    }
    catch (error) { rendererError = error.message; $('mode-description').textContent = rendererError; return false; }
  }
  function applyMode() {
    const spatial = mode === '3d';
    document.body.classList.toggle('mode-3d', spatial);
    document.body.classList.toggle('mode-classic', mode === 'classic');
    $('classic-game').hidden = $('classic-controls').hidden = mode !== 'classic';
    for (const id of ['game3d', 'hud3d', 'view-tools', 'direction-field', 'direction-help', 'ammo', 'wind-3d', 'district-label', 'field-notes']) $(id).hidden = !spatial;
    for (const button of document.querySelectorAll('.step, .key-3d')) button.hidden = !spatial;
    $('wind').hidden = spatial;
    $('game').hidden = spatial || mode === 'classic'; $('direction').disabled = !spatial;
    $('game').setAttribute('aria-label', 'Zwei Gorillas auf Hochhäusern. Winkel und Stärke bestimmen den Wurf.');
  }
  for (const id of ['mode-2d', 'mode-3d', 'mode-classic']) $(id).addEventListener('change', updateModeDescription);
  $('camera-overview').addEventListener('click', () => renderer3d?.resetCamera());
  $('camera-player').addEventListener('click', () => renderer3d?.playerCamera(game));
  $('camera-in').addEventListener('click', () => renderer3d?.zoom(.85));
  $('camera-out').addEventListener('click', () => renderer3d?.zoom(1.15));
  function syncPrefs() {
    game.options.trace = prefs.trace; renderer3d?.setFollow?.(prefs.follow);
    $('trace-toggle').setAttribute('aria-pressed', String(prefs.trace));
    $('follow-toggle').setAttribute('aria-pressed', String(prefs.follow));
  }
  for (const [id, key] of [['trace-toggle', 'trace'], ['follow-toggle', 'follow']]) $(id).addEventListener('click', () => {
    prefs[key] = !prefs[key]; syncPrefs(); saveSession();
  });
  function setViewPanel(open) { $('view-panel').hidden = !open; $('view-toggle').setAttribute('aria-expanded', String(open)); }
  $('view-toggle').addEventListener('click', () => setViewPanel($('view-panel').hidden));
  setViewPanel(!matchMedia('(max-width: 850px), (max-height: 560px)').matches);
  function syncDaylight() {
    const minutes=Math.round((game.dayHour??window.Gorillas3D.sunPosition(game).hour)*60);
    const label=String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
    if($('daylight-label').textContent!==label){
      $('daylight-label').textContent=label;$('daylight-time').value=String(minutes);
      $('daylight-time').setAttribute('aria-valuetext',label+' Uhr');
    }
  }
  $('daylight-time').addEventListener('input',()=>{
    if(mode!=='3d')return;
    game.setDayHour($('daylight-time').valueAsNumber/60);syncDaylight();saveSession();
  });
  function returnToWelcome() {
    sound.stop(); $('finale').close(); finale = null; savedFinaleAge = 0;
    started = false; cpuPlan = null; stats = report.emptyStats(); clearNotes(); game.reset(); drawnTerrain = -1; previousPhase = game.phase;
    populateSettings(); $('settings-close').hidden = true; $('settings').showModal(); syncUI(); saveSession();
  }
  function startFinale() {
    if (finale || !started || renderBlocked) return;
    $('finale-title').textContent = `${game.options.names[game.winner]} hebt ab!`;
    const own = stats.players[game.winner];
    $('finale-score').textContent = `MATCH GEWONNEN · ${game.scores[0]} : ${game.scores[1]}${mode === '3d' ? ` · ${own.throws} ${own.throws === 1 ? 'WURF' : 'WÜRFE'} · ${Math.round(own.floors)} ETAGEN ZERLEGT` : ''}`;
    finale = new window.GorillaFinale(returnToWelcome, savedFinaleAge);
    sound.stop(); sound.play('finale', finale.age);
    $('finale').showModal(); $('finale-skip').focus({ preventScroll: true });
  }

  function buildCity() {
    cityCtx.clearRect(0, 0, WIDTH, HEIGHT);
    for (const b of game.buildings) {
      cityCtx.fillStyle = palette[b.color][0]; cityCtx.fillRect(b.x, b.y, b.width, b.height);
      cityCtx.fillStyle = palette[b.color][1]; cityCtx.fillRect(b.x, b.y, b.width, 3); cityCtx.fillRect(b.x, b.y, 2, b.height);
      cityCtx.fillStyle = '#283f4438'; cityCtx.fillRect(b.x + b.width - 5, b.y + 3, 5, b.height - 3);
      for (const w of b.windows) {
        cityCtx.fillStyle = w.lit ? '#e5c89a' : '#293f4c70'; cityCtx.fillRect(w.x, w.y, 4, 7);
        if (w.lit) { cityCtx.fillStyle = '#f7dcb0'; cityCtx.fillRect(w.x, w.y, 4, 2); }
      }
    }
    drawnRound = game.round; drawnTerrain = 0;
  }
  function updateCity() {
    if (drawnRound !== game.round || drawnTerrain < 0) buildCity();
    if (drawnTerrain !== game.craters.length) {
      // Use the exact physics mask so visible holes and passable terrain agree pixel for pixel.
      const image = cityCtx.getImageData(0, 0, WIDTH, HEIGHT);
      for (let i = 0; i < game.terrain.length; i++) if (!game.terrain[i]) image.data[i * 4 + 3] = 0;
      cityCtx.putImageData(image, 0, 0); drawnTerrain = game.craters.length;
    }
  }
  function updateAmbientLights(dt) {
    if (mode === '3d' || reducedMotion || dt <= 0) return;
    ambientTimer -= dt;
    if (ambientTimer > 0) return;
    ambientTimer = 3.5 + Math.random() * 3.5;
    const candidates = game.buildings.flatMap(b => b.windows.filter(w => game.terrain[(w.y + 3) * WIDTH + w.x + 2]));
    if (!candidates.length) return;
    const window = candidates[Math.floor(Math.random() * candidates.length)];
    window.lit = !window.lit;
    drawnTerrain = -1;
  }
  function sun() {
    const x = WIDTH / 2, y = 61;
    ctx.fillStyle = '#f9dc93';
    for (let a = 0; a < 12; a++) {
      const theta = a * Math.PI / 6;
      ctx.fillRect(Math.round(x + Math.cos(theta) * 30) - 2, Math.round(y + Math.sin(theta) * 30) - 2, 4, 4);
    }
    ctx.beginPath(); ctx.arc(x, y, 23, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#855e52'; ctx.fillRect(x - 9, y - 5, 3, 4); ctx.fillRect(x + 6, y - 5, 3, 4);
    if (game.sunHit) { ctx.fillRect(x - 3, y + 4, 6, 7); }
    else { ctx.fillRect(x - 8, y + 6, 3, 3); ctx.fillRect(x + 5, y + 6, 3, 3); ctx.fillRect(x - 5, y + 9, 10, 3); }
  }
  function gorilla(g, player, time) {
    if (!g.alive) return;
    const celebrating = game.winner === player && game.phase !== 'impact';
    const pose = celebrating ? (reducedMotion ? 'both' : ['left', 'both', 'right', 'both'][Math.floor(time / 220) % 4]) : 'idle';
    const bounce = celebrating && !reducedMotion ? Math.abs(Math.sin(time / 140)) * 3 : 0;
    drawGorilla(ctx, g.x, g.y, player, pose, bounce);
    if (game.phase === 'aiming' && game.turn === player) {
      const y = g.y - 17 + (reducedMotion ? 0 : Math.round(Math.sin(time / 240) * 2));
      ctx.fillStyle = colors[player]; ctx.fillRect(g.x - 5, y, 10, 2); ctx.fillRect(g.x - 3, y + 2, 6, 2); ctx.fillRect(g.x - 1, y + 4, 2, 2);
    }
  }
  function banana(shot) {
    if (shot.y < 0) {
      ctx.fillStyle = '#2f2a27'; ctx.font = '13px "Courier New"'; ctx.textAlign = 'center';
      ctx.fillText(shot.charged ? '↑ SONNENBANANE' : '↑ BANANE', Math.max(65, Math.min(WIDTH - 65, shot.x)), 16); return;
    }
    if (shot.charged) {
      ctx.save(); ctx.globalAlpha = .32; ctx.fillStyle = '#fff0ac';
      ctx.beginPath(); ctx.arc(shot.x, shot.y, 10, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    for (let i = 0; i < shot.trail.length; i++) {
      ctx.fillStyle = `rgba(255,241,185,${i / shot.trail.length * .45})`;
      ctx.fillRect(Math.round(shot.trail[i].x), Math.round(shot.trail[i].y), 2, 2);
    }
    ctx.save(); ctx.translate(Math.round(shot.x), Math.round(shot.y)); ctx.rotate(Math.floor(shot.time * 10) * Math.PI / 2);
    ctx.fillStyle = '#554b32'; ctx.fillRect(-5, -5, 3, 5);
    ctx.fillStyle = '#ffe181'; ctx.fillRect(-5, -2, 3, 5); ctx.fillRect(-3, 2, 6, 3); ctx.fillRect(3, -2, 3, 5); ctx.fillRect(4, -5, 2, 4);
    ctx.restore();
  }
  function aimArrow() {
    if (!game.options.aimAssist || game.phase !== 'aiming') return;
    const angle = $('angle').valueAsNumber, power = $('power').valueAsNumber;
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power <= 0 || power > 360 || angle < 0 || angle > 360) return;
    const { vx, vy } = launchVector(game.turn, angle, 1), g = game.gorillas[game.turn];
    const length = 14 + power * .23;
    // Start at the torso center and draw before the actor so the guide sits behind him.
    const x = g.x, y = g.y + 16;
    const endX = x + vx * length, endY = y - vy * length;
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(endX, endY);
    ctx.moveTo(endX - vx * 6 - vy * 4, endY + vy * 6 - vx * 4); ctx.lineTo(endX, endY);
    ctx.lineTo(endX - vx * 6 + vy * 4, endY + vy * 6 + vx * 4);
    ctx.strokeStyle = '#fff4d525'; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = '#394d554d'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.restore();
  }
  function draw(time) {
    if (mode === '3d') {
      syncDaylight(); syncWind();
      renderer3d?.draw(game, time, { angle: $('angle').valueAsNumber, power: $('power').valueAsNumber, direction: $('direction').valueAsNumber }, reducedMotion, $('settings').open || document.hidden || Boolean(finale));
    } else if (mode !== 'classic') {
    ctx.imageSmoothingEnabled = false;
    const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, '#a6b4bc'); sky.addColorStop(.28, '#eab69f'); sky.addColorStop(.66, '#efa58b'); sky.addColorStop(1, '#c98482');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const drift = reducedMotion ? 0 : sceneryTime / 1800;
    // A barely perceptible warm haze breathes over a forty-second cycle.
    ctx.fillStyle = `rgba(255,221,166,${reducedMotion ? .035 : .035 + Math.sin(sceneryTime / 7000) * .015})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    for (let i = 0; i < 6; i++) {
      const x = ((i * 157 + drift * (i % 2 ? .6 : 1)) % (WIDTH + 140)) - 90, y = 32 + (i * 37) % 110;
      ctx.fillStyle = '#ffe4cb55'; ctx.fillRect(Math.round(x), y, 80 + i * 7, 5);
      ctx.fillRect(Math.round(x + 17), y - 5, 46 + i * 4, 5);
      ctx.fillStyle = '#fff1d52b'; ctx.fillRect(Math.round(x - 24), y + 5, 132, 3);
    }
    scenery.draw(ctx);
    // Quiet, non-interactive skyline sits behind the playfield.
    ctx.fillStyle = '#b58e87';
    for (let i = 0; i < 23; i++) {
      const h = 38 + ((i * 43 + 17) % 92); ctx.fillRect(i * 39 - 10, FLOOR - h, 30, h);
    }
    sun(); updateCity(); ctx.drawImage(city, 0, 0);
    ctx.fillStyle = '#293f47'; ctx.fillRect(0, FLOOR, WIDTH, HEIGHT - FLOOR);
    ctx.fillStyle = '#9ba99d'; ctx.fillRect(0, FLOOR + 1, WIDTH, 1);
    aimArrow();
    game.gorillas.forEach((g, player) => gorilla(g, player, time));
    if (game.shot && game.phase === 'flying') banana(game.shot);
    if (game.impact) drawExplosion(ctx, game.impact, game.wind, reducedMotion);
    }
    if (!$('result').hidden && game.winner !== null) {
      let drawn3d = false;
      if (mode === '3d' && !winnerPortraitFailed) {
        try {
          winnerPortrait3d ||= new window.GorillaModel3D.Portrait($('winner-portrait-3d'));
          $('winner-portrait-3d').hidden = false;
          drawn3d = winnerPortrait3d.draw(game.winner, time, reducedMotion);
        } catch { winnerPortraitFailed = true; }
      }
      $('winner-portrait-3d').hidden = !drawn3d;
      $('winner-portrait').hidden = drawn3d;
      if (!drawn3d) {
        const portrait = $('winner-portrait').getContext('2d');
        portrait.clearRect(0, 0, 144, 144); portrait.save(); portrait.scale(3, 3);
        const pose = reducedMotion ? 'both' : ['left', 'both', 'right', 'both'][Math.floor(time / 220) % 4];
        drawGorilla(portrait, 24, 9, game.winner, pose); portrait.restore();
      }
    }
    if ($('settings').open) {
      welcome.draw(time, reducedMotion);
    }
  }
  function syncUI(focus = false) {
    if (mode === 'classic') { $('result').hidden = true; uiDirty = false; return; }
    const aiming = game.phase === 'aiming', celebrating = game.phase === 'celebrating', spatial = mode === '3d', cpuTurn = isCpuTurn();
    const ended = celebrating || ['roundOver', 'matchOver'].includes(game.phase);
    for (let p = 0; p < 2; p++) {
      $(`name-${p}`).textContent = game.options.names[p]; $(`score-${p}`).textContent = game.scores[p];
      $(`player-${p}`).classList.toggle('active', !ended && p === game.turn);
      $(`state-${p}`).textContent = ended ? (game.winner === p ? 'GEWONNEN' : spatial && game.winReason === 'fall' ? 'ABGESTÜRZT' : 'GETROFFEN') : p === game.turn ? (cpuTurn ? 'ZIELT …' : aiming ? 'AM WURF' : 'WIRFT') : 'WARTET';
    }
    $('round').textContent = `RUNDE ${String(game.round).padStart(2, '0')}`;
    $('target-label').textContent = `ZUERST ${game.options.target} ${game.options.target === 1 ? 'PUNKT' : 'PUNKTE'}`;
    $('wind-label').textContent = game.wind === 0 ? 'WINDSTILLE' : `WIND ${Math.abs(game.wind)}`;
    $('wind').setAttribute('aria-label', `Wind: ${Math.abs(game.wind)}, ${game.wind < 0 ? 'nach links' : game.wind > 0 ? 'nach rechts' : 'windstill'}`);
    if (spatial) {
      const place = [game.district?.name || report.DISTRICTS[game.district?.id], report.WEATHER[game.weather]].filter(Boolean).join(' · ');
      $('district-label').textContent = place; $('district-label').hidden = !place;
    }
    const tip = 70 + game.wind * 4, head = tip - Math.sign(game.wind) * 3;
    $('wind-arrow').setAttribute('d', game.wind === 0 ? '' : `M70 8H${tip}M${head} 5L${tip} 8L${head} 11`);
    $('gravity-label').textContent = `g ${game.options.gravity.toLocaleString('de-DE')} m/s²`;
    for (const id of ['angle', 'power', 'throw']) $(id).disabled = !aiming || cpuTurn;
    $('direction').disabled = !aiming || !spatial || cpuTurn;
    for (const button of document.querySelectorAll('.step')) button.disabled = $(button.dataset.for).disabled;
    $('result').hidden = !ended || celebrating || game.phase === 'matchOver';
    $('turn-label').textContent = ended ? (game.phase === 'matchOver' ? 'MATCH ENTSCHIEDEN' : 'RUNDE ENTSCHIEDEN') : `${game.options.names[game.turn].toLocaleUpperCase('de-DE')} ${cpuTurn ? 'DENKT NACH' : aiming ? 'IST DRAN' : 'WIRFT'}`;
    if (aiming) {
      const last = game.lastShots[game.turn];
      // New matches and untouched turns use a neutral horizontal direction.
      $('angle').value = last?.angle ?? 45; $('power').value = last?.power ?? 65; $('direction').value = last?.direction ?? 0;
      $('last-shot').textContent = last ? `Dein letzter Wurf: ${last.angle}° / ${mode === '3d' ? `Richtung ${last.direction}° / ` : ''}Stärke ${last.power}` : 'Dein erster Wurf wartet.';
      $('message').textContent = game.lastEvent === 'building' ? 'Nur Beton erwischt. Der nächste Versuch zählt.' : game.lastEvent === 'miss' ? 'Vorbei! Jetzt bist du am Zug.' : 'Die Stadt gehört euch. Legt los!';
      if (spatial) describeTurn(last);
      if (focus && !cpuTurn && !(spatial && coarsePointer) && !$('settings').open) { $('angle').focus({ preventScroll: true }); $('angle').select(); }
    } else if (ended) {
      const name = game.options.names[game.winner], matchOver = game.phase === 'matchOver';
      $('result-eyebrow').textContent = matchOver ? 'DIE DÄCHER HABEN EINEN CHAMPION' : 'VOLLTREFFER';
      $('result-title').textContent = matchOver ? `${name} gewinnt!` : `Punkt für ${name}!`;
      const selfHit = game.impact?.player === 1 - game.turn;
      if (spatial) {
        $('result-eyebrow').textContent = matchOver ? 'DIE DÄCHER HABEN EINEN CHAMPION' : { fall: 'IN DIE TIEFE GESTÜRZT', self: 'EIGENTOR', gas: 'KETTENREAKTION' }[game.winReason] || (selfHit ? 'EIGENTOR' : 'VOLLTREFFER');
        renderStats();
      }
      $('match-stats').hidden = !spatial;
      $('result-description').textContent = `${spatial ? winText(selfHit) : selfHit ? 'Oh nein, ein Selbsttreffer! ' : ''}${matchOver ? `Endstand ${game.scores[0]} : ${game.scores[1]}. Zeit für eine Revanche?` : 'Neue Skyline, neuer Wind. Auf in die nächste Runde.'}`;
      $('continue').textContent = matchOver ? 'Revanche spielen →' : 'Nächste Runde →';
      $('message').textContent = celebrating ? spatial ? `${name} jubelt! ${winText(selfHit)}` : `${name} feiert seinen Treffer!` : $('result-title').textContent;
      for (const id of ['winner-portrait', 'winner-portrait-3d']) $(id).setAttribute('aria-label', `${name} jubelt mit erhobenen Armen`);
      if (!celebrating && game.phase !== 'matchOver' && !$('settings').open) $('continue').focus({ preventScroll: true });
      if (game.phase === 'matchOver' && (mode !== '3d' || !renderer3d?.replay)) startFinale();
    } else if (spatial) {
      $('message').textContent = flightText();
    } else {
      $('message').textContent = game.phase === 'impact' ? (game.winner !== null ? 'Treffer! Das gibt einen Punkt.' : 'Die Fassade hat jetzt ein Fenster mehr.') : game.shot?.charged ? 'Sonnenladung! Diese Banane hat jetzt mehr Wumms.' : 'Banane unterwegs …';
    }
    if (spatial) syncAmmo();
    uiDirty = false;
  }

  /* 3D: feedback, banana choice, computer opponent and direct aiming. */
  function winText(selfHit) {
    const loser = game.options.names[1 - game.winner];
    if (game.winReason === 'fall') return `${loser} verliert den Boden unter den Füßen. `;
    if (game.winReason === 'gas') return `Ein Gastank hat ${loser} erwischt. `;
    return selfHit || game.winReason === 'self' ? 'Oh nein, ein Selbsttreffer! ' : '';
  }
  function flightText() {
    if (game.phase === 'flying') return game.shot?.charged ? 'Sonnenladung! Diese Banane reißt einen größeren Krater.' : { heavy: 'Schwere Banane unterwegs …', split: 'Splitbanane unterwegs …' }[game.shot?.type] || 'Banane unterwegs …';
    if (game.winner !== null) return 'Treffer! Das gibt einen Punkt.';
    const entry = game.history?.[game.turn];
    const type = game.impact?.type;
    const prop = { watertank: 'Wassertank erwischt.', gastank: 'Gastank erwischt.', crane: 'Kran erwischt.', crate: 'Kiste erwischt.', airship: 'Luftschiff erwischt.' }[game.impact?.propType];
    return [prop || report.impactText(entry) || { building: 'Fassade getroffen.', ground: 'Auf der Straße eingeschlagen.', water: 'Ins Wasser geplumpst.', prop: 'Dachaufbau erwischt.' }[type] || 'Einschlag!', report.missText(entry)].filter(Boolean).join(' ');
  }
  function shotLabel(shot) { return `${shot.angle}° / ${shot.direction > 0 ? '+' : ''}${shot.direction}° / ${shot.power}`; }
  function describeTurn(last) {
    const own = game.history?.[game.turn], previous = game.history?.[1 - game.turn], names = game.options.names;
    const place = $('district-label').textContent;
    if (isCpuTurn()) $('message').textContent = `${previous ? `Dein Wurf: ${report.missText(previous) || 'daneben'}. ` : ''}${names[1]} rechnet …`;
    else if (game.lastEvent === 'start' || !previous && !own) $('message').textContent = `${place ? `${place}. ` : ''}0° zeigt genau zum Gegner. Vorsicht, Türme im Weg!`;
    else $('message').textContent = previous ? `${names[1 - game.turn]}: ${report.missText(previous) || 'daneben'}. Jetzt du!` : 'Jetzt bist du am Zug.';
    const opponent = game.gorillas[1 - game.turn], self = game.gorillas[game.turn];
    const hint = game.options.aimAssist && own ? report.correctionText(own, Math.hypot(opponent.x - self.x, opponent.z - self.z)) : '';
    $('last-shot').textContent = isCpuTurn() ? 'Gleich bist du wieder dran.' : own ? `Zuletzt ${shotLabel(own)}: ${report.shortMiss(own)}. ${hint}` : last && game.lastEvent !== 'start' ? `Dein letzter Wurf: ${shotLabel(last)}` : 'Werte einstellen oder den Gorilla ziehen, dann werfen.';
  }
  function renderStats() {
    for (let p = 0; p < 2; p++) $(`stats-name-${p}`).textContent = game.options.names[p];
    const rows = [['Würfe', p => p.throws], ['Bester Beinahetreffer', p => p.best === null ? '–' : `${Math.round(p.best)} m`], ['Zerstörte Etagen', p => p.floors.toLocaleString('de-DE', { maximumFractionDigits: p.floors < 10 ? 1 : 0 })]];
    $('stats-body').replaceChildren(...rows.map(([label, value]) => {
      const row = document.createElement('tr'), head = document.createElement('th');
      head.scope = 'row'; head.textContent = label; row.append(head);
      for (const player of stats.players) { const cell = document.createElement('td'); cell.textContent = value(player); row.append(cell); }
      return row;
    }));
  }
  function ammoLeft(type) { return type === 'normal' ? Infinity : game.ammo?.[game.turn]?.[type] ?? 0; }
  function selectBanana(type, audible = true) {
    if (ammoLeft(type) <= 0) return;
    if (audible && type !== bananaType) sound.play('select');
    bananaType = type; syncAmmo(); saveSession();
  }
  function syncAmmo() {
    if (ammoLeft(bananaType) <= 0) bananaType = 'normal';
    const locked = game.phase !== 'aiming' || isCpuTurn();
    for (const button of $('ammo').querySelectorAll('[data-type]')) {
      const type = button.dataset.type, left = ammoLeft(type);
      button.disabled = locked || left <= 0;
      button.setAttribute('aria-pressed', String(type === bananaType));
      button.lastElementChild.textContent = left === Infinity ? '∞' : `${left}×`;
    }
  }
  $('ammo').addEventListener('click', event => {
    const button = event.target.closest('[data-type]');
    if (button && canAim()) selectBanana(button.dataset.type);
  });
  function throwBanana(angle, power, direction) {
    if (mode === '3d') syncAmmo();
    if (!game.fire(angle, power, direction, bananaType)) return false;
    renderer3d?.closeReplay(); clearNotes(); sound.play('throw', 0, soundAt(game.shot)); bananaType = 'normal'; cpuPlan = null;
    uiDirty = true; syncUI(); return true;
  }
  let needleAngle = null, windLabel = '';
  function syncWind() {
    const from = game.gorillas[game.turn], to = game.gorillas[1 - game.turn];
    const parts = report.windParts(game.wind, game.windZ, from, to), text = report.windText(parts), speed = Math.round(parts.speed);
    const calm = parts.speed < .5;
    const angle = calm ? 0 : report.windRotation(game.wind, game.windZ, renderer3d?.camera.pose.yaw ?? 0);
    if (angle !== needleAngle) { needleAngle = angle; $('wind-needle').setAttribute('transform', `rotate(${angle})`); }
    if (windLabel === speed + text) return;
    windLabel = speed + text;
    $('wind-needle').style.display = calm ? 'none' : ''; $('wind-calm').style.display = calm ? '' : 'none';
    $('wind-speed').textContent = `WIND ${speed}`; $('wind-detail').textContent = text;
    $('wind-3d').setAttribute('aria-label', calm ? 'Windstille' : `Wind ${speed}, zum Gegner gesehen: ${text}`);
  }

  // Short field notes. Only one event is announced at a time.
  function clearNotes() {
    toasts = []; toastDuration = 0; $('event-toast').textContent = ''; $('event-toast').classList.remove('visible');
    missNoteAge = Infinity; $('miss-note').hidden = true;
  }
  function pushToast(text, priority, duration = 1.7) {
    const running = toastDuration > 0 ? toasts[0] : null;
    if (running && priority > running.priority) { toasts = [{ text, priority, duration }]; toastDuration = 0; return; }
    toasts.push({ text, priority, duration });
    // Keep the field quiet: the running note plus the most important one after it.
    if (toasts.length > 2) toasts = [toasts[0], ...toasts.slice(1).sort((a, b) => b.priority - a.priority).slice(0, 1)];
  }
  function updateNotes(dt) {
    const toast = $('event-toast');
    if (toastDuration > 0) {
      toastAge += dt;
      if (toastAge >= toastDuration) { toasts.shift(); toastDuration = 0; toast.classList.remove('visible'); if (!toasts.length) toast.textContent = ''; }
    }
    if (!toastDuration && toasts.length) { toastAge = 0; toastDuration = toasts[0].duration; toast.textContent = toasts[0].text; toast.classList.add('visible'); }
    missNoteAge += dt;
    if (missNoteAge < Infinity && missNoteAge > 3.4) { missNoteAge = Infinity; $('miss-note').hidden = true; }
  }
  function showMissNote() {
    const entry = game.history?.[game.phase === 'impact' ? game.turn : 1 - game.turn], text = report.missText(entry);
    if (!text || game.winner !== null || entry === missEntry) return;
    missEntry = entry; $('miss-note').textContent = text; $('miss-note').hidden = false; missNoteAge = 0;
  }
  function announceRound() {
    const place = $('district-label').textContent;
    pushToast(`RUNDE ${game.round}${place ? ` · ${place.toLocaleUpperCase('de-DE')}` : ''}`, 1, 2.6);
  }
  // Stereo position and loudness follow what the camera sees.
  function soundAt(point) {
    if (mode !== '3d' || !renderer3d?.mvp || !renderer3d.width || !point) return {};
    const { x, visible } = renderer3d.project(point.x, point.y, point.z);
    return visible && Number.isFinite(x) ? { pan: Math.max(-.85, Math.min(.85, (x / renderer3d.width * 2 - 1) * .8)) } : { volume: .75 };
  }
  const EVENT_SOUNDS = { explosion: 'blast', ground: 'thud', water: 'splash', gastank: 'gas', watertank: 'watertank', collapse: 'collapse', crane: 'crane', crate: 'crate', airship: 'airship', split: 'split', sun: 'sun', nearmiss: 'nearmiss', fall: 'fall', land: 'thud' };
  function skipEvents() { eventGame = game; lastEventId = game.events?.at(-1)?.id ?? 0; eventCounts = {}; }
  function consumeEvents() {
    if (eventGame !== game) skipEvents();
    const events = game.events; if (!events?.length) return;
    // A reset starts its own numbering.
    if (events.at(-1).id < lastEventId) lastEventId = 0;
    const fresh = events.filter(event => event.id > lastEventId); if (!fresh.length) return;
    lastEventId = fresh.at(-1).id;
    const played = new Set(), notes = new Map();
    for (const event of fresh) {
      if (event.type === 'throw') { eventCounts = {}; closestPass = Infinity; continue; }
      if (event.type === 'nearmiss' && Number.isFinite(event.distance)) closestPass = Math.min(closestPass, event.distance);
      const count = eventCounts[event.type] = (eventCounts[event.type] || 0) + 1;
      let effect = EVENT_SOUNDS[event.type];
      if (effect === 'blast' && event.gas) effect = null;
      else if (effect === 'blast' && game.shot?.type === 'heavy') effect = 'heavyblast';
      if (effect && !played.has(effect)) {
        const place = soundAt(event), delay = Number.isFinite(event.delay) ? event.delay : 0;
        if (event.type === 'collapse' && event.count < 24) place.volume = .4;
        played.add(effect); sound.play(effect, 0, { ...place, delay });
      }
      const note = report.eventNote(event, count);
      // Falling to defeat is announced by the round result as well; a short drop stays a note.
      if (note) notes.set(event.type, note);
      if ((event.type === 'gastank' || event.type === 'collapse' && !(event.count < 24)) && sirenRound !== `${game.round}:${game.turn}`) { sirenRound = `${game.round}:${game.turn}`; sound.play('siren', 0, soundAt(event)); }
    }
    for (const note of [...notes.values()].sort((a, b) => b.priority - a.priority).slice(0, 2)) pushToast(note.text, note.priority);
  }
  function syncAmbience(dt) {
    ambienceTimer -= dt; if (ambienceTimer > 0) return;
    ambienceTimer = .5;
    if (mode !== '3d' || !started || finale || game.phase === 'matchOver') { sound.setAmbience(null); return; }
    const hour = game.dayHour ?? 12, night = hour < 6 || hour > 21;
    sound.setAmbience({
      traffic: (night ? .45 : 1) * (['downtown', 'industrial'].includes(game.district?.id) ? 1 : .6),
      wind: Math.round(Math.min(1, .15 + Math.hypot(game.wind, game.windZ) / 16) * 10) / 10,
      sea: game.district?.id === 'harbor' ? 1 : .35, rain: game.weather === 'rain' ? 1 : 0
    });
  }

  // The computer throws like a player: it thinks, dials in its values and lets go.
  function updateCpu(dt) {
    if (!isCpuTurn()) { cpuPlan = null; return; }
    if (!cpuPlan) cpuPlan = { age: 0, from: null, to: null };
    cpuPlan.age += dt;
    const THINK = .9, DIAL = reducedMotion ? 0 : 1.5, HOLD = .45;
    if (!cpuPlan.to && cpuPlan.age > .1) {
      const plan = game.cpuShot?.() ?? {};
      const whole = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
      cpuPlan.to = { angle: whole(plan.angle, 0, 360, 55), direction: whole(plan.direction, -180, 180, 0), power: whole(plan.power, 0, 360, 75), type: Object.hasOwn(report.BANANAS, plan.type) ? plan.type : 'normal' };
      saveSession();
    }
    if (!cpuPlan.to || cpuPlan.age < THINK) return;
    if (!cpuPlan.from) {
      cpuPlan.from = Object.fromEntries(FIELDS.map(id => [id, $(id).valueAsNumber || 0]));
      if (ammoLeft(cpuPlan.to.type) > 0) { bananaType = cpuPlan.to.type; syncAmmo(); }
    }
    // One value after the other, so the watching player can follow along.
    const progress = DIAL ? Math.min(1, (cpuPlan.age - THINK) / DIAL) : 1;
    FIELDS.forEach((id, index) => {
      const t = Math.max(0, Math.min(1, progress * 1.6 - index * .3)), eased = t * t * (3 - 2 * t);
      const value = String(Math.round(cpuPlan.from[id] + (cpuPlan.to[id] - cpuPlan.from[id]) * eased));
      if ($(id).value !== value) $(id).value = value;
    });
    // Let the replay of the previous throw finish instead of cutting it off.
    if (cpuPlan.age < THINK + DIAL + HOLD || renderer3d?.replay && cpuPlan.age < 12) return;
    const { angle, power, direction } = cpuPlan.to;
    if (!throwBanana(angle, power, direction)) cpuPlan = null;
  }

  function nudge(id, amount) {
    const input = $(id), value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
    const next = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(value + amount)));
    if (next === value && input.value !== '') return false;
    input.value = next; return true;
  }
  let holdTimer = 0;
  function stopHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; saveSession(); } }
  for (const button of document.querySelectorAll('.step')) {
    const id = button.dataset.for, step = Number(button.dataset.step);
    // Keep the focus where it is: keyboard entry continues, no phone keyboard pops up.
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('contextmenu', event => event.preventDefault());
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !canAim() || mode !== '3d') return;
      stopHold();
      let repeats = 0;
      const repeat = () => {
        if (!canAim() || !nudge(id, step * (event.shiftKey ? 5 : 1))) { stopHold(); return; }
        repeats++;
        holdTimer = setTimeout(repeat, repeats === 1 ? 340 : repeats < 12 ? 75 : 32);
      };
      try { button.setPointerCapture(event.pointerId); } catch { /* The pointer may already be gone. */ }
      repeat();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, stopHold);
    // Screen readers and switch controls click without a pointer.
    button.addEventListener('click', event => { if (event.detail === 0 && canAim()) { nudge(id, step); saveSession(); } });
  }
  // Drag sideways across a number to scrub it; a plain click still edits it.
  for (const id of FIELDS) {
    const input = $(id); let drag = null, dragged = false;
    input.addEventListener('pointerdown', event => {
      dragged = false;
      if (mode === '3d' && event.button === 0 && canAim()) drag = { id: event.pointerId, x: event.clientX, value: input.valueAsNumber || 0 };
    });
    input.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      if (!dragged && Math.abs(dx) < 8) return;
      if (!dragged) { dragged = true; try { input.setPointerCapture(event.pointerId); } catch { /* See above. */ } }
      if (!canAim()) { drag = null; return; }
      event.preventDefault();
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), drag.value + Math.round(dx / 5)));
    });
    const end = () => { if (drag && dragged) saveSession(); drag = null; };
    for (const type of ['pointerup', 'pointercancel']) input.addEventListener(type, end);
    input.addEventListener('click', event => { if (dragged) { event.preventDefault(); if (coarsePointer) input.blur(); dragged = false; } });
  }
  // Grab the active gorilla: sideways turns the throw, up and down changes its angle.
  let grab = null;
  function overGorilla(event) {
    if (mode !== '3d' || !canAim() || !renderer3d?.mvp || !renderer3d.width) return false;
    const box = $('game3d').getBoundingClientRect(), g = game.gorillas[game.turn];
    const feet = renderer3d.project(g.x, g.y, g.z), head = renderer3d.project(g.x, g.y + 32, g.z);
    if (!feet.visible || !head.visible) return false;
    const reach = Math.max(coarsePointer ? 30 : 20, Math.abs(feet.y - head.y) * .7);
    return Math.hypot(event.clientX - box.left - (feet.x + head.x) / 2, event.clientY - box.top - (feet.y + head.y) / 2) <= reach;
  }
  const arena = document.querySelector('.arena');
  arena.addEventListener('pointerdown', event => {
    if (event.target !== $('game3d') || event.button !== 0 || event.shiftKey || !overGorilla(event)) return;
    // Capture phase: the camera must not turn at the same time.
    event.preventDefault(); event.stopPropagation();
    grab = { id: event.pointerId, x: event.clientX, y: event.clientY, angle: $('angle').valueAsNumber || 0, direction: $('direction').valueAsNumber || 0 };
    try { $('game3d').setPointerCapture(event.pointerId); } catch { /* See above. */ }
    arena.classList.add('aiming');
  }, true);
  arena.addEventListener('pointermove', event => {
    if (!grab) { if (event.target === $('game3d') && !event.buttons) arena.classList.toggle('can-aim', overGorilla(event)); return; }
    if (grab.id !== event.pointerId) return;
    event.stopPropagation();
    if (!canAim()) return;
    $('direction').value = Math.max(-180, Math.min(180, grab.direction + Math.round((event.clientX - grab.x) / 6)));
    $('angle').value = Math.max(0, Math.min(360, grab.angle - Math.round((event.clientY - grab.y) / 4)));
  }, true);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) arena.addEventListener(type, event => {
    if (!grab || grab.id !== event.pointerId) return;
    grab = null; arena.classList.remove('aiming'); saveSession();
  }, true);
  $('shot-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!canAim() || !$('shot-form').checkValidity()) return;
    throwBanana(Number($('angle').value), Number($('power').value), Number($('direction').value));
  });
  document.addEventListener('keydown', event => {
    if (mode === 'classic' || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || $('settings').open) return;
    const target = event.target;
    if (target instanceof Element && target.closest('button, a, select, textarea, [contenteditable="true"]')) return;
    if (target instanceof HTMLInputElement && !['angle', 'power', 'direction'].includes(target.id)) return;
    if (mode === '3d' && canAim() && !event.repeat) {
      const types = Object.keys(report.BANANAS);
      // Digits belong to the number fields; B works everywhere.
      const chosen = event.key.toLowerCase() === 'b' ? [...types, ...types].slice(types.indexOf(bananaType) + 1).find(type => ammoLeft(type) > 0)
        : target instanceof HTMLInputElement ? null : types[Number(event.key) - 1];
      if (chosen) { event.preventDefault(); selectBanana(chosen); return; }
    }
    const arrows = { ArrowUp: ['angle', 1], ArrowDown: ['angle', -1], ArrowRight: ['power', 1], ArrowLeft: ['power', -1] };
    if (mode === '3d') { arrows.q = arrows.Q = ['direction', -1]; arrows.e = arrows.E = ['direction', 1]; }
    if (!arrows[event.key] && event.code !== 'Space') return;
    event.preventDefault();
    if (!canAim()) return;
    if (event.code === 'Space') {
      if (!event.repeat) $('shot-form').requestSubmit();
    } else {
      const [id, direction] = arrows[event.key], input = $(id);
      const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), value + direction * (event.shiftKey ? 5 : 1)));
      input.focus({ preventScroll: true }); input.select();
    }
  });
  for (const id of ['angle', 'power', 'direction']) {
    const input = $(id), wrapper = input.closest('.number-wrap');
    wrapper.addEventListener('wheel', event => {
      if (input.disabled || game.phase !== 'aiming' || $('settings').open || event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const step = event.shiftKey ? 5 : 1;
      const direction = event.deltaY < 0 ? 1 : -1;
      const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), value + direction * step));
      input.focus({ preventScroll: true }); input.select(); saveSession();
    }, { passive: false });
  }
  $('sound-toggle').addEventListener('click', () => {
    sound.setEnabled(!sound.enabled); classic.pause();
    $('sound-toggle').setAttribute('aria-pressed', String(sound.enabled));
    $('sound-label').textContent = sound.enabled ? 'Ton an' : 'Ton aus';
    if (sound.enabled && mode !== 'classic') sound.play('round');
  });
  for (const id of ['setting-target', 'setting-gravity']) {
    const input = $(id);
    input.addEventListener('wheel', event => {
      if (!$('settings').open || event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      if ($('mode-classic').checked) return;
      const step = Number(input.step) * (event.shiftKey ? 5 : 1);
      const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : Number(input.min);
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), value + (event.deltaY < 0 ? step : -step))).toFixed(id === 'setting-gravity' ? 1 : 0);
      input.focus({ preventScroll: true }); input.select();
    }, { passive: false });
  }
  $('finale-skip').addEventListener('click', () => finale?.skip());
  $('finale').addEventListener('cancel', event => { event.preventDefault(); finale?.skip(); });
  $('continue').addEventListener('click', () => {
    sound.stop();
    if (game.continue()) { drawnTerrain = -1; clearNotes(); if (mode === '3d') syncPrefs(); syncUI(true); if (mode === '3d') announceRound(); }
  });
  $('settings-open').addEventListener('click', () => {
    sound.stop(); classic.pause();
    populateSettings();
    $('settings').showModal();
  });
  $('settings-close').addEventListener('click', () => $('settings').close());
  $('settings').addEventListener('cancel', event => { if (!started || renderBlocked) event.preventDefault(); });
  $('setting-cpu').addEventListener('change', () => {
    const name = $('setting-name-1'), cpu = Boolean($('setting-cpu').value);
    // Rename only while the field still holds a default name.
    if (cpu && /^\s*(Spieler 2)?\s*$/.test(name.value)) name.value = 'Computer';
    else if (!cpu && name.value === 'Computer') name.value = 'Spieler 2';
  });
  $('settings-form').addEventListener('submit', event => {
    event.preventDefault();
    sound.stop();
    const nextMode = $('mode-classic').checked ? 'classic' : $('mode-3d').checked ? '3d' : '2d';
    if (nextMode === '3d' && !ensure3D()) return;
    renderBlocked = false; mode = nextMode; game = mode === '3d' ? new window.Gorillas3D.Game3D() : new Game();
    renderer3d?.closeReplay(); applyMode();
    game.reset({ names: [$('setting-name-0').value, $('setting-name-1').value], target: Number($('setting-target').value), gravity: Number($('setting-gravity').value), aimAssist: $('setting-aim-assist').checked, replay: $('setting-replay').checked, cpu: mode === '3d' ? $('setting-cpu').value || null : null });
    if (mode === '3d') { game.options.cpu = $('setting-cpu').value || null; syncPrefs(); }
    stats = report.emptyStats(); cpuPlan = null; bananaType = 'normal'; clearNotes(); skipEvents();
    // Reset the camera before saving, including a reload before the first animation frame.
    if (mode === '3d') renderer3d.camera.update(game, renderer3d.clock, reducedMotion);
    savedInputs = savedCamera = null;
    started = true; $('settings-close').hidden = false;
    $('settings').close();
    if (mode === 'classic') {
      const options = { names: [$('setting-name-0').value, $('setting-name-1').value], target: Number($('setting-target').value), gravity: Number($('setting-gravity').value) };
      classic.start(options); game.options = { ...game.options, ...classic.game.options };
    } else sound.play('round');
    drawnTerrain = -1; syncUI(true); if (mode === '3d') announceRound(); saveSession();
  });
  function observePhase(before) {
    // The turn already belongs to the opponent once a throw is finished.
    if (['flying', 'impact'].includes(before) && ['aiming', 'celebrating'].includes(game.phase)) {
      const player = 1 - game.turn, entry = game.history?.[player];
      const miss = game.winner !== null || !entry?.impact ? NaN : Math.min(closestPass, Number.isFinite(entry.miss) ? entry.miss : Math.hypot(entry.along, entry.across));
      report.recordThrow(stats, player, { round: game.round, damage: report.destroyedFloors(game.buildings), miss });
    }
    if (game.winner !== null) { missNoteAge = Infinity; $('miss-note').hidden = true; }
    if (before && ['impact', 'aiming'].includes(game.phase)) showMissNote();
  }
  function frame(time) {
    const dt = previousTime ? Math.min((time - previousTime) / 1000, mode === '3d' ? .1 : .05) : 0; previousTime = time;
    if (mode === 'classic') {
      if (started && !$('settings').open && !document.hidden) classic.update(dt);
      classic.draw();
      if ($('settings').open) draw(time);
      requestAnimationFrame(frame); return;
    }
    if (!document.hidden) { sceneryTime += dt * 1000; if (!reducedMotion) scenery.update(dt); }
    if (!$('settings').open && !document.hidden) {
      if (finale) finale.update(dt);
      else if (started) {
        const wasCharged = game.shot?.charged;
        if (mode === '3d') {
          if (renderer3d?.lost) $('message').textContent = 'Die 3D-Grafik wurde unterbrochen. Bitte lade die Seite neu oder wähle 2D.';
          else { game.update(dt); updateCpu(dt); consumeEvents(); }
          updateNotes(dt); syncAmbience(dt);
        } else game.update(dt);
        updateAmbientLights(dt);
        if (mode !== '3d' && !wasCharged && game.shot?.charged && game.phase === 'flying') {
          $('message').textContent = 'Sonnenladung! Diese Banane hat jetzt mehr Wumms.';
          sound.play('round');
        }
      }
    }
    if (previousPhase !== game.phase || uiDirty) {
      if (previousPhase !== game.phase) {
        if (mode === '3d') observePhase(previousPhase);
        if (game.phase === 'impact') { if (mode !== '3d' || game.impact.type === 'gorilla' || !game.events) sound.play(game.impact.type === 'gorilla' ? 'gorilla' : 'building', 0, soundAt(game.impact)); }
        else if (game.phase === 'celebrating') sound.play(game.scores[game.winner] >= game.options.target ? 'champion' : 'cheer');
        else if (game.phase === 'aiming' && previousPhase === 'flying' && game.lastEvent === 'miss') sound.play('miss');
      }
      syncUI(previousPhase !== '' && game.phase === 'aiming'); previousPhase = game.phase;
    }
    draw(time); requestAnimationFrame(frame);
    if (started && game.phase === 'matchOver' && !finale && !$('settings').open && (mode !== '3d' || !renderer3d?.replay)) startFinale();
    if (finale) {
      finale.draw($('finale-art').getContext('2d'), game.winner, reducedMotion, drawGorilla);
      $('finale-progress').style.width = `${Math.min(100, finale.age / window.GorillaFinale.DURATION * 100)}%`;
    }
    saveTimer += dt;
    if (saveTimer >= .5) { saveTimer = 0; saveSession(); }
  }
  document.addEventListener('visibilitychange', () => {
    previousTime = 0;
    if (document.hidden) { sound.stop(); classic.pause(); }
    else if (finale) sound.play('finale', finale.age);
  });
  window.addEventListener('pagehide', saveSession);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); });
  for (const id of ['angle', 'power', 'direction']) $(id).addEventListener('input', saveSession);
  if (mode === '3d' && !ensure3D()) renderBlocked = true;
  applyMode();
  skipEvents(); missEntry = game.history?.[1 - game.turn] ?? null;
  if (mode === '3d') syncPrefs();
  syncUI();
  if (savedInputs && game.phase === 'aiming') { $('angle').value = savedInputs[0]; $('power').value = savedInputs[1]; $('direction').value = savedInputs[2] ?? 0; }
  previousPhase = game.phase;
  $('sound-toggle').setAttribute('aria-pressed', String(sound.enabled)); $('sound-label').textContent = sound.enabled ? 'Ton an' : 'Ton aus';
  if (!started || renderBlocked) { populateSettings(); $('settings-close').hidden = true; $('settings').showModal(); }
  requestAnimationFrame(frame);
})();
