# Einrichten: Daten-Ordner, Stempel, Tool

Stand: 13.12.2026 (Menüpfade an das neue Tool angepasst: **Import**, **Activity** und **Settings** liegen im Menü **More ▾**; Reihenfolge vom 11.12.2026). Die nächsten Schritte nach Teil 1 als eine Anleitung: `MONTAG.md`. Für den ersten echten Einsatz (Anwendungsfall 1: Erinnerungen zur Passwort-Rotation, `docs/use-cases/social-media-password-rotation.md`).

**Dauer:** etwa 20 Minuten Arbeit, dazu zweimal 5–8 Minuten Warten (OneDrive und Stempel-Flows).

## Reihenfolge im Überblick

| # | Teil | Dauer | Manuelle Schritte | Wann |
|---|---|---|---|---|
| 1 | **Einrichten** (Schritte 1–5 unten) | etwa 20 Minuten, dazu zweimal 5–8 Minuten Warten | 5 | jetzt, unabhängig vom Rest |
| 2 | **Test Stufe 1** (Team-Postfach; Testadresse = deine eigene) | etwa 10 Minuten | 6 | nach Teil 1, vor Montag 21.12.2026 |
| 3 | **Test pro Person** (neuer Stand des Tools) | etwa 15 Minuten, dazu zweimal 5–8 Minuten Warten | 8 | nach Teil 2 und nach dem Laden des neuen Installers |
| 4 | **Nach dem SME-Termin:** echte Empfängerliste und Regel, Testadresse löschen, Modus *Per person* | etwa 10 Minuten, dazu 5–8 Minuten Warten | 5 | nach dem SME-Termin |

Teil 2 und 3 sind Tests: Solange die Testadresse steht, geht keine echte Mail raus. Teil 4 beendet die Tests. Vor dem HR-Verzeichnis (Teil 3) braucht es das OK des HR-Datenbesitzers.

**Warum diese Reihenfolge:** Im Ordner-Modus zählt im Tool nur, was einen Stempel hat. Den Stempel schreibt der Flow, und erste Admins gibt es nur über `stamps/_bootstrap.json`. Fehlt eins davon, zählt nichts, auch kein Import aus CyberArk.

**Was du brauchst:** die vier Ordner unter `…\Approval Desk\data` (angelegt am 09.12.2026), die vier Flows aus der Fabrik (`FLOWS-AUS-DER-FABRIK.md`), den aktuellen Installer auf dem P-Drive.

## 1. Versionierung prüfen (1 Minute)

1. In Edge die Team-Site öffnen → **Dokumente** → **Zahnrad** oben rechts → **Bibliothekseinstellungen** (ggf. **Weitere Bibliothekseinstellungen**).
2. **Versionsverwaltungseinstellungen** → bei *Versionsverlauf für Dokumente* muss **Hauptversionen erstellen** gewählt sein. In SharePoint Online ist das meist schon so. Sonst wählen → **OK**.

## 2. Erste Admins festlegen (2 Minuten)

1. Anaconda Prompt, im Installationsordner auf dem P-Drive:
   ```
   python power-automate\scripts\write_bootstrap.py
   ```
2. Pfad des Ordners `data` einfügen: im Explorer den Ordner `data` öffnen → in die Adresszeile klicken → **Strg+C** → im Anaconda-Fenster **Rechtsklick** → **Enter**.
3. Deine E-Mail-Adresse einfügen (die Anmeldung bei Microsoft 365) → **Enter**.
4. Warten, bis die neue Datei `stamps\_bootstrap.json` im Explorer den **grünen Haken** hat.

Das Skript überschreibt nie eine bestehende Datei.

## 3. Ordner `stamps` schützen (5 Minuten)

Nur so sind Stempel ein Nachweis: Mitglieder dürfen sie lesen, aber nicht schreiben.

1. In Edge: **Dokumente** → `AI Comms Factory` → `Approval Desk` → `data`.
2. Den Ordner **`stamps`** markieren (Kreis links neben dem Namen) → **„…“** → **Zugriff verwalten**.
3. Unten **Erweiterte Einstellungen** (öffnet die klassische Berechtigungsseite).
4. Oben **Berechtigungsvererbung beenden** → **OK**.
5. Die Gruppe **„… Mitglieder“** ankreuzen → **Benutzerberechtigungen bearbeiten** → nur **Lesen** anhaken → **OK**.
6. **„… Besitzer“** behält *Vollzugriff*. Die Flows laufen unter deinem Konto und schreiben deshalb weiter.

## 4. Die zwei Stempel-Flows einschalten (1 Minute)

Power Automate → **Meine Flows** → bei **„Approval Desk - identity stamp events“** **„⋮“** → **Einschalten**. Dasselbe bei **„Approval Desk - identity stamp imports“**.

**Freigabe- und Erinnerungs-Flow bleiben aus.** Anwendungsfall 1 braucht sie nicht; die wöchentliche Rotations-Erinnerung ist ein eigener Flow (Teil 2, unten).

## 5. Tool mit dem Ordner verbinden (5 Minuten, dann warten)

