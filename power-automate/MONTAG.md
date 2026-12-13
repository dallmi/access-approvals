# Montag, 14.12.2026: neues Tool, Stempel prüfen, erster Import, Erinnerungs-Flow

Stand: 13.12.2026. Schließt an `EINRICHTEN.md` an (Schritte 1–5 dort sind seit 11.12.2026 erledigt).

**Dauer:** etwa 45 Minuten Arbeit, dazu dreimal 5–8 Minuten Warten. Teil 5 ist freiwillig (10 Minuten mehr).

| # | Teil | Dauer | Manuelle Schritte |
|---|---|---|---|
| 1 | Tool aktualisieren | 5 Minuten | 4 |
| 2 | Stempel prüfen (offen seit 11.12.) | 5 Minuten | 3 |
| 3 | Einstellungen und CyberArk-Import | 15 Minuten, dann 5–8 Minuten Warten | 6 |
| 4 | Wöchentlichen Flow erzeugen und testen | 15 Minuten | 6 |
| 5 | *Freiwillig:* „Send reminder now“ testen | 10 Minuten, dann 5–8 Minuten Warten | 5 |
| 6 | Tests beenden | 5 Minuten, dann 5–8 Minuten Warten | 3 |

**Sicherheit:** Die Testadresse wird in Teil 3 gesetzt, bevor es den Flow gibt. Bis Teil 6 geht jede Mail nur an dich, mit `[TEST]` im Betreff.

**Neu im Tool:** Oben stehen nur noch **Overview**, **Audit report** und **Set-up**. **Import**, **Activity** und **Settings** liegen rechts im Menü **More ▾**. Die Menüpfade in `EINRICHTEN.md` stammen noch vom alten Stand; hier stehen die neuen.

## Teil 1: Tool aktualisieren (5 Minuten)

1. Auf GitHub die Datei `install_access_approvals.py` öffnen → **Copy raw file** (Kopier-Symbol über dem Code).
2. Im Explorer den Installationsordner auf dem P-Drive öffnen → `install_access_approvals.py` im Editor öffnen → **Strg+A** → **Strg+V** → **Strg+S**.
3. Anaconda Prompt, im Installationsordner:
   ```
   python install_access_approvals.py
   ```
4. In Edge `app\access-approvals.html` öffnen (ist die Seite noch offen: **F5**) → Karte **Team folder** → **Open**. Fragt Edge nach Zugriff: **Dateien bearbeiten** erlauben.

**Prüfen:** Rechts oben gibt es das Menü **More ▾**.

## Teil 2: Stempel prüfen (5 Minuten)

Das ist der Punkt, der am 11.12. offen blieb. Ohne Stempel zählt im Tool nichts, auch kein Import.

1. **More ▾ › Activity:** Die Einträge vom 11.12. (du als Person, deine Rollen) stehen auf **Confirmed**, nicht auf **Awaiting confirmation**.
2. Im Explorer `data\stamps`: Neben `_bootstrap.json` liegen weitere Dateien (`<id>.json`).
3. **More ▾ › Settings › Workflows** → Karte **Flow accounts**: Deine E-Mail-Adresse steht im Feld. Fehlt sie: eintragen → **Save** → 5–8 Minuten warten, bis der Eintrag in **Activity** auf **Confirmed** steht.

**Nur weiter, wenn alle drei stimmen.** Sonst: Tabelle *Falls etwas nicht klappt* unten.

## Teil 3: Einstellungen und CyberArk-Import (15 Minuten, dann warten)

1. **More ▾ › Settings › People, roles and rules** → Karte **Rules and thresholds** → **Rotation interval (days)** = `180`.
2. Gleiche Seite, Karte **Rotation reminders:**
   - **Team mailbox** = die Adresse des Team-Postfachs
   - **Send all reminders to (test)** = deine eigene E-Mail-Adresse (genau **eine** Adresse)
   - **Recipients** bleibt **Team mailbox only**
