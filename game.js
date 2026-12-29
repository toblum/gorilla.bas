/* Canvas presentation and accessible HTML controls. No network dependencies. */
/* Pure wording and arithmetic for the 3D mode, testable without a browser. */
(function (root) {
  'use strict';
  const CLOSE = 15;
  const meters = value => Math.round(Math.abs(value));
  const DISTRICTS = { downtown: 'Innenstadt', harbor: 'Hafenviertel', oldtown: 'Altstadt', garden: 'Gartenstadt', industrial: 'Industriegebiet', desert: 'Wüstenstadt', jungle: 'Urwaldstadt', alpine: 'Bergstadt', arctic: 'Polarstadt', volcano: 'Vulkaninsel' };
  const WEATHER = { clear: 'klar', cloudy: 'bewölkt', rain: 'Regen', fog: 'Nebel', snow: 'Schnee', storm: 'Gewitter', sand: 'Sandsturm' };
  // What a player may ask for: any city, today's, one by its code, or a kind of city.
  const CITY_KINDS = ['random', 'daily', 'code', ...Object.keys(DISTRICTS)];
  const BANANAS = { normal: 'Normal', heavy: 'Schwer', split: 'Split', bouncer: 'Flummi' };
  const BANANA_NAMES = { normal: 'Banane', heavy: 'schweren Banane', split: 'Splitbanane', bouncer: 'Flummibanane' };
  const BANANA_INFO = {
    normal: 'Normal: unbegrenzt, treibt voll im Wind.',
    heavy: 'Schwer: riesiger Krater, bringt Häuser zu Fall. Braucht mehr Stärke.',
    split: 'Split: drei Früchte, verzeiht Fehler. Kleine Krater.',
    bouncer: 'Flummi: prallt einmal ab und hüpft unter Dächer.'
  };
  // Aiming values come in half steps and are written the German way.
  const half = value => Math.round(value * 2) / 2;
  const number = value => (value || 0).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const shotLabel = shot => `${number(shot.angle)}° / ${shot.direction > 0 ? '+' : ''}${number(shot.direction)}° / ${number(shot.power)}`;
  // A throw that something stopped early has no useful distance to the target; the obstacle is the news.
  function blockText(entry) {
    const kind = entry?.obstacle?.kind;
    if (!entry?.impact || entry.impact.type === 'gorilla') return '';
    // The roof over the target ends a throw that was long or steep enough: neither short nor close.
    if (entry.portal === 'target') return 'Vordach über dem Ziel getroffen';
    if (kind === 'own') return entry.portal ? 'eigenes Vordach getroffen' : 'eigenes Haus getroffen';
    if (kind === 'target') return '';
    return entry.along < -45 && ['building', 'prop'].includes(entry.impact.type) && (kind === 'other' || entry.blocked) ? 'ein Haus stand im Weg' : '';
  }
  const capital = text => text && text[0].toUpperCase() + text.slice(1);
  // Where the last throw came down, seen by the thrower. Empty when nothing is known.
  function missText(entry) {
    // A throw that decided the round was no miss, wherever the banana itself came down.
    if (!entry || entry.finished) return '';
    const blocked = blockText(entry); if (blocked) return blocked;
    if (!entry.impact) return entry.along >= 3 ? `${meters(entry.along)} m zu weit, aus der Stadt geflogen` : 'aus der Stadt geflogen';
    if (!Number.isFinite(entry.along) || !Number.isFinite(entry.across)) return '';
    const parts = [];
    if (meters(entry.along) >= 3) parts.push(`${meters(entry.along)} m zu ${entry.along > 0 ? 'weit' : 'kurz'}`);
    if (meters(entry.across) >= 3) parts.push(`${meters(entry.across)} m ${entry.across > 0 ? 'rechts' : 'links'}`);
    // A bouncing banana is judged by its first contact, the only part of the flight that was aimed.
    if (entry.type === 'bouncer' && entry.bounce) return parts.length ? `erster Aufprall ${parts.join(' · ')}` : 'erster Aufprall genau am Ziel';
    return parts.length ? parts.join(' · ') : 'haarscharf daneben';
  }
  // Distance for the statistics. A throw that an obstacle caught early says nothing about the aim.
  function missDistance(entry) {
    return !entry?.impact || entry.finished || entry.blocked || entry.impact.type === 'gorilla' || blockText(entry) ? NaN : entry.miss;
  }
  // One statement per throw: a close call is an emphasis of the measured miss, never a second number.
  function missNote(entry) {
    const text = missText(entry);
    return text && entry.impact && entry.miss < 30 && !blockText(entry) ? `Knapp! ${capital(text)}` : capital(text);
  }
  // When the controls already tell the distance, the field only adds the thrill.
  const closeCall = entry => missText(entry) && entry.impact && !blockText(entry) && entry.miss <= CLOSE ? 'KNAPP!' : '';
  // Compact form for the reminder next to the controls.
  // Some call themselves »Du«; then the sentence has to follow.
  function whom(name) { return name.trim().toLowerCase() === 'du' ? 'dich' : name.trim().toLowerCase() === 'ich' ? 'mich' : name; }
  function says(name, third, second) { return `${name} ${name.trim().toLowerCase() === 'du' ? second : third}`; }
  function shortMiss(entry) {
    if (blockText(entry)) return blockText(entry);
    const parts = [];
    if (entry?.impact && Math.abs(entry.along) >= 3) parts.push(`${meters(entry.along)} m zu ${entry.along > 0 ? 'weit' : 'kurz'}`);
    if (entry?.impact && Math.abs(entry.across) >= 3) parts.push(`${meters(entry.across)} m ${entry.across > 0 ? 'rechts' : 'links'}`);
    return parts.length ? `${entry.type === 'bouncer' && entry.bounce ? 'erster Aufprall ' : ''}${parts.join(', ')}` : missText(entry) || 'daneben';
  }
  /* The last miss as a sight: the opponent sits in the middle, the dot is where the throw came down. Up is too far, as
     seen by the thrower. Near misses use most of the space, so 10 m and 30 m can still be told apart. */
  function sightDot(entry) {
    if (!entry?.impact || entry.finished || entry.stale || blockText(entry) || !Number.isFinite(entry.along) || !Number.isFinite(entry.across)) return null;
    const miss = Math.hypot(entry.along, entry.across); if (miss < 1) return { x: 0, y: 0 };
    const reach = Math.min(1, Math.sqrt(miss / 160)); return { x: Math.round(entry.across / miss * reach * 100) / 100, y: Math.round(-entry.along / miss * reach * 100) / 100 };
  }
  // Slow motion is for the moments worth a second look: a hit, a falling house, a very close call.
  function worthReplay(events, entry, impact = entry?.impact) {
    if (impact?.type === 'gorilla' || entry?.finished) return true;
    if (sinceThrow(events).some(e => e.type === 'topple' && e.big !== false || e.type === 'collapse' && isBigCollapse(e))) return true;
    return Boolean(entry?.impact) && !blockText(entry) && entry.miss <= CLOSE;
  }
  function impactText(entry) {
    const type = entry?.impact?.type, blocked = blockText(entry);
    if (blocked) return `${capital(blocked)}.`;
    return placeText(entry?.impact, entry?.obstacle?.kind === 'target');
  }
  // Where a banana came down, in one short sentence. Unknown kinds fall back to what the surface is called.
  const GROUNDS = { street: 'Auf der Straße eingeschlagen.', grass: 'Im Grünen gelandet.', plaza: 'Auf dem Platz gelandet.', beach: 'Im Sand gelandet.', sand: 'Im Sand gelandet.', rubble: 'In den Trümmern gelandet.', water: 'Ins Wasser geplumpst.' };
  const OBJECTS = { crane: 'Kran getroffen.', airship: 'Luftschiff getroffen.', tank: 'Tank getroffen.', gastank: 'Gastank getroffen.', watertank: 'Wassertank getroffen.', crate: 'Kiste getroffen.', canopy: 'Vordach getroffen.', roofprop: 'Dachaufbau getroffen.' };
  function placeText(impact, target = false) {
    if (!impact) return '';
    if (impact.type === 'water') return GROUNDS.water;
    if (impact.type === 'ground') return GROUNDS[impact.ground] || 'Am Boden eingeschlagen.';
    if (impact.type === 'prop') return OBJECTS[impact.propType] || OBJECTS[impact.hit] || OBJECTS.roofprop;
    if (impact.type !== 'building') return '';
    return OBJECTS[impact.hit] || (target ? 'Das Haus des Gegners getroffen.' : 'Fassade getroffen.');
  }
  // Something in the city ended this throw well before the target.
  const hindered = entry => entry.obstacle?.kind === 'own' || entry.obstacle?.kind !== 'target' && ['building', 'prop'].includes(entry.impact?.type) && entry.along < -45;
  // A direction as the field shows it, with its sign.
  const signed = value => { const d = ((value + 180) % 360 + 360) % 360 - 180; return `${d > 0 ? '+' : ''}${number(half(d))}`.replace('-', '−'); };
  /* Only shown with the aiming aid: a direction to try, never a finished solution. `estimate` is where the same
     throw would land now, with the present wind and the chosen banana; without it the measured miss has to do. */
  function correctionText(entry, distance, { estimate = null, scenario = '', strength = 1, overhead = false, banana = '', cleared = false, plain = false } = {}) {
    if (!entry?.impact || entry.finished || !Number.isFinite(entry.along) || !(distance > 0)) return '';
    if (entry.stale) return 'Der Gegner steht woanders: neu anpeilen.';
    const steepness = entry.angle > 90 ? 180 - entry.angle : entry.angle, kind = entry.obstacle?.kind;
    // The hint belongs to the banana in hand; it says so when the last throw used another one.
    const other = banana && entry.type && banana !== entry.type ? BANANAS[banana] : '';
    const lead = [cleared && 'Weg frei', other ? `Mit ${other}` : !cleared && 'Tipp'].filter(Boolean).join('. ');
    if (cleared && !Number.isFinite(estimate?.along)) return 'Der Weg ist jetzt frei.';
    if (!cleared) {
      if (kind === 'own') return entry.portal || overhead ? 'Dein Vordach ist im Weg: flacher werfen.' : 'Dein eigenes Haus ist im Weg: steiler werfen.';
      if (entry.portal === 'target' || kind === 'target' && overhead) return entry.need === 'higher' ? 'Dach über dem Ziel: steiler werfen.' : entry.need === 'lower' ? 'Dach über dem Ziel: flacher werfen oder Flummi.' : 'Dach über dem Ziel: flacher oder abreißen.';
      if (hindered(entry)) {
        // With a free line of fire there is no tower to work on, only a roof on a poor path.
        if (scenario === 'open') return steepness >= 66 ? 'Haus im Weg: seitlich vorbei.' : 'Haus im Weg: steiler werfen.';
        if (strength < .6 && strength > .02) return 'Der Turm im Weg wackelt schon: noch einmal drauf.';
        if (scenario === 'canopy' && steepness >= 50 && entry.along > -90) return 'Dach über dem Ziel: flacher oder abreißen.';
        return steepness >= 66 ? 'Turm im Weg: abreißen oder seitlich vorbei.' : 'Turm im Weg: steiler oder abreißen.';
      }
    }
    if (plain) return ''; // Degrees and strength belong to the aid.
    const now = Number.isFinite(estimate?.along) && Number.isFinite(estimate?.across) ? estimate : entry;
    const hints = [], degrees = Math.round(Math.atan2(now.across, Math.max(60, distance + now.along)) * 180 / Math.PI);
    if (degrees) hints.push(Number.isFinite(entry.direction) ? `Richtung auf ${signed(entry.direction - degrees)}°` : `${Math.abs(degrees)}° nach ${degrees > 0 ? 'links' : 'rechts'}`);
    if (Math.abs(now.along) >= 8) hints.push(now.along > 0 ? 'weniger Stärke' : 'mehr Stärke');
    if (hints.length) return `${lead}: ${hints.join(', ')}.`;
    return now !== entry && Math.hypot(entry.along, entry.across) >= 20 ? `${lead}: Jetzt passt derselbe Wurf fast.` : '';
  }
  /* First throw in a crosswind: "0° points straight at him" would mislead. `across` is the drift at the target;
     the correction in degrees belongs to the aiming aid. Empty when the wind hardly matters. */
  function windAdvice(across, distance, aid) {
    if (!Number.isFinite(across) || Math.abs(across) < 15 || !(distance > 0)) return '';
    const way = across > 0 ? 'rechts' : 'links', degrees = Math.round(Math.atan2(Math.abs(across), distance) * 180 / Math.PI);
    return aid && degrees ? `Wind ~${Math.round(Math.abs(across) / 5) * 5} m nach ${way}: Richtung auf ${signed(across > 0 ? -degrees : degrees)}°.` : `Wind trägt nach ${way}.`;
  }
  // Without the aiming aid: how the changed wind alone would move the same throw. Metres, never a correction.
  function shiftText(shift, high = false) {
    const tens = value => Math.round(Math.abs(value) / 5) * 5, parts = [];
    if (Math.abs(shift?.across) >= 8) parts.push(`~${tens(shift.across)} m weiter nach ${shift.across > 0 ? 'rechts' : 'links'}`);
    if (Math.abs(shift?.along) >= 8) parts.push(`~${tens(shift.along)} m ${shift.along > 0 ? 'weiter' : 'kürzer'}`);
    return parts.length ? `${high ? 'Höhenwind' : 'Wind'} jetzt: ${parts.join(', ')}.` : '';
  }
  // What the high wind does to the throw being set, in metres; empty for a throw that stays below it.
  function highText(share) {
    const { along, across } = share || {}, far = v => Math.max(5, Math.round(Math.abs(v) / 5) * 5); if (!(Math.hypot(along, across) >= 3)) return '';
    return `Höhenwind ~${Math.abs(across) >= Math.abs(along) ? `${far(across)} m ${across > 0 ? 'rechts' : 'links'}` : `${far(along)} m ${along > 0 ? 'weiter' : 'kürzer'}`}`;
  }
  /* The throw a hint asks for: the last one, turned back by the shown degrees and with the power that covers the
     distance (range grows with the square of the power). Used to test a promise, never shown. */
  function advisedThrow(entry, distance, now) {
    if (!Number.isFinite(now?.along) || !Number.isFinite(now?.across) || !(distance + now.along > 20)) return null;
    return { angle: entry.angle, direction: Math.round(entry.direction - Math.atan2(now.across, Math.max(60, distance + now.along)) * 180 / Math.PI), power: Math.round(entry.power * Math.sqrt(distance / (distance + now.along))) };
  }
  /* May a hint say that the way is free? That is a promise about the throw it leads to, not about the old one. Both the
     advised throw and the exact one at this angle must get through; otherwise `building` is what stops them. */
  function wayAhead(game, player, entry, banana, estimate) {
    const me = game.gorillas[player], foe = game.gorillas[1 - player], distance = Math.hypot(foe.x - me.x, foe.z - me.z), fly = shot => game.simulate(shot.angle, shot.power, shot.direction, banana, player);
    const stops = hit => !hit || hit.type === 'gorilla' && hit.player === player || ['building', 'prop'].includes(hit.type) && Math.hypot(hit.x - me.x, hit.z - me.z) < distance - 45;
    const advised = advisedThrow(entry, distance, estimate), exact = game.solve(player, entry.angle, { type: banana }), near = advised && fly(advised), sure = exact && fly(exact);
    const wall = [near, sure].find(hit => hit && stops(hit)) || (near || sure ? null : fly(entry)), free = !wall && Boolean(near || sure) && (!sure || sure.type === 'gorilla');
    return { free, building: wall?.building ?? sure?.building ?? null };
  }
  // The advice of a task in one sentence, for narrow screens.
  function shortTask(task, bare = false) {
    const hint = String(task?.hint ?? '').replace(/, aber\b.*$/, '.'), sentences = hint.match(/[^.!?]+[.!?]+/g) || [hint];
    // Under two roofs the advice stands in the first sentence, after the colon.
    return task ? `${bare ? '' : `${task.name}: `}${task.id === 'canopy' && task.own && task.target ? 'Flach hinaus und flach hinein.' : sentences.at(-1).trim()}` : '';
  }
  // The engine recommends a means only when it has proved better.
  function tipText(tip) {
    return tip?.jump ? 'Lohnt sich hier: erst springen.' : tip?.banana && BANANAS[tip.banana] ? `Lohnt sich hier: ${BANANAS[tip.banana]}.` : '';
  }
  // A cracked house in the line of fire: on whom would it come down?
  function fallText(forecast, player, names) {
    const danger = forecast?.dangerTo; if (!Array.isArray(danger)) return '';
    // falls: this very throw would bring it down; otherwise it takes another hit.
    const whom = danger.includes(player) ? 'dich' : danger.includes(1 - player) ? names[1 - player] : '', falls = forecast.falls !== false;
    if (!whom) return falls ? 'Das Haus kippt ins Leere.' : '';
    return `${whom === 'dich' ? 'Achtung: ' : ''}Das rissige Haus ${falls ? `kippt auf ${whom}!` : `würde auf ${whom} kippen.`}`;
  }
  // One roof in reach, described from where the jumper stands and looks.
  function jumpText(target, from, foe) {
    const { ahead, side } = windParts(target.x - from.x, target.z - from.z, from, foe), turn = Math.abs(Math.atan2(side, ahead)) * 180 / Math.PI;
    const way = turn < 35 ? 'auf den Gegner zu' : turn > 145 ? 'vom Gegner weg' : `nach ${side > 0 ? 'rechts' : 'links'}`, floors = Math.round((target.y - from.y) / 8);
    return `${Math.round(Math.hypot(target.x - from.x, target.z - from.z))} m ${way} · ${floors ? `${Math.abs(floors)} ${Math.abs(floors) === 1 ? 'Etage' : 'Etagen'} ${floors > 0 ? 'höher' : 'tiefer'}` : 'gleiche Höhe'}`;
  }
  // From left to right as the jumper sees them, so ◀ and ▶ do what they show.
  function orderJumps(targets, from, foe) {
    const angle = t => { const { ahead, side } = windParts(t.x - from.x, t.z - from.z, from, foe); return Math.atan2(side, ahead); };
    return [...targets].sort((a, b) => angle(a) - angle(b));
  }
  /* Fixed places for messages: the home position whenever it is free, otherwise the nearest free spot.
     Boxes are [left, top, right, bottom, weight?]; a low weight marks what may be covered if need be. */
  const overlapArea = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  function placeNote({ width, height }, field, taken, home, margin = 8) {
    const right = Math.max(margin, field.width - width - margin), bottom = Math.max(margin, field.height - height - margin), limit = (value, max) => Math.max(margin, Math.min(max, value));
    const start = { x: limit(home.x - width / 2, right), y: limit(home.y, bottom) }; let best = null;
    const xs = [start.x, margin, right], ys = [start.y]; for (let x = margin; x < right; x += 14) xs.push(x); for (let y = margin; y < bottom; y += 8) ys.push(y); ys.push(bottom);
    for (const y of ys) for (const x of xs) {
      const box = [x - 4, y - 4, x + width + 4, y + height + 4], covered = taken.reduce((sum, other) => sum + overlapArea(box, other) * (other[4] ?? 1), 0);
      const cost = covered * 1000 + Math.abs(y - start.y) + Math.abs(x - start.x) * .6;
      if (!best || cost < best.cost) best = { x, y, cost, covered };
    }
    return best;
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
  // The engine counts throws, storeys and collapses. The report adds near misses and awards.
  // The engine marks the collapses it counts; older games only know the number of cells.
  const isBigCollapse = event => typeof event.big === 'boolean' ? event.big : !(event.count < 24);
  const emptyStats = () => ({ round: 0, awards: [], players: [0, 1].map(() => ({ best: null, awards: {} })) });
  function validStats(stats) {
    return Boolean(stats) && Number.isFinite(stats.round) && Array.isArray(stats.awards) && stats.awards.every(id => Object.hasOwn(AWARDS, id)) && Array.isArray(stats.players) && stats.players.length === 2 &&
      stats.players.every(p => p && (p.best === null || Number.isFinite(p.best)) && Boolean(p.awards) && Object.entries(p.awards).every(([id, count]) => Object.hasOwn(AWARDS, id) && Number.isInteger(count)));
  }
  const sinceThrow = (events = []) => events.slice(events.findLastIndex(e => e.type === 'throw') + 1);
  // While something falls or burns the throw may still win: no verdict before the dust settles.
  const unsettled = events => sinceThrow(events).some(e => ['topple', 'collapse', 'gastank', 'fall', 'push', 'crash'].includes(e.type));
  // What the latest throw set off, read from the engine's own event list.
  function throwFacts(events = []) {
    const own = sinceThrow(events), count = type => own.filter(e => e.type === type).length;
    return { gas: count('gastank'), topples: own.filter(e => e.type === 'topple' && e.big !== false).length, bounced: count('bounce') > 0, charged: count('sun') > 0 };
  }
  // Whether the phase that has just ended belonged to a throw.
  const threw = (phase, lastEvent) => ['flying', 'impact'].includes(phase) || phase === 'erupting' && lastEvent !== 'jump';
  function recordThrow(stats, player, { round, miss }) {
    if (stats.round !== round) { stats.round = round; stats.awards = []; }
    const own = stats.players[player];
    if (Number.isFinite(miss)) own.best = own.best === null ? miss : Math.min(own.best, miss);
  }
  // Decorations for a won round, most remarkable first. A gift from the opponent earns none.
  const AWARDS = {
    chain: ['Kettenreaktion', 'Gas statt Banane'], corner: ['Um die Ecke', 'Treffer nach Abpraller'], wrecker: ['Abrissbirne', 'Einen Turm gefällt'],
    ground: ['Bodenlos', 'Dem Gegner das Dach genommen'], sniper: ['Scharfschütze', 'Treffer im ersten Wurf'], distance: ['Fernmeister', 'Treffer ab 600 m'],
    sun: ['Sonnenkind', 'Mit Sonnenladung gewonnen'], stubborn: ['Dickschädel', 'Nach sieben Würfen noch gewonnen']
  };
  function roundAwards({ self, reason, throws, distance, gas = 0, topples = 0, bounced = false, charged = false }) {
    if (self) return [];
    // A tower pulled down onto the opponent is a wrecker's win, whatever ended it.
    return Object.entries({ chain: reason === 'gas' || gas > 1, corner: bounced && reason === 'hit', wrecker: reason === 'crushed' || topples > 0, ground: reason === 'fall',
      sniper: reason === 'hit' && throws === 1, distance: reason === 'hit' && distance >= 600, sun: charged, stubborn: throws >= 7 }).filter(([, earned]) => earned).map(([id]) => id).slice(0, 2);
  }
  function grantAwards(stats, player, awards) {
    stats.awards = awards;
    for (const id of awards) stats.players[player].awards[id] = (stats.players[player].awards[id] || 0) + 1;
  }
  function statRows(totals, stats, full = false) {
    const floors = value => number(value < 10 ? value : Math.round(value));
    const rows = [['Würfe', p => p.throws], ['Knappster Fehlwurf', (_, own) => own.best === null ? '–' : `${Math.round(own.best)} m`], ['Zerlegte Etagen', p => floors(p.floors)], ['Einstürze', p => p.collapses]];
    if (full) rows.push(['Größter Einsturz', p => p.biggest ? `${floors(p.biggest)} Et.` : '–'], ['Weitester Treffer', p => p.farthest ? `${Math.round(p.farthest)} m` : '–']);
    return rows.map(([label, value]) => [label, ...totals.map((p, i) => String(value(p, stats.players[i])))]);
  }
  // One sentence for the throw that decided a round.
  function finisherText({ reason, type = 'normal', distance, kind }, loser) {
    if (kind === 'own' && reason !== 'self') return `${loser} hat sich mit dem eigenen Wurf ${{ crushed: 'begraben', gas: 'in die Luft gejagt' }[reason] || 'den Boden weggesprengt'}.`;
    switch (reason) {
      case 'self': return 'Oh nein, ein Selbsttreffer!';
      case 'shootout': return 'Im Stechen gewonnen.';
      case 'fall': return `${loser} verliert den Boden unter den Füßen.`;
      case 'gas': return `Ein Gastank hat ${loser} erwischt.`;
      case 'crushed': return `Ein Turm hat ${loser} unter sich begraben.`;
      default: return `Volltreffer mit der ${BANANA_NAMES[type] || 'Banane'}${distance > 0 ? ` aus ${Math.round(distance)} m` : ''}.`;
    }
  }
  // Which throw is quoted under a decided round, and what it may be called.
  function decidingThrow(decided, winner, history = [], lastShots = []) {
    const shot = i => history?.[i] ?? lastShots?.[i] ?? null, own = decided.kind === 'own' || decided.reason === 'self' || !shot(winner);
    return { label: own ? 'Letzter Wurf' : 'Siegwurf', shot: shot(own ? 1 - winner : winner) };
  }
  // City codes: the engine builds the same cities from the same text; today's date is everybody's daily city.
  const cleanCode = text => String(text ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
  const dailyCode = (date = new Date()) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  /* Single-player tasks. Progress is a plain object { taskId: stars }; the city of the day keeps the fewest throws. */
  const starText = count => '★'.repeat(count) + '☆'.repeat(3 - count);
  function cleanProgress(saved, ids) {
    return Object.fromEntries(ids.filter(id => Number.isInteger(saved?.[id]) && saved[id] > 0).map(id => [id, Math.min(3, saved[id])]));
  }
  const progressText = (progress, total) => `${Object.keys(progress).length} von ${total} · ${Object.values(progress).reduce((sum, count) => sum + count, 0)} ★`;
  // Yesterday's record says nothing about today's city.
  const dailyBest = (saved, code) => saved?.code === code && Number.isInteger(saved.best) && saved.best > 0 ? saved.best : null;
  // A tab left open since yesterday must not wipe out the record of today.
  const dailyRecord = (saved, code, throws) => { const best = dailyBest(saved, code); return best && best <= throws || dailyBest(saved, saved?.code) && saved.code > code ? null : { code, best: throws }; };
  const throwCount = count => `${count} ${count === 1 ? 'Wurf' : 'Würfe'}`;
  const STOCK = { heavy: 'Schwer', split: 'Split', bouncer: 'Flummi', jump: 'Sprung' };
  /* Sudden death after a double hit: one throw each, the closer one wins. */
  const shootoutThrow = entry => entry.hit ? 'Treffer' : entry.impact === null ? 'an der Stadt vorbei' : Number.isFinite(entry.miss) ? `${entry.miss < 10 ? number(Math.round(entry.miss * 10) / 10) : Math.round(entry.miss)} m daneben` : 'weit daneben';
  function shootoutText(shootout, names) {
    const throws = (shootout?.throws ?? []).slice(-2); return throws.map(entry => `${names[entry.player]}: ${shootoutThrow(entry)}`).join(' · ');
  }
  // One day per match: the clock of the round, also past midnight.
  const clock = hour => { const minutes = Math.round((((hour % 24) + 24) % 24) * 60) % 1440; return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; };
  // What a roof is good for, then the free angles of both sides as far as the engine knows them.
  const ROOF_KINDS = { cover: 'Deckung', open: 'Freie Bahn', risk: 'Riskant', crate: 'Kiste' };
  const roofTitle = (home, index, count) => `${ROOF_KINDS[home.kind] ? `${ROOF_KINDS[home.kind]} · ` : ''}Dach ${index + 1} von ${count}`;
  const homeText = home => {
    const range = band => Array.isArray(band) && Number.isFinite(band[0]) && Number.isFinite(band[1]) && band[1] > band[0] ? `${Math.round(band[0])}–${Math.round(band[1])}°` : '', mine = range(home.open?.mine ?? home.band), foe = range(home.open?.foe);
    return [`${Math.round(home.distance)} m entfernt`, mine && `frei für dich ${mine}`, foe && `für Gegner ${foe}`, home.risk && home.kind !== 'crate' && 'Nachbarhaus kann darauf fallen'].filter(Boolean).join(' · ');
  };
  /* A duel by link: the whole match travels behind the # of an address, which browsers never send to a server.
     Whatever arrives there was written by somebody else, so only known characters and sane values get through. */
  const DUEL = /^#?duell=([A-Za-z0-9_-]{8,6000})$/;
  function readDuel(text) {
    const value = String(text ?? '').trim(); if (value.length > 8000) return null;
    const cut = value.indexOf('#'); return (cut < 0 ? value : value.slice(cut)).match(DUEL)?.[1] ?? (/^[A-Za-z0-9_-]{24,6000}$/.test(value) ? value : null);
  }
  const duelUrl = (address, data) => `${String(address).split('#')[0]}#duell=${data}`;
  // No control characters, no invisible or direction-changing ones, at most 18 characters.
  function cleanName(name, fallback) { const text = typeof name === 'string' ? name.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim() : ''; return [...text].slice(0, 18).join('') || fallback; }
  function fairDuel(options) {
    return Boolean(options) && typeof options === 'object' && Array.isArray(options.names) && options.names.length === 2 && options.names.every(name => typeof name === 'string') && !options.cpu &&
      Number.isInteger(options.target) && options.target >= 1 && options.target <= 99 && Number.isFinite(options.gravity) && options.gravity >= .5 && options.gravity <= 30 && (options.seed === undefined || options.seed === null || typeof options.seed === 'string' && cleanCode(options.seed) === options.seed);
  }
  // Who acts next in a duel by link; null when the match is over.
  function duelActor(game, me) {
    if (game.phase === 'aiming') return game.homeChooser === me ? me : game.turn;
    if (game.phase === 'roundOver') return game.winner === null ? me : 1 - game.winner;
    return game.phase === 'matchOver' ? null : me;
  }
  // What the boxes on the roofs hold is no secret; a throw or a jump fetches them.
  function crateText(props = []) {
    const found = props.filter(p => p.type === 'crate' && p.alive !== false && BANANAS[p.contents] || p.type === 'crate' && p.alive !== false && p.contents === 'jump').map(p => p.contents === 'jump' ? 'Sprung' : BANANAS[p.contents]);
    return found.length ? `${[...new Set(found)].map(name => { const count = found.filter(other => other === name).length; return count > 1 ? `${count}× ${name}` : name; }).join(', ')}. Ein Einschlag dicht daneben oder ein Sprung aufs Dach holt sie.` : '';
  }
  // Field notes: one short line per event kind; higher priority wins when several happen at once.
  /* Bananapolis speaks in sentences, the other modes keep the capitals of 1990. Nouns stay capital, names stay as they are. */
  const NOUNS = new Set('absturz etage etagen kettenreaktion gastank domino turm dach vulkan abpraller kiste banane splitbanane flummibanane spezialbanane spezialbananen luftschiff einsturz stechen doppelrunde wassertank kran sonnenladung volltreffer runde uhr punkt punkte match wurf champion dächer tiefe eigentor gasexplosion stadt auftrag wind tages'.split(' '));
  function soften(text, names = []) {
    let first = true;
    return String(text).replace(/\p{L}+/gu, word => { const start = first; first = false; if (word.length < 2 || word !== word.toLocaleUpperCase('de-DE') || names.some(name => name.includes(word))) return word; const low = word.toLocaleLowerCase('de-DE'); return start || NOUNS.has(low) ? low[0].toLocaleUpperCase('de-DE') + low.slice(1) : low; });
  }
  function eventNote(event, count = 1) {
    switch (event.type) {
      case 'fall': {
        const floors = Math.round((event.from - event.to) / 8);
        return floors >= 6 || !Number.isFinite(floors) ? { text: 'ABSTURZ!', priority: 9 } : floors > 0 ? { text: `${floors} ${floors === 1 ? 'ETAGE' : 'ETAGEN'} TIEFER!`, priority: 6 } : null;
      }
      case 'gastank': return count > 1 ? { text: `KETTENREAKTION ×${count}!`, priority: 8 } : { text: 'GASTANK EXPLODIERT!', priority: 6 };
      case 'topple': return event.big === false ? null : { text: count > 1 ? `DOMINO ×${count}!` : 'DER TURM KIPPT!', priority: 8 };
      case 'crushed': return { text: 'ZERQUETSCHT!', priority: 9 };
      case 'creak': return { text: 'DER TURM WACKELT!', priority: 2 };
      case 'push': return { text: event.slide ? 'AUSGERUTSCHT!' : 'VOM DACH GEFEGT!', priority: 7 };
      case 'eruption': return { text: 'DER VULKAN SPUCKT!', priority: 8 };
      case 'bounce': return { text: event.surface === 'leaves' ? 'ABGEFEDERT!' : 'ABPRALLER!', priority: 3 };
      case 'crate': return { text: `KISTE! ${{ heavy: 'SCHWERE BANANE', split: 'SPLITBANANE', bouncer: 'FLUMMIBANANE' }[event.banana] || 'SPEZIALBANANE'} +${event.count || 1}`, priority: 7 };
      case 'airship': return { text: 'LUFTSCHIFF GETROFFEN! SPEZIALBANANEN', priority: 8 };
      // A handful of loose bricks is no news.
      case 'collapse': return isBigCollapse(event) ? { text: 'EINSTURZ!', priority: 5 } : null;
      case 'shootout': return { text: 'STECHEN!', priority: 12, grand: true };
      case 'lastchance': return { text: 'LETZTE BANANE!', priority: 11, grand: true };
      case 'double': return { text: 'DOPPELRUNDE ×2!', priority: 10, grand: true };
      case 'draw': return { text: 'UNENTSCHIEDEN!', priority: 12, grand: true };
      case 'watertank': return { text: 'WASSERTANK GEPLATZT!', priority: 4 };
      case 'crane': return { text: 'KRAN GEFÄLLT!', priority: 4 };
      case 'sun': return { text: 'SONNENLADUNG!', priority: 3 };
      default: return null;
    }
  }
  // Seconds the computer thinks, dials and holds. Its pause overlaps a running replay.
  const cpuPace = (level, fast, still) => { const pace = fast ? [.2, .4, .1] : level === 'easy' ? [.5, .9, .3] : [.25, .6, .2]; return still ? [pace[0], 0, pace[2]] : pace; };
  const api = { threw, soften, cpuPace, whom, says, DISTRICTS, WEATHER, CITY_KINDS, BANANAS, BANANA_INFO, AWARDS, isBigCollapse, half, number, shotLabel, capital, missText, missNote, closeCall, missDistance, shortMiss, sightDot, worthReplay, impactText, blockText, correctionText, windAdvice, shiftText, highText, advisedThrow, wayAhead, placeText, shortTask, tipText, fallText, hindered, sinceThrow, unsettled, jumpText, orderJumps, overlapArea, placeNote, windParts, windText, windRotation, emptyStats, validStats, throwFacts, recordThrow, roundAwards, grantAwards, statRows, finisherText, decidingThrow, cleanCode, dailyCode, starText, cleanProgress, progressText, dailyBest, dailyRecord, throwCount, STOCK, shootoutThrow, shootoutText, crateText, clock, homeText, roofTitle, readDuel, duelUrl, cleanName, fairDuel, duelActor, eventNote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GorillaReport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
if (typeof window !== 'undefined' && window.document) (() => {
  'use strict';
  const { Game, WIDTH, HEIGHT, FLOOR, launchVector } = window.Gorillas;
  const { drawGorilla, drawExplosion, drawBanana } = window.GorillaVisuals;
  let game = new Game(), mode = '2d', renderer3d = null, rendererError = '', renderBlocked = false;
  const sound = new (window.GorillaStudio || window.GorillaSound)();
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
  // The first key belongs to version 1.4: its page would not understand a newer match and overwrite it.
  const sessionKey = 'gorillas-session-v2', firstKey = 'gorillas-session-v1';
  const simplePage = '3d/index.html', simpleStart = 'gorillas-3d-start', simpleSession = 'gorillas-3d-v1';
  const report = window.GorillaReport;
  const coarsePointer = matchMedia('(pointer: coarse)').matches;
  // View preferences outlive a single match; follow is off when the system asks for less motion.
  const prefs = { trace: true, follow: !reducedMotion, profile: true, panel: false, replay: true, fast: false, fine: false, newCities: false, weather: '', cards: 'auto' };
  const CARDS = { auto: 'auto', open: 'ein', closed: 'aus' };
  const FIELDS = ['angle', 'direction', 'power'];
  let bananaType = 'normal', cpuPlan = null, stats = report.emptyStats(), lastEventId = 0, eventGame = null, ambienceTimer = 0;
  // Which city was asked for: a fresh one, today's shared one or one from a friend's code.
  let city3d = { kind: 'random', code: '' };
  // On the smallest phones the last values are only shown where they already stand: in the number fields.
  const narrow = matchMedia('(max-width: 820px), (max-height: 480px)'), tiny = matchMedia('(max-width: 360px)');
  // A phone, upright or lying down: the field keeps the wind, one message and one button, everything else moves to the controls.
  const phone = matchMedia('(max-width: 480px), (max-height: 480px)');
  let weakHouses = 0, mission = null, missionEnd = null, refill = null;
  // link: a duel by link, `me` is the seat at this device. dawning, filming: the renderer tells a story, nobody plays.
  let link = null, dawning = false, filming = false, filmShown = false, boosted = false, hovering = false, simpleMatch = false, simpleError = '', still = null, cinemaSeen = false;
  let briefAge = Infinity;
  let toasts = [], toastAge = 0, toastDuration = 0, missNoteAge = Infinity, missEntry = null, eventCounts = {}, sirenRound = '';
  // jumpChoice: the roofs on offer while a player picks one. touched: somebody has started to aim this turn.
  let jumpChoice = null, touched = false, introStep = null, drawAge = 0, firstBlow = null, notePlace = null;
  let started = false, savedInputs = null, savedCamera = null, savedLink = null, saveTimer = 0, finale = null, savedFinaleAge = 0, sceneryTime = 0;
  try {
    let saved = JSON.parse(sessionStorage.getItem(sessionKey) ?? sessionStorage.getItem(firstKey));
    // A 3D match of version 1.4 goes on in the simple 3D mode, which is the same game. That page removes the old copy
    // as soon as it has the match on screen, so a failed start loses nothing.
    if (saved?.mode === '3d' && saved.game?.version === 3) {
      sessionStorage.setItem(simpleSession, JSON.stringify(saved));
      if (saved.screen !== 'welcome' && !location.hash) location.replace(simplePage); saved = null;
    }
    const candidate = saved?.mode === '3d' ? new window.Gorillas3D.Game3D() : new Game();
    if (saved?.mode === 'classic' && saved.classicOptions) {
      const original = new window.GorillasClassic.ClassicGame(saved.classicOptions);
      game.options = { ...game.options, ...original.options }; mode = 'classic';
      sound.enabled = saved.sound !== false;
    } else if (saved && candidate.restore(saved.game)) {
      game = candidate; mode = saved.mode === 'classic' ? 'classic' : saved.mode === '3d' ? '3d' : '2d';
      started = mode !== 'classic' && saved.screen !== 'welcome'; savedInputs = saved.inputs; savedFinaleAge = saved.finaleAge || 0;
      sound.enabled = saved.sound !== false;
      savedCamera = saved.camera; savedLink = saved.link;
      if (report.validStats(saved.stats)) stats = saved.stats;
      // The hit that waits for the last banana's answer keeps its awards.
      const blow = saved.firstBlow; if (mode === '3d' && game.lastChance && [0, 1].includes(blow?.player) && blow.facts && typeof blow.facts === 'object') firstBlow = { player: blow.player, facts: blow.facts, throws: Number.isInteger(blow.throws) ? blow.throws : undefined };
      if (saved.prefs) { prefs.trace = saved.prefs.trace !== false; prefs.follow = saved.prefs.follow === true; prefs.profile = saved.prefs.profile !== false; prefs.panel = saved.prefs.panel === true; prefs.fast = saved.prefs.fast === true; prefs.fine = saved.prefs.fine === true; prefs.newCities = saved.prefs.newCities === true; if (Object.hasOwn(report.WEATHER, saved.prefs.weather)) prefs.weather = saved.prefs.weather; if (Object.hasOwn(CARDS, saved.prefs.cards)) prefs.cards = saved.prefs.cards; prefs.replay = saved.prefs.replay ?? game.options.replay !== false; }
      if (report.CITY_KINDS.includes(saved.city3d?.kind)) city3d = { kind: saved.city3d.kind, code: report.cleanCode(saved.city3d.code) };
      if (Object.hasOwn(report.BANANAS, saved.banana)) bananaType = saved.banana;
      // A reload must not hand the computer a second look at its throw.
      const plan = saved.cpuPlan?.to;
      if (isCpuTurn() && plan && FIELDS.every(id => Number.isFinite(plan[id]))) cpuPlan = { age: 0, from: null, to: plan };
    }
  } catch { /* Storage may be unavailable or an older save invalid. */ }
  function saveSession() {
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ mode, classicOptions: mode === 'classic' ? game.options : undefined, game: game.snapshot(), inputs: [$('angle').value, $('power').value, $('direction').value], camera: mode === '3d' ? renderer3d?.camera.snapshot() : null, sound: sound.enabled, stats, prefs, city3d, link: link && { me: link.me, watching: link.watching && { move: link.watching.move, rest: link.watching.rest } }, banana: bananaType, firstBlow, cpuPlan: cpuPlan?.to ? { to: cpuPlan.to } : null, screen: started ? 'game' : 'welcome', finaleAge: finale?.age || 0 })); } catch { /* Playing also works without storage. */ }
  }
  /* Who plays here is remembered on this device. The target of a task is nobody's name, and the greetings of earlier
     versions give way to names that also work in a sentence. */
  const namesKey = 'gorillas-names-v1';
  function playerNames(names = game.options.names) {
    const known = mission || !Array.isArray(names) ? readStore(namesKey).names : names, plain = ['Spieler 1', 'Spieler 2'];
    return plain.map((name, i) => { const own = String(known?.[i] ?? '').trim().slice(0, 18); return !own || own === 'Du' && !i || own === 'Ziel' && i || own === 'Computer' && !game.options.cpu ? name : own; });
  }
  function keepNames(names) { writeStore(namesKey, { names }); }
  function populateSettings() {
    playerNames().forEach((name, i) => { $(`setting-name-${i}`).value = name; });
    $('setting-target').value = game.options.target; $('setting-gravity').value = game.options.gravity;
    $('setting-aim-assist').checked = game.options.aimAssist;
    $('setting-replay').checked = prefs.replay; $('setting-fast').checked = prefs.fast; $('setting-new-cities').checked = prefs.newCities; syncReplayOption();
    $('setting-intro').checked = !introSeen(); $('setting-weather').value = prefs.weather;
    $('setting-cpu').value = game.options.cpu || ''; $(game.options.cpu ? 'foe-computer' : 'foe-human').checked = true;
    $('setting-city').value = city3d.kind; $('setting-code').value = city3d.kind === 'code' ? city3d.code : '';
    $(`mode-${mode}`).checked = true; updateModeDescription(); syncSolo();
  }
  function updateCityOption() {
    const own = $('setting-city').value === 'code' && $('mode-3d').checked;
    $('code-option').hidden = !own; $('setting-code').disabled = !own; $('setting-code').required = own;
  }
  // The quick game has no slow motion, so its switch says so.
  function syncReplayOption() { const off = $('setting-fast').checked && !$('mode-simple').checked; $('setting-replay').disabled = off; $('replay-option').classList.toggle('off', off); }
  $('setting-fast').addEventListener('change', syncReplayOption);
  const introKey = 'gorillas-intro-v2';
  function introSeen() { try { return localStorage.getItem(introKey) === '1'; } catch { return false; } }
  function isCpuTurn() { return mode === '3d' && game.phase === 'aiming' && game.turn === 1 && Boolean(game.options.cpu); }
  // Inputs belong to a person who is actually on turn.
  function said(text) { return mode === '3d' ? report.soften(text, game.options.names) : text; }
  // Behind a name the sentence goes on: no capital there.
  function mid(text) { return mode === '3d' ? report.soften(`X ${text}`).slice(2) : text; }
  function loud(name) { return mode === '3d' ? name : name.toLocaleUpperCase('de-DE'); }
  function canAim() { return mode !== 'classic' && !dawning && !filming && !(link && (link.watching || game.turn !== link.me)) && !missionEnd && !$('missions').open && !$('duel').open && !$('album').open && game.phase === 'aiming' && !isCpuTurn() && !jumpChoice && !menuOpen(); }
  function updateModeDescription() {
    const original = $('mode-classic').checked, simple = $('mode-simple').checked;
    const previewMode = original ? 'classic' : simple ? 'simple' : $('mode-3d').checked ? '3d' : '2d';
    welcome.setMode(previewMode);
    $('settings').dataset.preview = previewMode;
    $('welcome-title').textContent = original ? 'Zurück auf Anfang.' : previewMode === '3d' ? 'Willkommen in Bananapolis.' : simple ? 'Die ganze Stadt.' : 'Eine Skyline. Euer Duell.';
    $('welcome-caption').textContent = original ? 'CLASSIC · EGA-PIXEL / 1990' : previewMode === '3d' ? 'BANANAPOLIS · 3D, IN DEM DIE STADT MITSPIELT' : simple ? '3D · WINKEL + RICHTUNG + STÄRKE' : '2D · WINKEL + STÄRKE';
    $('setting-aim-assist').closest('label').hidden = original;
    $('setting-target-label').textContent = original ? 'Runden insgesamt' : 'Gewonnene Runden zum Sieg';
    for (const id of ['setting-name-0', 'setting-name-1']) $(id).maxLength = original ? 10 : 18;
    $('setting-gravity').min = original ? '0.000001' : '0.5';
    $('setting-gravity').max = original ? '' : '30';
    $('setting-gravity').step = original ? 'any' : '0.1';
    if (!original && !$('setting-gravity').checkValidity()) $('setting-gravity').value = 9.8;
    $('settings-note').textContent = original ? 'Originalregeln: feste Rundenzahl, Namen bis 10 Zeichen, beliebige positive Gravitation. Winkel und Stärke werden nacheinander mit Enter bestätigt.' : 'Ein Treffer gewinnt die Runde. Gravitation: Erde 9,8 · Mond 1,6. Sonnenkontakt lädt die Banane auf: ' + (previewMode === '3d' ? 60 : 20) + ' % mehr Explosionsradius. Ein neues Match beginnt bei 0 : 0.';
    $('replay-option').hidden = $('more-options').hidden = $('foe-select').hidden = $('city-option').hidden = $('weather-option').hidden = $('rules-3d').hidden = previewMode !== '3d'; $('cpu-option').hidden = previewMode !== '3d' || !$('foe-computer').checked; if (simple) $('replay-option').hidden = false; syncReplayOption(); updateCityOption();
    if (previewMode === '3d') $('settings-note').textContent = 'Ein direkter Treffer gewinnt die Runde. Gravitation: Erde 9,8 · Mond 1,6. Fliegt die Banane bei klarem Himmel durch die Sonne, lädt sie sich auf und reißt einen deutlich größeren Krater. Der Uhrzeitregler verschiebt auch die Sonne; die Flugbahn bleibt gleich. Ein neues Match beginnt bei 0 : 0.';
    $('mode-description').textContent = original ? 'Classic: QBasic Gorillas von 1990. Originale EGA-Pixel, ursprüngliche Spielregeln und PC-Lautsprecher-Melodien.' : simple ? simpleError || 'Das geradlinige 3D: Winkel, Richtung und Stärke, ein Treffer gewinnt. Ohne Sonderbananen, Einstürze und Computergegner.' : $('mode-3d').checked ? rendererError || 'Werft durch eine Stadt, die ihr zerlegen könnt: zu zweit an diesem Gerät, gegen den Computer oder per Link gegen Freunde.' : 'Das Originalgefühl: Winkel und Stärke bestimmen euren Wurf.';
  }
  function ensure3D() {
    try {
      if (renderer3d?.lost) throw new Error('Die 3D-Grafik wurde unterbrochen. Bitte lade die Seite neu oder wähle 2D.');
      if (!renderer3d) renderer3d = new window.GorillaCity3D($('game3d'), $('hud3d'));
      if (savedCamera) { renderer3d.camera.restore(savedCamera); savedCamera = null; }
      renderer3d.setFollow?.(prefs.follow); renderer3d.setPanels?.(prefs.cards);
      rendererError = ''; return true;
    }
    catch (error) { rendererError = error.message; $('mode-description').textContent = rendererError; return false; }
  }
  function applyMode() {
    const spatial = mode === '3d';
    document.body.classList.toggle('mode-3d', spatial); if (spatial) for (const face of ['700 12px Figtree', '500 12px Figtree', '800 30px "Bricolage Grotesque"']) document.fonts?.load?.(face)?.catch?.(() => {}); if (sound.studio !== spatial) { sound.stop(); sound.studio = spatial; }
    document.body.classList.toggle('mode-classic', mode === 'classic');
    $('classic-game').hidden = $('classic-controls').hidden = mode !== 'classic';
    for (const id of ['game3d', 'hud3d', 'view-tools', 'direction-field', 'direction-help', 'ammo', 'wind-3d', 'briefing', 'field-notes']) $(id).hidden = !spatial;
    for (const button of document.querySelectorAll('.step, .key-3d')) button.hidden = !spatial;
    // Half steps belong to the 3D mode; whole numbers stay the rule everywhere else.
    for (const id of FIELDS) { $(id).step = spatial ? 'any' : '1'; $(id).inputMode = !spatial ? id === 'direction' ? 'text' : 'numeric' : id === 'direction' ? 'text' : 'decimal'; }
    $('wind').hidden = spatial;
    // Leaving a 3D match must not leave its controls behind.
    if (!spatial) { $('shot-form').classList.remove('marked'); document.querySelector('.control-deck').classList.remove('sighted'); $('jump-field').hidden = true; skipShown = null; $('throw').classList.remove('skip'); $('throw-label').textContent = 'Banane werfen'; }
    $('game').hidden = spatial || mode === 'classic'; $('direction').disabled = !spatial;
    $('game').setAttribute('aria-label', 'Zwei Gorillas auf Hochhäusern. Winkel und Stärke bestimmen den Wurf.');
  }
  for (const id of ['mode-2d', 'mode-simple', 'mode-3d', 'mode-classic']) $(id).addEventListener('change', updateModeDescription);
  $('camera-overview').addEventListener('click', () => { renderer3d?.resetCamera(); foldView(); });
  $('camera-player').addEventListener('click', () => { renderer3d?.playerCamera(game); foldView(); });
  // On a phone the open panel covers the city, so a choice closes it.
  function foldView() { if (phone.matches) { prefs.panel = false; setViewPanel(false); } }
  $('camera-in').addEventListener('click', () => renderer3d?.zoom(.85));
  $('camera-out').addEventListener('click', () => renderer3d?.zoom(1.15));
  // Decided anew for every throw. A phone has no room for a second picture.
  function syncReplay() {
    // In flight it only allows the slow approach, which a phone can show as well; what was slow already needs no second look.
    const moving = prefs.replay && !prefs.fast, wanted = moving && !phone.matches, over = ['impact', 'aiming'].includes(game.phase);
    game.options.replay = over ? wanted && (!cinemaSeen || game.impact?.type === 'gorilla') && report.worthReplay(game.events, throwOf(thrower()), game.impact) : moving; renderer3d?.setCinema?.(moving);
  }
  function thrower() { return game.events?.findLast?.(e => e.type === 'throw')?.player ?? game.turn; }
  function syncFine() {
    $('fine-toggle').setAttribute('aria-pressed', String(prefs.fine)); arena.parentElement.classList.toggle('fine', prefs.fine); scaleKey = '';
    for (const button of document.querySelectorAll('.step')) button.textContent = `${button.dataset.step < 0 ? '−' : '+'}${prefs.fine ? '½' : ''}`;
  }
  $('fine-toggle').addEventListener('click', event => { event.preventDefault(); prefs.fine = !prefs.fine; syncFine(); saveSession(); });
  function syncPrefs() {
    syncReplay(); syncFine(); game.options.trace = prefs.trace; game.options.profile = prefs.profile; renderer3d?.setFollow?.(prefs.follow);
    $('trace-toggle').setAttribute('aria-pressed', String(prefs.trace));
    $('follow-toggle').setAttribute('aria-pressed', String(prefs.follow));
    $('profile-toggle').setAttribute('aria-pressed', String(prefs.profile));
    $('cards-toggle').textContent = `Karten: ${CARDS[prefs.cards]}`; renderer3d?.setPanels?.(prefs.cards);
  }
  for (const [id, key] of [['trace-toggle', 'trace'], ['follow-toggle', 'follow'], ['profile-toggle', 'profile']]) $(id).addEventListener('click', () => {
    prefs[key] = !prefs[key]; syncPrefs(); saveSession();
  });
  $('cards-toggle').addEventListener('click', () => {
    const states = Object.keys(CARDS); prefs.cards = states[(states.indexOf(prefs.cards) + 1) % states.length]; syncPrefs(); notePlace = null; saveSession();
  });
  function setViewPanel(open) { $('view-panel').hidden = !open; $('view-tools').classList.toggle('open', open); $('view-toggle').setAttribute('aria-expanded', String(open)); }
  $('view-toggle').addEventListener('click', () => { prefs.panel = $('view-panel').hidden; setViewPanel(prefs.panel); saveSession(); });
  if (phone.matches) prefs.panel = false;
  setViewPanel(prefs.panel);
  function foreignTurn() { return Boolean(link && (link.watching || game.turn !== link.me)); }
  function syncDaylight() {
    $('daylight-time').disabled=foreignTurn();
    const minutes=Math.round((game.dayHour??window.Gorillas3D.sunPosition(game).hour)*60);
    const label=String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
    if($('daylight-label').textContent!==label){
      $('daylight-label').textContent=label;$('daylight-time').value=String(minutes);
      $('daylight-time').setAttribute('aria-valuetext',label+' Uhr');
    }
  }
  $('daylight-time').addEventListener('input',()=>{
    // In a duel the clock, and with it the sun, belongs to whoever is on turn; a throw being shown stays as it was sent.
    if(mode!=='3d'||foreignTurn())return;
    game.setDayHour($('daylight-time').valueAsNumber/60);syncDaylight();saveSession();
  });
  /* The day in fifteen seconds; its last picture stays for the report and can be saved on this device. */
  function playFilm() {
    let ended = false; clearNotes(); showBriefing(false); renderer3d?.closeReplay();
    const end = () => { if (ended) return; ended = true; filming = false; syncQuiet(); takeStill(); uiDirty = true; startFinale(); };
    try { filming = Boolean(renderer3d?.playFilm?.(game, { onEnd: end, duration: prefs.fast ? 9 : 15, launch: prefs.fast ? 6.5 : 9 })); boosted = false; } catch { filming = false; }
    if (ended) filming = false; else if (!filming) takeStill();
    if (filming) { $('message').textContent = 'Der Tag in 15 Sekunden'; tellShot(`${game.options.names[game.winner]} gewinnt ${Math.max(...game.scores)} : ${Math.min(...game.scores)}.`); sound.play('finale'); }
    return filming || ended;
  }
  function takeStill() {
    const names = game.options.names, throws = game.stats.reduce((sum, p) => sum + (p.throws || 0), 0);
    try { still = renderer3d?.picture?.({ title: `${names[game.winner]} gewinnt ${Math.max(...game.scores)} : ${Math.min(...game.scores)}`, lines: [`${names[0]} gegen ${names[1]} · ${report.throwCount(throws)} · Stadt ${game.seed}`] }) ?? null; } catch { still = null; }
  }
  function closeFinale() { sound.stop(); $('finale').close(); finale = null; savedFinaleAge = 0; hovering = false; renderer3d?.stopFilm?.(); }
  // The menu and the question before it stop the game.
  function menuOpen() { return $('settings').open || $('leave').open; }
  // From everywhere back to the start. Only a match that is still running is worth a question.
  function goHome() {
    if ($('settings').open) return;
    if (!started || renderBlocked) { leaveMatch(); return; }
    const over = Boolean(finale) || Boolean(missionEnd) || (mode === 'classic' ? classic.game?.phase === 'gameOver' : game.phase === 'matchOver');
    if (over) { leaveMatch(); return; }
    sound.stop(); classic.pause();
    $('leave-text').textContent = mission ? 'Der Auftrag wird abgebrochen. Deine Sterne bleiben dir.' : link ? 'Das Duell endet auf diesem Gerät. Über den zuletzt verschickten Link könnt ihr es fortsetzen.' : 'Das laufende Match endet, und der Punktestand geht verloren.';
    if (!$('leave').open) $('leave').showModal();
  }
  function leaveMatch() {
    // Whatever is still being told ends without its usual sequel.
    started = false; mission = missionEnd = null; sound.stop(); classic.pause(); for (const id of ['leave', 'missions']) if ($(id).open) $(id).close();
    renderer3d?.closeReplay(); fallKey = ''; setFall(null); renderer3d?.stopFilm?.(); renderer3d?.stopDawn?.(); closeJump(false);
    dawning = filming = filmShown = cinemaSeen = false; still = null; link = null; $('handoff').hidden = true; arena.parentElement.classList.remove('handing'); $('jump-bar').hidden = true; $('shot-form').hidden = false; syncQuiet();
    returnToWelcome();
  }
  $('leave-stay').addEventListener('click', () => $('leave').close()); $('leave-go').addEventListener('click', leaveMatch);
  for (const id of ['settings-open', 'result-home', 'missions-home', 'handoff-home']) $(id).addEventListener('click', goHome);
  document.querySelector('.wordmark').addEventListener('click', event => { if (event.ctrlKey || event.metaKey || event.shiftKey) return; event.preventDefault(); goHome(); });
  function returnToWelcome() {
    closeFinale();
    mission = missionEnd = null; syncMissionBar(); started = false; cpuPlan = null; stats = report.emptyStats(); clearNotes(); game.reset(); drawnTerrain = -1; previousPhase = game.phase;
    populateSettings(); $('settings-close').hidden = true; if (!$('settings').open) $('settings').showModal(); syncUI(); saveSession();
  }
  function startFinale() {
    if (finale || filming || !started || renderBlocked || mission || link?.watching) return;
    const spatial = mode === '3d';
    if (spatial && !filmShown) { filmShown = true; if (playFilm()) return; }
    $('finale-title').textContent = report.says(game.options.names[game.winner], 'hebt ab!', 'hebst ab!');
    $('finale-score').textContent = `${spatial ? 'Match gewonnen' : 'MATCH GEWONNEN'} · ${game.scores[0]} : ${game.scores[1]}`;
    $('finale').classList.toggle('finale-3d', spatial);
    $('finale-report').hidden = $('finale-rematch').hidden = $('finale-same').hidden = !spatial; $('finale').classList.toggle('pictured', spatial && Boolean(still)); $('finale-extras').hidden = !spatial; $('finale-film').hidden = typeof renderer3d?.playFilm !== 'function' || reducedMotion; $('finale-save').hidden = !still; $('finale-link').hidden = !link;
    if (link) $('finale-rematch').hidden = $('finale-same').hidden = true;
    if (spatial) {
      $('finale-last').textContent = `Letzter Punkt: ${report.finisherText(finisher(), game.options.names[1 - game.winner])}${lastDuel && finisher().reason === 'shootout' ? ` ${report.shootoutText(lastDuel, game.options.names)}` : ''}`;
      fillStats('finale-stats', true);
      $('finale-awards').replaceChildren(...stats.players.flatMap((player, index) => Object.entries(player.awards).map(([id, count]) => badge(`${report.AWARDS[id][0]}${count > 1 ? ` ×${count}` : ''}`, index, `${game.options.names[index]}: ${report.AWARDS[id][1]}`))));
    }
    // The 3D summary waits for a decision instead of closing under the reader.
    finale = new window.GorillaFinale(returnToWelcome, savedFinaleAge, spatial);
    hovering = spatial && Boolean(renderer3d?.hoverFilm?.(game));
    sound.stop(); sound.play('finale', finale.age);
    $('finale').showModal(); $(spatial ? 'finale-rematch' : 'finale-skip').focus({ preventScroll: true });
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
      for (const id of FIELDS) $(id).classList.toggle('long', $(id).value.length > 3);
      renderer3d?.draw(game, time, { angle: $('angle').valueAsNumber, power: $('power').valueAsNumber, direction: $('direction').valueAsNumber, type: bananaType }, reducedMotion, menuOpen() || document.hidden || Boolean(finale) && !hovering);
      if (filming && !boosted && renderer3d?.reel?.aloft > 2) { boosted = true; sound.play('rocket'); }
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
    const tie = spatial && isDraw(), last = spatial && game.lastChance ? game.lastChance.player : null;
    if (!aiming) closeJump(false);
    const ended = celebrating || ['roundOver', 'matchOver'].includes(game.phase);
    for (let p = 0; p < 2; p++) {
      $(`name-${p}`).textContent = game.options.names[p]; $(`score-${p}`).textContent = game.scores[p];
      $(`player-${p}`).classList.toggle('active', !ended && p === (jumpChoice?.home ?? game.turn));
      $(`state-${p}`).textContent = said(jumpChoice?.home !== undefined ? p === jumpChoice.home ? 'WÄHLT' : 'WARTET' : tie ? 'ERWISCHT' : duel() && !ended && aiming ? p === game.turn ? 'AM WURF' : 'WARTET' : last === 1 - p && aiming ? 'ZITTERT' : last === p && aiming ? 'LETZTER WURF' : game.phase === 'jumping' && p === game.turn ? 'SPRINGT' : ended ? (game.winner === p ? 'GEWONNEN' : spatial && { fall: 'ABGESTÜRZT', crushed: 'ZERQUETSCHT' }[game.winReason] || 'GETROFFEN') : p === game.turn ? (cpuTurn ? 'ZIELT …' : aiming ? 'AM WURF' : 'WIRFT') : 'WARTET');
    }
    const chapter = spatial && !mission ? game.chapter : null; $('round').textContent = said(chapter && Number.isFinite(chapter.hour) ? `RUNDE ${game.round} · ${report.clock(chapter.hour)}` : `RUNDE ${String(game.round).padStart(2, '0')}`);
    // After a draw the next point counts twice, until somebody scores.
    const double = spatial && game.roundValue === 2 && !tie && !ended;
    const sudden = spatial && duel() && !tie && !ended;
    $('target-label').textContent = said(sudden ? 'STECHEN' : double ? 'DOPPELT ×2' : `ZUERST ${game.options.target} ${game.options.target === 1 ? 'PUNKT' : 'PUNKTE'}`);
    $('target-label').classList.toggle('double', double || Boolean(sudden));
    $('wind-label').textContent = game.wind === 0 ? 'WINDSTILLE' : `WIND ${Math.abs(game.wind)}`;
    $('wind').setAttribute('aria-label', `Wind: ${Math.abs(game.wind)}, ${game.wind < 0 ? 'nach links' : game.wind > 0 ? 'nach rechts' : 'windstill'}`);
    if (spatial) {
      const place = [game.district?.name || report.DISTRICTS[game.district?.id], !narrow.matches && game.district?.rule?.name, game.options.gravity !== 9.8 && `g ${report.number(game.options.gravity)}`].filter(Boolean).join(' · ');
      $('district-label').firstElementChild.textContent = place; $('district-label').hidden = !place; syncBriefing();
    }
    const tip = 70 + game.wind * 4, head = tip - Math.sign(game.wind) * 3;
    $('wind-arrow').setAttribute('d', game.wind === 0 ? '' : `M70 8H${tip}M${head} 5L${tip} 8L${head} 11`);
    $('gravity-label').hidden = spatial;
    $('gravity-label').textContent = `g ${game.options.gravity.toLocaleString('de-DE')} m/s²`;
    for (const id of ['angle', 'power', 'throw']) $(id).disabled = !aiming || cpuTurn || Boolean(missionEnd);
    $('direction').disabled = !aiming || !spatial || cpuTurn;
    for (const button of document.querySelectorAll('.step')) button.disabled = $(button.dataset.for).disabled;
    $('result').hidden = !ended || celebrating || game.phase === 'matchOver' || tie && drawAge < DRAW_PAUSE || Boolean(link?.carded);
    // The card says it all; nothing hovers above it.
    if (spatial && !$('result').hidden) clearNotes();
    $('result-card').classList.toggle('tie', tie);
    $('turn-label').textContent = jumpChoice?.home !== undefined && game.phase === 'aiming' ? `${loud(game.options.names[jumpChoice.home])} ${mid('WÄHLT')}` : tie ? said('UNENTSCHIEDEN') : ended ? said(game.phase === 'matchOver' ? 'MATCH ENTSCHIEDEN' : 'RUNDE ENTSCHIEDEN') : `${loud(game.options.names[game.turn])} ${mid(cpuTurn ? last === game.turn ? 'HAT DIE LETZTE BANANE' : 'DENKT NACH' : aiming ? last === game.turn ? '· LETZTE BANANE' : 'IST DRAN' : game.phase === 'jumping' ? 'SPRINGT' : 'WIRFT')}`;
    if (aiming) {
      touched = false;
      const last = dialSeat(game.turn);
      if (!spatial) $('last-shot').textContent = last ? `Dein letzter Wurf: ${last.angle}° / ${mode === '3d' ? `Richtung ${last.direction}° / ` : ''}Stärke ${last.power}` : 'Dein erster Wurf wartet.';
      $('message').textContent = game.lastEvent === 'building' ? 'Nur Beton erwischt. Der nächste Versuch zählt.' : game.lastEvent === 'miss' ? 'Vorbei! Jetzt bist du am Zug.' : 'Die Stadt gehört euch. Legt los!';
      if (spatial) describeTurn();
      if (focus && !cpuTurn && !(spatial && coarsePointer) && !menuOpen()) { $('angle').focus({ preventScroll: true }); $('angle').select(); }
    } else if (tie) {
      const names = game.options.names;
      $('result-duel').textContent = lastDuel ? `Auch im Stechen gleichauf. ${report.shootoutText(lastDuel, names)}` : ''; $('result-duel').hidden = !lastDuel; $('result-eyebrow').textContent = said('BEIDE ERWISCHT'); $('result-title').textContent = 'Unentschieden!';
      $('result-description').textContent = `${names[0]} und ${names[1]} haben sich in derselben Runde getroffen. ${game.roundValue ? 'Die nächste Runde zählt doppelt.' : 'Niemand bekommt einen Punkt.'}`;
      $('result-awards').replaceChildren(); $('result-awards').hidden = true; $('match-stats').hidden = false; fillStats('match-stats');
      $('continue').textContent = game.roundValue ? 'Zur Doppelrunde →' : 'Neue Stadt →'; $('message').textContent = `Unentschieden! ${game.roundValue ? 'Die nächste Runde zählt doppelt.' : 'Niemand bekommt einen Punkt.'}`; tellShot(`Es bleibt beim ${game.scores[0]} : ${game.scores[1]}.`);
      if (!$('result').hidden && !menuOpen()) $('continue').focus({ preventScroll: true });
    } else if (ended) {
      const name = game.options.names[game.winner], matchOver = game.phase === 'matchOver';
      $('result-eyebrow').textContent = said(matchOver ? 'DIE DÄCHER HABEN EINEN CHAMPION' : 'VOLLTREFFER');
      $('result-title').textContent = matchOver ? report.says(name, 'gewinnt!', 'gewinnst!') : `${spatial && game.scored === 2 ? '2 Punkte' : 'Punkt'} für ${report.whom(name)}!`;
      const selfHit = spatial ? finisher().reason === 'self' : game.impact?.player === 1 - game.turn, decided = spatial ? finisher() : null;
      if (spatial) {
        $('result-eyebrow').textContent = said(matchOver ? 'DIE DÄCHER HABEN EINEN CHAMPION' : { shootout: 'STECHEN GEWONNEN', fall: 'IN DIE TIEFE GESTÜRZT', self: 'EIGENTOR', gas: 'GASEXPLOSION', crushed: 'VOM TURM BEGRABEN' }[decided.reason] || 'VOLLTREFFER');
        fillStats('match-stats'); $('result-duel').textContent = decided.reason === 'shootout' ? report.shootoutText(duel() ?? lastDuel, game.options.names) : ''; $('result-duel').hidden = !$('result-duel').textContent;
        $('result-awards').replaceChildren(...stats.awards.map(id => badge(report.AWARDS[id][0], game.winner, report.AWARDS[id][1], true)));
        const deciding = report.decidingThrow(selfHit ? { ...decided, reason: 'self' } : decided, game.winner, game.history, game.lastShots);
        tellShot(deciding.shot ? `${deciding.label}: ${report.shotLabel(deciding.shot)}` : '');
      }
      $('match-stats').hidden = $('result-awards').hidden = !spatial;
      $('result-description').textContent = `${spatial ? `${report.finisherText(decided, game.options.names[1 - game.winner])} ` : selfHit ? 'Oh nein, ein Selbsttreffer! ' : ''}${matchOver ? `Endstand ${game.scores[0]} : ${game.scores[1]}. Zeit für eine Revanche?` : spatial ? '' : 'Neue Skyline, neuer Wind. Auf in die nächste Runde.'}`;
      $('continue').textContent = matchOver ? 'Revanche spielen →' : 'Nächste Runde →'; if (spatial) offerStock(matchOver || link && game.winner === link.me ? null : 1 - game.winner); if (link && !matchOver && game.winner === link.me) $('continue').textContent = 'Zug verschicken →';
      $('message').textContent = celebrating ? spatial ? `${name} jubelt! ${report.finisherText(decided, game.options.names[1 - game.winner])}` : `${name} feiert seinen Treffer!` : mission && filming ? 'Drei Sterne! Abflug zum Bananenmond.' : $('result-title').textContent;
      for (const id of ['winner-portrait', 'winner-portrait-3d']) $(id).setAttribute('aria-label', `${name} jubelt mit erhobenen Armen`);
      if (!celebrating && game.phase !== 'matchOver' && !menuOpen()) $('continue').focus({ preventScroll: true });
      if (game.phase === 'matchOver' && (mode !== '3d' || !renderer3d?.replay)) startFinale();
    } else if (spatial && seat() !== game.turn) {
      // A plain miss: while the smoke clears, the next player already reads the own controls.
      if (!ahead) { ahead = true; if (!isCpu(seat())) dialSeat(seat()); } describeTurn();
    } else if (spatial) {
      showSight(null); $('message').textContent = flightText();
      const shot = game.lastShots[game.turn];
      if (shot) tellShot(`Dieser Wurf: ${report.shotLabel(shot)}`);
    } else {
      $('message').textContent = game.phase === 'impact' ? (game.winner !== null ? 'Treffer! Das gibt einen Punkt.' : 'Die Fassade hat jetzt ein Fenster mehr.') : game.shot?.charged ? 'Sonnenladung! Diese Banane hat jetzt mehr Wumms.' : 'Banane unterwegs …';
    }
    if (game.phase !== 'impact') ahead = false;
    if (duel()) lastDuel = JSON.parse(JSON.stringify(duel())); else if (aiming) lastDuel = null;
    if (mission) syncMission();
    if (spatial) { if (ended || tie) showSight(null); $('shot-form').classList.toggle('ahead', ahead); syncMarks(); syncAmmo(); syncSkip(); fitCopy(); fitTitle(); }
    uiDirty = false;
  }

  // Whose controls are on show. After a plain miss that is already the next player.
  let ahead = false, lastDuel = null;
  const solo = () => Boolean(mission);
  const isCpu = player => player === 1 && Boolean(game.options.cpu);
  function seat() {
    const missed = mode === '3d' && game.phase === 'impact' && game.winner === null && !game.decided && !game.draw && !game.lastChance && !duel() && game.impact?.type !== 'gorilla' && !report.unsettled(game.events);
    return missed && !solo() ? 1 - game.turn : game.turn;
  }
  // In 3D the own values only count in the same city and from the same roof; otherwise the engine offers a start.
  function dialSeat(player) {
    const own = game.history?.[player], last = mode !== '3d' || own && !own.stale ? game.lastShots[player] : openingShot(player) ?? (own ? game.lastShots[player] : null);
    // New matches and untouched turns use a neutral horizontal direction.
    $('angle').value = last?.angle ?? 45; $('power').value = last?.power ?? 65; $('direction').value = last?.direction ?? 0; return last;
  }
  // The value of the last throw stays readable next to each control while the player changes it.
  function syncMarks() {
    const player = seat(), own = game.history?.[player], last = own && !own.stale && !isCpu(player) && ['aiming', 'impact'].includes(game.phase) ? game.lastShots[player] : null;
    for (const mark of document.querySelectorAll('.was')) mark.lastElementChild.textContent = last ? report.number(last[mark.dataset.was]) : '';
    $('shot-form').classList.toggle('marked', Boolean(last));
  }
  /* The loser of a round gets one piece for the rest of the match: by default the scarcest, or whatever is tapped here. */
  function offerStock(beaten) {
    const row = $('result-stock'), open = beaten !== null && !mission && typeof game.choose === 'function'; row.hidden = !open; if (!open) return;
    const free = !isCpu(beaten); row.classList.toggle('closed', !free);
    $('stock-label').textContent = free ? `Nachschub für ${game.options.names[beaten]}: 1 Stück` : `${game.options.names[beaten]} bekommt 1 Stück Nachschub.`;
    const stock = game.stock?.(beaten) ?? {}, scarce = Object.keys(report.STOCK).reduce((a, b) => (stock[b] ?? 0) < (stock[a] ?? 0) ? b : a);
    for (const button of row.querySelectorAll('[data-stock]')) { const type = button.dataset.stock; button.setAttribute('aria-pressed', String(type === (refill ?? scarce))); button.lastElementChild.textContent = `${stock[type] ?? 0}×`; }
  }
  $('result-stock').addEventListener('click', event => { const button = event.target.closest('[data-stock]'); if (!button || game.winner === null) return; refill = button.dataset.stock; sound.play('select'); offerStock(1 - game.winner); });
  // The last miss as a sight next to the copy.
  function showSight(entry) {
    const dot = report.sightDot(entry); deck.classList.toggle('sighted', Boolean(dot)); $('sight').toggleAttribute('hidden', !dot); if (!dot) return;
    $('sight-dot').setAttribute('cx', dot.x * 17); $('sight-dot').setAttribute('cy', dot.y * 17); $('sight-line').setAttribute('d', `M0 0L${dot.x * 17} ${dot.y * 17}`);
  }
  function openingShot(player = game.turn) {
    try { const shot = game.opening?.(player); return shot && ['angle', 'power', 'direction'].every(key => Number.isFinite(shot[key])) ? shot : null; } catch { return null; }
  }

  /* 3D: feedback, banana choice, computer opponent and direct aiming. */
  // A headline never breaks inside a word: it shrinks until its longest word fits.
  function fitTitle() {
    const title = $('result-title'); title.style.fontSize = ''; title.classList.remove('break'); if ($('result').hidden) return;
    let size = parseFloat(getComputedStyle(title).fontSize); while (title.scrollWidth > title.clientWidth + 1 && size > 16) title.style.fontSize = `${--size}px`;
    title.classList.toggle('break', title.scrollWidth > title.clientWidth + 1);
  }
  /* Single-player tasks and the city of the day: one human, a target that never throws back, a result with stars. */
  const missionsKey = 'gorillas-missions-v1', dailyKey = 'gorillas-daily-v1', missions = () => window.Missions3D?.list ?? [];
  function readStore(key) { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } }
  function writeStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; /* Then only this visit counts. */ } }
  const progress = () => report.cleanProgress(readStore(missionsKey), missions().map(m => m.id));
  // Today's city has its own sky and hour; the task format only adds the counting.
  function dailyMission(code = report.dailyCode()) {
    const city = new window.Gorillas3D.Game3D({ seed: code });
    return { id: 'daily', code, title: 'Stadt des Tages', goal: 'Triff mit möglichst wenigen Würfen.', hint: '', options: { seed: code }, hour: city.dayHour, weather: city.weather, limit: 99,
      check: log => { const e = log.at(-1) ?? {}; return e.own ? 'failed' : e.hit ? 'done' : 'open'; }, stars: ({ throws }) => throws <= 2 ? 3 : throws <= 4 ? 2 : 1 };
  }
  function findMission(id, saved) { return !id ? null : id === 'daily' ? dailyMission(saved.seed) : missions().find(m => m.id === id) ?? null; }
  function startMission(chosen) {
    if (!chosen || !window.Missions3D || !ensure3D()) { if (rendererError) $('missions').close(); return; }
    renderBlocked = false; mode = '3d'; applyMode(); if ($('missions').open) $('missions').close(); if ($('settings').open) $('settings').close();
    // Whoever starts with a task gets the three cards here.
    introStep = chosen.id === 'first' && !introSeen() ? 0 : null;
    startMatch({ ...game.options, aimAssist: $('setting-aim-assist').checked }, { task: chosen });
  }
  function syncMissionBar() {
    arena.parentElement.classList.toggle('on-mission', Boolean(mission)); $('mission-bar').hidden = !mission; if (!mission) return;
    const run = window.Missions3D.track(game, mission), number = missions().indexOf(mission) + 1, best = mission.id === 'daily' ? report.dailyBest(readStore(dailyKey), mission.code) : null, next = Math.min(run?.limit ?? mission.limit, (run?.throws ?? 0) + (run?.status === 'open' ? 1 : 0));
    $('mission-title').textContent = number ? `${number} · ${mission.title}` : mission.title; $('mission-goal').textContent = mission.goal;
    $('mission-count').textContent = mission.id === 'daily' ? `Wurf ${next}` : `Wurf ${next} von ${mission.limit}`; $('mission-best').textContent = mission.id === 'daily' ? best ? `Bestwert ${best}` : '' : run?.left === 1 && run.status === 'open' ? 'letzter Wurf' : run?.progress ?? '';
  }
  // Called with every update of the interface; the verdict is read once, the card waits for the cheers or a short breath.
  let missionAge = 0;
  function syncMission() {
    const run = window.Missions3D.track(game, mission); syncMissionBar();
    if (!missionEnd && run && run.status !== 'open' && !['flying', 'jumping', 'impact', 'erupting'].includes(game.phase)) {
      missionEnd = run; missionAge = 0;
      if (run.status === 'done' && mission.id === 'daily') { const record = report.dailyRecord(readStore(dailyKey), mission.code, run.throws); missionEnd.record = Boolean(record) && writeStore(dailyKey, record); }
      else if (run.status === 'done') { const saved = progress(), before = saved[mission.id] ?? 0; missionEnd.record = run.stars > before; if (missionEnd.record) writeStore(missionsKey, { ...saved, [mission.id]: run.stars }); }
      for (const id of ['angle', 'power', 'direction', 'throw']) $(id).disabled = true; for (const button of document.querySelectorAll('.step')) button.disabled = true;
    }
    if (!missionEnd || filming) { $('result').hidden = true; return; }
    showMissionCard();
  }
  /* Three stars are worth the flight to the moon that ends a match, without the review of the day. */
  function launchMission() {
    if (missionEnd.launched || missionEnd.status !== 'done' || missionEnd.stars < 3 || prefs.fast) return false;
    let ended = false; missionEnd.launched = true; clearNotes(); showBriefing(false); renderer3d?.closeReplay();
    const end = () => { if (ended) return; ended = true; filming = false; syncQuiet(); if (missionEnd) { uiDirty = true; showMissionCard(); } };
    try { filming = Boolean(renderer3d?.playFilm?.(game, { only: true, launch: 9, winner: 0, onEnd: end })); boosted = false; } catch { filming = false; }
    if (ended) filming = false; if (filming) { $('message').textContent = 'Drei Sterne! Abflug zum Bananenmond.'; tellShot(''); sound.play('finale'); }
    return filming;
  }
  function showMissionCard() {
    if (filming) return;
    const done = missionEnd.status === 'done', daily = mission.id === 'daily', ready = !['celebrating'].includes(game.phase) && missionAge > (done ? .3 : 1.1), opening = ready && $('result').hidden;
    $('result').hidden = !ready; if (!ready) return; if (opening && launchMission()) { $('result').hidden = true; return; } clearNotes();
    const next = missions()[missions().indexOf(mission) + 1], best = daily ? report.dailyBest(readStore(dailyKey), mission.code) : null;
    $('result-card').classList.toggle('tie', !done); $('result-eyebrow').textContent = daily ? `Stadt des Tages · ${mission.code}` : `Auftrag ${missions().indexOf(mission) + 1} · ${mission.title}`;
    $('result-title').textContent = done ? 'Geschafft!' : 'Nicht geschafft'; $('result-stars').hidden = !done; $('result-stars').textContent = done ? report.starText(missionEnd.stars) : ''; $('result-stars').setAttribute('aria-label', `${missionEnd.stars} von 3 Sternen`);
    $('result-description').textContent = done ? `${report.throwCount(missionEnd.throws)}.${daily ? mission.code !== report.dailyCode() ? ' Heute wartet schon eine neue Stadt.' : missionEnd.record ? ' Neuer Bestwert für heute!' : !best ? '' : ` Bestwert heute: ${best}.` : missionEnd.record && missionEnd.stars === 3 ? ' Besser geht es nicht.' : missionEnd.stars < 3 ? ' Mit weniger Würfen gibt es mehr Sterne.' : ''}` : `${missionEnd.text}${mission.hint ? ` Tipp: ${mission.hint}` : ''}`;
    $('match-stats').hidden = $('result-awards').hidden = $('result-stock').hidden = true; $('message').textContent = done ? 'Geschafft!' : missionEnd.text;
    $('continue').textContent = done && next && !daily ? 'Nächster Auftrag →' : done && !daily ? 'Alle Aufträge' : 'Nochmal'; $('result-again').hidden = !(done && !daily); $('result-list').hidden = false;
    if (opening) { fitTitle(); if (!menuOpen()) $('continue').focus({ preventScroll: true }); if (!done) sound.play('miss'); }
  }
  function updateMission(dt) { if (missionEnd && (missionAge += dt) && $('result').hidden) showMissionCard(); }
  function nextMission() {
    const done = missionEnd?.status === 'done', next = missions()[missions().indexOf(mission) + 1];
    if (done && mission.id !== 'daily') { if (next) startMission(next); else openMissions(); } else startMission(mission);
  }
  $('result-again').addEventListener('click', () => { sound.stop(); startMission(mission); });
  $('result-list').addEventListener('click', () => { sound.stop(); openMissions(); });
  function syncSolo() {
    const best = report.dailyBest(readStore(dailyKey), report.dailyCode()), list = missions(); $('solo').hidden = !list.length;
    $('missions-state').textContent = report.progressText(progress(), list.length); $('daily-state').textContent = best ? `Bestwert: ${report.throwCount(best)}` : 'Heute für alle gleich';
  }
  function openMissions() {
    const saved = progress(), first = missions().find(m => !saved[m.id]);
    $('missions-progress').textContent = report.progressText(saved, missions().length);
    const chapters = { 0: 'Lehrzeit in Bananapolis', 12: 'Rund um die Welt' };
    $('missions-list').replaceChildren(...missions().flatMap((m, index) => {
      const title = chapters[index] && document.createElement('li'); if (title) { title.className = 'chapter'; title.textContent = chapters[index]; }
      const item = document.createElement('li'), card = document.createElement('button'), part = (tag, text) => { const node = document.createElement(tag); node.textContent = text; card.append(node); return node; };
      card.type = 'button'; card.dataset.mission = m.id; card.classList.toggle('done', Boolean(saved[m.id])); card.classList.toggle('next', m === first);
      part('i', index + 1); part('b', m.title); part('span', m.goal); part('small', `${report.starText(saved[m.id] ?? 0)} · ${report.throwCount(m.limit)}`).setAttribute('aria-label', `${saved[m.id] ?? 0} von 3 Sternen, ${report.throwCount(m.limit)}`);
      item.append(card); return title ? [title, item] : item;
    }));
    $('missions-home').hidden = $('settings').open; if (!$('missions').open) $('missions').showModal(); const start = $('missions-list').querySelector('.next') ?? $('missions-list').querySelector('button'); start?.focus({ preventScroll: true }); start?.scrollIntoView({ block: 'nearest' });
  }
  /* A duel by link. Nothing is sent from here: the player copies an address, and the match is in it. */
  const seatsKey = 'gorillas-duels-v1', duelKey = options => `${options.seed ?? ''}|${options.names.join('|')}`;
  function rememberSeat(match, me) { const seats = readStore(seatsKey), key = duelKey({ seed: match.seed, names: match.options.names }); delete seats[key]; writeStore(seatsKey, Object.fromEntries([...Object.entries(seats), [key, me]].slice(-20))); }
  function duelLink() { let data = null; try { data = window.Gorillas3D.Game3D.pack?.(game) ?? null; } catch { /* Old saves know no list of moves. */ } if (!data) return null; const url = report.duelUrl(location.href, data); return report.readDuel(url) === data ? url : null; } // Never one that the other side would refuse.
  let offered = null;
  function openDuel(text = null) {
    offered = null; const data = text === null ? null : report.readDuel(text); let opened = null;
    if (data) try { opened = window.Gorillas3D.Game3D.open?.(data) ?? null; } catch { opened = null; }
    if (opened && !report.fairDuel(opened.options)) opened = null;
    $('duel-new').hidden = Boolean(opened); $('duel-invite').hidden = !opened; $('duel-error').hidden = text === null || Boolean(opened);
    $('duel-error').textContent = 'Dieser Link lässt sich nicht öffnen. Er ist unvollständig oder stammt aus einer anderen Version.';
    if (opened) {
      const match = opened.game, names = match.options.names = ['Spieler 1', 'Spieler 2'].map((fallback, i) => report.cleanName(opened.options.names[i], fallback)); opened.options.names = names;
      const me = match.phase === 'aiming' ? match.turn : match.winner === null ? 0 : 1 - match.winner, known = readStore(seatsKey)[duelKey({ seed: match.seed, names })];
      offered = { ...opened, me }; $('duel-title').textContent = `${names[1 - me]} hat dir einen Zug geschickt`;
      $('duel-state').textContent = `Runde ${match.round} · Stand ${match.scores[0]} : ${match.scores[1]} · Du bist ${names[me]}.`; $('duel-own').hidden = known === undefined || known === me; $('duel-own').textContent = `Das ist dein eigener Link. Schick ihn an ${names[me]}, statt ihn selbst zu öffnen.`;
    }
    if (!$('duel').open) $('duel').showModal(); $(opened ? 'duel-watch' : 'duel-start').focus({ preventScroll: true });
  }
  function enterDuel() { if (!ensure3D()) return false; renderBlocked = false; mode = '3d'; applyMode(); introStep = null; for (const id of ['duel', 'settings']) if ($(id).open) $(id).close(); return true; }
  function createDuel() {
    if (!enterDuel()) return;
    startMatch({ ...game.options, names: [report.cleanName($('duel-name').value, 'Spieler 1'), report.cleanName($('duel-foe').value, 'Spieler 2')], target: Number($('duel-target').value) || 2, gravity: 9.8, cpu: null, aimAssist: $('setting-aim-assist').checked }, { duel: { me: 0 } });
    link.me = game.turn; rememberSeat(game, link.me); uiDirty = true;
  }
  // The answer starts with the last throw as it happened, then the controls open.
  function watchDuel() {
    if (!offered || !enterDuel()) return;
    const { moves, options, me } = offered, last = moves.findLastIndex(move => move.k === 'throw' || move.k === 'jump'); let before = null;
    // The awards and near misses of the throws before it are told again as well.
    const own = { game, stats, firstBlow }; let told = null; stats = report.emptyStats(); firstBlow = null;
    try {
      if (last >= 0) before = window.Gorillas3D.Game3D.replay(options, moves.slice(0, last), (past, move) => { game = past; if (move.k === 'throw') recordThrow(); else if (move.k === 'next') firstBlow = null; });
      if (before) told = { stats, firstBlow };
    } catch { before = null; } finally { ({ game, stats, firstBlow } = own); }
    const ready = before ?? offered.game, seat = { me, watching: before ? { move: moves[last], rest: moves.slice(last + 1), age: 0 } : null }, aid = $('setting-aim-assist').checked;
    ready.options.names = options.names; ready.options.aimAssist = aid; offered = null; startMatch(ready.options, { ready, duel: seat }); if (told) { ({ stats, firstBlow } = told); saveSession(); } rememberSeat(game, me);
    if (!link.watching) openHomes();
  }
  function updateLink(dt) {
    if (!link) return; const watched = link.watching;
    if (watched) {
      // A breath to look around, then the throw, then whatever the friend did after it.
      if (watched.move) { if ((watched.age += dt) > .7 && !renderer3d?.camera?.transition) { const { move } = watched; watched.move = null; if (!game.play(move)) watched.rest = []; else sound.play('throw', 0, soundAt(game.shot)); uiDirty = true; } return; }
      if (['flying', 'jumping', 'impact', 'erupting', 'celebrating'].includes(game.phase)) return;
      for (const move of watched.rest) if (!game.play(move)) break;
      link.watching = null; skipEvents(); uiDirty = true; drawnTerrain = -1; if (game.phase === 'aiming') openHomes(); saveSession(); return;
    }
    const waiting = !dawning && !jumpChoice && report.duelActor(game, link.me) === 1 - link.me && (game.phase === 'aiming' || game.phase === 'roundOver' && Boolean(link.carded));
    if (waiting === !$('handoff').hidden) return;
    if (game.phase === 'aiming') link.carded = false;
    $('handoff').hidden = !waiting; $('shot-form').hidden = waiting || Boolean(jumpChoice); arena.parentElement.classList.toggle('handing', waiting);
    if (waiting) { $('handoff-title').textContent = `Zug an ${game.options.names[1 - link.me]} schicken`; $('handoff-state').textContent = 'Den Link über einen Messenger verschicken. Die Antwort kommt als Link zurück.'; $('handoff-link').hidden = true; $('handoff-share').hidden = typeof navigator.share !== 'function'; $('handoff-copy').textContent = 'Link kopieren'; saveSession(); }
  }
  async function sendDuel(button, share = false) {
    const address = duelLink(); if (!address) { $('handoff-state').textContent = 'Dieser Spielstand lässt sich nicht als Link verschicken.'; return; }
    if (share) { try { await navigator.share({ title: 'Gorillas-Duell', text: `${game.options.names[link.me]} hat geworfen. Du bist dran!`, url: address }); } catch { /* Closed without sharing. */ } return; }
    try { await navigator.clipboard.writeText(address); const before = button.textContent; button.textContent = 'Link kopiert ✓'; setTimeout(() => { button.textContent = before; }, 2500); }
    catch { const field = $(button.id === 'finale-link' ? 'finale-address' : 'handoff-link'); field.hidden = false; field.value = address; field.focus(); field.select(); }
  }
  $('handoff-copy').addEventListener('click', event => sendDuel(event.currentTarget)); $('handoff-share').addEventListener('click', event => sendDuel(event.currentTarget, true));
  $('handoff-paste').addEventListener('click', () => openDuel()); $('duel-open').addEventListener('click', () => { $('duel-name').value ||= game.options.names[0]; openDuel(); });
  $('duel-close').addEventListener('click', () => $('duel').close()); $('duel').addEventListener('close', () => { offered = null; if (!started && !$('settings').open) $('settings').showModal(); });
  $('duel-start').addEventListener('click', createDuel); $('duel-watch').addEventListener('click', watchDuel);
  $('duel-paste').addEventListener('input', () => { if (report.readDuel($('duel-paste').value)) { const text = $('duel-paste').value; $('duel-paste').value = ''; openDuel(text); } });
  $('duel-paste').addEventListener('change', () => { if ($('duel-paste').value.trim()) openDuel($('duel-paste').value); });
  function readAddress() {
    if (/^#3d(-ende|-fehler)?$/.test(location.hash)) { const place = location.hash; try { history.replaceState(null, '', location.pathname + location.search); } catch { /* Local files may refuse. */ } welcomeBack(place); return; }
    if (!location.hash.startsWith('#duell=')) return; const text = location.hash;
    // The address is cleared at once: a reload continues the match instead of starting the answer again.
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* Local files may refuse. */ }
    openDuel(text);
  }
  window.addEventListener('hashchange', readAddress);
  $('missions-open').addEventListener('click', openMissions); $('missions-close').addEventListener('click', () => $('missions').close());
  $('missions').addEventListener('close', () => { if (!started && !$('settings').open) $('settings').showModal(); syncSolo(); });
  $('missions-list').addEventListener('click', event => { const card = event.target.closest('[data-mission]'); if (card) startMission(findMission(card.dataset.mission)); });
  $('daily-start').addEventListener('click', () => startMission(dailyMission()));
  function finisher() {
    const known = game.finisher ?? {}, thrower = 1 - game.turn, [a, b] = game.gorillas;
    return { reason: known.reason ?? game.winReason ?? 'hit', kind: known.kind, type: known.type ?? game.history?.[thrower]?.type ?? 'normal', distance: Number.isFinite(known.distance) ? known.distance : Math.hypot(a.x - b.x, a.z - b.z) };
  }
  function badge(text, player, title, explained = false) {
    const item = document.createElement('li'); item.className = player ? 'badge badge-two' : 'badge'; item.title = title;
    const name = document.createElement('b'); name.textContent = `★ ${text}`; item.append(name);
    if (explained) { const why = document.createElement('small'); why.textContent = title; item.append(why); }
    return item;
  }
  function flightText() {
    if (game.phase === 'flying') return game.shot?.charged ? 'Sonnenladung! Diese Banane reißt einen größeren Krater.' : { heavy: 'Schwere Banane unterwegs …', split: 'Splitbanane unterwegs …', bouncer: 'Flummibanane unterwegs …' }[game.shot?.type] || 'Banane unterwegs …';
    if (game.phase === 'jumping') return `${game.options.names[game.turn]} springt aufs Nachbardach …`;
    if (game.phase === 'erupting') return 'Der Vulkan antwortet …';
    if (game.draw) return 'Auch getroffen! Unentschieden.';
    if (game.winner !== null) return `Treffer! ${game.scored === 2 ? 'Das gibt zwei Punkte.' : 'Das gibt einen Punkt.'}`;
    if (game.impact?.type === 'gorilla') return 'Volltreffer!';
    const falling = report.sinceThrow(game.events).filter(e => e.type === 'topple' && e.big !== false).map(e => e.topple);
    if (game.topples?.some(t => !t.landed && falling.includes(t.id))) return 'Der Turm kippt …';
    if (game.decided) return 'Das hat gesessen!';
    const entry = throwOf(game.turn);
    // The distance has its own place, so it is not repeated here.
    return report.impactText({ ...entry, impact: game.impact ?? entry?.impact }) || 'Einschlag!';
  }
  // The last throw of a player; hitting the own canopy is told apart from hitting the own house.
  function throwOf(player) {
    const entry = game.history?.[player]; if (entry?.obstacle?.kind !== 'own') return entry;
    if (entry.portal) return entry;
    const portal = game.buildings[entry.obstacle.building]?.portal;
    return { ...entry, portal: Boolean(portal) && entry.impact?.y > portal.y + 4 };
  }
  function windAhead() {
    const next = game.nextWind, x = next?.wind ?? next?.x, z = next?.windZ ?? next?.z;
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  // A frame around the chosen field helps those who walk through the page with the keyboard; a finger or mouse knows where it is.
  document.documentElement.dataset.input = 'pointer';
  document.addEventListener('pointerdown', () => { document.documentElement.dataset.input = 'pointer'; }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Tab') document.documentElement.dataset.input = 'keys'; }, true);
  // The wind advice before the first throw belongs to the chosen angle.
  $('angle').addEventListener('change', () => { if (mode === '3d' && started && game.phase === 'aiming' && !jumpChoice && !isCpuTurn() && !throwOf(game.turn)) { describeTurn(); fitCopy(); } });
  /* Two short lines. With an own throw to go by: what it missed and how to correct it. Before the first throw: the task
     and the distance. What the opponent did is news for the field, not for the controls. */
  function describeTurn() {
    const me = seat(), foe = 1 - me, own = throwOf(me), names = game.options.names, cpu = isCpu(me), preview = me !== game.turn;
    const opponent = game.gorillas[foe], self = game.gorillas[me], distance = Math.hypot(opponent.x - self.x, opponent.z - self.z);
    if (preview) $('turn-label').textContent = `${names[me].toLocaleUpperCase('de-DE')} IST GLEICH DRAN`;
    // After a jump the remembered values are void for both sides; who jumped decides the wording.
    const moved = own?.stale && jumperOf() === foe, landed = own?.stale && !moved, say = (first, second, entry = null) => { $('message').textContent = first; showSight(entry); tellShot(second); };
    if (dawning) return game.homeChooser === null || game.homeChooser === undefined ? say('Neue Stadt, neues Licht.', '') : say('Dieselbe Stadt, ein paar Stunden später.', 'Danach wählt jeder sein Dach.');
    if (jumpChoice?.home !== undefined) return say(`${names[jumpChoice.home]}, wähle dein Dach.`, 'Alle Schäden bleiben: Alte Krater sind deine Deckung oder deine Schneise.');
    if (jumpChoice) return say('Wohin springen?', 'Kostet den Wurf. Dafür muss der Gegner neu zielen.');
    if (cpu) {
      const mine = throwOf(foe); if (duel()) return say('Stechen: Näher dran gewinnt.', report.shootoutText(duel(), names) || `Der Wind hat gedreht. ${names[me]} rechnet neu …`, mine); if (game.lastChance) return say(`Treffer! ${names[me]} hat noch eine letzte Banane …`, '');
      return say(mine && !mine.stale && game.jumped !== foe ? `Dein Wurf: ${report.shortMiss(mine)}.` : `${names[me]} rechnet …`, mine ? `${names[me]} rechnet …` : 'Gleich bist du wieder dran.', mine);
    }
    if (game.lastChance) return say(game.options.cpu ? 'Getroffen! Du hast noch einen Wurf.' : `${names[me]}, du hast noch einen Wurf.`, String(game.lastChance.note || 'Triffst du auch, zählt die Runde nicht.'));
    if (duel()) {
      const rival = duel().throws.at(-1), tip = own && !own.stale && advises(me) ? correctionHint(own, distance) : '';
      return say(duel().throws.length % 2 && rival ? `${names[foe]}: ${report.shootoutThrow(rival)}. ${rival.hit ? 'Du musst treffen!' : 'Komm näher heran!'}` : 'Stechen: Näher dran gewinnt.', own?.impact?.type === 'gorilla' || !tip ? 'Der Wind hat gedreht: Der letzte Wurf trifft nicht mehr. Ziel neu, jeder hat einen Wurf.' : `Neuer Wind. ${tip}`, own);
    }
    const info = bananaType !== 'normal' && !preview ? report.BANANA_INFO[bananaType] : '';
    if (moved) return say(`${names[foe]} steht jetzt woanders: ${Math.round(distance)} m.`, info || 'Neu anpeilen, alte Werte passen nicht mehr.');
    if (landed) return say(`Neues Dach: Ziel in ${Math.round(distance)} m.`, info || 'Neu anpeilen, alte Werte passen nicht mehr.');
    if (own) {
      // While the smoke clears the wind of the coming turn is not known yet.
      const tip = preview ? '' : advises(me) ? correctionHint(own, distance) : windShiftHint() || correctionHint(own, distance, true);
      // A banana just picked explains itself first; the advice for it follows.
      return say(`${report.capital(report.shortMiss(own))}.`, infoAge < 4 && info || tip || info, own);
    }
    if (mission && missionEnd) return say(missionEnd.text, '');
    // Two short lines: the name tag tells the distance, the "?" explains the rest.
    const wind = preview ? '' : report.windAdvice(typicalDrift(), distance, advises(me)), what = task(me), hint = mission?.hint;
    const crack = !preview && !info && !hint && crackedNear(me);
    say(hint || (what ? report.shortTask(what, phone.matches) : 'Werte einstellen oder den Gorilla ziehen.'), info || crack && 'Rissige Häuser kippen leicht, auch auf Gorillas.' || wind || (preview || hint?.length > 40 ? '' : '0° zeigt genau zum Gegner.'));
  }
  // Said once per browser, with or without the aiming aid: the turn in which it is shown uses it up.
  const crackKey = 'gorillas-crack-v1'; let crackTurn = null;
  function crackedNear(player) {
    if (!countWeak()) return false; const turn = `${game.seed}/${game.round}/${player}`; if (crackTurn !== null) return crackTurn === turn;
    if (readStore(crackKey).seen) return false; crackTurn = turn; writeStore(crackKey, { seen: true }); return true;
  }
  // The wind's sideways push on an ordinary throw that would reach the target.
  function typicalDrift() {
    if (typeof game.windDrift !== 'function') return NaN;
    const angle = +$('angle').value || 45; // Steep throws stay in the wind far longer than flat ones.
    try { return game.windDrift(game.turn, angle, game.solve?.(game.turn, angle)?.power ?? (+$('power').value || 65), bananaType)?.across ?? NaN; } catch { return NaN; }
  }
  // The small line next to the controls. A cracked house in the line of fire takes it over while somebody aims at it.
  let shotLine = '', fallLine = '', fallKey = '', fallAge = 0;
  function tellShot(text) { shotLine = text; showLines(); }
  // With the last banana the second line holds the rule for it, so the warning takes the first.
  function showLines() {
    const ruled = Boolean(game.lastChance) && Boolean(shotLine), warned = ruled ? 'message' : 'last-shot'; $('last-shot').textContent = !ruled && fallLine || shotLine;
    if (ruled && fallLine) $('message').textContent = fallLine;
    for (const id of ['message', 'last-shot']) $(id).classList.toggle('warn', Boolean(fallLine) && id === warned);
  }
  function setFall(forecast) {
    renderer3d?.setFallHint?.(forecast); // A mere possibility does not hide the report on the own last throw.
    const line = !(forecast?.falls !== false && forecast?.dangerTo?.length) && throwOf(game.turn) ? '' : report.fallText(forecast, game.turn, game.options.names);
    if (line === fallLine) return;
    fallLine = line; if (game.lastChance && !line && game.phase === 'aiming') describeTurn(); else showLines(); fitCopy();
  }
  // At most five forecasts a second, and only when the aim or the city has changed.
  function updateFallHint(dt) {
    if (typeof game.fallForecast !== 'function') return;
    if (!game.options.aimAssist || !canAim()) { if (fallKey) { fallKey = ''; setFall(null); } return; }
    if ((fallAge += dt) < .2) return;
    const [angle, direction, power] = FIELDS.map(id => $(id).valueAsNumber), key = [angle, direction, power, bananaType, game.turn, game.round, game.revision].join('|');
    if (key === fallKey) return;
    fallKey = key; fallAge = 0; let forecast = null;
    if ([angle, direction, power].every(Number.isFinite)) try { forecast = game.fallForecast(game.turn, angle, power, direction, bananaType) ?? null; } catch { /* Then without a hint. */ }
    setFall(forecast);
  }
  function jumperOf() { return game.events?.findLast(e => e.type === 'jump')?.player ?? 1 - game.turn; }
  /* Beginners get advice in their first two rounds, whatever the setting. Tasks without help stay without help. */
  const roundsKey = 'gorillas-rounds-v1'; let novice = null, infoAge = Infinity;
  function advises(player = game.turn) {
    if (game.options.aimAssist) return !isCpu(player); if (mission?.unaided) return false;
    if (novice?.game !== game || novice.round !== game.round) { const played = readStore(roundsKey); novice = { game, round: game.round, on: !(played.count >= 2) }; }
    return novice.on && !isCpu(player);
  }
  function countRound() { const played = readStore(roundsKey), count = Number.isInteger(played.count) ? played.count : 0; if (count < 2) writeStore(roundsKey, { count: count + 1 }); }
  // Sudden death, where the engine knows it.
  const duels = () => 'shootout' in game, duel = () => game.shootout && Array.isArray(game.shootout.throws) ? game.shootout : null;
  function correctionHint(entry, distance, plain = false) {
    let estimate = null; try { estimate = game.correction?.(game.turn, bananaType) ?? null; } catch { /* The measured miss still helps. */ }
    // Does the obstacle still stand? The same throw through the present city knows.
    let id = entry.obstacle?.building ?? entry.impact?.building, cleared = false;
    if (report.hindered(entry) && !entry.stale && typeof game.simulate === 'function') try {
      const way = report.wayAhead(game, game.turn, entry, bananaType, estimate); cleared = way.free; id = way.building ?? id;
    } catch { /* Then the old obstacle has to do. */ }
    const house = game.buildings[id] ?? houseAt(entry.impact), foe = game.gorillas[1 - game.turn];
    return report.correctionText(entry, distance, { estimate: plain ? null : estimate, cleared, plain, banana: bananaType, scenario: game.scenario?.[game.turn]?.id, strength: house?.strength, overhead: Boolean(house?.portal) && entry.impact.y > (entry.obstacle?.kind === 'own' ? house.portal.y : foe.y) + 4 });
  }
  function windShiftHint() {
    try { const then = game.history[game.turn]?.wind; return report.shiftText(game.windShift?.(game.turn, bananaType), then?.x === game.wind && then?.z === game.windZ); } catch { return ''; }
  }
  // Share of the high wind in the throw now set; reckoned anew only when something about it changes.
  let highKey = '', highLabel = '';
  function highWind() {
    const angle = $('angle').valueAsNumber, power = $('power').valueAsNumber, up = game.phase === 'aiming' && canAim() ? game.aloft : null, key = up && [angle, power, up.x, up.z, game.turn, game.round, bananaType, game.gorillas[game.turn].x].join('|') || '';
    if (key === highKey) return highLabel; highKey = key; highLabel = '';
    if (key && Number.isFinite(angle) && Number.isFinite(power) && game.reachesAloft(game.turn, angle, power, bananaType)) { const [all, low] = [true, false].map(high => game.windDrift(game.turn, angle, power, bananaType, high)); highLabel = report.highText({ along: all.along - low.along, across: all.across - low.across }); }
    return highLabel;
  }
  /* "1 ≈ 14 m" next to the strength: what one step means near the target at the present angle. Two solutions in free
     flight, 40 m apart, tell the slope without telling the answer. */
  let scaleKey = '', scaleAge = 0;
  function updateScale(dt) {
    if ((scaleAge += dt) < .2) return;
    const angle = $('angle').valueAsNumber, own = game.gorillas[game.turn], key = [angle, game.turn, game.round, own.x, own.y, own.z, game.wind, game.windZ, bananaType, canAim(), prefs.fine].join('|');
    if (key === scaleKey) return;
    scaleKey = key; scaleAge = 0; let step = NaN;
    if (canAim() && Number.isFinite(angle)) try {
      const [near, far] = [-20, 20].map(along => game.solve(game.turn, angle, { along, type: bananaType })); step = 40 / (far.power - near.power);
    } catch { /* No such throw reaches the target: then no scale. */ }
    $('power-scale').textContent = step > 0 && step < 200 ? prefs.fine ? `½ ≈ ${Math.max(1, Math.round(step / 2))} m` : `1 ≈ ${Math.round(step)} m` : '';
  }
  function houseAt(point) {
    return point && game.buildings.find(b => point.x > b.x - 2 && point.x < b.x + b.width + 2 && point.z > b.z - 2 && point.z < b.z + b.depth + 2);
  }
  // The copy keeps its height; unusually long lines shrink instead of being cut off.
  function fitCopy() {
    const copy = document.querySelector('.turn-copy'); copy.classList.remove('dense', 'denser');
    for (const size of ['dense', 'denser']) if (copy.scrollHeight > copy.clientHeight + 1) copy.classList.add(size);
  }
  window.addEventListener('resize', () => { if (mode === '3d') { fitCopy(); fitTitle(); notePlace = null; } });
  // On a phone the "?" moves from the field to the copy it explains.
  function placeHelp() { const chip = $('district-label'), home = phone.matches ? deck : document.querySelector('.place-card'); if (chip.parentElement !== home) home.append(chip); chip.classList.toggle('in-deck', phone.matches); const fine = $('fine-toggle'), row = phone.matches ? deck : document.querySelector('#direction-field>span'); if (fine.parentElement !== row) row.append(fine); fine.classList.toggle('in-deck', phone.matches); }
  phone.addEventListener('change', () => { placeHelp(); if (mode === '3d') { showBriefing(false); foldView(); syncReplay(); } });
  for (const width of [narrow, tiny]) width.addEventListener('change', () => { if (mode !== '3d') return; if (game.phase !== 'aiming') uiDirty = true; else { describeTurn(); showBriefing(false); fitCopy(); } });

  /* Round briefing: rule of the district and the task on the line of fire. Waits behind the "?"; the turn text names the task. */
  function task(player = game.options.cpu ? 0 : seat()) { return game.scenario?.[player] ?? null; }
  function syncBriefing() {
    const rule = game.district?.rule, own = task(), line = (id, item, text) => {
      $(id).hidden = !item; if (!item) return;
      const name = document.createElement('b'); name.textContent = `${item.name}:`; $(id).replaceChildren(name, ` ${text}`);
    };
    // A phone shows only the number of the wind above the field; its direction in words stands here.
    const windy = phone.matches && game.gorillas; $('brief-wind').hidden = !windy; if (windy) $('brief-wind').textContent = `${game.district?.name || report.DISTRICTS[game.district?.id] || 'Stadt'} · Wind ${$('wind-detail').textContent}${$('wind-then').hidden ? '' : `, ${$('wind-then').textContent}`}`;
    line('brief-task', own, own?.hint); line('brief-rule', rule, rule?.text);
    const weather = game.weatherRule, tip = report.tipText(own?.tip); $('brief-weather').textContent = weather || ''; $('brief-weather').hidden = !weather; $('brief-tip').textContent = tip; $('brief-tip').hidden = !tip;
    $('brief-stock').hidden = Boolean(mission); const boxes = report.crateText(game.props); $('brief-crates').hidden = !boxes; if (boxes) line('brief-crates', { name: 'Kisten' }, boxes);
    $('brief-duel').hidden = Boolean(mission) || !duels(); $('brief-aloft').hidden = Boolean(mission) || !game.aloft; const lofty = game.aloft?.from; if (game.aloft) $('brief-aloft').lastChild.textContent = lofty ? ` Schon über ${lofty} m weht ein zweiter Wind, der nach jedem Wurf dreht. Unter etwa 45° bleibt es ruhig.` : ' Über 380 m weht ein zweiter Wind, der nach jedem Wurf dreht. Steile Würfe steigen hinein, unter etwa 60° bleibt es ruhig.';
    $('brief-code').hidden = !game.seed; if (!$('brief-code').dataset.copied) $('brief-code').textContent = `Stadt-Code ${game.seed}`;
  }
  function showBriefing(open) {
    briefAge = open ? 0 : Infinity;
    syncBriefing(); $('round-brief').hidden = !open; $('district-label').setAttribute('aria-expanded', String(open));
    if (open) { sheetBriefing(narrow.matches || phone.matches); placeBriefing(); }
  }
  // Where the city is too small the hint lies over the number fields instead; the throw button stays free.
  function sheetBriefing(on) {
    const brief = $('round-brief'), home = on ? deck : arena; brief.classList.toggle('sheet', on); brief.style.cssText = '';
    if (on && !$('shot-form').hidden) { const floor = deck.getBoundingClientRect(), key = $('throw').getBoundingClientRect(), free = floor.bottom - key.top; if (key.height && free > 0 && key.top - floor.top > 90) brief.style.bottom = `${Math.ceil(free + 4)}px`; }
    if (brief.parentElement !== home) home.append(brief);
  }
  // The open hint looks for a place where it covers neither an ape nor a panel, and moves when the camera brings one there.
  function placeBriefing() {
    const brief = $('round-brief'); if (brief.classList.contains('sheet')) return;
    const { host, taken } = takenPlaces(brief), field = { width: host.width, height: host.height }, card = $('wind-3d').getBoundingClientRect(); let best = null;
    const home = width => ({ x: 12 + width / 2, y: card.bottom - host.top + 40 });
    for (const limit of [310, 420, 560, 220]) {
      brief.style.maxWidth = `${Math.min(limit, field.width - 16)}px`; const box = brief.getBoundingClientRect(), place = report.placeNote(box, field, taken, home(box.width));
      if (!best || place.covered < best.covered - 1) best = { ...place, limit, width: box.width, height: box.height }; if (place.covered < 1) break;
    }
    const box = [best.x, best.y, best.x + best.width, best.y + best.height]; if (taken.some(other => other[4] > 1 && report.overlapArea(box, other) > 0)) { sheetBriefing(true); return; }
    brief.style.maxWidth = `${Math.min(best.limit, field.width - 16)}px`; brief.style.left = `${best.x}px`; brief.style.top = `${best.y}px`;
  }
  function updateBriefing(dt) {
    if (briefAge === Infinity) return;
    // Never a briefing and a message at once.
    if (game.phase !== 'aiming' || notesVisible()) { showBriefing(false); return; }
    if ((briefAge += dt) > .25) { briefAge = 0; placeBriefing(); }
  }
  $('district-label').addEventListener('click', event => { event.preventDefault(); const open = $('round-brief').hidden; if (open) clearNotes(); showBriefing(open); });
  $('round-brief').addEventListener('click', event => { if (!event.target.closest('button')) showBriefing(false); });
  $('brief-code').addEventListener('click', async () => {
    const button = $('brief-code');
    try { await navigator.clipboard.writeText(game.seed); } catch { return; }
    button.dataset.copied = '1'; button.textContent = 'Code kopiert';
    setTimeout(() => { delete button.dataset.copied; syncBriefing(); }, 1500);
  });

  /* The flying school: one card says what this is about, then every step is done with the real controls and ticks itself
     off. The third throw is the player's own business. */
  const LANDING = 4, INTRO = [
    null,
    ['Stell den Winkel ein.', 'angle', () => 'Er bestimmt die Höhe. 45° fliegt am weitesten, steiler kommt über Häuser.'],
    ['Stell die Stärke ein.', 'power', () => 'Mehr Stärke fliegt weiter. Wie weit es ist, steht am Gegner.'],
    ['Jetzt wirf!', 'throw', () => { const [me, foe] = [game.gorillas[seat()], game.gorillas[1 - seat()]]; return report.windAdvice(typicalDrift(), Math.hypot(foe.x - me.x, foe.z - me.z), true) || 'Richtung 0° zeigt schon auf den Gegner.'; }],
    ['Lies den Abstand und korrigiere.', 'fields', () => { const own = throwOf(seat()); return own && !own.stale && own.impact ? `${report.capital(report.shortMiss(own))}: ändere nur einen Wert und wirf noch einmal.` : 'Ändere nur einen Wert und wirf noch einmal.'; }]
  ];
  const deck = document.querySelector('.control-deck');
  function syncIntro() {
    const mine = introStep !== null && mode === '3d' && started && game.phase === 'aiming' && !isCpuTurn() && !dawning && !jumpChoice && !menuOpen(), visible = mine && introStep > 0 && (introStep < LANDING || pupil === game.turn);
    if (introStep !== null && game.winner !== null && introStep === LANDING) return endIntro();
    const greeting = mine && introStep === 0, opened = greeting && $('coach').hidden; $('coach').hidden = !greeting; arena.classList.toggle('coaching', greeting);
    if (opened) { $('coach-foe').textContent = game.options.names[1 - game.turn]; $('coach-start').focus({ preventScroll: true }); }
    $('intro').hidden = !visible; deck.classList.toggle('introducing', visible);
    $('shot-form').dataset.point = visible ? INTRO[introStep][1] : '';
    if (!visible) return;
    const [title, , tell] = INTRO[introStep], text = tell();
    if ($('intro-title').textContent !== title) $('intro-title').textContent = title; if ($('intro-text').textContent !== text) $('intro-text').textContent = text;
    $('intro-step').textContent = `${introStep}/${INTRO.length - 1}`; $('intro-next').hidden = introStep >= 3;
  }
  // Whoever sets a value has done the step; the card moves on as soon as the hand rests.
  let learning = 0, pupil = 0;
  function learn(id) {
    if (introStep === null || INTRO[introStep]?.[1] !== id || introStep >= 3) return; const step = introStep;
    clearTimeout(learning); learning = setTimeout(() => { if (introStep === step) { introStep++; sound.play('select'); syncIntro(); } }, 900);
  }
  function endIntro() {
    clearTimeout(learning); introStep = null; syncIntro();
    try { localStorage.setItem(introKey, '1'); } catch { /* Then it is offered again next time. */ }
  }
  $('intro-next').addEventListener('click', () => { if (introStep === null) return; clearTimeout(learning); if (introStep < 3) introStep++; syncIntro(); });
  $('coach-start').addEventListener('click', () => { if (introStep === 0) introStep = 1; syncIntro(); $('angle').focus({ preventScroll: true }); });
  $('coach-skip').addEventListener('click', () => { endIntro(); $('throw').focus({ preventScroll: true }); });
  $('intro-skip').addEventListener('click', endIntro);

  /* Jumping: once per round, instead of a throw, onto a neighbouring roof. */
  // The search for roofs is only repeated when somebody has thrown or jumped.
  let roofsKey = '', roofs = false;
  function hasRoofs() {
    const key = [game.seed, game.round, game.turn, game.turns, game.jumps, game.gorillas.map(g => [g.x, g.y, g.z])].join();
    if (key !== roofsKey) { roofsKey = key; roofs = game.jumpTargets(game.turn).length > 0; }
    return roofs;
  }
  function canJump() { return mode === '3d' && !dawning && !(link && (link.watching || game.turn !== link.me)) && !missionEnd && started && game.phase === 'aiming' && !isCpuTurn() && !game.lastChance && !duel() && !menuOpen() && typeof game.jumpTargets === 'function' && game.jumps?.[game.turn] > 0; }
  function openJump() {
    if (jumpChoice?.home !== undefined) return; if (jumpChoice) { closeJump(); return; }
    if (!canJump()) return;
    const from = game.gorillas[game.turn], foe = game.gorillas[1 - game.turn], targets = report.orderJumps(game.jumpTargets(game.turn) || [], from, foe);
    if (!targets.length) { tellShot('Kein tragfähiges Dach in Reichweite. Wirf lieber.'); fitCopy(); return; }
    if (introStep !== null) endIntro();
    // Start with a sound roof close to straight ahead; ◀ ▶ then walk through the rest.
    const start = targets.findIndex(t => !(game.buildings[t.building]?.strength < .6));
    jumpChoice = { targets, index: Math.max(0, start) };
    renderer3d?.closeReplay(); clearNotes(); showBriefing(false); sound.play('select');
    // The bar keeps the height of the throwing controls, so the city does not resize.
    $('jump-bar').style.minHeight = `${$('shot-form').offsetHeight}px`; $('shot-form').hidden = true; $('jump-bar').hidden = false;
    describeTurn(); selectJump(0); fitCopy(); $('jump-go').focus({ preventScroll: true });
  }
  function selectJump(step) {
    if (!jumpChoice) return;
    const { targets } = jumpChoice, from = game.gorillas[game.turn];
    if (step) sound.play('tick');
    jumpChoice.index = (jumpChoice.index + step + targets.length) % targets.length;
    const target = targets[jumpChoice.index];
    $('jump-count').textContent = `Dach ${jumpChoice.index + 1} von ${targets.length}`;
    $('jump-info').textContent = `${report.jumpText(target, from, game.gorillas[1 - game.turn])}${game.buildings[target.building]?.strength < .6 ? ' · wackelt!' : ''}${crateOn(target)}`;
    if (jumpChoice.home !== undefined) $('jump-count').textContent = report.roofTitle(target, jumpChoice.index, targets.length);
    if (jumpChoice.home !== undefined) $('jump-info').textContent = `${report.homeText(target)}${target.current ? ' · hier stehst du' : ''}${crateOn(target)}`;
    renderer3d?.setJumpPreview?.(targets, jumpChoice.index, { home: jumpChoice.home });
  }
  // The box on the chosen roof comes with the jump.
  function crateOn(target) { const b = game.buildings[target.building], box = b && game.props?.find(p => p.type === 'crate' && p.alive !== false && report.STOCK[p.contents] && p.x > b.x && p.x < b.x + b.width && p.z > b.z && p.z < b.z + b.depth); return box ? ` · Kiste: ${report.STOCK[box.contents]}` : ''; }
  /* A new round in the same city: the night comes closer, both climb onto new roofs, the loser picks first. */
  function beginRound() {
    const { chapter } = game; let done = false; const go = () => { if (done) return; done = true; dawning = false; uiDirty = true; openHomes(); };
    if (game.moved) showSmallNote('Kein gutes Dach mehr übrig: Umzug in eine neue Stadt.');
    else if (chapter && Number.isFinite(chapter.hour)) pushToast(`RUNDE ${game.round} · ${report.clock(chapter.hour)} UHR`, 10, { grand: true });
    dawning = true; let running = false;
    if (chapter && Number.isFinite(chapter.from) && chapter.from !== chapter.hour && !prefs.fast) try { running = Boolean(renderer3d?.playDawn?.(chapter.from, chapter.hour, go)); } catch { /* Then the clock simply jumps. */ }
    if (!running) go();
  }
  function openHomes() {
    if (mode !== '3d' || mission || jumpChoice || dawning || link?.watching || game.phase !== 'aiming') return;
    for (let guard = 0; guard < 2; guard++) {
      const player = game.homeChooser; if (player === null || player === undefined || typeof game.homeChoices !== 'function') return;
      const targets = game.homeChoices(player) || [], current = targets.findIndex(t => t.current), remote = link && player !== link.me;
      if (remote && game.turn !== link.me) return;
      // The computer and an absent friend stay where the engine has put them.
      if (isCpu(player) || remote || targets.length < 2) { const stay = targets[Math.max(0, current)]; if (!stay || !game.chooseHome(stay.building, player)) return; uiDirty = true; continue; }
      jumpChoice = { targets, index: Math.max(0, current), home: player }; uiDirty = true;
      showBriefing(false); $('jump-bar').style.minHeight = `${$('shot-form').offsetHeight || $('jump-bar').offsetHeight}px`; $('shot-form').hidden = true; $('jump-bar').hidden = false; $('jump-bar').classList.add('homes');
      $('jump-go').firstElementChild.firstChild.textContent = 'Hier aufstellen'; describeTurn(); selectJump(0); fitCopy(); $('jump-go').focus({ preventScroll: true }); return;
    }
  }
  function chooseHome() {
    const { home, targets, index } = jumpChoice, chosen = targets[index];
    if (!game.chooseHome(chosen.building, home)) game.chooseHome((targets.find(t => t.current) ?? chosen).building, home);
    closeJump(false); sound.play('landed'); uiDirty = true; saveSession(); openHomes(); if (!jumpChoice) { syncUI(true); returnFocus(); }
  }
  function closeJump(describe = true) {
    if (!jumpChoice) return; $('jump-bar').classList.remove('homes'); $('jump-go').firstElementChild.firstChild.textContent = 'Hierhin springen';
    jumpChoice = null; renderer3d?.setJumpPreview?.(null, -1);
    $('jump-bar').hidden = true; $('shot-form').hidden = false;
    if (describe) { describeTurn(); syncAmmo(); fitCopy(); returnFocus(); }
  }
  function confirmJump() {
    if (!jumpChoice) return; if (jumpChoice.home !== undefined) { chooseHome(); return; }
    const target = jumpChoice.targets[jumpChoice.index];
    if (!game.jump(target.building)) { closeJump(); return; }
    closeJump(false); clearNotes(); bananaType = 'normal'; uiDirty = true; saveSession(); returnFocus();
  }
  $('jump').addEventListener('click', openJump);
  $('jump-prev').addEventListener('click', () => selectJump(-1)); $('jump-next').addEventListener('click', () => selectJump(1));
  $('jump-cancel').addEventListener('click', () => { if (jumpChoice?.home === undefined) closeJump(); }); $('jump-go').addEventListener('click', confirmJump);
  // A click on a marked roof chooses it; dragging still turns the camera.
  let pressed = null;
  $('game3d').addEventListener('pointerdown', event => { pressed = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null; });
  $('game3d').addEventListener('pointerup', event => {
    const start = pressed; pressed = null;
    if (!start || !renderer3d?.mvp || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    const box = $('game3d').getBoundingClientRect(), reach = coarsePointer ? 44 : 32;
    if (!jumpChoice) { const id = canDiscover() && renderer3d.wonderAt(event.clientX - box.left, event.clientY - box.top); if (id) discover(id); return; }
    const marked = renderer3d.pickJump?.(event.clientX - box.left, event.clientY - box.top) ?? -1;
    if (marked >= 0) { selectJump(marked - jumpChoice.index); return; }
    const near = jumpChoice.targets.map((t, index) => { const p = renderer3d.project(t.x, t.y + 6, t.z); return { index, d: p.visible ? Math.hypot(p.x - event.clientX + box.left, p.y - event.clientY + box.top) : Infinity }; }).sort((a, b) => a.d - b.d)[0];
    if (near?.d <= reach) selectJump(near.index - jumpChoice.index);
  });
  /* Finds: small stories in the city. Whoever comes close enough and clicks one keeps it for good. */
  const findsKey = 'gorillas-wonders-v1', finds = window.GorillaWonders3D?.album ?? [];
  let foundAge = Infinity, spied = 0;
  // Whatever else may lie in the storage, the album is a plain record.
  function readFinds() { const store = readStore(findsKey); return typeof store === 'object' && !Array.isArray(store) ? store : {}; }
  function collected() { const store = readFinds(); return finds.filter(find => store[find.id]); }
  function canDiscover() { return mode === '3d' && started && !dawning && !filming && !finale && !menuOpen(); }
  function syncAlbum() { $('album-count').textContent = `${collected().length}/${finds.length}`; }
  function discover(id) {
    const find = finds.find(entry => entry.id === id); if (!find || !renderer3d.touchWonder(id)) return;
    const store = readFinds(), fresh = !store[id]; if (fresh) { store[id] = 1; writeStore(findsKey, store); syncAlbum(); }
    $('found-kicker').textContent = fresh ? 'Neu entdeckt' : 'Alte Bekannte'; $('found-name').textContent = find.name; $('found-text').textContent = find.text; $('found-count').textContent = `${collected().length} von ${finds.length}`;
    const note = $('found-note'); note.hidden = true; void note.offsetWidth; note.hidden = false; foundAge = 0; sound.play(fresh ? 'found' : 'landed');
  }
  function updateFound(dt) { if (foundAge === Infinity) return; foundAge += dt; if (foundAge > 6.5 || !canDiscover()) { foundAge = Infinity; $('found-note').hidden = true; } }
  function openAlbum() {
    const store = readFinds(), got = collected().length; $('album-progress').textContent = got === finds.length ? `Alle ${got} gefunden. Du kennst Bananapolis besser als die Verwaltung.` : `${got} von ${finds.length} entdeckt`;
    $('album-list').replaceChildren(...finds.map(find => { const item = document.createElement('li'), name = document.createElement('b'), text = document.createElement('span'), has = Boolean(store[find.id]); item.classList.toggle('found', has); name.textContent = has ? find.name : 'Noch unentdeckt'; text.textContent = has ? find.text : find.hint; item.append(name, text); return item; }));
    $('found-note').hidden = true; foundAge = Infinity; if (!$('album').open) $('album').showModal();
  }
  syncAlbum(); $('album-open').addEventListener('click', openAlbum); $('found-note').addEventListener('click', openAlbum);
  $('album-close').addEventListener('click', () => $('album').close()); $('album').addEventListener('click', event => { if (event.target === $('album')) $('album').close(); });
  // Without a pointer: move and zoom with the keys, then Enter takes what lies in the middle of the picture.
  $('game3d').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || jumpChoice || !canDiscover() || !renderer3d?.mvp || skippable()) return;
    const box = $('game3d').getBoundingClientRect(), id = renderer3d.wonderAt(box.width / 2, box.height / 2, Math.min(box.width, box.height) * .2); if (id) { event.preventDefault(); discover(id); }
  });
  // The hand gives a hint, but only at rest and not at every pixel.
  $('game3d').addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || event.buttons || event.timeStamp - spied < 90) return; spied = event.timeStamp;
    const box = $('game3d').getBoundingClientRect(); $('game3d').classList.toggle('curious', Boolean(!jumpChoice && canDiscover() && renderer3d?.mvp && renderer3d.wonderAt(event.clientX - box.left, event.clientY - box.top)));
  });
  // Capture phase: J, arrows and Escape belong to the jump before the camera or the number fields see them.
  document.addEventListener('keydown', event => {
    if (mode !== '3d' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || menuOpen() || $('missions').open || $('duel').open || $('album').open || filming || finale) return;
    if (event.key === 'j' && !event.repeat && (jumpChoice || canJump())) { event.preventDefault(); event.stopPropagation(); openJump(); return; }
    if (!jumpChoice) return;
    if (jumpChoice.home !== undefined && /^[1-3]$/.test(event.key) && jumpChoice.targets[event.key - 1]) { event.preventDefault(); event.stopPropagation(); selectJump(event.key - 1 - jumpChoice.index); return; }
    const step = { ArrowLeft: -1, ArrowUp: -1, KeyQ: -1, ArrowRight: 1, ArrowDown: 1, KeyE: 1 }[event.code] ?? { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const confirm = ['Enter', 'Space', 'NumpadEnter'].includes(event.code) || event.key === 'Enter';
    // A focused button of the page keeps Enter and Space for itself.
    if (confirm && event.target instanceof Element && event.target.closest('button, a')) return;
    if (!step && !confirm && event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    if (step) selectJump(step); else if (event.repeat) return; else if (confirm) confirmJump(); else if (jumpChoice.home === undefined) closeJump();
  }, true);

  /* "Weiter": once the physics has finished, one key ends replay, pause for thought and dance. */
  const DRAW_PAUSE = 1.9;
  function isDraw() { return game.phase === 'roundOver' && game.winner === null; }
  function skippable() {
    if (mode !== '3d' || !started || menuOpen() || $('missions').open || $('duel').open || $('album').open || finale) return false;
    if (dawning || filming || cinema().active) return true; if (jumpChoice) return false;
    if (link && game.phase === 'aiming' && !link.watching && game.turn !== link.me) return false;
    if (isCpuTurn() || game.phase === 'celebrating' || isDraw() && drawAge < DRAW_PAUSE) return true;
    // On the own turn the first press only clears the slow motion, unless a value has already been changed.
    return Boolean(renderer3d?.replay) && (game.phase === 'matchOver' || game.phase === 'aiming' && !touched);
  }
  function skip() {
    if (!skippable()) return false;
    if (dawning) { renderer3d.stopDawn?.(); return true; } if (filming) { renderer3d.stopFilm?.(); return true; } if (cinema().active) { renderer3d.skipCinema?.(); return true; }
    renderer3d?.closeReplay();
    if (isCpuTurn()) (cpuPlan ||= { age: 0, from: null, to: null }).skip = true;
    else if (game.phase === 'celebrating') game.update(10);
    else if (isDraw()) { drawAge = DRAW_PAUSE; uiDirty = true; }
    return true;
  }
  const cinema = () => renderer3d?.cinema ?? { active: false, rate: 1 };
  // The film and the launch say in the picture itself that nobody has to watch them; Escape does it as well.
  $('story-skip').addEventListener('click', () => { if (filming) skip(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && filming && !event.repeat && skip()) event.preventDefault(); });
  let skipShown = null;
  function syncSkip() {
    const on = skippable();
    if (skipShown === on) { if (on) $('throw').disabled = false; return; }
    skipShown = on; $('throw').classList.toggle('skip', on); $('throw').disabled = !on && (game.phase !== 'aiming' || isCpuTurn() || Boolean(missionEnd));
    $('throw-label').textContent = on ? 'Weiter' : 'Banane werfen';
  }
  function fillStats(id, full = false) {
    const cell = (tag, text, scope) => { const node = document.createElement(tag); node.textContent = text; if (scope) node.scope = scope; return node; };
    const row = cells => { const node = document.createElement('tr'); node.append(...cells); return node; };
    const table = $(id);
    table.tHead.replaceChildren(row([cell('td', ''), ...game.options.names.map(name => cell('th', name, 'col'))]));
    table.tBodies[0].replaceChildren(...report.statRows(game.stats, stats, full).map(([label, ...values]) => row([cell('th', label, 'row'), ...values.map(value => cell('td', value))])));
  }
  function ammoLeft(type, player = seat()) { return type === 'normal' ? Infinity : duel() ? 0 : game.ammo?.[player]?.[type] ?? 0; }
  function selectBanana(type, audible = true) {
    if (ammoLeft(type) <= 0) return;
    if (audible && type !== bananaType) sound.play('select');
    bananaType = type; infoAge = type === 'normal' ? Infinity : 0; syncAmmo(); describeTurn(); fitCopy(); saveSession();
  }
  function syncAmmo() {
    if (ammoLeft(bananaType) <= 0) bananaType = 'normal';
    const locked = game.phase !== 'aiming' || isCpuTurn(), advised = game.scenario?.[seat()]?.tip;
    for (const button of $('ammo').querySelectorAll('[data-type]')) {
      const type = button.dataset.type, left = ammoLeft(type);
      button.disabled = locked || left <= 0;
      button.setAttribute('aria-pressed', String(type === bananaType)); button.classList.toggle('advised', !locked && left > 0 && advised?.banana === type);
      button.lastElementChild.textContent = left === Infinity ? '∞' : `${left}×`; button.classList.toggle('fresh', game.refilled?.[seat()] === type && !game.turns?.[seat()]);
    }
    $('jump-field').hidden = typeof game.jumpTargets !== 'function'; const leap = canJump() && hasRoofs(); $('jump').disabled = !leap; $('jump').title = canJump() && !leap ? 'Kein tragfähiges Dach in Reichweite' : ''; $('jump').classList.toggle('advised', Boolean(advised?.jump) && leap); $('jump').lastElementChild.textContent = `${game.jumps?.[seat()] ?? 0}×`;
  }
  $('ammo').addEventListener('click', event => {
    const button = event.target.closest('[data-type]');
    if (button && canAim()) selectBanana(button.dataset.type);
    // Chosen by keyboard: the throw button is next, and Space works there.
    if (event.detail === 0 && button?.matches(':focus')) $('throw').focus({ preventScroll: true });
  });
  function throwBanana(angle, power, direction) {
    if (mode === '3d') syncAmmo();
    if (!game.fire(angle, power, direction, bananaType)) return false;
    if (introStep !== null && !isCpu(game.turn)) { if (link || introStep >= LANDING && pupil === game.turn) endIntro(); else if (introStep < LANDING) { introStep = LANDING; pupil = game.turn; } }
    renderer3d?.closeReplay(); clearNotes(); sound.play('throw', 0, soundAt(game.shot)); bananaType = 'normal'; cpuPlan = null;
    uiDirty = true; syncUI(); return true;
  }
  // While something flies, falls or is being chosen, the city has the stage: instruments shrink.
  function syncQuiet() { arena.classList.toggle('choosing', Boolean(jumpChoice)); arena.classList.toggle('quiet', game.phase !== 'aiming' || Boolean(jumpChoice) || Boolean(renderer3d?.replay) && isCpuTurn()); arena.parentElement.classList.toggle('telling', dawning || filming); $('story-skip').hidden = !filming; }
  let needleAngle = null, windLabel = '', nextAngle = null;
  function syncWind() {
    const from = game.gorillas[game.turn], to = game.gorillas[1 - game.turn];
    const parts = report.windParts(game.wind, game.windZ, from, to), text = report.windText(parts), speed = Math.round(parts.speed);
    const calm = parts.speed < .5;
    const angle = calm ? 0 : report.windRotation(game.wind, game.windZ, renderer3d?.camera.pose.yaw ?? 0);
    if (angle !== needleAngle) { needleAngle = angle; $('wind-needle').setAttribute('transform', `rotate(${angle})`); }
    // In the harbour the gust for the following throw is already on its way.
    const next = windAhead(), nextSpeed = next ? Math.hypot(next.x, next.z) : 0;
    const turned = nextSpeed < .5 ? null : report.windRotation(next.x, next.z, renderer3d?.camera.pose.yaw ?? 0);
    if (turned !== nextAngle) { nextAngle = turned; $('wind-next').style.display = turned === null ? 'none' : 'block'; if (turned !== null) $('wind-next').setAttribute('transform', `rotate(${turned})`); }
    const lava = game.eruptsIn; $('lava-note').hidden = !lava; if (lava) $('lava-note').textContent = lava === 1 ? 'Ausbruch nach diesem Wurf' : `Ausbruch in ${lava} Zügen`;
    const high = highWind(), label = `${high}${speed}${text}${next ? `${Math.round(nextSpeed)}|${game.windHolds ?? ''}` : ''}|${game.eruptsIn ?? ''}`;
    if (windLabel === label) return;
    windLabel = label;
    $('wind-then').hidden = !next; $('wind-then').textContent = next ? (game.windHolds > 1 ? `bleibt noch ${game.windHolds} Züge` : `danach ${Math.round(nextSpeed) || 'windstill'}`) : '';
    $('wind-high').hidden = !high; $('wind-high').textContent = high;
    $('wind-needle').style.display = calm ? 'none' : ''; $('wind-calm').style.display = calm ? '' : 'none';
    $('wind-speed').textContent = said(`WIND ${speed}`); $('wind-detail').textContent = text;
    $('wind-3d').setAttribute('aria-label', calm ? 'Windstille' : `Wind ${speed}, zum Gegner gesehen: ${text}`);
    if (high) $('wind-3d').setAttribute('aria-label', `${$('wind-3d').getAttribute('aria-label')}. ${high}`);
    if (next) $('wind-3d').setAttribute('aria-label', `${$('wind-3d').getAttribute('aria-label')}. Beim nächsten Wurf: ${Math.round(nextSpeed)}`);
  }

  // Field notes: at most one large line and one small one, both in the same place.
  function clearNotes() {
    toasts = []; toastDuration = 0; $('event-toast').textContent = ''; $('event-toast').classList.remove('visible', 'grand');
    hideMissNote();
  }
  function hideMissNote() { missNoteAge = Infinity; $('miss-note').hidden = true; }
  function notesVisible() { return toastDuration > 0 || missNoteAge < Infinity; }
  function pushToast(text, priority, { duration = prefs.fast ? 1.2 : 1.7, grand = false } = {}) {
    if (priority < 5 && missNoteAge < Infinity) return;
    const running = toastDuration > 0 ? toasts[0] : null, note = { text: said(text), priority, duration: grand ? 2.6 : duration, grand };
    if (running && priority > running.priority) { toasts = [note]; toastDuration = 0; return; }
    toasts.push(note);
    // Keep the field quiet: the running note plus the most important one after it.
    if (toasts.length > 2) toasts = [toasts[0], ...toasts.slice(1).sort((a, b) => b.priority - a.priority).slice(0, 1)];
  }
  function updateInfo(dt) { if (infoAge === Infinity || (infoAge += dt) < 4) return; infoAge = Infinity; if (canAim()) { describeTurn(); fitCopy(); } }
  function updateNotes(dt) {
    const toast = $('event-toast');
    if (toastDuration > 0) {
      toastAge += dt;
      if (toastAge >= toastDuration) { toasts.shift(); toastDuration = 0; toast.classList.remove('visible', 'grand'); if (!toasts.length) toast.textContent = ''; }
    }
    if (!toastDuration && toasts.length) {
      toastAge = 0; toastDuration = toasts[0].duration; toast.textContent = toasts[0].text; toast.classList.add('visible'); toast.classList.toggle('grand', toasts[0].grand);
      hideMissNote(); // One place, one message.
    }
    missNoteAge += dt;
    if (missNoteAge < Infinity && missNoteAge > 3.4) hideMissNote();
    placeNotes(dt);
  }
  // The field has room for one message. A small one waits for nobody: it replaces chatter and yields to real news.
  function showSmallNote(text) {
    if (toasts.some(note => note.priority >= 5)) return;
    toasts = []; toastDuration = 0; $('event-toast').textContent = ''; $('event-toast').classList.remove('visible', 'grand');
    $('miss-note').textContent = text; $('miss-note').hidden = false; missNoteAge = 0; placeNotes(0);
  }
  function showMissNote() {
    const player = game.phase === 'impact' ? game.turn : 1 - game.turn, raw = game.history?.[player], entry = throwOf(player), said = isCpu(1 - player) || solo(), text = said ? report.closeCall(entry) : report.missNote(entry);
    // A falling house can still turn a miss into a win: then the note waits for the end.
    if (game.phase === 'impact' && report.unsettled(game.events)) return;
    if (!text || game.decided || game.winner !== null || game.lastChance || isDraw() || entry.impact?.type === 'gorilla' || raw === missEntry) return;
    missEntry = raw; showSmallNote(said ? text : `${game.options.names[player]}: ${text}`);
  }
  // Everything on the field a message must stay clear of, as [left, top, right, bottom].
  const boxOf = value => !value ? null : Array.isArray(value) ? value : 'left' in value ? [value.left, value.top, value.right ?? value.left + value.width, value.bottom ?? value.top + value.height] : [value.x, value.y, value.x + (value.w ?? value.width), value.y + (value.h ?? value.height)];
  function takenPlaces(own = null) {
    const host = arena.getBoundingClientRect(), taken = [];
    for (const element of arena.querySelectorAll('#wind-3d, #district-label, #round-brief, #view-tools > div, .replay-panel')) {
      if (element === own) continue;
      const box = element.getBoundingClientRect(); if (box.width && box.height) taken.push([box.left - host.left, box.top - host.top, box.right - host.left, box.bottom - host.top]);
    }
    const rects = renderer3d?.hudRects?.();
    if (rects) taken.push(...[rects.replay, rects.map, rects.profile, rects.tabs].map(boxOf).filter(box => box?.every(Number.isFinite) && box[2] > box[0]));
    else taken.push(...(renderer3d?.panels || []));
    // The mark of the last miss and the pointer at the edge, as drawn.
    for (const mark of [renderer3d?.missLabel, renderer3d?.pointer]) { const box = mark && boxOf(mark); if (box?.every(Number.isFinite) && box[2] > box[0]) taken.push(box); }
    // Apes with their name tags as drawn; without that knowledge at least the bodies.
    const figures = renderer3d?.figureRects?.();
    // Name tags look for another spot by themselves. An ape right in front of the lens fills the picture and does not count.
    if (figures) for (const figure of figures) {
      const body = boxOf(figure); if (body?.every(Number.isFinite) && body[2] - body[0] < host.width * .6 && body[3] - body[1] < host.height * .6) taken.push([...body, 6]);
      if (Array.isArray(figure?.label)) taken.push([...figure.label.slice(0, 4), .05]);
    }
    else if (renderer3d?.mvp) for (const g of game.gorillas) {
      const feet = renderer3d.project(g.x, g.y, g.z), head = renderer3d.project(g.x, g.y + 34, g.z); if (!feet.visible || !head.visible) continue;
      const reach = Math.max(12, Math.abs(feet.y - head.y) * .45); taken.push([head.x - reach, Math.min(head.y, feet.y) - 4, head.x + reach, Math.max(head.y, feet.y) + 4, 6]);
    }
    return { host, taken };
  }
  function placeNotes(dt) {
    const notes = $('field-notes'); if (!notesVisible()) { notePlace = null; return; }
    // The size changes with the text; the place only when something would be covered.
    const key = `${$('event-toast').textContent}|${$('miss-note').hidden ? '' : $('miss-note').textContent}`;
    if (notePlace && notePlace.key === key && (notePlace.age += dt) < .08) return;
    const { host, taken } = takenPlaces(), field = { width: host.width, height: host.height };
    if (notePlace) {
      const box = notes.getBoundingClientRect(), own = [notePlace.x, notePlace.y, notePlace.x + box.width, notePlace.y + box.height];
      if (own[2] <= field.width - 6 && own[3] <= field.height - 6 && !taken.some(other => (other[4] ?? 1) >= 1 && report.overlapArea(own, other) > 0)) { notePlace.key = key; notePlace.age = 0; return; }
    }
    let place = null; notes.classList.remove('mute');
    // A narrow gap gets a narrower note.
    for (const limit of ['', '230px', '170px']) {
      notes.style.maxWidth = limit; const box = notes.getBoundingClientRect(), next = report.placeNote(box, field, taken, { x: field.width / 2, y: 14 });
      if (!place || next.covered < place.covered - 1) place = { ...next, limit }; if (next.covered < 40) break;
    }
    notes.classList.toggle('mute', (!toastDuration || toasts[0].priority < 5) && place.covered >= 40);
    notes.style.maxWidth = place.limit; notes.style.left = `${place.x}px`; notes.style.top = `${place.y}px`; notePlace = { x: place.x, y: place.y, key, age: 0 };
  }
  // Stereo position and loudness follow what the camera sees.
  function soundAt(point) {
    if (mode !== '3d' || !renderer3d?.mvp || !renderer3d.width || !point) return {};
    const { x, visible } = renderer3d.project(point.x, point.y, point.z);
    return visible && Number.isFinite(x) ? { pan: Math.max(-.85, Math.min(.85, (x / renderer3d.width * 2 - 1) * .8)) } : { volume: .75 };
  }
  const EVENT_SOUNDS = { explosion: 'blast', ground: 'thud', water: 'splash', gastank: 'gas', watertank: 'watertank', collapse: 'collapse', crash: 'crash', crane: 'crane', crate: 'crate', airship: 'airship', split: 'split', sun: 'sun', nearmiss: 'nearmiss', topple: 'topple', bounce: 'bounce', push: 'push', fall: 'fall', land: 'thud', jump: 'jump', landed: 'landed', lastchance: 'lastchance', shootout: 'lastchance', draw: 'draw', eruption: 'heavyblast' };
  function skipEvents() { weakHouses = countWeak(); eventGame = game; lastEventId = game.events?.at(-1)?.id ?? 0; eventCounts = {}; }
  function consumeEvents() {
    if (eventGame !== game) skipEvents();
    const events = game.events; if (!events?.length) return;
    // A reset starts its own numbering.
    if (events.at(-1).id < lastEventId) lastEventId = 0;
    const fresh = events.filter(event => event.id > lastEventId); if (!fresh.length) return;
    lastEventId = fresh.at(-1).id;
    const played = new Set(), notes = new Map();
    for (const event of fresh) {
      if (event.type === 'throw') { eventCounts = {}; continue; }
      const count = eventCounts[event.type] = (eventCounts[event.type] || 0) + 1;
      let effect = EVENT_SOUNDS[event.type];
      if (effect === 'blast' && event.gas) effect = null;
      else if (effect === 'blast' && game.shot?.type === 'heavy') effect = 'heavyblast';
      if (effect && !played.has(effect)) {
        const place = soundAt(event), delay = Number.isFinite(event.delay) ? event.delay : 0;
        if (event.type === 'collapse' && !report.isBigCollapse(event)) place.volume = .4;
        played.add(effect); sound.play(effect, 0, { ...place, delay });
      }
      const note = event.type === 'crash' && game.winReason === 'crushed' ? report.eventNote({ type: 'crushed' }) : event.type === 'fall' && game.impact?.type === 'gorilla' && game.impact.player !== game.aim?.player ? { text: 'VOLLTREFFER!', priority: 9 } : report.eventNote(event, count);
      // Falling to defeat is announced by the round result as well; a short drop stays a note.
      if (note) notes.set(event.type, note);
      if ((event.type === 'gastank' || event.type === 'topple' && event.big !== false || event.type === 'collapse' && report.isBigCollapse(event)) && sirenRound !== `${game.round}:${game.turn}`) { sirenRound = `${game.round}:${game.turn}`; sound.play('siren', 0, soundAt(event)); }
    }
    // Once the round is won only the way it was won is news.
    if (game.winner !== null) for (const [type, note] of notes) if (note.priority < 9) notes.delete(type);
    for (const note of [...notes.values()].sort((a, b) => b.priority - a.priority).slice(0, 2)) pushToast(note.text, note.priority, note);
    // The line next to the controls follows what is happening.
    if (game.phase === 'impact') uiDirty = true;
    if (played.has('landed') && !isCpuTurn()) { const jumper = jumperOf(); showSmallNote(`${game.options.names[jumper]} ist gesprungen. ${game.history?.[1 - jumper] ? 'Alte Werte passen nicht mehr.' : 'Neu anpeilen.'}`); }
  }
  function syncAmbience(dt) {
    ambienceTimer -= dt; if (ambienceTimer > 0) return;
    ambienceTimer = .5;
    if (mode !== '3d' || !started || finale || game.phase === 'matchOver') { sound.setAmbience(null); return; }
    const hour = game.dayHour ?? 12, night = hour < 6 || hour > 21;
    sound.setAmbience({
      traffic: (night ? .45 : 1) * (['downtown', 'industrial'].includes(game.district?.id) ? 1 : .6),
      wind: Math.round(Math.min(1, (['storm', 'sand'].includes(game.weather) ? .5 : .15) + Math.hypot(game.wind, game.windZ) / 16) * 10) / 10,
      sea: game.district?.id === 'harbor' ? 1 : .35, rain: ['rain', 'storm'].includes(game.weather) ? 1 : 0, birds: !night && !['rain', 'snow', 'storm', 'sand'].includes(game.weather) && game.district?.id !== 'arctic' ? 1 : 0
    });
  }

  // The computer throws like a player: it thinks, dials in its values and lets go.
  function updateCpu(dt) {
    if (!isCpuTurn()) { cpuPlan = null; return; }
    if (!cpuPlan) cpuPlan = { age: 0, from: null, to: null };
    cpuPlan.age += dt;
    // Think, dial, let go: one second in all, a little more for the easy opponent people learn from.
    const [THINK, DIAL, HOLD] = report.cpuPace(game.options.cpu, prefs.fast, reducedMotion);
    if (cpuPlan.skip) cpuPlan.age = Math.max(cpuPlan.age, .2);
    if (!cpuPlan.to && cpuPlan.age > .1) {
      const plan = game.cpuShot?.() ?? {};
      const step = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, report.half(value))) : fallback;
      cpuPlan.to = { angle: step(plan.angle, 0, 360, 55), direction: step(plan.direction, -180, 180, 0), power: step(plan.power, 0, 360, 75), type: Object.hasOwn(report.BANANAS, plan.type) ? plan.type : 'normal', jump: Number.isInteger(plan.jump) ? plan.jump : null };
      saveSession();
    }
    if (!cpuPlan.to || cpuPlan.age < THINK && !cpuPlan.skip) return;
    if (cpuPlan.to.jump !== null && cpuPlan.to.jump !== undefined && (cpuPlan.skip || cpuPlan.age >= THINK)) {
      if (game.jump?.(cpuPlan.to.jump)) { renderer3d?.closeReplay(); clearNotes(); cpuPlan = null; uiDirty = true; return; }
      cpuPlan.to.jump = null;
    }
    if (!cpuPlan.from) {
      cpuPlan.from = Object.fromEntries(FIELDS.map(id => [id, $(id).valueAsNumber || 0]));
      if (ammoLeft(cpuPlan.to.type) > 0) { bananaType = cpuPlan.to.type; syncAmmo(); }
    }
    // One value after the other, so the watching player can follow along.
    const progress = cpuPlan.skip ? 1 : DIAL ? Math.min(1, (cpuPlan.age - THINK) / DIAL) : 1;
    FIELDS.forEach((id, index) => {
      const t = Math.max(0, Math.min(1, progress * 1.6 - index * .3)), eased = t * t * (3 - 2 * t);
      const value = String(eased < 1 ? Math.round(cpuPlan.from[id] + (cpuPlan.to[id] - cpuPlan.from[id]) * eased) : cpuPlan.to[id]);
      if ($(id).value !== value) $(id).value = value;
    });
    // Let the replay of the previous throw finish instead of cutting it off.
    if (!cpuPlan.skip && (cpuPlan.age < THINK + DIAL + HOLD || renderer3d?.replay && cpuPlan.age < 6)) return;
    const { angle, power, direction } = cpuPlan.to;
    if (!throwBanana(angle, power, direction)) cpuPlan = null;
  }

  function nudge(id, amount) {
    const input = $(id), value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
    const next = Math.max(Number(input.min), Math.min(Number(input.max), mode === '3d' ? report.half(value + amount) : Math.round(value + amount)));
    if (next === value && input.value !== '') return false;
    input.value = next; touched = true; return true;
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
        if (!canAim() || !nudge(id, step * (event.shiftKey ? 5 : event.altKey || prefs.fine && repeats < 12 ? .5 : 1))) { stopHold(); return; }
        repeats++;
        holdTimer = setTimeout(repeat, repeats === 1 ? 340 : repeats < 12 ? 75 : 32);
      };
      try { button.setPointerCapture(event.pointerId); } catch { /* The pointer may already be gone. */ }
      repeat();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, stopHold);
    // Screen readers and switch controls click without a pointer.
    button.addEventListener('click', event => { if (event.detail === 0 && canAim()) { nudge(id, prefs.fine ? step / 2 : step); saveSession(); } });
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
      touched = true; input.value = Math.max(Number(input.min), Math.min(Number(input.max), drag.value + Math.round(dx / 5)));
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
    touched = true; $('direction').value = Math.max(-180, Math.min(180, grab.direction + Math.round((event.clientX - grab.x) / 6)));
    $('angle').value = Math.max(0, Math.min(360, grab.angle - Math.round((event.clientY - grab.y) / 4)));
  }, true);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) arena.addEventListener(type, event => {
    if (!grab || grab.id !== event.pointerId) return;
    grab = null; arena.classList.remove('aiming'); saveSession();
  }, true);
  $('shot-form').addEventListener('submit', event => {
    event.preventDefault();
    if (skip()) return;
    if (!canAim() || !$('shot-form').checkValidity()) return;
    const [angle, direction, power] = FIELDS.map(id => mode === '3d' ? report.half(Number($(id).value)) : Number($(id).value));
    throwBanana(angle, power, direction);
  });
  for (const id of FIELDS) $(id).addEventListener('change', () => { if (mode === '3d' && $(id).value !== '') $(id).value = report.half($(id).valueAsNumber); });
  /* A clicked control hands the keyboard back to the city, where Space, arrows, Q/E, B and 1–4 all work. */
  function returnFocus() {
    if (mode !== '3d' || !started || menuOpen() || $('missions').open || $('duel').open || $('album').open || filming || finale) return;
    if (coarsePointer) document.activeElement?.blur?.(); else $('game3d').focus({ preventScroll: true });
  }
  document.addEventListener('click', event => {
    const control = event.detail > 0 && event.target instanceof Element ? event.target.closest('.stage button, #sound-toggle') : null;
    if (control && control.id !== 'continue') returnFocus();
  });
  $('daylight-time').addEventListener('pointerup', () => setTimeout(returnFocus));
  $('settings').addEventListener('close', () => { if (game.phase === 'aiming') returnFocus(); });
  document.addEventListener('keydown', event => {
    if (mode === 'classic' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || menuOpen()) return;
    const spatial = mode === '3d', target = event.target;
    if (event.altKey && !spatial) return;
    if (target instanceof Element) {
      // The report scrolls with the usual keys once it has the focus.
      if (target.id === 'result-scroll') return;
      if (target.closest('select, textarea, [contenteditable="true"]')) return;
      const control = target.closest('button, a');
      // Buttons on the playing field keep Space and Enter for themselves, nothing else.
      if (control && (!spatial || !control.closest('.stage') || ['Space', 'Enter'].includes(event.code))) return;
    }
    const field = target instanceof HTMLInputElement;
    if (field && !FIELDS.includes(target.id)) return;
    if (spatial && !field && ['Space', 'Enter', 'NumpadEnter'].includes(event.code) && !event.altKey && skippable()) { event.preventDefault(); if (!event.repeat) skip(); return; }
    if (spatial && canAim() && !event.repeat && !event.altKey) {
      const types = Object.keys(report.BANANAS);
      // Digits belong to the number fields; B works everywhere.
      const chosen = event.key.toLowerCase() === 'b' ? [...types, ...types].slice(types.indexOf(bananaType) + 1).find(type => ammoLeft(type) > 0)
        : field ? null : types[Number(event.key) - 1];
      if (chosen) { event.preventDefault(); selectBanana(chosen); return; }
    }
    const arrows = { ArrowUp: ['angle', 1], ArrowDown: ['angle', -1], ArrowRight: ['power', 1], ArrowLeft: ['power', -1] };
    if (spatial) { arrows.KeyQ = ['direction', -1]; arrows.KeyE = ['direction', 1]; }
    const change = arrows[event.code] ?? arrows[event.key];
    if (!change && (event.code !== 'Space' || event.altKey)) return;
    event.preventDefault();
    if (!canAim()) return;
    if (!change) {
      if (!event.repeat) $('shot-form').requestSubmit();
    } else {
      const [id, direction] = change, input = $(id); touched = true;
      const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), value + direction * (event.shiftKey ? 5 : event.altKey || spatial && prefs.fine ? .5 : 1)));
      // From the city the shortcuts stay shortcuts: 1–4 must not end up in a number field.
      if (!spatial || field) { input.focus({ preventScroll: true }); input.select(); }
    }
  });
  for (const id of ['angle', 'power', 'direction']) {
    const input = $(id), wrapper = input.closest('.number-wrap');
    wrapper.addEventListener('wheel', event => {
      if (input.disabled || game.phase !== 'aiming' || menuOpen() || event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      touched = true;
      const step = event.shiftKey ? 5 : mode === '3d' && (event.altKey || prefs.fine) ? .5 : 1;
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
  $('finale-rematch').addEventListener('click', () => { closeFinale(); if (['daily', 'code'].includes(city3d.kind)) city3d = { kind: 'random', code: '' }; startMatch(game.options); });
  $('finale-same').addEventListener('click', () => { const code = game.seed; closeFinale(); startMatch(game.options, { code }); });
  $('setting-city').addEventListener('change', updateCityOption);
  $('setting-code').addEventListener('input', () => { $('setting-code').value = report.cleanCode($('setting-code').value); });
  $('finale-skip').addEventListener('click', () => finale?.skip());
  $('finale-film').addEventListener('click', () => { closeFinale(); if (!playFilm()) startFinale(); });
  $('finale-save').addEventListener('click', () => still?.toBlob(blob => {
    if (!blob) return; const address = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = address; anchor.download = `gorillas-${game.seed}.png`; anchor.click(); setTimeout(() => URL.revokeObjectURL(address), 5000);
  }, 'image/png'));
  $('finale-link').addEventListener('click', event => sendDuel(event.currentTarget));
  $('finale').addEventListener('cancel', event => { event.preventDefault(); finale?.skip(); });
  $('continue').addEventListener('click', () => {
    sound.stop();
    if (mission) { nextMission(); return; }
    if (link && game.phase === 'roundOver' && report.duelActor(game, link.me) !== link.me) { link.carded = true; clearNotes(); syncUI(); return; }
    const beaten = game.winner === null ? null : 1 - game.winner;
    if (game.continue()) { if (mode === '3d' && refill && beaten !== null) game.choose?.(refill, beaten); refill = null; if (mode === '3d') { weakHouses = countWeak(); firstBlow = null; renderer3d?.closeReplay(); } drawnTerrain = -1; clearNotes(); if (mode === '3d') syncPrefs(); syncUI(true); if (mode === '3d') beginRound(); if (mode === '3d' && game.roundValue === 2) { const note = report.eventNote({ type: 'double' }); pushToast(note.text, note.priority, note); sound.play('double'); } }
  });
  /* The simple 3D mode has a page of its own. This dialog serves both: it hands over names and rules, and closing it leads
     back to a match over there. */
  function openSimple(options) {
    const order = JSON.stringify({ options, sound: sound.enabled }); let place = simplePage;
    // Without storage the order travels in the address, so the mode still starts.
    try { sessionStorage.setItem(simpleStart, order); } catch { place += `#start=${encodeURIComponent(order)}`; }
    saveSession(); location.href = place;
  }
  function welcomeBack(place) {
    let options = null; try { options = JSON.parse(sessionStorage.getItem(simpleSession))?.game?.options; } catch { /* Default names will do. */ }
    simpleMatch = place === '#3d' && Boolean(options); if (place === '#3d-fehler') simpleError = 'Die 3D-Grafik lässt sich auf diesem Gerät nicht starten. Bitte wähle 2D.';
    if (!$('settings').open) { populateSettings(); $('settings').showModal(); }
    if (options) {
      for (const i of [0, 1]) if (typeof options.names?.[i] === 'string') $(`setting-name-${i}`).value = options.names[i];
      if (Number.isFinite(options.target)) $('setting-target').value = options.target; if (Number.isFinite(options.gravity)) $('setting-gravity').value = options.gravity;
      $('setting-aim-assist').checked = options.aimAssist === true; $('setting-replay').checked = options.replay !== false;
    }
    $('mode-simple').checked = true; $('settings-close').hidden = !simpleMatch && (!started || renderBlocked); updateModeDescription();
  }
  function closeSettings() { if (simpleMatch) location.href = simplePage; else $('settings').close(); }
  $('settings-close').addEventListener('click', closeSettings);
  $('settings').addEventListener('cancel', event => { if (simpleMatch) { event.preventDefault(); closeSettings(); } else if (!started || renderBlocked) event.preventDefault(); });
  // Whether two people share the device or the computer plays is the first question; how well it throws only comes then.
  for (const id of ['foe-human', 'foe-computer']) $(id).addEventListener('change', () => {
    $('setting-cpu').value = $('foe-computer').checked ? $('setting-cpu').value || 'medium' : ''; $('setting-cpu').dispatchEvent(new Event('change', { bubbles: true })); updateModeDescription();
  });
  $('setting-cpu').addEventListener('change', () => {
    const name = $('setting-name-1'), cpu = Boolean($('setting-cpu').value);
    $(cpu ? 'foe-computer' : 'foe-human').checked = true; $('cpu-option').hidden = !cpu;
    // Rename only while the field still holds a default name.
    if (cpu && /^\s*(Spieler 2)?\s*$/.test(name.value)) name.value = 'Computer';
    else if (!cpu && name.value === 'Computer') name.value = 'Spieler 2';
  });
  $('settings-form').addEventListener('submit', event => {
    event.preventDefault();
    sound.stop();
    if ($('mode-simple').checked) { openSimple({ names: [$('setting-name-0').value, $('setting-name-1').value], target: Number($('setting-target').value), gravity: Number($('setting-gravity').value), aimAssist: $('setting-aim-assist').checked, replay: $('setting-replay').checked }); return; }
    const nextMode = $('mode-classic').checked ? 'classic' : $('mode-3d').checked ? '3d' : '2d';
    if (nextMode === '3d' && !ensure3D()) return;
    renderBlocked = false; mode = nextMode; applyMode();
    if (mode === '3d') { prefs.replay = $('setting-replay').checked; prefs.fast = $('setting-fast').checked; prefs.newCities = $('setting-new-cities').checked; introStep = $('setting-intro').checked ? 0 : null; prefs.weather = $('setting-weather').value; }
    if (mode === '3d') city3d = { kind: $('setting-city').value, code: report.cleanCode($('setting-code').value) };
    startMatch({ names: [$('setting-name-0').value, $('setting-name-1').value], target: Number($('setting-target').value), gravity: Number($('setting-gravity').value), aimAssist: $('setting-aim-assist').checked, replay: $('setting-replay').checked, cpu: mode === '3d' ? $('setting-cpu').value || null : null, weather: mode === '3d' && $('setting-city').value !== 'daily' ? prefs.weather || null : null });
  });
  // Also the rematch: same players and rules, score back to 0 : 0.
  function startMatch(options, { code = '', task: chosen = null, ready = null, duel: seat = null } = {}) {
    const spatial = mode === '3d'; simpleMatch = false;
    renderer3d?.closeReplay(); fallKey = ''; setFall(null); closeJump(false); renderer3d?.stopFilm?.(); renderer3d?.stopDawn?.();
    // Stopping them tells the old match that they are over, and it may answer with its finale or its choice of roofs.
    if (finale) closeFinale(); closeJump(false); dawning = filming = filmShown = cinemaSeen = false; still = null; link = spatial ? seat : null; $('handoff').hidden = true; arena.parentElement.classList.remove('handing'); $('jump-bar').hidden = true; $('shot-form').hidden = false; drawAge = 0; firstBlow = null;
    if (spatial) {
      const before = mission; if (!chosen && !seat) keepNames(options.names); mission = chosen; missionEnd = null; refill = null;
      if (mission) { const options3d = game.options; game = window.Missions3D.create(mission); game.options.aimAssist = !mission.unaided && Boolean(options.aimAssist); game.options.names = [playerNames(mission === before ? null : options3d.names)[0], 'Ziel']; }
      else if (ready) game = ready;
      else game = new window.Gorillas3D.Game3D({ ...options, newCities: prefs.newCities, place: code || ['daily', 'code'].includes(city3d.kind) ? null : city3d.kind, seed: code || { daily: report.dailyCode(), code: city3d.code }[city3d.kind] || null });
      syncPrefs();
    } else { mission = missionEnd = null; game = new Game(); game.reset(options); }
    syncMissionBar();
    stats = report.emptyStats(); cpuPlan = null; bananaType = 'normal'; showBriefing(false); clearNotes(); skipEvents(); missEntry = null;
    for (const id of ['result-stars', 'result-again', 'result-list', 'result-stock', 'result-duel']) $(id).hidden = true;
    // Reset the camera before saving, including a reload before the first animation frame.
    if (spatial) renderer3d.camera.update(game, renderer3d.clock, reducedMotion);
    savedInputs = savedCamera = null;
    started = true; $('settings-close').hidden = false; if (spatial) window.scrollTo(0, 0);
    if ($('settings').open) $('settings').close();
    if (mode === 'classic') {
      classic.start({ names: options.names, target: options.target, gravity: options.gravity }); game.options = { ...game.options, ...classic.game.options };
    } else sound.play('round');
    drawnTerrain = -1; previousPhase = game.phase; syncUI(true); saveSession();
  }
  function countWeak() { return game.buildings.filter(b => b.strength < .6 && b.strength > .02).length; }
  // What a finished throw means for the statistics and the awards.
  function recordThrow() {
    // The turn already belongs to the opponent once a throw is finished; after a draw nobody is on turn.
    const player = game.events?.findLast?.(e => e.type === 'throw')?.player ?? 1 - game.turn, entry = game.history?.[player];
    const facts = report.throwFacts(game.events), decided = game.winner !== null ? finisher() : null;
    report.recordThrow(stats, player, { round: game.round, miss: report.missDistance(entry) });
    // With a last banana in between, the awards still belong to the throw that struck first.
    if (game.lastChance) firstBlow = { player, facts, throws: game.throws?.[player] };
    if (decided) {
      const blow = firstBlow?.player === game.winner ? firstBlow : { player, facts, throws: game.throws?.[player] };
      report.grantAwards(stats, game.winner, report.roundAwards({ ...blow.facts, ...decided, self: decided.kind === 'own' || game.winner !== blow.player, throws: blow.throws }));
    }
    if (decided || isDraw()) firstBlow = null;
    return { facts, decided };
  }
  function observePhase(before) {
    // The mountain also answers throws into the open and jumps. Such a throw is judged once it is quiet again; the match itself
    // remembers which of the two it was, so a reload in between loses nothing.
    const flew = report.threw(before, game.lastEvent);
    if (flew && ['aiming', 'celebrating', 'roundOver'].includes(game.phase)) {
      const { facts, decided } = recordThrow();
      // A house that has just become shaky groans once.
      const weak = countWeak();
      if (weak > weakHouses && !facts.topples && !decided && !game.lastChance && !isDraw()) { const note = report.eventNote({ type: 'creak' }); pushToast(note.text, note.priority); sound.play('creak'); }
      weakHouses = weak;
    }
    if (game.winner !== null || game.lastChance || isDraw()) hideMissNote();
    if (['celebrating', 'roundOver', 'matchOver'].includes(game.phase)) { if (toastDuration && toasts[0].priority < 9) clearNotes(); else toasts.length = Math.min(toasts.length, 1); }
    if (['impact', 'flying', 'erupting'].includes(before) && ['celebrating', 'roundOver'].includes(game.phase) && !mission) countRound();
    if (flew && ['impact', 'aiming'].includes(game.phase)) showMissNote();
  }
  function frame(time) {
    const dt = previousTime ? Math.min((time - previousTime) / 1000, mode === '3d' ? .25 : .05) : 0; previousTime = time;
    if (mode === 'classic') {
      if (started && !menuOpen() && !document.hidden) classic.update(dt);
      classic.draw();
      if ($('settings').open) draw(time);
      requestAnimationFrame(frame); return;
    }
    if (!document.hidden) { sceneryTime += dt * 1000; if (!reducedMotion) scenery.update(dt); }
    if (!menuOpen() && !document.hidden) {
      if (finale) finale.update(dt);
      else if (started) {
        const wasCharged = game.shot?.charged;
        if (mode === '3d') {
          if (renderer3d?.lost) $('message').textContent = 'Die 3D-Grafik wurde unterbrochen. Bitte lade die Seite neu oder wähle 2D.';
          else {
            // Slow motion is a matter of the clock on the wall; the physics takes the same steps.
            const { active, rate } = cinema(); if (active) cinemaSeen = true; else if (game.phase === 'aiming') cinemaSeen = false; document.body.classList.toggle('in-cinema', active);
            game.update(active && rate > 0 && rate < 1 ? dt * rate : dt); if (!dawning && !jumpChoice) updateCpu(dt); consumeEvents(); updateLink(dt);
          }
          // A draw first says so in large letters, then opens its card.
          if (isDraw()) { if (drawAge < DRAW_PAUSE && (drawAge += dt) >= DRAW_PAUSE) uiDirty = true; } else drawAge = 0;
          if (prefs.fast && game.phase === 'celebrating' && game.celebrationAge > .9) game.update(10);
          updateNotes(dt); updateFound(dt); updateInfo(dt); updateFallHint(dt); updateScale(dt); syncQuiet(); syncIntro(); updateBriefing(dt); updateMission(dt); syncAmbience(dt); syncSkip();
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
        if (mode === '3d') { observePhase(previousPhase); syncReplay(); }
        if (game.phase === 'impact') { if (mode !== '3d' || game.impact.type === 'gorilla' || !game.events) sound.play(game.impact.type === 'gorilla' ? 'gorilla' : 'building', 0, soundAt(game.impact)); }
        else if (game.phase === 'celebrating') sound.play(game.scores[game.winner] >= game.options.target ? 'champion' : 'cheer');
        else if (['aiming', 'erupting'].includes(game.phase) && previousPhase === 'flying' && game.lastEvent === 'miss') sound.play('miss');
      }
      syncUI(previousPhase !== '' && game.phase === 'aiming'); previousPhase = game.phase;
    }
    draw(time); requestAnimationFrame(frame);
    if (started && game.phase === 'matchOver' && !finale && !menuOpen() && (mode !== '3d' || !renderer3d?.replay)) startFinale();
    if (finale) {
      const art = $('finale-art'), pen = art.getContext('2d');
      const live = hovering && !renderer3d.lost && renderer3d.canvas;
      if (live) {
        const zoom = Math.max(art.width / live.width, art.height / live.height), w = art.width / zoom, h = art.height / zoom;
        pen.drawImage(live, (live.width - w) / 2, (live.height - h) * .42, w, h, 0, 0, art.width, art.height);
      }
      else if (still && mode === '3d') {
        // The middle of the picture; its caption repeats the heading and belongs to the saved file only.
        const { width } = still, height = Math.min(still.height, renderer3d?.canvas?.height || still.height), zoom = Math.max(art.width / width, art.height / height), w = art.width / zoom, h = art.height / zoom;
        pen.drawImage(still, (width - w) / 2, (height - h) * .45, w, h, 0, 0, art.width, art.height);
      }
      else finale.draw(pen, game.winner, reducedMotion, drawGorilla);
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
  for (const id of ['angle', 'power', 'direction']) $(id).addEventListener('input', () => { touched = true; learn(id); saveSession(); });
  placeHelp(); if (mode === '3d' && window.Missions3D) mission = findMission(game.mission?.id, game);
  if (mode === '3d' && started && [0, 1].includes(savedLink?.me)) {
    // A received move that was still being shown goes on from where it was; the engine checks each move once more.
    const watched = savedLink.watching, isMove = move => Boolean(move) && typeof move === 'object';
    link = { me: savedLink.me, watching: watched && Array.isArray(watched.rest) && watched.rest.every(isMove) && (watched.move === null || isMove(watched.move)) ? { move: watched.move, rest: watched.rest, age: 0 } : null };
  }
  if (mode === '3d' && !ensure3D()) renderBlocked = true;
  applyMode();
  skipEvents(); missEntry = game.history?.[1 - game.turn] ?? null;
  if (mode === '3d') syncPrefs();
  syncMissionBar(); syncUI();
  if (savedInputs && game.phase === 'aiming') { $('angle').value = savedInputs[0]; $('power').value = savedInputs[1]; $('direction').value = savedInputs[2] ?? 0; }
  previousPhase = game.phase;
  $('sound-toggle').setAttribute('aria-pressed', String(sound.enabled)); $('sound-label').textContent = sound.enabled ? 'Ton an' : 'Ton aus';
  if (!started || renderBlocked) { populateSettings(); $('settings-close').hidden = true; $('settings').showModal(); } else openHomes();
  readAddress(); requestAnimationFrame(frame);
})();