1. `app\access-approvals.html` im Installationsordner in **Edge** öffnen.
2. **Connect folder…** → den synchronisierten Ordner **`data`** wählen → Edge fragt nach Zugriff: **Dateien bearbeiten** erlauben.
3. **Set up this folder?** → bestätigen.
4. Das Tool öffnet **Settings**: dich selbst als Person eintragen, mit **derselben E-Mail wie in Schritt 2**, Rollen **Admin** und **Importer**. Speichern.
5. Oben rechts bei **You are** dich auswählen.
6. Unter **More ▾ › Settings › Workflows** in der Karte **Flow accounts** deine E-Mail eintragen (die Flows laufen unter deinem Konto). Speichern.

Die Einträge stehen zuerst als **Awaiting confirmation**. Nach 5–8 Minuten (Upload, Stempel-Flow, Download) werden sie **Confirmed**.

**Prüfen:** Im Explorer liegen in `data\stamps` neue Dateien (`<id>.json`). Im Tool verschwindet das Banner „No admin is set up yet“.

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Edge bietet **Connect folder…** nicht an oder lässt den Ordner nicht wählen | Die Seite vom P-Drive darf nicht auf den Ordner zugreifen. Den Installer einmal **in den Ordner `Approval Desk` im SharePoint-Sync** installieren und die Seite von dort öffnen (so wurde es am 09.12.2026 getestet) |
| Nach 15 Minuten keine Dateien in `stamps` | In Power Automate den Stempel-Flow öffnen → **Ausführungsverlauf**. Kein Lauf: Flow aus, oder der Trigger sieht den Ordner nicht. Roter Lauf: Foto der Meldung |
| Einträge bleiben **Invalid: no admin is set up yet** | `_bootstrap.json` fehlt oder die E-Mail darin ist eine andere als die Anmeldung |

## Teil 2: Passwort-Rotation, Stufe 1 (Team-Postfach, seit 10.12.2026 im Tool)

1. Installer aktualisieren; alle im Team laden die neue `access-approvals.html`.
2. Go-live-Checkliste in `docs/use-cases/social-media-password-rotation.md` (*Go-live checklist (stage 1)*): CyberArk-Download vorab auf das Social-Media-Team eingrenzen, beim Import den Zeilenfilter setzen, Intervall 180, Team-Postfach, Flow-Konto.
3. Den wöchentlichen Flow aus der Fabrik erzeugen:
   ```
   python power-automate\scripts\prepare_flows.py rotation-reminder
   ```
   Einschalten erst, wenn der erste Import im Tool *Confirmed* ist.

Das erste Konto ist um den **20.12.2026** fällig. Der Flow läuft montags um 8 Uhr; die erste echte Mail kommt **Montag, 21.12.2026**. Einen ersten sinnvollen Testlauf kannst du an jedem Tag davor machen (siehe unten), ohne dass jemand echte Post bekommt.

### Test der Erinnerungen, Stufe 1 (etwa 10 Minuten, 6 Schritte)

**Recipients** bleibt hier auf **Team mailbox only** (Standard); pro Person wird erst in Teil 3 getestet.

Mit der Testadresse gehen **alle** Mails nur an dich, mit `[TEST]` im Betreff und der Zeile „Would go to: …“, die zeigt, wer sie sonst bekäme. Ein Test setzt nichts als „erinnert“; die echte Erinnerung am 21.12.2026 kommt trotzdem.

1. Im Tool: **More ▾ › Settings › People, roles and rules › Rotation reminders** → bei **Send all reminders to (test)** deine eigene E-Mail-Adresse eintragen (genau **eine** Adresse) → speichern.
2. Warten, bis die Änderung **Confirmed** ist (5–8 Minuten) und das Tool den neuen Digest geschrieben hat. Danach ist `state\digest.json` im Explorer mit grünem Haken aktualisiert.
3. Power Automate → **Meine Flows** → **„Approval Desk - weekly rotation reminder“** öffnen → oben **Testen** › **Manuell** › **Test** › **Flow ausführen**.
4. Warten (etwa 1 Minute), im Flow **Ausführungsverlauf** prüfen: der Lauf ist grün. Rot heißt meist: keine gültige Testadresse (Schritt 1) oder Digest veraltet.
5. Im Posteingang prüfen: eine Mail mit `[TEST]` im Betreff (Stufe 1: eine Mail ans Team, nach Safe gegliedert). Im Ordner `data\events` liegen neue Dateien mit `kind: test`.

6. **Testadresse wieder löschen** (Feld leeren → speichern) und das Löschen als **Confirmed** abwarten. Solange die Adresse steht, geht keine echte Mail raus.

**Beim Test im Tenant beobachten:** im Lauf den Schritt **E-Mail senden (V2)** ansehen. Schlägt er wegen eines leeren **CC** fehl, ein Foto der Fehlermeldung schicken.

Erst danach den Flow mit **Einschalten** aktivieren (Flow-Seite oben), damit er am 21.12.2026 um 8 Uhr läuft. Zum Pausieren: **Ausschalten**.

