/* Twenty-four short tasks for a single player: a first dozen in the five old quarters, a second one all over the world. Pure logic: every mission is a fixed city and a special way to win. */
(function (root) {
  'use strict';
  const engine = typeof module !== 'undefined' && module.exports ? require('./engine3d.js') : root.Gorillas3D;
  /* The log holds one entry per turn: { jump: true } or
     { type, angle, hit, reason, kind, own, bounced, topples: [building…], seen: [event…] }; hit: the opponent is out of
     the round. seen: what else happened on the way, among 'gastank', 'leaves', 'slide' (the opponent) and 'crate'. */
  const throwsOf = log => log.filter(e => !e.jump), last = log => log.at(-1) || {};
  // Done as soon as the opponent falls in the wanted way; any other end of the round is a failure.
  const win = (test = () => true) => log => { const e = last(log); return e.own ? 'failed' : e.hit ? test(e, log) ? 'done' : 'failed' : 'open'; };
  // Three stars up to this number of throws, two up to the next.
  const stars = (gold, silver) => ({ throws }) => throws <= gold ? 3 : throws <= silver ? 2 : 1;
  // Backwards over the shoulder counts like forwards: 155 degrees are as flat as 25. Rounded, so that 60 stays 60.
  const steepness = angle => Math.round(Math.asin(Math.sin(angle * Math.PI / 180)) * 18e6 / Math.PI) / 1e5;
  const list = [
    { id: 'first', title: 'Freie Bahn', goal: 'Triff den Gegner.', hint: 'Lies die Fehlweite ab und ändere erst die Stärke, dann die Richtung.', options: { seed: 'START8' }, hour: 11, weather: 'clear', limit: 6, check: win(), stars: stars(2, 4) },
    { id: 'roof', title: 'Unter dem Vordach', goal: 'Triff den Gegner flach unter seinem Dach hindurch.', hint: 'Auch du stehst unter einem Dach: Ab etwa 60 Grad triffst du die eigene Decke.', options: { seed: 'DACH10' }, hour: 9, weather: 'cloudy', limit: 5, check: win(e => steepness(e.angle) <= 50 && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'moon', title: 'Mondnacht', goal: 'Triff den Gegner bei Mondschwerkraft.', hint: 'Alles fliegt sechsmal so weit. Halbe Stärken entscheiden.', options: { seed: 'MOND', gravity: 1.6 }, hour: 22, weather: 'clear', limit: 5, check: win(), stars: stars(2, 3) },
    { id: 'bounce', title: 'Erst hüpfen', goal: 'Triff den Gegner mit dem Flummi nach einem Abpraller.', hint: 'Wirf etwas zu kurz: Unter dem Dach springt der Flummi weiter ins Ziel.', options: { seed: 'ECKE19' }, hour: 12, weather: 'clear', limit: 5, ammo: { bouncer: 5 }, check: win(e => e.type === 'bouncer' && e.bounced), stars: stars(2, 3) },
    { id: 'tower', title: 'Über den Turm', goal: 'Triff den Gegner mit einem Wurf ab 60 Grad.', hint: 'Steil hinauf braucht mehr Stärke, dafür stört der Turm nicht.', options: { seed: 'TURM5' }, hour: 15, weather: 'clear', limit: 5, check: win(e => steepness(e.angle) >= 60 && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'topple', title: 'Fällt der Turm', goal: 'Lass ein Haus auf den Gegner kippen.', hint: 'Das rissige Haus hinter dem Gegner fällt zur getroffenen Seite.', options: { seed: 'KIPP1' }, hour: 14, weather: 'cloudy', limit: 4, ammo: { heavy: 4 }, check: win(e => e.kind === 'demolition' && e.reason === 'crushed'), stars: stars(1, 2) },
    { id: 'fall', title: 'Freier Fall', goal: 'Reiß dem Gegner den Boden weg, bis er abstürzt.', hint: 'Schwere Bananen tief in sein Haus, nicht auf ihn.', options: { seed: 'FALL1' }, hour: 18.5, weather: 'clear', limit: 5, ammo: { heavy: 5 }, check: win(e => e.reason === 'fall'), stars: stars(3, 4) },
    { id: 'storm', title: 'Sturm ohne Hilfe', goal: 'Triff den Gegner im Sturm, ganz ohne Zielhilfe.', hint: 'Der Wind springt nach deinem vierten Wurf um. Miss ihn vorher gut aus.', options: { seed: 'STURM42', aimAssist: false }, unaided: true, hour: 16, weather: 'rain', limit: 5, check: win(), stars: stars(2, 3) },
    { id: 'jump', title: 'Erst springen', goal: 'Spring auf ein anderes Dach und triff von dort.', hint: 'Such ein Dach, von dem aus die Bahn frei ist.', options: { seed: 'SPRUNG13' }, hour: 17.5, weather: 'clear', limit: 4, check: win((e, log) => log.some(o => o.jump) && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'double', title: 'Zwei auf einen Streich', goal: 'Bring mit einem einzigen Wurf zwei Häuser zum Kippen.', hint: 'Ein Haus fällt zur getroffenen Seite. Such zwei, die dicht hintereinander stehen.', options: { seed: 'DOMINO4' }, hour: 13, weather: 'cloudy', limit: 4, ammo: { heavy: 4 }, check: log => new Set(last(log).topples).size >= 2 ? 'done' : last(log).own || last(log).hit ? 'failed' : 'open', stars: stars(1, 2) },
    { id: 'pair', title: 'Zwei Würfe', goal: 'Triff den Gegner mit höchstens zwei Würfen.', hint: 'Der erste Wurf misst, der zweite muss sitzen.', options: { seed: 'ZWEI2' }, hour: 7, weather: 'clear', limit: 2, check: win(), stars: stars(1, 2) },
    { id: 'master', title: 'Meisterwurf', goal: 'Triff den Gegner durch das Nadelöhr, mit nur zwei Würfen und ohne Zielhilfe.', hint: 'Zu flach trifft den Turm, zu steil das Dach.', options: { seed: 'MEISTER20', aimAssist: false }, unaided: true, hour: 20.5, weather: 'clear', limit: 2, check: win(e => e.kind === 'hit'), stars: stars(1, 2) },
    { id: 'dune', title: 'Bevor der Wind dreht', goal: 'Triff den Gegner, bevor der Wüstenwind seine volle Stärke erreicht.', hint: 'Zwei Würfe lang ist der Wind schwach, danach wächst er. Der Kompass zeigt, was kommt.', options: { seed: 'WUESTE-Z3' }, hour: 16.5, weather: 'clear', limit: 4, check: win(e => e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'leaves', title: 'Grünes Trampolin', goal: 'Lass eine Banane vom Blätterdach abfedern und triff danach den Gegner.', hint: 'Ein Wurf in den Waldpark, einer aufs Dach. Der erste darf den Gegner ruhig nervös machen.', options: { seed: 'URWALD-Z7' }, hour: 10, weather: 'clear', limit: 4, check: win((e, log) => e.kind === 'hit' && log.some(o => o.seen?.includes('leaves'))), stars: stars(3, 4) },
    { id: 'gas', title: 'Rohrbruch', goal: 'Schalte den Gegner mit einer Gasexplosion aus.', hint: 'Der Tank steht dicht am Haus. Das Dach musst du gar nicht treffen.', options: { seed: 'FABRIK-Z1' }, hour: 6.5, weather: 'fog', limit: 4, check: win(e => e.seen.includes('gastank') && e.kind !== 'hit'), stars: stars(2, 3) },
    { id: 'ice', title: 'Rutschpartie', goal: 'Lass den Gegner auf dem Eis vom Dach rutschen.', hint: 'Knapp daneben schiebt ihn am weitesten. Ziel neben ihn, auf die Seite zur Dachmitte.', options: { seed: 'EIS-Z5' }, hour: 12, weather: 'snow', limit: 5, check: win(e => e.seen.includes('slide') && e.reason === 'fall'), stars: stars(3, 4) },
    { id: 'three', title: 'Dreifach hält besser', goal: 'Triff den Gegner mit einer Splitbanane.', hint: 'Am höchsten Punkt teilt sie sich. Je steiler der Wurf, desto weiter streut sie.', options: { seed: 'HAFEN-Z3' }, hour: 19, weather: 'rain', limit: 3, ammo: { split: 3 }, check: win(e => e.type === 'split' && e.kind === 'hit'), stars: stars(1, 2) },
    { id: 'heavy', title: 'Schwerer Planet', goal: 'Triff den Gegner bei doppelter Schwerkraft.', hint: 'Bei doppelter Schwerkraft zählt jede Stärkestufe nur halb so viel. Hol kräftig aus.', options: { seed: 'BERGE-Z4', gravity: 20 }, hour: 14, weather: 'cloudy', limit: 4, check: win(e => e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'shoulder', title: 'Über die Schulter', goal: 'Triff den Gegner rückwärts, mit einem Winkel von mindestens 110 Grad.', hint: 'Dreh dem Ziel den Rücken zu: Richtung 180. Winkel 130 ist dann so steil wie 50.', options: { seed: 'WUESTE-Z5' }, hour: 17.5, weather: 'sand', limit: 4, check: win(e => e.angle >= 110 && e.angle <= 180 && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'crate', title: 'Erst einkaufen', goal: 'Hol dir eine Kiste und besiege den Gegner mit ihrem Inhalt.', hint: 'Ein Einschlag dicht neben der Kiste genügt. Danach liegt die neue Banane bereit.', options: { seed: 'ALTSTADT-Z7' }, hour: 9.5, weather: 'clear', limit: 5, ammo: { heavy: 0, split: 0, bouncer: 0 }, check: win((e, log) => e.type !== 'normal' && log.some(o => o.seen?.includes('crate'))), stars: stars(3, 4) },
    { id: 'wreck', title: 'Abrisskommando', goal: 'Reiß in einer Runde 35 Etagen ab, ohne einen Gorilla auszuschalten.', hint: 'Krater reichen nicht. Rissige Häuser fallen ganz, manche nehmen den Nachbarn mit.', options: { seed: 'FABRIK-Z3' }, hour: 15, weather: 'cloudy', limit: 5, ammo: { heavy: 5 }, check: log => last(log).own || last(log).hit ? 'failed' : (last(log).floors || 0) >= 35 ? 'done' : 'open', progress: log => `${Math.min(35, Math.floor(last(log).floors || 0))} von 35 Etagen`, stars: stars(3, 4) },
    { id: 'lava', title: 'Vor dem Ausbruch', goal: 'Triff den Gegner mit einem Wurf ab 65 Grad, bevor der Vulkan spuckt.', hint: 'Nach vier Zügen fliegt der Brocken. Steil heißt viel Stärke und wenig Richtung.', options: { seed: 'VULKAN-Z4' }, hour: 21, weather: 'cloudy', limit: 3, check: win(e => steepness(e.angle) >= 65 && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'summit', title: 'Gipfelwind', goal: 'Triff den Gegner durch den Gipfelwind, mit einem Wurf ab 60 Grad.', hint: 'Oben weht es anders als unten. Miss mit dem ersten Wurf, wie weit er dich versetzt.', options: { seed: 'BERGE-Z1' }, aloft: true, hour: 8, weather: 'clear', limit: 4, check: win(e => steepness(e.angle) >= 60 && e.kind === 'hit'), stars: stars(2, 3) },
    { id: 'grand', title: 'Großmeister', goal: 'Triff im Gewitter mit dem Flummi nach einem Abpraller. Drei Würfe, keine Hilfe.', hint: 'Bei Regen springt der Flummi schwächer. Komm steil und nur wenig zu kurz.', options: { seed: 'URWALD-Z1', aimAssist: false }, unaided: true, hour: 23, weather: 'storm', limit: 3, ammo: { bouncer: 3 }, check: win(e => e.type === 'bouncer' && e.bounced), stars: stars(2, 3) }
  ];
  const find = mission => typeof mission === 'string' ? list.find(m => m.id === mission) : mission;
  function create(id) {
    const m = find(id); if (!m) return null;
    const game = new engine.Game3D({ names: ['Spieler 1', 'Ziel'], target: 1, cpu: null, ...m.options }, () => .5);
    // One city for everybody: only light, sky and stock differ from the same code in a normal match.
    game.weather = m.weather; game.setDayHour(m.hour); game.turn = 0; game.mission = { id: m.id, log: [], event: game.eventId, ...(m.aloft && { aloft: true }) };
    game.ammo = [{ heavy: 1, split: 1, bouncer: 1, ...m.ammo }, { heavy: 0, split: 0, bouncer: 0 }]; game.setAim(45, 0);
    return game;
  }
  /* To be called whenever a turn has ended (calling it more often does no harm). Adds the turn to the log and returns
     { status, throws, left, limit, stars, text }. */
  function track(game, mission = game.mission?.id) {
    const m = find(mission), run = game.mission; if (!m || !run || run.id !== m.id) return null;
    const busy = ['flying', 'jumping', 'impact', 'erupting'].includes(game.phase), { log } = run;
    if (!busy && game.turns[0] > log.length) {
      const news = game.events.filter(e => e.id > run.event), h = game.history[0]; run.event = game.eventId;
      const seen = [...new Set(news.map(e => e.type === 'bounce' && e.surface === 'leaves' ? 'leaves' : e.type === 'push' && e.slide && e.player === 1 ? 'slide' : e.type).filter(type => ['gastank', 'leaves', 'slide', 'crate'].includes(type)))], floors = game.stats[0].floors;
      if (game.throws[0] > throwsOf(log).length) {
        const ended = game.winner !== null, finisher = game.finisher;
        log.push({ type: h?.type || 'normal', angle: h?.angle ?? 0, hit: ended && game.winner === 0, own: ended && game.winner === 1, reason: game.winReason, kind: finisher?.kind ?? null, bounced: Boolean(h?.bounced), floors, topples: news.filter(e => e.type === 'topple').map(e => e.building), seen });
      } else log.push({ jump: true, floors, seen });
    }
    const throws = throwsOf(log).length; let status = log.length ? m.check(log) : 'open';
    if (status === 'open' && throws >= m.limit) status = 'failed';
    const e = last(log), text = status === 'done' ? 'Auftrag erfüllt!' : status === 'open' ? `Wurf ${throws + 1} von ${m.limit}${m.progress ? ` · ${m.progress(log)}` : ''}` : e.own ? 'Selbst getroffen.' : e.hit ? `Getroffen, aber nicht wie verlangt: ${m.goal}` : 'Keine Würfe mehr.';
    return { status, throws, left: Math.max(0, m.limit - throws), limit: m.limit, stars: status === 'done' ? m.stars({ throws, log }) : 0, text, ...(m.progress && { progress: m.progress(log) }) };
  }
  const api = { list, create, track };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Missions3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