3. Unten **Save settings**.
4. In CyberArk den Download **vor dem Export** auf das Social-Media-Team eingrenzen und herunterladen. Ein Download ohne Eingrenzung ist bei der Zeilengrenze abgeschnitten und damit unvollständig.
5. Im Tool **More ▾ › Import** → die Datei auf das Feld **Drop an export file here** ziehen. Im Fenster:
   - **2 · Which source tool is this?** **Source** = **New source…**, **Name** = `CyberArk`, **It contains** = **Rotations**
   - **3 · Map the columns:** Die Zuordnung prüfen. **Date format** bleibt bei der XLSX-Datei auf **Detect automatically**
   - **4 · Keep only rows where…** → **Add condition:** `Team` **equals** ‹Wert des Teams›. Noch einmal **Add condition:** `Deleted` **is no / false / empty**
   - **Preview:** Die Zeile „… rows kept, … filtered out“ lesen und zwei, drei Zeilen mit `DaysUntilRotationDue` in der Datei vergleichen
   - **Import … records**
6. 5–8 Minuten warten.

**Prüfen:** Oben steht jetzt **Overview** mit den Konten. Darüber der Hinweis „Reminders go to ‹deine Adresse› only (test)“. Im Explorer hat `data\state\digest.json` einen grünen Haken und die Uhrzeit von eben.

## Teil 4: Wöchentlichen Flow erzeugen und testen (15 Minuten)

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py rotation-reminder
   ```
   Das Skript zeigt den gespeicherten Ordner und die gespeicherte Vertraulichkeitsbezeichnung vom 09. und 11.12.; beide Male **Enter**.
2. Power Automate → **Meine Flows** → **„ZZ Flow factory“** → **Ausführen** → ins Feld **definitionJson** klicken → **Strg+V** → **Flow ausführen** → **Fertig**. Im Anaconda-Fenster **Enter**.
3. **Meine Flows** → **„Approval Desk - weekly rotation reminder“** öffnen → oben **Einschalten**. Das ist gefahrlos: Die Testadresse steht, und von selbst läuft der Flow erst wieder am Montag um 8 Uhr.
4. Oben **Testen** › **Manuell** › **Test** › **Flow ausführen**.
5. Etwa 1 Minute warten → **Ausführungsverlauf:** Der Lauf ist grün. Den Schritt **E-Mail senden (V2)** ansehen.
6. Posteingang prüfen: eine Mail mit `[TEST]` im Betreff, darin die Zeile „Test. Would go to: …“ und die Tabelle der fälligen Konten.

**Prüfen:** Die Mail ist wirklich **angekommen** (ein grüner Lauf reicht nicht: am 11.12. war der Lauf grün und Exchange hat die Mail trotzdem abgewiesen). Im Posteingang liegt kein Unzustellbarkeitsbericht. In `data\events` liegt eine neue Datei mit `power-automate` im Namen.

## Teil 5 (freiwillig): „Send reminder now“ testen (10 Minuten, dann warten)

Dieser Flow ist neu und noch nie in der echten Umgebung gelaufen. Die Testadresse aus Teil 3 muss noch stehen.

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py rotation-reminder-now
   ```
   Zweimal **Enter**, dann wie in Teil 4, Schritt 2 in die Fabrik einfügen.
2. **Meine Flows** → **„Approval Desk - rotation reminder by hand“** → **Einschalten**.
3. Im Tool **More ▾ › Settings › People, roles and rules** → Karte **Escalation and reminders by hand** → **Send a reminder by hand** = **On** → **Save settings**. 5–8 Minuten warten, bis die Änderung in **Activity** auf **Confirmed** steht.
4. **Overview** → ein Konto anklicken → im Panel rechts **Send reminder now** → **Send now**.
5. Einige Minuten warten.

**Prüfen:** Im Posteingang liegt eine Mail mit `[TEST]`. Im Panel des Kontos steht unter **What was done** zuerst „Reminder asked for …“, danach die von Hand gesendete Erinnerung mit Empfänger.