## Teil 3: Test pro Person

Erst nach dem Test der Stufe 1 (oben) und mit dem neuen Installer. Reihenfolge: Personenverzeichnis importieren, Empfängerliste importieren, Modus umstellen, Testlauf.

### Personenverzeichnis aus HR importieren (einmal im Monat)

Das Verzeichnis übersetzt Personalnummern (GPN) in Name und E-Mail-Adresse. Es kommt aus der konsolidierten HR-Parquet-Datei. **Vor dem ersten echten Import** muss der Besitzer der HR-Daten sein OK geben.

1. Warten, bis der neue HR-Monat verfügbar ist.
2. Im Anaconda Prompt im Ordner des Tools ausführen (die CSV **nicht** im Repository-Ordner ablegen, das Skript lehnt das ab):
   ```
   python scripts\make_directory_csv.py <Pfad zur HR-Parquet> <Ausgabe.csv>
   ```
   Es nimmt den neuesten Monat; ein bestimmter geht mit `--month 2026-11`. Am Ende steht z. B. `12345 people, month 2026-11, 80 without e-mail skipped`.
3. Im Tool: **More ▾ › Import** › Datei wählen › **It contains** = **People directory (HR)**. Die sieben Spalten werden von selbst zugeordnet › importieren.
4. Die CSV danach löschen. Sie enthält Personendaten und gehört nicht ins Repository und nicht in den SharePoint-Ordner des Tools.

Nach 45 Tagen ohne neuen Import zeigt das Tool die Quelle als veraltet an.

### Test pro Person (etwa 15 Minuten, dazu zweimal 5–8 Minuten Warten, 8 Schritte)

Voraussetzung: neuer Installer ist geladen, das Verzeichnis ist importiert (siehe oben, mit OK des Datenbesitzers). Alle Mails gehen weiter nur an dich.

1. **Empfängerliste** mit 2–3 Zeilen vorbereiten (Spalten *Account, Safe, Name, Person, E-Mail, Role*), in allen Zeilen **deine** E-Mail-Adresse. Im Tool: **More ▾ › Import** › Datei wählen › **It contains** = **Reminder recipients** › importieren.
2. **More ▾ › Settings › People, roles and rules › Rotation reminders:** zuerst **nur** **Send all reminders to (test)** = deine Adresse → speichern. **Recipients** bleibt noch auf **Team mailbox only**.
3. Warten, bis auf der **Overview** der Hinweis „Reminders go to ‹deine Adresse› only (test)“ steht (5–8 Minuten; die Testadresse ist dann **Confirmed**). **Erst dann** **Recipients** = **Per person (team mailbox in CC)** → speichern, wieder **Confirmed** abwarten und darauf, dass `state\digest.json` neu geschrieben ist (grüner Haken). Die Regel kann auf **Off** bleiben. So geht auch in den Minuten dazwischen keine Mail an echte Personen.
4. Power Automate → **„Approval Desk - weekly rotation reminder“** → **Testen** › **Manuell** › **Flow ausführen**. Danach im **Ausführungsverlauf** prüfen: grün. Den Schritt **E-Mail senden (V2)** ansehen (bei einer Gruppe ohne CC bleibt **CC** leer); bei einem Fehler dort Foto der Meldung schicken.
5. Posteingang: **eine Mail pro Person** (Betreff `[TEST]`, erste Zeile „Would go to: …“) und **eine Mail für Konten ohne Ansprechperson**.
6. In `data\events` neue Dateien mit `kind: test`; im Tool unter **More ▾ › Activity** das Sendeprotokoll.
7. Im Tool **More ▾ › Rotation table**: die Zeile „Person found for X of Y accounts …“ (Abdeckung) ansehen. Sie zeigt, wie viele Konten per Hand, Liste, Regel oder gar nicht einen Empfänger haben.
8. Testadresse **noch stehen lassen**, wenn danach Teil 4 folgt. Sonst in dieser Reihenfolge: zuerst **Recipients** = **Team mailbox only** → speichern → **Confirmed** abwarten; **erst dann** die Testadresse löschen → speichern. Umgekehrt gingen ab dem nächsten Montag echte Mails an einzelne Personen.

## Teil 4: nach dem SME-Termin (etwa 10 Minuten, 5 Schritte)

1. Die **echte Empfängerliste** importieren (oder die Testliste ersetzen) und, falls gewünscht, Gruppen unter **More ▾ › Settings › People, roles and rules › Recipient groups** anlegen.
2. **More ▾ › Settings › People, roles and rules › Rotation reminders › Recipient rule** nach der Entscheidung der SMEs wählen (**Off**, **Last modifier**, **Owner**, **Both**).
3. **Testadresse löschen** (Feld leeren → speichern) und **Confirmed** abwarten. Solange sie steht, geht keine echte Mail raus.
4. **Recipients** = **Per person (team mailbox in CC)**, speichern, **Confirmed** abwarten.
5. Flow eingeschaltet lassen (oder **Einschalten**); die nächste Mail am Montag um 8 Uhr geht an die Personen.
