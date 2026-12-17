# Test: Kommen automatische Erinnerungs-Mails an?

Stand: 11.12.2026 (ergänzt um die Vertraulichkeitsbezeichnung). Ein Wegwerf-Flow, unabhängig vom Daten-Ordner und vom Tool.

**Ergebnis des ersten Laufs (11.12.2026):** Zeitplan, Fabrik, Outlook-Verbindung und Formeln funktionieren; der Betreff zeigte richtig *3 account(s)*. Zugestellt wurde die Mail aber nicht: Eine Exchange-Regel weist Mails aus Power Platform **ohne Vertraulichkeitsbezeichnung** ab (Unzustellbarkeitsbericht *550 5.7.1 … must have a sensitivity label assigned*). **Der Lauf in Power Automate ist trotzdem grün.** Seitdem trägt jede Mail-Aktion die Bezeichnung (Feld *Sensitivity*).

**Dauer:** etwa 10 Minuten Arbeit, dazu 5–10 Minuten Warten. Vier Handgriffe: Installer aktualisieren, Skript starten, einmal in die Fabrik einfügen, Flow ein- und wieder ausschalten.

**Was der Test zeigt:** Die Fabrik erzeugt einen Flow mit Outlook-Verbindung, der Zeitplan startet ihn ohne dich, und die Mail kommt an. Darin steht dieselbe Tabelle wie in der echten Rotations-Erinnerung, mit Demo-Daten und denselben Formeln (Resttage, Grenze 30 Tage, „No safe“).

**Was er nicht zeigt:** Lesen von `state/digest.json` aus SharePoint, das Versandprotokoll in `events/` und Mails an andere Personen. Das kommt mit dem Test der echten Rotations-Erinnerung (`EINRICHTEN.md`).

## 1. Installer aktualisieren (2 Minuten)

Wie gewohnt: `install_access_approvals.py` von GitHub kopieren (**Copy raw file**), über die alte Datei speichern, ausführen.

## 2a. ID der Vertraulichkeitsbezeichnung holen (3 Minuten, nur einmal)

Die ID gehört zum Mandanten und steht deshalb nicht auf GitHub. Du holst sie einmal aus einem Flow, in dem du die Bezeichnung von Hand wählst, zum Beispiel aus dem schon angelegten Test-Flow:

1. **Meine Flows** → den Test-Flow öffnen → **Bearbeiten**.
2. Die Aktion **Send_test_mail** anklicken → **Erweiterte Parameter** → **Vertraulichkeit** (*Sensitivity*) ankreuzen → die Bezeichnung wählen, die ihr für interne Team-Mails nehmt → **Speichern**.
3. In derselben Aktion die **Codeansicht** öffnen (Reiter *Code* bzw. **„…“** → **Code anzeigen**). In der Zeile `"emailMessage/Sensitivity"` steht die ID (Form `1a2b3c4d-…`). Diese Zeile kopieren; das Skript fragt in Schritt 2 danach und liest die ID selbst heraus.

Ist der Test-Flow an und die Stoppzeit noch nicht vorbei, kommt nach dem **Speichern** innerhalb von 5 Minuten die erste zugestellte Mail. Das reicht als Test; Schritt 2 brauchst du erst wieder für neue Flows aus der Fabrik.

## 2. Flow aus der Fabrik erzeugen (3 Minuten)

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py test-mail
   ```
2. Das Skript fragt einmal nach **deiner E-Mail-Adresse** (wie in Outlook oben rechts) und nach der **ID der Vertraulichkeitsbezeichnung** (Schritt 2a) → jeweils **Enter**. Danach nach einer **Absender-Adresse**: leer lassen + **Enter**, außer du testest ein gemeinsames Postfach (`ABSENDER.md`). Alles bleibt nur auf diesem Rechner.
3. Der Flow liegt in der Zwischenablage. In Power Automate: **„ZZ Flow factory“** → **Ausführen** → Feld **definitionJson** → **Strg+V** → **Flow ausführen** → im Skript **Enter**.

Das Skript nennt die **Stoppzeit**: 3 Stunden ab jetzt (in UTC, also eine Stunde früher als die Uhr bei dir). Danach schickt der Flow nichts mehr, auch wenn er an bleibt.

## 3. Einschalten (1 Minute)

**Meine Flows** → bei **„ZZ Test - reminder mail every 5 minutes“** **„⋮“** → **Einschalten**.

Heißt der neue Flow **„ZZ Automation probe - factory“**, hat die Fabrik noch einen festen Namen (Kasten in `FLOWS-AUS-DER-FABRIK.md`, *Flows erzeugen*). Es ist trotzdem der Test-Flow: der jüngste in der Liste, mit dem Trigger *Every_5_minutes*.

## 4. Warten und prüfen (5–10 Minuten)

- **Mail 1** kommt meist gleich nach dem Einschalten, **Mail 2** etwa 5 Minuten später. Mail 2 ist der eigentliche Nachweis: Die hat niemand angestoßen.
- Betreff: **`[TEST] Password rotations due: 3 account(s)`**
- Tabelle mit **3 Zeilen**: Resttage **-3**, **10** und **30**. Bei der Zeile mit 30 steht unter *Safe* **No safe**.

## 5. Ausschalten (1 Minute)

**Meine Flows** → **„⋮“** → **Ausschalten**. Er kann aus bleiben; löschen ist nicht nötig.

Danach: kurz Bescheid geben, was ankam (ein Foto der Mail reicht).

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Fabrik: „Für den Flow fehlt eine Verbindung für die API … office365“ | Verbindung fehlt: links **Verbindungen** → **+ Neue Verbindung** → **Office 365 Outlook** → **Erstellen**. Dann Schritt 2 noch einmal |
| Einschalten geht nicht, Meldung mit **Datenrichtlinie** oder **DLP** | Outlook ist in dieser Umgebung gesperrt. Das ist ein wichtiges Ergebnis: Foto der Meldung |
| Meldung zum **Intervall** oder zur **Häufigkeit** | 5 Minuten sind für deine Lizenz zu häufig: Foto, dann stelle ich es um |
| Mail *Unzustellbar*: „Emails sent from Power Platform must have a sensitivity label assigned“ | Die Mail hat keine oder eine unpassende Vertraulichkeitsbezeichnung: Schritt 2a. Der Lauf in Power Automate ist dabei grün |
| Nach 10 Minuten keine Mail | Flow öffnen → **Ausführungsverlauf**. Kein Lauf: Flow ist aus oder die Stoppzeit ist vorbei. Lauf mit Status *Erfolgreich*, aber die Bedingung *Before_stop_time* ging in **Nein**: Stoppzeit vorbei, Schritt 2 wiederholen. Roter Lauf: auf den Lauf klicken, Foto des roten Schritts |
| Mail kommt, aber nicht 3 Zeilen oder falsche Resttage | Foto der Mail. Dann stimmt eine Formel nicht, und die echte Rotations-Erinnerung hätte denselben Fehler |
| Mail nicht im Posteingang | In Outlook unter **Gesendete Elemente** nachsehen: dort liegt sie, wenn der Flow sie verschickt hat |