Ist der Lauf rot: Foto der Meldung, Flow **Ausschalten**, im Tool **Send a reminder by hand** wieder auf **Off**. Der wöchentliche Flow hängt nicht davon ab.

## Teil 6: Tests beenden (5 Minuten, dann warten)

1. **More ▾ › Settings › People, roles and rules** → Karte **Rotation reminders** → Feld **Send all reminders to (test)** leeren → **Save settings**.
2. 5–8 Minuten warten, bis der Hinweis „Reminders go to … only (test)“ auf der **Overview** verschwunden ist.
3. Der wöchentliche Flow bleibt eingeschaltet. Ab jetzt gehen die Mails an das Team-Postfach.

**Deine Entscheidung:** Der Flow läuft von selbst erst am **Montag, 21.12.2026, 8 Uhr**. Das erste Konto ist um den 20.12. fällig, die erste Mail käme also erst zum Fälligkeitstag. Soll das Team schon diese Woche erinnert werden: nach Schritt 2 im Flow einmal **Ausführen** klicken. Das ist dann eine echte Mail an das Team-Postfach.

## Vor dem 21.12.

- Alle im Team laden die neue `access-approvals.html`. Ein alter Stand schreibt die Datei für den Flow ohne Erinnerungsdaten; der Flow schickt dann nur eine Warnung.
- Eine Person und einen Wochentag für den wöchentlichen CyberArk-Export festlegen. Ist der letzte Export älter als 14 Tage, hält das Tool die Erinnerungen zurück.
- Im Flow unter **Besitzer** eine zweite Person eintragen, damit er bei Abwesenheit weiterläuft.

## Nicht am Montag

- **Eskalation** (Mail an Führungskraft und Teamleitung): Stufe 2 braucht Erinnerungen pro Person und das HR-Verzeichnis, also zuerst das OK des HR-Datenbesitzers. Anleitung: `rotation-escalation-flow.md`.
- **Erinnerungen pro Person:** `EINRICHTEN.md`, Teil 3 und 4, nach dem SME-Termin.

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Teil 1: Statt **Open** steht nur **Connect folder…** | Edge hat den Ordner vergessen. **Connect folder…** → den synchronisierten Ordner `data` wählen → Zugriff erlauben |
| Teil 2: Einträge stehen weiter auf **Awaiting confirmation**, `stamps` ist leer | Power Automate → **„Approval Desk - identity stamp events“** → **Ausführungsverlauf**. Kein Lauf: Der Flow ist aus oder sieht den Ordner nicht. Roter Lauf: Foto der Meldung |
| Teil 2: Einträge stehen auf **Invalid: no admin is set up yet** | In `stamps\_bootstrap.json` steht eine andere E-Mail-Adresse als deine Anmeldung |
| Teil 3: Nach 15 Minuten zeigt die **Overview** noch keine Konten | Power Automate → **„Approval Desk - identity stamp imports“** → **Ausführungsverlauf** ansehen, wie oben |
| Teil 4: Die Fabrik meldet „Für den Flow fehlt eine Verbindung für die API …“ | Power Automate → **Verbindungen** → **+ Neue Verbindung** → **Office 365 Outlook** → **Erstellen**. Dann Schritt 1 und 2 wiederholen |
| Teil 4: Der neue Flow heißt „ZZ Automation probe - factory“ | Im Feld **Anzeigename** der Fabrik steht noch ein fester Text. Den Flow öffnen → **Bearbeiten** → Namen oben ändern. Die Korrektur der Fabrik steht in `FLOWS-AUS-DER-FABRIK.md` |
| Teil 4: Der Lauf ist rot | Meist steht die Testadresse nicht oder ist noch nicht **Confirmed**, oder `digest.json` ist noch alt. Teil 3 *Prüfen* wiederholen, dann noch einmal **Testen** |
| Teil 4: Der Lauf ist grün, aber keine Mail kommt | Im Posteingang nach einem Unzustellbarkeitsbericht suchen (Fehler 550 5.7.1 heißt: Vertraulichkeitsbezeichnung fehlt). Foto davon |
