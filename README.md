# GORILLAS .BAS

Eine spielbare, deutsche Web-Hommage an QBasic Gorillas mit vier Spielweisen, Classic, 2D, 3D und Bananapolis: zwei lokale Spieler (in Bananapolis auch gegen den Computer), eine zufällige Hochhaus-Skyline und explosive Bananen. HTML, CSS und JavaScript, ohne Framework, Installation, externe Schriftarten oder Build-Schritt.

## Starten

**Am einfachsten:** `index.html` im Browser öffnen. Das Spiel funktioniert auch direkt per `file://` und offline.

Alternativ mit Python 3 im Projektordner:

```sh
cd /Users/tblum/tbdev/gorilla.bas
python3 -m http.server 8080 --bind 127.0.0.1
```

Dann [http://127.0.0.1:8080](http://127.0.0.1:8080) öffnen. Der lokale Server endet mit `Ctrl+C`.

## Selbst hosten

Diese einundvierzig Dateien samt den Unterordnern `3d/` und `fonts/` gemeinsam in einen Ordner auf einem beliebigen statischen Webserver hochladen:

```text
index.html
style.css
start-dialog.css
bananapolis.css
fonts/bricolage-grotesque.woff2
fonts/figtree.woff2
fonts/OFL.txt
welcome.js
engine.js
engine3d.js
missions3d.js
rocket3d.js
lands3d.js
view3d.js
sky3d.js
effects3d.js
wonders3d.js
city3d.js
gorilla3d.js
sound.js
sound3d.js
visuals.js
scenery.js
finale.js
game.js
classic-font.js
classic.js
classic-ui.js
classic-sound.js
favicon.svg
3d/index.html
3d/style.css
3d/start-dialog.css
3d/welcome.js
3d/engine3d.js
3d/view3d.js
3d/city3d.js
3d/gorilla3d.js
3d/sound.js
3d/finale.js
3d/game.js
```

Die Startdatei ist `index.html`. Auch ein Unterordner funktioniert, da alle Assets relativ verlinkt sind. Kein Backend und keine Datenbank nötig. JavaScript-Dateien müssen als JavaScript ausgeliefert werden; normale Webserver tun das automatisch. `tests/` und diese Anleitung müssen nicht veröffentlicht werden.

### Veröffentlichung mit Coolify

Die öffentliche Adresse ist [gorillas.sparebytes.dev](https://gorillas.sparebytes.dev). Das Coolify-Projekt und die Anwendung heißen `gorillas.bas`; das GitHub-Repository heißt `toblum/gorilla.bas`.

Jeder Push auf `main` löst über die vorhandene GitHub-App einen Build in Coolify aus. Nixpacks führt `npm test && npm run build` aus; anschließend liefert Nginx ausschließlich das Verzeichnis `/dist` über HTTPS aus. Für Pull Requests von Repository-Inhabern, Mitgliedern und Collaborators erstellt Coolify automatisch eine isolierte Vorschau unter `https://<PR-NUMMER>.gorillas.sparebytes.dev`; Fork-PRs fremder Personen werden nicht automatisch ausgeführt.

Der Build benötigt Node.js 22 oder neuer und kopiert nur die einundvierzig Spieldateien. Die Version aus `package.json` und die kurze Commit-ID erscheinen im Footer; `/version.json` enthält beide Werte maschinenlesbar. Dafür muss in Coolify unter **Advanced → Source commit availability** die Option **Available during build** gesetzt sein. Lokal lässt sich die Ausgabe mit `npm run build` erzeugen. Ohne Build bleibt der direkte Dateistart möglich.

## Neu in Version 2.5: Fünf Länder, dreißig Fundstücke

Dieser Abschnitt beschreibt Bananapolis und geht älteren Abschnitten vor. Startmenü, Classic, 2D und das einfache 3D bleiben, wie sie waren.

- **Fünf neue Stadttypen,** jeder mit eigener Landschaft, eigenen Häusern, eigenem Wetter und einer Regel, die ins Spiel eingreift:
  - **Wüstenstadt:** Der Wind behält seine Richtung und schwillt alle zwei Züge an. Der nächste Schritt steht am Kompass.
  - **Urwaldstadt:** Das Blätterdach der Waldparks lässt jede Banane einmal abfedern.
  - **Bergstadt:** Der Höhenwind beginnt als Gipfelwind schon bei 230 statt 380 m.
  - **Polarstadt:** Auf vereisten Dächern rutscht ein Gorilla nach jedem nahen Einschlag. Zwei Beinahetreffer können reichen.
  - **Vulkaninsel:** Alle vier Züge schleudert der Vulkan einen Brocken in die Stadt. Das Haus, das er trifft, ist vorher markiert.
- **Stadttyp wählen:** Im Startdialog unter **Stadt** steht jeder der zehn Typen zur Wahl. Zufällig bleibt die Vorgabe. Stadt-Codes solcher Städte tragen ihren Typ im Namen, zum Beispiel `WUESTE-K7QF2M`; ältere Codes führen weiter in dieselbe Stadt.
- **Wetter:** neu sind Gewitter und Sandsturm. Die Blitze sind weich und selten, bei reduzierter Bewegung bleiben sie aus.
- **Lava** fließt in Rinnen, die in den Hang geschnitten sind, statt darüber zu schweben.
- **Fundstücke:** In den Städten verstecken sich dreißig kleine Geschichten, je nach Typ, Tageszeit und Wetter andere. Heranzoomen, anklicken, sammeln. Der Knopf **Fundstücke** öffnet das Album mit Rätseln zu allem, was noch fehlt. Es bleibt in diesem Browser gespeichert.
- **Näher heran:** Mausrad, zwei Finger oder **+** führen bis an die Straße, und zwar zu dem Punkt unter dem Zeiger. Der nächste Wurf beginnt wieder in der gewohnten Ansicht.
- **Vierundzwanzig Aufträge:** Zwölf neue führen rund um die Welt und sind teils deutlich kniffliger. Jeder ist nachweislich lösbar, lässt Platz für kleine Fehler und mindestens einen Wurf Reserve.
- **Neues Gesicht:** Bananapolis hat eigene Schriften (Bricolage Grotesque und Figtree, beide unter der SIL Open Font License, Text in `fonts/OFL.txt`), einen dunklen Rahmen und ein helles Bedienfeld. Alles steht in `bananapolis.css` und gilt nur in diesem Modus.

**Version 2.5.2:** Gefundene Fundstücke bleiben ruhig, wenn eine neue Runde beginnt. Die Feuerspur des Zeitreise-Autos brennt nur direkt hinter ihm. Der Vulkan zählt auch Würfe ins Leere und Sprünge mit. Der Computer zielt im Stechen nicht mehr mit der Genauigkeit, die er sich im alten Wind erarbeitet hat, sondern etwa so gut wie zwischen dem zweiten und dritten Wurf einer Runde. Bei der letzten Banane ist er benommen und etwas unsicherer als sonst. Fundstücke lassen sich mit der Tastatur sammeln: in die Bildmitte holen und **Enter** drücken.

`lands3d.js` enthält Landschaft und Häuser der neuen Länder, `wonders3d.js` die Fundstücke.

## Neu in Version 2.4: Winter, Flugschule und Studioklang

- **Winter:** Etwa jede sechste Stadt liegt im Schnee, auf Dächern, Bäumen und Feldern, und bleibt es für das ganze Match. Unter **Wetter** lässt sich „Winter mit Schnee“ auch wählen, ebenso Klar, Bewölkt, Regen und Nebel. In Schnee springt der Flummi schwächer. Häuser und Wind eines Stadt-Codes bleiben gleich.
- **Stechen mit neuem Wind:** Trafen beide, dreht jetzt der Wind. Der letzte Wurf trifft also nicht einfach noch einmal, beide müssen neu zielen und haben dafür dieselben Bedingungen.
- **Flugschule:** Vor dem ersten Wurf begrüßt eine Karte über der Stadt. Danach werden Winkel, Stärke, Wurf und Korrektur an den echten Reglern geübt; jeder Schritt hakt sich selbst ab.
- **Klang:** Bananapolis hat ein eigenes Klangstudio (`sound3d.js`): geschichtete Explosionen, fallender Schutt, Gorillastimmen, Jubel, Musik zum Abflug und Hall zwischen den Häusern, alles im Browser erzeugt. Classic, 2D und das einfache 3D behalten ihre Lautsprechertöne.
- **Aufräumen:** Nach einem Einsturz löscht die Feuerwehr, dann tragen Bagger und Kipper den Schutt ab. Menschen kommen aus verschiedenen Haustüren und laufen durch die Stadt, statt sich an einer Stelle zu sammeln.
- **Schilder:** Läden heißen passend zum Viertel, und jeder Name kommt in einer Stadt nur einmal vor. Auf Dächern sitzen Menschen nur noch dort, wo es eine Terrasse gibt.
- **Abflug:** Die Rakete startet von einem freien Dach. Auch ein Auftrag mit drei Sternen endet mit dem Abflug.
- **Startdialog:** „Zu zweit hier“ oder „Allein gegen den Computer“ ist die erste Frage. Die roten Rahmen um gewählte Felder sind weg; wer mit der Tabulatortaste geht, sieht weiterhin einen ruhigen Rahmen.
- **Himmel:** Heißluftballons treiben um die Stadt, ein Zeppelin macht Rundflüge und ein kleines Flugzeug zieht ein Banner. Sie bleiben außerhalb der Stadt und stören keinen Wurf. Vögel ziehen in Schwärmen über die Dächer, statt an einer Stelle zu kreisen.
- **Ruhigeres Bild:** Straßen überlappen sich nicht mehr, Kreuzungen flackern nicht.

## Neu in Version 2.3: Bananapolis und das einfache 3D

Im Startdialog stehen vier Spielweisen: **Classic**, **2D**, **3D** und **Bananapolis**.

- **3D** ist der 3D-Modus aus Version 1.4, unverändert: Winkel, Richtung, Stärke, ein Treffer gewinnt. Er liegt als eigene Seite in `3d/`. Der Startdialog übergibt Namen und Regeln; **Neues Match** führt zurück, **×** dort zurück ins laufende Match. Neue Funktionen kommen nur in Bananapolis dazu.
- **Bananapolis** ist der erweiterte 3D-Modus mit Zerstörung, Sonderbananen, Aufträgen, Computergegner und Duell per Link. Ältere Abschnitte nennen ihn noch „3D-Modus“.
- **Abflug:** Nach dem Film des Tages springt der Sieger auf eine riesige Bananenrakete und hebt vom höchsten Dach ab, mit Feuerwerk über der eigenen Stadt und Kurs auf den Bananenmond. Hinter dem Ergebnis fliegt er weiter. **Weiter** überspringt alles; bei reduzierter Bewegung gibt es stattdessen ein Standbild.
- **Alte Matches:** Ein in Version 1.4 begonnenes 3D-Match läuft im selben Tab in **3D** weiter. Neuere Matches liegen unter einem eigenen Schlüssel, den Version 1.4 nicht überschreibt. Ohne Speicher im Browser startet **3D** trotzdem, nur das Fortsetzen nach dem Neuladen entfällt.

## Neu in Version 2.2: Höhenwind, hellere Nacht, klarer Einschlag

- **Höhenwind:** Über 380 m weht ein zweiter Wind, der nach jedem Wurf dreht. Würfe bis etwa 60° bleiben darunter. Steigt der eingestellte Wurf hinein, steht beim Kompass, wohin es ihn trägt, zum Beispiel „Höhenwind ~30 m rechts“. Das Profil zeigt die Grenze. Beim Stechen gilt für beide derselbe Höhenwind, in Aufträgen weht keiner.
- **Nacht:** Häuser, Dächer und Straßen sind auch bei Regen gut zu unterscheiden.
- **Einschlag:** Der Feuerball bleicht das Bild aus der Nähe nicht mehr aus; Gorilla und Schaden bleiben sichtbar.
- **Duell per Link:** Links aus älteren Versionen lassen sich nicht mehr öffnen, weil sich die Flugbahnen geändert haben.

## Neu in Version 2.1: Klarere Dachwahl und Ratschläge

- **Dachkarten** nennen, wofür ein Dach gut ist (Deckung, freie Bahn, riskant, Kiste), und die freien Wurfwinkel für beide Seiten. Steht ein Haus daneben, das darauf fallen kann, warnt die Karte.
- **Tipps** nennen die Richtung so, wie sie im Feld steht: „Richtung auf +4°“ statt „4° nach rechts“.
- **Stechen:** Wer die Stadt verfehlt, verliert gegen jeden Einschlag. Verfehlen sie beide, wird wiederholt.
- **Rissige Häuser:** Ein einmaliger Hinweis erklärt sie, auch ohne Zielhilfe.
- **Meldungen** halten Abstand zur Fehlwurfmarke. Auf dem Handy bleibt **Banane werfen** neben dem geöffneten **?** frei.

## Neu in Version 2.0: Eine Stadt. Ein Tag. Ein Duell.

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Eine Stadt:** Ein Match bleibt in derselben Stadt, und alle Schäden bleiben. Alte Krater, Ruinen und Schneisen werden Deckung oder Schussbahn. Nur wenn kein gutes Dach mehr übrig ist, ziehen beide um.
- **Ein Tag:** Jede Runde spielt später, die Entscheidung fällt in der Nacht. Die Uhrzeit steht neben der Runde. **Weiter** überspringt den Zeitraffer.
- **Dachwahl:** Vor jeder neuen Runde sucht sich jeder eines von bis zu drei Dächern aus, der Verlierer zuerst. Das geht mit den Pfeilen, den Tasten 1 bis 3 oder einem Klick auf das Dach.
- **Duell per Link:** Im Menü ein Duell beginnen, werfen, **Link kopieren** und verschicken. Das Gegenüber sieht den Wurf, antwortet und schickt einen Link zurück. Das ganze Match steckt hinter dem `#` der Adresse, das der Browser nicht an den Server überträgt. Beide brauchen dieselbe Spielversion. Beschädigte Links werden abgewiesen.
- **Kino:** Treffer und hauchdünne Fehlwürfe laufen kurz in Zeitlupe, **Weiter** überspringt sie. Bei reduzierter Bewegung entfallen Zeitlupe, Zeitraffer und Film.
- **Der Tag in 15 Sekunden:** Nach dem Match zeigt ein Film alle Würfe und Einstürze. **Bild speichern** legt das Schlussbild als PNG auf dem eigenen Gerät ab.
- **Neue Stadt je Runde** im Menü bringt den alten Ablauf zurück.

Dazu kommen Stechen und klarere Ratschläge:

- **Stechen:** Trifft auch die letzte Banane, stehen beide wieder auf und werfen noch je einmal mit der normalen Banane bei gleichem Wind. Ein Treffer schlägt jeden Fehlwurf, sonst gewinnt der nähere Einschlag. Nur bei Gleichstand geht es weiter, höchstens dreimal; dann bleibt es unentschieden, und die nächste Runde zählt doppelt.
- **Tipps für den Einstieg:** In den ersten beiden 3D-Runden dieses Browsers stehen Grad und Stärke zur Korrektur immer im Bedienfeld, danach nur mit **Zielhilfe**. Sie umfasst den Pfeil beim Einstellen, die Tipps und die Warnung vor kippenden Häusern.
- **Hindernisse:** Trifft ein Wurf ein Haus oder Vordach, steht immer dabei, was hilft: steiler, flacher, abreißen oder Flummi. Das gilt auch ohne Zielhilfe.
- **Vordach über dem Ziel** hat eine eigene Meldung. Solche Würfe zählen nicht als „Knappster Fehlwurf“.
- **Kisten:** Das **?** nennt ihren Inhalt. Ein Einschlag dicht daneben oder ein Sprung auf das Dach holt sie.
- **Sonderbananen** erklären ihre Wirkung beim Auswählen in einem Satz.
- **Ergebniskarte:** Sie passt in jedes Fenster. Die Statistik lässt sich darin scrollen, **Nächste Runde** bleibt sichtbar.
- **Handy:** Alle Tasten sind mindestens 40 × 32 Pixel groß, − und + liegen unter der Zahl.

## Neu in Version 1.10: Aufträge und eine einzige Meldung

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Aufträge:** zwölf kurze Aufgaben für eine Person, im Startdialog unter **Aufträge**. Jede hat eine feste Stadt, eine eigene Siegbedingung und eine begrenzte Zahl von Würfen. Je weniger Würfe, desto mehr Sterne (höchstens drei). Der Fortschritt bleibt in diesem Browser gespeichert.
- **Stadt des Tages:** allein ein Ziel mit möglichst wenigen Würfen treffen. Am selben Datum bekommen alle dieselbe Stadt; der Bestwert des Tages bleibt in diesem Browser. Unter **Stadt** im Startdialog gibt es die Tagesstadt weiterhin auch für ganze Matches.
- **Revanche:** Nach dem Match geht es in derselben oder in einer neuen Stadt weiter.
- **Vorrat fürs ganze Match:** Sonderbananen und Sprünge füllen sich nicht mehr jede Runde auf. Wer eine Runde verliert, bekommt ein Stück dazu und wählt es auf der Ergebniskarte. Ohne Wahl ist es das knappste.
- **Eine Meldung zur Zeit:** Im Spielfeld steht höchstens eine Nachricht. Was dein eigener Wurf verfehlt hat, steht im Bedienfeld.
- **Zielkreuz:** Neben der Fehlweite zeigt ein Punkt, wo die Banane gelandet ist. Die Mitte ist der Gegner, oben heißt zu weit. Unter jedem Regler steht der Wert des letzten Wurfs.
- **½ fein** stellt alle drei Regler auf halbe Schritte um; längeres Drücken läuft weiter. Die Anzeige neben der Stärke rechnet mit („½ ≈ 8 m“).
- **Replay nur, wenn es sich lohnt:** bei Treffern, Einstürzen und Fehlwürfen bis 15 m, auf dem Handy nie. Nach einem gewöhnlichen Fehlwurf geht es nach gut einer halben Sekunde weiter, und die Werte des nächsten Spielers stehen schon da.
- **Handy:** Über der Stadt liegen nur Wind, eine Meldung, der Knopf **Ansicht** und das Profil. Das **?** sitzt im Bedienfeld und erklärt Aufgabe, Viertel, Wind und Vorrat. Im Querformat liegt das Bedienfeld neben der Stadt.

## Neu in Version 1.9: Freier Blick und verlässliche Tipps

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Freies Spielfeld:** Die Einführung steht bei jeder Fensterbreite im Bedienfeld. Dort steht zu Beginn auch die Aufgabe in einer Zeile. Den ganzen Hinweis samt Viertel-Regel, Wetter und Stadt-Code öffnet nur noch das **?** neben dem Viertel. Er verdeckt keinen Gorilla; auf dem Handy liegt er über den Zahlenfeldern, die Wurftaste bleibt frei.
- **Startwerte** passen zu Entfernung und Aufgabe. Sie treffen nie von selbst.
- **Eine Stufe Stärke:** Neben dem Regler steht, wie viele Meter sie beim gewählten Winkel ausmacht, zum Beispiel „1 ≈ 16 m“.
- **Wind ohne Zielhilfe:** Hat er sich seit dem letzten eigenen Wurf geändert, steht dort zum Beispiel „Wind jetzt: ~20 m weiter nach links“.
- **„Weg frei“** erscheint nur, wenn der empfohlene Wurf wirklich durchkommt.
- **Ortsangaben:** Straße, Grünfläche, Platz, Strand, Trümmer, Vordach und Dachaufbauten haben eigene Meldungen.
- **„Knappster Fehlwurf“** zählt auch den Wurf mit, der die letzte Banane verspielt.
- **Computer:** Er überlegt, stellt ein und wirft in rund einer Sekunde, auf „leicht“ etwas langsamer. Ein laufendes Replay wartet er ab; **Weiter** überspringt es.

## Neu in Version 1.8: Doppelrunde und klare Hinweise

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Doppelrunde:** Nach einem Unentschieden zählt die nächste Runde zwei Punkte, bis jemand punktet. Das Punktfeld zeigt dann **DOPPELT ×2**. Der Punktestand endet am Siegziel.
- **Letzte Banane:** Der Getroffene wirft benommen. Nur ein Treffer am Körper zählt, Streifschüsse an den Armen nicht.
- **Windhilfe beim ersten Wurf:** Bei spürbarem Seitenwind steht in der Bedienleiste, wohin er trägt. Mit Zielhilfe kommen Meter und Grad zum Gegenhalten dazu.
- **Rissige Häuser** (mit Zielhilfe): Zielst du auf ein angeknackstes Haus, sagt die Bedienleiste, auf wen es kippt oder kippen würde.
- **Tipps nennen die Banane,** wenn du eine andere gewählt hast als beim letzten Wurf: „Mit Normal: 14° nach links“. Ist das Hindernis gefallen, steht dort „Weg frei“.
- **Ehrliche Meldungen:** Solange etwas einstürzt, nennt das Spiel keine Fehlweite, denn der Wurf kann noch gewinnen. „Knappster Fehlwurf“ zählt nur Würfe, die kein Hindernis aufgehalten hat.
- **Wetter wirkt ein wenig:** Bei Regen springt der Flummi schwächer. Nebel nimmt nur Sicht. Was gilt, steht im Hinweis zum Viertel (**?**).
- **Empfehlung:** Hilft ein bestimmtes Mittel bei der Aufgabe wirklich besser, nennt der Hinweis es, und ein Stern markiert den Knopf.
- **Karten:** Plan und Profil klappen während Flug und Replay ein. Unter **Ansicht** schaltet **Karten** zwischen auto, ein und aus um.
- **Handy:** Die Bedienleiste ist niedriger, die Einführung eine schmale Zeile. Die Wurftaste bleibt im Bild.

## Neu in Version 1.7: Springen und die letzte Banane

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Springen (J),** einmal je Runde statt eines Wurfs: **◀ ▶** oder ein Klick auf einen Marker wählt ein Nachbardach, **Enter** springt, **Esc** bricht ab. Danach ist der Gegner dran, und die alten Wurfwerte beider Spieler passen nicht mehr. Auch der Computer springt gelegentlich. Die Kamera schiebt **Umschalt + J** nach links; I, K und L bleiben gleich.
- **Letzte Banane:** Besiegt der Startspieler den anderen, bevor beide gleich oft am Zug waren, darf der Getroffene noch einmal werfen. Trifft auch er, steht es **unentschieden**: Niemand punktet, die nächste Stadt beginnt.
- **Weiter:** Leertaste, Enter oder der gelbe Knopf überspringen Replay, Denkpause des Computers und Jubel, sobald die Einschläge vorbei sind. Läuft beim eigenen Zug noch das Replay, beendet der erste Druck nur das Replay. Wer schon Werte geändert hat, wirft sofort.
- **Schnelles Spiel** im Startdialog: kein Replay, kurze Denkpausen, kurzer Jubel.
- **Kurze Einführung:** drei Hinweise vor dem ersten Wurf, einmal je Browser. Im Startdialog lässt sie sich ab- und wieder einschalten.
- **Korrekturtipps** rechnen mit dem aktuellen Wind und der gewählten Banane. Sie unterscheiden eigenes Vordach, eigenes Haus, Zielhaus und Turm im Weg. Beim Flummi zählt der erste Aufprall.
- **Schwer** driftet weniger und fliegt bei gleicher Stärke kürzer. Der Krater bleibt riesig.
- **Ruhigeres Spielfeld:** Höchstens eine große und eine kleine Meldung gleichzeitig. Sie weichen Wind, Karte, Replay und Gorillas aus. Auf sehr kleinen Schirmen entfällt die kleine Meldung; ihr Inhalt steht in der Bedienleiste.

## Neu in Version 1.6: Jede Runde eine andere Aufgabe

Dieser Abschnitt beschreibt den 3D-Modus und geht älteren Abschnitten vor. 2D und Classic spielen sich unverändert.

- **Aufgabe je Runde:** Ein Turm in der Mitte, ein Hochhaus vor dem Ziel, ein Vordach darüber oder eine Lücke zwischen zwei Türmen. Zu Rundenbeginn steht oben links kurz, worauf es ankommt; danach öffnet ein Klick auf das Viertel (**?**) den Hinweis wieder.
- **Viertel mit eigener Regel,** zum Beispiel Böen im Hafen: Der Kompass zeigt dort zusätzlich gestrichelt den Wind des nächsten Wurfs.
- **Türme kippen** nach mehreren Treffern in dieselbe Stelle, zur beschädigten Seite, und können Nachbarn mitreißen. Wer darunter steht, verliert die Runde.
- **Vier Bananen:** Normal (unbegrenzt), **Schwer** (Abrissbirne, riesiger Krater, kaum Wind), **Split** (teilt sich in drei, kleine Krater) und **Flummi** (prallt genau einmal ab). **B** wechselt, **1–4** wählt außerhalb der Zahlenfelder. Beim Auswählen erklärt eine Zeile die Sorte.
- **Tastatur nach Mausklick:** Nach einem Klick auf Sorte, Kamera oder Schalter gehen Leertaste, Pfeile, Q/E, B und 1–4 direkt weiter.
- **Halbe Schritte:** **Alt + Pfeil** (auch Alt + Q/E, Alt + Mausrad oder Alt beim Klick auf +/−) ändert um 0,5; Zahlenfelder nehmen Kommawerte an. Normale Schritte bleiben 1, mit Shift 5.
- **Korrekturtipp** (mit Zielhilfe) nennt ein Hindernis beim Namen („Turm im Weg: steiler oder abreißen“) und berücksichtigt, wenn du zwischen schwerer und anderer Banane wechselst.
- **Matchabschluss:** Das Finale zeigt die vollständige Statistik samt letztem Punkt, den entscheidenden Wurf und alle Auszeichnungen, etwa Scharfschütze, Abrissbirne, Kettenreaktion oder Um die Ecke. Es wartet auf eure Entscheidung: **Revanche** startet sofort mit denselben Einstellungen.
- **Aufgeräumtes Spielfeld:** Uhrzeit, Zoom, Flugspur, Verfolger und Höhenprofil liegen unter **Ansicht**. Das Menü ist anfangs zu und merkt sich seinen Zustand.
- **Tagesstadt:** Im Startdialog unter **Stadt** wählbar. Am selben Datum (Ortszeit des Geräts) spielen alle in denselben Städten. Jede Stadt hat einen **Stadt-Code**; er steht im Viertel-Hinweis, lässt sich kopieren und im Startdialog eingeben. Es gibt keine Rangliste und keine Übertragung ins Netz.
- **Uhrzeit:** Der Regler verschiebt auch die Sonne. Wer bei klarem Himmel hindurchwirft, lädt die Banane auf und reißt einen größeren Krater. Die Flugbahn bleibt gleich.

## Neu in Version 1.5: Die Stadt spielt mit

Dieser Abschnitt beschreibt den 3D-Modus. 2D und Classic spielen sich unverändert. Wo ältere Abschnitte zu 3D abweichen, gilt dieser; neuere gehen vor.

- **Jede Runde ein anderes Viertel:** Innenstadt, Hafen, Altstadt, Gartenstadt oder Industriegebiet, mit eigener Bebauung und eigenem Wetter. Das Wetter ist nur Optik. Startdächer und Abstand wechseln; meist steht ein Turm im Weg.
- **Statik:** Unterhöhlte Türme stürzen ein. Ein Gorilla ohne Dach fällt; ab sechs Etagen verliert er die Runde, sonst spielt er tiefer weiter.
- **Dächer und Höfe:** Gastanks explodieren in Ketten, Wassertanks reißen Etagen auf, Kräne kippen um. Kisten und das Luftschiff bringen Spezialbananen. Kran und Luftschiff rücken nach jedem Wurf um einen festen Schritt weiter.
- **Drei Bananen:** Normal (unbegrenzt), **Schwer** (großer Krater, halber Windeinfluss) und **Split** (teilt sich am höchsten Punkt in drei). Von beiden Spezialbananen gibt es pro Runde eine. **B** wechselt die Sorte, **1–3** wählt sie außerhalb der Zahlenfelder.
- **Richtung 0° zeigt genau zum Gegner.** Plus ist rechts, minus links, aus Sicht des Werfers.
- **Klare Rückmeldung:** Nach einem Fehlwurf steht im Spielfeld und in der Bedienleiste zum Beispiel „38 m zu kurz · 12 m links“ (Meter = Einheiten der Spielwelt). Mit Zielhilfe kommt ein Korrekturtipp dazu. **Flugspur** zeigt die letzte eigene Flugbahn, **Verfolger** lässt die Kamera der Banane folgen; beides ist abschaltbar.
- **Wind** erscheint als Pfeil relativ zur Kamera, dazu als Rücken- oder Gegenwind und Seitenwind entlang der Linie zum Gegner.
- **Direktes Zielen:** **+ / −** gedrückt halten, auf einer Zahl seitlich ziehen oder den eigenen Gorilla greifen und ziehen (seitlich Richtung, hoch und runter Winkel). Tastatur und Zahleneingabe bleiben.
- **Computergegner** in drei Stärken, wählbar im Startdialog. Er übernimmt Spieler 2, denkt kurz nach und stellt seine Werte sichtbar ein; Eingaben sind so lange gesperrt. Ein Neuladen setzt seinen Zug fort.
- **Matchstatistik** nach jeder Runde: Würfe, bester Beinahetreffer, zerstörte Etagen.
- **Klang:** Explosionen, Einstürze, Wasser, Gas und Kran klingen räumlich, dazu eine leise Umgebung aus Wind, Verkehr, Meer und Regen. **Ton aus** schaltet alles ab.
- **Größeres Spielfeld:** Die Stadt füllt die Fensterhöhe, die Bedienleiste bleibt sichtbar. Auf dem Handy liegen Uhrzeit und Kamera unter **Ansicht**.
- Der Uhrzeitregler ändert Licht, Himmel und den Sonnenstand, nie die Flugbahn. Die Physik rechnet in festen Schritten und läuft auch bei niedriger Bildrate in Echtzeit. Gespeicherte 3D-Matches älterer Versionen beginnen neu.

`sky3d.js` zeichnet Himmel und Wetter, `effects3d.js` Einstürze, Rauch und Partikel. `tests/ui.test.js` prüft Rückmeldungen, Windanzeige, Statistik und Klänge.

## Neu in Version 1.4: Classic

**Classic** steht im Startdialog neben 2D und 3D zur Auswahl. Dieser eigenständige Port folgt dem EGA-Pfad des Microsoft-Originals von 1990: 640 × 350 Pixel, originale Palette, 8×14-Bitmap-Schrift, gezeichnete Gorilla-Posen, Bananen-DATA und PC-Lautsprecher-Notenfolgen. Die bisherigen Modi behalten ihre erweiterten Regeln und Darstellung.

Classic spielt eine **feste Gesamtzahl von Runden** (Standard 3), nicht „zuerst 3 Siege“. Namen haben höchstens 10 Zeichen. Nach Titelbildschirm und P/V-Auswahl wird erst **Angle**, dann **Velocity** eingegeben, jeweils mit Enter bestätigt. Beide Werte erlauben 0–360 einschließlich Dezimalpunkt; Velocity wird intern wie in QBasic ganzzahlig gerundet. Leere Eingabe zählt als 0. Nach Treffer und Jubel beginnt die nächste Runde automatisch; abschließend erscheint der originale GAME-OVER-Punktestand. Es kann ein Unentschieden geben.

Die Flugrechnung verwendet die ursprünglichen Zeitschritte und POINT-Kollisionsabfragen; Darstellung und Kollision teilen denselben Bildspeicher. Die Sonne reagiert nur optisch. Gebäudekrater bleiben konstant. Classic enthält keine Zielhilfe, Sonnenverstärkung, Flugspur, Kameras, Replay, Dekorationen oder Mondfinale. „Neues Match“ öffnet die gemeinsame Moduswahl; Classic-Einstellungen bleiben beim Neuladen erhalten, eine laufende Partie wird nicht fortgesetzt.

**Validierung:** Die reproduzierte Originalszene stimmt in **allen 224.000 Pixeln** mit dem unabhängigen QBasic-Screenshot überein. `npm test` umfasst zusätzlich 18 Classic-Engine-Prüfungen für Grafik, Rundenzahl, Eingaben, Selbst-/Gegnertreffer, Sonnenkontakt, Bananen, Originalkollision und Krater. `tests/classic.html` zeigt den direkten Screenshotvergleich und mobile Ansichten. `tests/classic-audio.html` misst die Browser-Tonausgabe und bietet Hörproben. Weitere Tests sichern Originalnoten, QBasic-Oktaven, Intro-Puffer, Stummschaltung und den GAME-OVER-Button ab. Quellen, Testmethode und die Grenzen bei Animationszeiten/Audio stehen in [reference/README.md](reference/README.md). Der Pixelvergleich bestätigt diese statische Szene; eine vollständige DOS-Emulation ist Classic nicht.

## Neu in Version 1.3.3

- Das Einschlag-Replay läuft eine Sekunde länger; die Explosion wird entsprechend langsamer abgespielt. Auch vor dem Match-Finale darf es vollständig auslaufen.
- Über **Startmenü** (oben rechts, auf jeder Ergebniskarte, in der Auftragsliste und beim Verschicken eines Duells) geht es jederzeit zurück; ein laufendes Match wird erst nach einer Rückfrage beendet. Ein neues Match behält Punkteziel und Gravitation bei. Die Wurfwerte im Spiel werden zurückgesetzt: Winkel **45°**, Stärke **65**, Richtung **0°**. Beide Kameraansichten starten neu. Namen, Zielhilfe und Replay-Auswahl bleiben ebenfalls erhalten.

## Neu in Version 1.3.2

- Das Einschlag-Replay läuft eine Sekunde länger; die Explosion wird entsprechend langsamer abgespielt. Auch vor dem Match-Finale darf es vollständig auslaufen.

## Neu in Version 1.3: Persönliche Kamera und Einschlag-Replay

- Auf zwei intakten Dächern ohne Gorilla stehen **eine Fahne und eine Windhose**, um 10 % verkleinert; mindestens eine davon befindet sich zwischen beiden Gorillas. **Eine weitere Fahne und eine weitere Windhose** stehen am Strand. Alle vier reagieren auf denselben tatsächlichen Wind; bei Windstille hängen sie herunter.
- Die Kamera startet leicht erhöht hinter dem aktiven Gorilla und blickt über ihn zum Gegner. Beim Zugwechsel führt eine 1,4 Sekunden lange Kamerafahrt zur Ansicht des anderen Spielers. Eigene Drehungen und Zoomstufen sowie die gewählte Übersicht bleiben pro Spieler gespeichert, auch nach Neuladen. Neue Runden passen den Blickpunkt an die neuen Dachhöhen an. **Am Wurf** stellt die Ansicht hinter dem aktuellen Gorilla wieder her; **Übersicht** zeigt das Stadtpanorama. Beide Wechsel sind weich, direkte Mausbewegungen können eine Kamerafahrt übernehmen.
- **Einschlag-Replay** ist im 3D-Startdialog standardmäßig eingeschaltet. Nach einem Treffer erscheint oben rechts der echte letzte Flugabschnitt mit Explosion und Krater als vergrößerte Zeitlupe. Die Aufnahme verwendet die tatsächliche Flugbahn und den ursprünglichen Gebäudezustand bis zum Einschlag; sie verändert weder Physik noch Punkte. Das Fenster schließt automatisch, per × oder beim nächsten Wurf. Der nächste Spieler kann sofort weiterzielen. Bei reduzierter Bewegung zeigt es eine ruhige Nahaufnahme ohne Kamerafahrt und Flackern.
- Die Replay-Einstellung wird mit dem Match gespeichert. Bestehende Spielstände erhalten die eingeschaltete Voreinstellung. Bei geöffneten Einstellungen oder verborgenem Tab pausieren auch die Präsentationsübergänge.
- Das Replay nutzt denselben WebGL-Kontext. Ohne Replay sind es drei Zeichenaufrufe je Bild (Stadt, Stadtleben, Spieleffekte); währenddessen kommen zwei für die Nahaufnahme hinzu. Das dekorative Stadtleben wird in der Nahaufnahme ausgelassen. Ein zusätzlicher temporärer Stadtpuffer wird beim Schließen wieder freigegeben.

## Neu in Version 1.2.2: Mehr Stadt und grünes Umland

- Neue Städte umfassen **10 × 8 Blöcke**. Zwei äußere Ringe mit niedrigeren Gebäuden und Parks umgeben das zentrale Spielfeld.
- Dichtere Mischwälder mit Nadel- und Laubbäumen, Wiesen, Waldwegen, einem kleinen See mit Steg und Picknickplätzen sowie ein Strandpavillon mit Sonnendächern beleben das Umland. Die Landschaft bleibt gebündelte statische Geometrie.
- Jetzt stehen **zwei Windhosen auf den höchsten intakten Dächern** und **zwei verteilt am Strand**. Die Dach-Windhosen sind in allen Abmessungen um genau 10 % kleiner; die Strand-Windhosen behalten ihre Größe.
- Spielstände mit 24 oder 48 Blöcken bleiben erhalten. Die Stadt wächst beim nächsten Rundenstart oder neuen Match; das neue Umland und die neue Windhosenverteilung erscheinen auch bei bestehenden Städten.

## Neu in Version 1.2.1: Blickrichtung und Wind im Stadtbild

- Gorillas drehen ihren ganzen Körper passend zum gewählten Wurf, auch ohne Zielhilfe. Der wartende Gorilla schaut zum Gegner; der neutrale Startwert für die Richtung ist 0°. Die gedrehten Trefferflächen entsprechen der Körperausrichtung. Während des Flugs bleibt die Wurfrichtung erhalten.
- Die Sonne bekommt zwölf räumliche Strahlen, lächelnde Augen und einen gebogenen Mund. Das Gesicht bleibt aus allen Kamerarichtungen lesbar; Sonnenkontakt wechselt kurz zum erstaunten Ausdruck.
- Neue Runden haben **8 × 6 statt 6 × 4 Blöcke**. Ein zusätzlicher äußerer Ring mit niedrigeren Häusern und Parks umgibt die Startdächer. Strand, Promenade und Anleger wachsen mit; ein weiter Küstenboden mit Bäumen und atmosphärischem Dunst ersetzt die kleine Plattform.
- Auf den **drei höchsten noch vorhandenen Dächern** und **am Strand** stehen rot-weiße Windhosen. Die schmalen Enden zeigen dorthin, wohin der Wind weht. Stärkerer Wind streckt die Stoffröhren, schwacher Wind lässt sie absinken, Windstille lässt sie senkrecht hängen. Bei reduzierter Bewegung bleiben sie ohne Flattern korrekt ausgerichtet.
- Vorhandene Spielstände behalten ihre bisherige Stadt und Punkte. Der größere Blockring erscheint mit der nächsten Runde oder einem neuen Match.

## Neu in Version 1.2: Die dritte Dimension

Im Startdialog lässt sich zwischen **2D / Der Klassiker** und **3D / Die ganze Stadt** wählen. Über **Startmenü** kann jederzeit ein Match im anderen Modus begonnen werden. Namen, Punkteziel, Gravitation und Zielhilfe werden dabei übernommen; ein gestartetes neues Match setzt die Punkte zurück. Die vorhandene 2D-Spielphysik bleibt unverändert.

Die 3D-Version zeigt ein dreidimensionales Stadtviertel im Diorama-Stil: unterschiedlich große und hohe Häuser, Straßen mit Fahrbahnmarkierungen und Autos, verbundene Grünflächen mit Bäumen, einen Brunnenplatz sowie eine Uferpromenade mit Bänken, Anleger und Boot. Die Gorillas haben gerundete, weich schattierte Körper mit breiten Schultern, langen Armen, Knöcheln und ausgeprägten Brauen. Orange und Mint bleiben als Spielerfarben erhalten. Im Wartezustand atmen und wippen sie, blinzeln gelegentlich und bewegen Kopf und Arme. Beim weich eingeblendeten Jubel hüpfen sie und heben abwechselnd die Füße. Die Brust folgt als zusammenhängende Muskelpartie dem Oberkörper; Rückenzeichnung und kurze Fellsträhnen strukturieren die Rückansicht. Ein auslaufender Überkopfwurf bewegt Schultern und Ellbogen kontinuierlich. Pause hält die Bewegung an, reduzierte Bewegung zeigt feste Posen. Nachts wirken die Gorillas als dezente Lichtquellen: Dachflächen, Fahnen und andere nahe Objekte erhalten spielerfarbenes Licht mit weichem Entfernungsabfall und abhängig von ihrer Oberflächenausrichtung. Ein kleiner Eigenlichtanteil hält den Gorilla erkennbar; ein sichtbarer Leuchtsaum entfällt. Classic und 2D behalten ihre Pixelgrafik. Die neuen Körper sind reine Darstellung: Trefferflächen, Flugbahn und Spielstände bleiben unverändert. Die fliegende Banane ist sanft selbstleuchtend und beleuchtet kurz ihre unmittelbare Umgebung. Ihre gedrehte Form bleibt ohne umhüllende Lichtkugel sichtbar.

Gebäude und Gorillas sind echte räumliche Geometrie; die Kamera lässt sich frei um die Stadt drehen. Fassaden tragen wechselnde Leuchtreklamen mit verschiedenen Namen und Farben, auch an Seitenwänden und in unterschiedlichen Höhen. Unbesetzte Dächer zeigen je nach Haus Glasaufbauten, Dachgärten, Solarpaneele, Wassertanks oder Lüftungsanlagen.

- **Winkel** bestimmt die Höhe des Wurfs, **Stärke** die Geschwindigkeit. Beide behalten ihren bisherigen Bereich von 0 bis 360.
- **Richtung** ist der zusätzliche horizontale Winkel von −180° bis +180°. Seit Version 1.5 zeigt 0° genau zum Gegner. Positive Werte drehen aus der Ausgangsrichtung des jeweiligen Gorillas nach rechts, negative nach links. Die Kamera ändert diese Bezugspunkte nicht.
- **Q / E** verändern die Richtung; **Shift** vergrößert den Schritt auf 5°. Mausrad und direkte Zahleneingabe funktionieren für alle drei Wurffelder. Die bestehenden Pfeiltasten sowie Enter und Leertaste bleiben erhalten.
- **Linksziehen** mit Maus oder Ziehen mit Finger dreht die Kamera, das Mausrad zoomt. **Rechtsziehen** oder **Shift + Linksziehen** verschiebt den Blickpunkt über die Stadt; **I / J / K / L** bewegen ihn bei fokussiertem Spielfeld vorwärts, links, rückwärts und rechts. Die Verschiebung bleibt pro Spieler und nach Neuladen gespeichert. **Übersicht** setzt die Kamera zurück, **Am Wurf** zeigt die Stadt aus Richtung des aktiven Gorillas. Die Schaltflächen **+ / −** zoomen auch auf Touchscreens. Bei fokussiertem Spielfeld funktionieren **A / D**, **+ / −** und **Pos1**.
- Der **Stadtplan** hat Norden oben. Er zeigt beide Gorillas, die Banane und die gewählte horizontale Richtung. Er bleibt von der Kamera unabhängig. Bei eingeschalteter Zielhilfe zeigt zusätzlich ein räumlicher Pfeil am Gorilla Winkel, Richtung und Stärke.
- **Wind** wirkt in beiden horizontalen Achsen. `O` steht für Osten, `S` für Süden; negative Werte stehen für Westen beziehungsweise Norden. Gravitation wirkt nach unten.
- Einschläge entfernen dauerhaft kleine Bausteine aus der Gebäudegeometrie. Darstellung und Kollision verwenden dieselben belegten Zellen; die Löcher lassen weitere Bananen passieren. Der Explosionsradius berücksichtigt Geschwindigkeit und Wind in allen drei Achsen. Die Sonne ist ein durchfliegbares räumliches Ziel und gibt 60 % mehr Explosionsradius.
- Direkte Treffer, Selbsttreffer, Spielerwechsel, Jubel, Punkte und das gemeinsame Bananenmond-Finale folgen denselben Regeln wie in 2D. Gorillas bleiben auf ihrer Ausgangshöhe, auch wenn das Dach beschädigt wird. Bäume, Autos, Bänke, Dachaufbauten und Boote sind Kulisse; Gebäude und Boden sind Hindernisse.
- Der Modus, die komplette beschädigte Stadt, Wind, Richtungswerte und laufende Würfe werden in der Browser-Session gespeichert. Einstellungen und inaktive Browser-Tabs pausieren die Physik. Kamerabewegung und Zoom beeinflussen die Physik nicht.

Die Mausbelegung folgt einer Objekt-/Orbitansicht: links drehen, rechts oder Shift+links verschieben. Das entspricht [Three.js OrbitControls](https://threejs.org/docs/pages/OrbitControls.html); [MapControls](https://threejs.org/docs/pages/MapControls.html) vertauscht diese Tasten für Kartenansichten. Die bestehende, auf die Gorillas gerichtete Kamera bleibt deshalb bei der Orbit-Belegung (Recherche: 21.09.2026).

`gorilla3d.js` hält die gerundeten Körperteile pro Spieler im Speicher und transformiert nur die Gelenke; sie bleiben im vorhandenen Zeichenaufruf für Spieleffekte. `tests/gorilla3d.html` bietet Nahansichten für Atmung, Wurf, Jubel, Nachtlicht und Pause.

`engine3d.js` ergänzt die unabhängige Spielphysik; `city3d.js` zeichnet mit WebGL ohne Bibliotheken, externe Assets oder Netzwerkanfragen. Statische Stadtgeometrie wird nur nach Rundenwechsel oder Schäden neu hochgeladen; Stadt, dekoratives Stadtleben und Spieleffekte benötigen zusammen drei Zeichenaufrufe pro Bild. Die Renderauflösung ist auf den Faktor 1,75 begrenzt. Bei fehlendem WebGL zeigt die Moduswahl einen Hinweis; 2D bleibt verfügbar. Die Seite funktioniert weiterhin ohne Build direkt per `file://`.

### Dezentes Stadtleben

18 Fahrzeuge (Autos, Taxis und Busse) folgen festen Fahrspuren, zwei Boote fahren vor der Küste, fünf Menschen spazieren auf der Promenade und ein Zeppelin zieht hinter der Skyline vorbei. Strandliegen, Sonnenschirme und Badegäste ergänzen den Strand. Jede neue Runde erhält eine zufällige Uhrzeit zwischen Sonnenaufgang und Sonnenuntergang (05:30–19:00 in Fünf-Minuten-Schritten). Manuell ist der gesamte 24-Stunden-Tag von 00:00 bis 23:55 wählbar; Nachtzeiten werden nicht automatisch ausgelost. Nachts liegt die Sonne unter dem Horizont, das Sonnenlicht entfällt und kühles Umgebungslicht hält die Stadt mit ihren eingeschalteten Leuchten erkennbar. Im Spielfeld steht die Uhrzeit über den Kameratasten. Der dortige Schieberegler ändert die Beleuchtung live, auch mit den Pfeiltasten sowie Pos1/Ende. Sonnenstand, Lichtfarbe, Himmel, Wasserreflex und Fensterbelegung passen zusammen; die sichtbare Sonne und ihr Trefferbereich verwenden dieselbe Position. Die Uhrzeit verwendet einen eigenen Zufallsaufruf unabhängig vom Spielzufall. Der Spielstand enthält die gewählte Uhrzeit; beim Neuladen der Spielseite bleibt sie unverändert erhalten, auch nach manueller Nachtwahl.

Noch stärkeres indirektes Umgebungslicht und ein geringerer Anteil direkten Sonnenlichts halten auch die abgewandten Fassaden erkennbar, ohne den Sonnenstand oder die Gebäudeschatten zu verlieren. Bei Sonnenauf- und -untergang schalten Straßen- und Promenadenlaternen, Hauseingangsleuchten, Scheinwerfer und Rücklichter der Fahrzeuge sowie Positionslichter der Boote ein. Kleine, weich auslaufende Lichtflächen beleuchten den Boden unter Laternen, an Eingängen und vor Fahrzeugen. Tagsüber bleiben diese Flächen unsichtbar. Die Lichtquellen nutzen die vorhandenen Stadt- und Fahrzeugpuffer; es gibt keine zusätzlichen Zeichenaufrufe oder Schattenkarten je Lampe. Die Lichtflächen sind eine günstige Darstellung, keine vollständige Simulation lokaler Lichtausbreitung.

Eine zwischengespeicherte Schattenkarte bildet Gebäude, Dachdetails, Bäume und Schäden auf Straßen, Fassaden und Grünflächen ab. Neun Tiefenvergleiche glätten die Schattenränder. Die Karte (1024 × 1024, RGBA plus 16-Bit-Tiefe, ca. 6 MiB) wird beim Stadtaufbau, nach Schäden oder bei einer veränderten Uhrzeit aktualisiert: ein zusätzlicher Zeichenaufruf in diesen Bildern, weiterhin drei in normalen Bildern. Bewegte Dekoration wirft keine eigenen Schatten. Ohne ausreichende Shader-Präzision oder vollständiges Schattenziel bleibt die direkte Beleuchtung nutzbar. Im Replay wird vor dem Einschlag nur die direkte Beleuchtung verwendet, damit der neue Krater keinen Schatten auf den alten Gebäudezustand wirft.

Ab 22 Uhr gehen nach und nach mehr Wohnungslichter aus; zwischen 2 und 4 Uhr bleibt nur etwa ein Fünftel der abendlichen Fensterbeleuchtung an. Zum Morgen steigt die Belegung wieder. Straßenlaternen, Fahrzeuglichter und sanft wechselnde Neon-Schilder bleiben eingeschaltet. Größere Lichtflächen, zusätzliche Hauseingangsleuchten und das spielerfarbene Licht der Gorillas auf nahen Flächen machen die Nacht besser lesbar. Explosionen besitzen bei Tag und Nacht einen hellen Kern, einen expandierenden Feuerring, leuchtende Funken und einen lokal begrenzten, rasch abklingenden Lichtschein auf benachbarten Flächen. Der zusätzliche Blitz entfällt bei reduzierter Bewegung; Replay und Hauptansicht verwenden jeweils ihr eigenes Explosionsalter. Alle Effekte bleiben in den vorhandenen Zeichenaufrufen.

Fenster verwenden unabhängige, deterministische Belegungen je Fensterfläche statt periodischer Zeilenmuster. Einzelne Fenster wechseln mit versetzten Intervallen von 28–90 Sekunden sanft ihre Beleuchtung; in der Dämmerung sind mehr belegt als mittags. Pause und reduzierte Bewegung frieren diese Wechsel ohne Aufholsprung ein. Beim Verschieben des Uhrzeitreglers ändern sich Lichtwerte und Schattenkarte, ohne die Stadtgeometrie neu aufzubauen. Dafür sind weder zusätzliche Geometrie-Uploads noch Zeichenaufrufe nötig. Der Nebel beginnt erst außerhalb der Stadt und hängt nicht mehr vom Kameraabstand ab.

Außerhalb der Stadt setzen bewaldete Hügel, Weiden und kleine Höfe die Landschaft fort; alles bleibt statische Geometrie.

Die Dekoration beeinflusst weder Kollisionen noch Spielzufall, Punkte oder gespeicherte Matches. Es gibt keine Verkehrssimulation: Fahrzeuge folgen getrennten Rundkursen beziehungsweise entfernten Ein- und Ausfahrten. Pause und reduzierte Bewegung frieren das Stadtleben ohne Nachholsprung ein. Gebäudezerstörung erzeugt keine neuen Akteure. Die Routen berücksichtigen auch die kleineren Stadtgrundrisse älterer 24- und 48-Block-Spielstände.

Die 26 Akteure teilen sich einen wiederverwendeten GPU-Puffer mit 3.424 Dreiecken und genau einem zusätzlichen Zeichenaufruf. Modelle werden einmal erzeugt; pro Bild werden nur ihre Positionen und Normalen in einem vorhandenen Array aktualisiert. Im Stillstand entfallen auch diese Uploads. Es gibt keine neuen Bibliotheken, externen Grafikdateien oder Partikelsysteme.

`tests/ambient3d.html` bietet Nahansichten von Promenade, Skyline und Umland, Pause, reduzierte Bewegung, Rundenwechsel, Gebäudeschäden, einen Zeitsprung für Fensterwechsel und einen Vergleich mit ausgeschaltetem Stadtleben. Es zeigt CPU-Median, 95. Perzentil, Bildrate, Dreieckszahl, Puffer-Uploads, Tageszeit und Schattenaktualisierungen. Lokal im Codex-Browser wurden bei 60 FPS etwa 0,1 ms zusätzliche CPU-Zeit im Median und 0,2 ms im 95. Perzentil gemessen; dies ist keine Leistungsgarantie für andere Geräte.

### Prüfung der 3D-Erweiterung

`npm test` umfasst 110 Tests. Die zusätzlichen 3D-Tests prüfen unter anderem 100 Städte, räumliche Flugbahnen, beidseitige Treffer, Tiefenversatz, Wind in zwei Achsen, Kollisionen bei 20/60/144 FPS, durchfliegbare Schäden, Sonnenladung, Selbsttreffer, Matchende, Session-Wiederherstellung, gedrehte Trefferflächen, den äußeren Blockring und die Windanzeigerplatzierung, gespeicherte Kameraansichten, weiche Zugwechsel, unverfälschte Replay-Flugbahnen, alle fünf Sonnenpositionen, gespeicherte Tageszeiten, Fensteridentitäten und den Aktualisierungsrhythmus der Schatten.

`tests/spatial.html` prüft den Renderer mit einer reproduzierbaren Stadt, einem Krater und einem laufenden Wurf. Es zeigt WebGL-Fehlerstatus, Dreieckszahl und gemessene Frame-Zeiten. Die Messwerte gelten jeweils für den verwendeten Rechner und sind keine Garantie für andere Geräte. `tests/presentation3d.html` prüft Kameraperspektiven, reale Einschläge, Replay-Abbruch, reduzierte Bewegung und den Zeichenaufwand bei laufender Nahaufnahme. `tests/responsive3d.html` zeigt echte 320- und 390-Pixel-Iframes und prüft ihre Layoutbreite.

## Neu in Version 1.1

- Optionale Zielhilfe im Startbildschirm (standardmäßig aus): Der Pfeil am aktiven Gorilla zeigt den gewählten Winkel und die Wurfstärke, gespiegelt für Spieler 2. Die Einstellung bleibt beim Reload erhalten.
- Die Einschlagsgeschwindigkeit bestimmt den Kraterradius: etwa 8 bis 15 Pixel statt eines festen Radius. Fallbewegung und Wind zählen mit; direkte Gorillatreffer bleiben tödlich.
- Sonnenkontakt lädt die Banane einmalig auf: goldener Schein, Tonsignal und 20 % mehr Explosionsradius, ohne die Flugbahn zu verändern.
- Dekorativer Luftverkehr mit Pausen: Zeppelin 32 %, Ballon 26 %, Flugzeug 34 %, UFO 6 %, Papierflieger 2 % je Passage. UFOs sind schneller; ein kleiner Vogelschwarm ergänzt den Himmel. Die Objekte sind nicht kollidierbar und halten bei reduzierter Bewegung still.
- Die Zielhilfe beginnt im Körperzentrum, liegt hinter dem Gorilla und bleibt durch die reduzierte Transparenz unaufdringlich lesbar.

## Spielen

- Der animierte Willkommensbildschirm fragt Namen, gewonnene Runden zum Sieg und Gravitation ab. **Auf die Dächer!** startet das Match. Ihr spielt abwechselnd am selben Gerät: Orange ist Spieler 1, Mint ist Spieler 2. **Neues Match** öffnet die Einstellungen erneut.
- Das Mausrad über Winkel oder Stärke verändert den Wert und fokussiert das entsprechende Feld. **Shift** verändert den Wert in Fünferschritten.
- **Winkel** und **Stärke** eingeben, dann **Banane werfen** oder in einem Eingabefeld `Enter` drücken. `Tab` wechselt zwischen den Feldern.
- Alternativ: **↑ / ↓** erhöhen/verringern den Winkel, **→ / ←** erhöhen/verringern die Stärke. Mit **Shift** geht es in Fünferschritten. **Leertaste** wirft; Gedrückthalten löst keinen weiteren Wurf aus. Die Kürzel funktionieren im Spielfeld und in den Wurffeldern; im Einstellungsdialog bleibt die normale Tastatureingabe erhalten.
- Für beide Spieler zeigt **0° zum Gegner**, **90° senkrecht nach oben**. Winkel und Stärke erlauben jeweils ganze Zahlen von 0 bis 360. Zum Einstieg eignen sich etwa 45–65° und Stärke 60–85; Skyline und Wind entscheiden über den Treffer.
- Der Windpfeil wächst vom Mittelstrich nach links oder rechts. Seine Länge ist proportional zur Windstärke; die Zahl zeigt den genauen Wert. Bei Windstille verschwindet der Pfeil. Wind bleibt innerhalb einer Runde gleich. Die Gravitation zieht die Banane nach unten.
- Retro-Soundeffekte begleiten Würfe, Gebäudetreffer, Gorillatreffer, Fehlwürfe und Siege. **Ton an / Ton aus** schaltet sie um. Der Browser gibt Audio erst nach einer Spielaktion frei; die Töne entstehen lokal per Web Audio, ohne Audiodateien oder Downloads.
- Gebäude bekommen bleibende Löcher. Ein direkter Gorillatreffer bringt dem Gegner des getroffenen Gorillas einen Punkt – auch bei einem Selbsttreffer. Sehr geringe Stärke (0 oder 1) trifft den Werfer selbst.
- Nach einem Treffer startet **Nächste Runde** eine neue Skyline mit neuem Wind. Die Wurfreihenfolge wechselt weiter.
- Zuerst feiert der Sieger 2,4 Sekunden auf seinem Dach mit abwechselnd erhobenen Armen. Im anschließenden Ergebnisdialog jubelt er weiter. Explosionen zeigen einen kurzen Feuerball, aufsteigenden Rauch, Funken und fallende Trümmer. Bei aktivierter Systemoption „Bewegung reduzieren“ sind die Effekte zurückgenommen und die Siegerpose statisch.
- Wer das eingestellte Punkteziel zuerst erreicht, gewinnt. Danach hebt der Sieger in einer 20 Sekunden langen Bananen-Raumfahrt zum Mond ab. **Startmenü** oder **Escape** überspringt das Finale jederzeit. Anschließend erscheint automatisch der Startbildschirm mit den bisherigen Namen und Regeln; das nächste Match beginnt bei 0 : 0. Auch ein Reload während des Finales setzt dessen Fortschritt fort.
- Im Startbildschirm verändert das Mausrad das Rundenziel in Einerschritten und die Gravitation in 0,1-Schritten. **Shift** verfünffacht die Schritte. Das veränderte Feld erhält den Fokus.
- Einstellungen pausieren eine laufende Flugbahn. Beim Wechsel in einen anderen Browser-Tab pausiert das Spiel ebenfalls. Der aktuelle Zustand wird in `sessionStorage` gespeichert: Namen, Regeln, Punkte, Skyline mit Schäden und Fensterlichtern, Wind, Eingabewerte und eine laufende Flugbahn werden nach einem Reload wiederhergestellt. Eine neue Browser-Session beginnt mit dem Willkommensbildschirm. Wenn der Browser Speicherung blockiert, bleibt das Spiel ohne Speichern spielbar.
- Der Himmel zeigt einen warmen Sonnenuntergang mit langsam ziehenden Pixelwolken. Einzelne Fenster wechseln gelegentlich ihre Beleuchtung. Die Systemoption „Bewegung reduzieren“ hält diese Umgebungseffekte an.

Gravitation: Standard **9,8 m/s²**, einstellbar von **0,5 bis 30**. Punkteziel: **1 bis 99**, Standard **3**. Ein Wurf oberhalb des Bildschirms wird mit einem Pfeil angezeigt; weit außerhalb des sichtbaren Bereichs läuft die Flugzeit schneller ab.

## Originalmechanik und bewusste Anpassungen

Als Primärquelle dient der [Microsoft-Originalquelltext GORILLA.BAS (1990), archiviert in basic-samples](https://github.com/pmachapman/basic-samples/blob/master/QBASIC/GORILLA.BAS), insbesondere `MakeCityScape`, `PlaceGorillas`, `PlotShot`, `DoShot` und `PlayGame`.

Übernommen sind zufällige Gebäude, Gorillas auf dem zweiten oder dritten Haus vom Rand, Wind pro Skyline, Gravitation mit Erdstandard 9,8, gespiegelte Winkel des rechten Spielers, rotierende Banane, Gebäudekrater, Selbsttreffer und die durchfliegbare Sonne mit überrascht reagierendem Gesicht. Die Fluggleichungen entsprechen dem Originalprinzip: horizontale Beschleunigung durch `Wind / 5`, vertikale Beschleunigung durch Gravitation.

Die erweiterten Modi 2D und 3D sind neu implementiert und keine pixelgenaue Emulation; für die originalgetreue EGA-Variante steht Classic zur Verfügung. Sie nutzt eine eigene Palette und eigene Pixelgrafik, eine bildratenunabhängige Flugberechnung sowie durchgehende Kollisionsprüfung gegen eine Terrainmaske. In 2D fallen Gebäude und Gorillas nach Zerstörungen nicht herunter. Das gewünschte Matchziel bedeutet **„zuerst N Punkte“**; das Original spielte eine feste Anzahl von Runden. Netzwerkspiel, KI und zusätzliche Waffen sind nicht Bestandteil dieser ersten Version.

Pfeiltasten und Leertaste sind eine Komfortbedienung dieser Web-Version. Im recherchierten QBasic-Quelltext werden Winkel und Stärke als Zahlen eingegeben und mit Enter bestätigt. Die neuen Soundeffekte orientieren sich am PC-Lautsprecher-Klang, ohne die Originalmelodien exakt nachzuspielen.

## Entwicklung und Tests

`engine.js` enthält die unabhängig vom Browser testbaren Spielregeln. `game.js` zeichnet das Canvas und verbindet die HTML-Bedienung mit dem Spiel. `sound.js` erzeugt die Soundeffekte, `visuals.js` zeichnet die detaillierten Pixel-Gorillas und Explosionen. Zum Spielen wird Node.js nicht benötigt.

Automatische Tests mit Node.js 18 oder neuer:

```sh
node --test tests/*.test.js
```

Die Tests prüfen Fluggleichungen, Wind und Gravitation, 100 erzeugte Skylines, beidseitige Würfe, Fehlwürfe und Spielerwechsel, schnelle Projektile gegen dünne Hindernisse, Krater, direkte Treffer, Selbsttreffer, Punkte, Rundenwechsel, Matchende, Revanche und Eingabegrenzen. Die Kollisionsprüfung wird bei 20, 60 und 144 Bildern pro Sekunde verglichen.

Zusätzlich im Browser geprüft: Namens- und Zieländerung, Eingabesperre während des Wurfs, Fehlwurf, Selbsttreffer per Enter, Siegdialog und Revanche. Die Layoutprüfung unter `tests/responsive.html` enthält 320 und 390 Pixel breite Mobilansichten sowie ein Desktopfenster mit 1000 × 720 Pixeln. Der Browserdurchlauf erfolgte über den lokalen HTTP-Server; der direkte Dateistart wurde nicht automatisiert geprüft.

Die Erweiterung ist mit 29 automatischen Tests abgesichert, einschließlich der gesperrten Eingabe während der Jubelphase, der Länge der Siegesmelodien und der Session-Wiederherstellung bei Gebäudeschäden, während eines Flugs und während des Jubels. Frühere Browserprüfungen deckten Pfeiltasten, Shift-Schritte, Eingabegrenzen, Leertastenwurf, Texteingabe im Dialog sowie Ton an/aus ab. Die aktuelle Gestaltung des Startbildschirms und der Fokuswechsel per Mausrad sind noch nicht im Browser nachgeprüft. `tests/audio.html` rendert acht Effekte über Web Audio und prüft deren Signalpegel sowie die Stummschaltung. `tests/visuals.html` zeigt die Gorilla-Posen vergrößert und die Explosionen zu verschiedenen Zeitpunkten.

Aktuelle Desktop- und Mobilbrowser mit Canvas und HTML-Dialogen werden vorausgesetzt. Die Seite benötigt während des Spielens keine Netzwerkanfragen; lediglich der freiwillige Link zum Original öffnet GitHub.
