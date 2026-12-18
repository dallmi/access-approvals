# Die fünf Flows aus der Flow-Fabrik anlegen

Stand: 09.12.2026. **Die ersten vier Flows in der echten Umgebung aus der Fabrik erzeugt** (ausgeschaltet; noch nicht getestet). Der fünfte (Passwort-Rotation) ist neu und noch nicht erzeugt. Unterwegs korrigiert: Bibliothek per ID statt Name, Freigabe-Aktion als `OpenApiConnectionWebhook`, Filter der Fabrik (eine Verbindung pro Connector, Vergleich mit schließendem Anführungszeichen).

Statt jeden Flow nach den Anleitungen in diesem Ordner von Hand zu bauen, erzeugt die Flow-Fabrik („ZZ Flow factory“, siehe `diagnostics/automation/README.md`) sie aus fertigen Definitionen. Pro Flow: einmal einfügen.

| Flow | Was er tut | Verbindungen |
|---|---|---|
| Approval Desk - identity stamp events | schreibt zu jeder neuen Datei in `events/` einen Stempel nach `stamps/` (wer hat es wirklich getan) | SharePoint |
| Approval Desk - identity stamp imports | dasselbe für `imports/` | SharePoint |
| Approval Desk - approval in Teams and Outlook | startet für `approval_requested` eine Genehmigung und schreibt das Ergebnis zurück | SharePoint, Genehmigungen |
| Approval Desk - weekday reminder | werktags 8 Uhr eine E-Mail aus `state/digest.json` | SharePoint, Office 365 Outlook |
| Approval Desk - weekly rotation reminder | montags 8 Uhr eine E-Mail an das Team-Postfach mit den fälligen Passwort-Rotationen (oder eine Warnung, wenn die Exporte zu alt sind); schreibt je Versand ein `reminder_sent`-Ereignis nach `events/` | SharePoint, Office 365 Outlook |

**Zwei weitere Flows nur bei Bedarf (seit 11.12.2026, noch nicht in der echten Umgebung gelaufen):** *Approval Desk - rotation escalation* (montags 8:30 Uhr eine zweite Mail zu überfälligen Passwörtern an die Führungskraft, später an die Teamleitung) und *Approval Desk - rotation reminder by hand* (verschickt eine Erinnerung, die im Tool mit „Send reminder now“ ausgelöst wurde). Sie gehören nicht zu den fünf Flows oben und werden nur mit Namen vorbereitet: `python power-automate\scripts\prepare_flows.py rotation-escalation rotation-reminder-now`. Regeln, Einschalten im Tool und Test: `rotation-escalation-flow.md`.

**Erst ausprobieren, ob Erinnerungs-Mails überhaupt ankommen?** Der Wegwerf-Flow aus `TEST-ERINNERUNG.md` braucht weder Daten-Ordner noch Tool, nur die Outlook-Verbindung.

**Exporte aus einem SharePoint-Ordner lesen lassen?** Der Wegwerf-Flow aus `TEST-EXPORT-ORDNER.md` prüft, ob ein Flow neue Excel-Dateien mit einem Office Script lesen kann.

**Passwort-Erinnerungen ohne das Tool, direkt aus den Exporten:** zwei weitere Flows, nur mit Namen vorbereitet, zuerst im Testmodus: `ERINNERUNGEN-AUS-EXPORTEN.md`.

**Rotations-Mails von einem gemeinsamen Postfach senden?** Das Skript fragt nach einer Absender-Adresse; leer lassen = wie bisher. Berechtigung, Verbindung und Test: `ABSENDER.md`.

Fachliche Regeln und was der Tool mit den Ergebnissen macht: `identity-stamp-flow.md`, `approval-flow.md`, `reminder-flow.md`, `rotation-reminder-flow.md`. Die Definitionen in `definitions/` entsprechen deren Bautabellen.

## Einmal vorher (etwa 15 Minuten)

1. **Daten-Ordner anlegen.** Im synchronisierten SharePoint-Ordner (Explorer) einen Ordner für das Tool anlegen und darin vier leere Ordner: `events`, `imports`, `stamps`, `state`.
   > Die Team-Site steht unter einer Aufbewahrungsrichtlinie: Ordner und Dateien dort lassen sich später nicht restlos löschen. Namen also gleich endgültig wählen.
2. **Verbindungen.** In Power Automate links **Verbindungen**. Für **SharePoint** gibt es schon eine. Fehlen **Genehmigungen** (Approvals) oder **Office 365 Outlook**: **+ Neue Verbindung** → Namen suchen → **Erstellen**.
3. **Versionierung** der Bibliothek einschalten: Bibliothek → Zahnrad → **Bibliothekseinstellungen** → **Versionsverwaltungseinstellungen** → **Hauptversionen erstellen**.

## Flows erzeugen (etwa 10 Minuten)

> **Einmal die Fabrik anpassen (seit 11.12.2026):** Steht im Feld **Anzeigename** der Aktion *Flow erstellen* ein fester Text (z. B. „ZZ Automation probe - factory“), heißt jeder erzeugte Flow so. Fabrik → **Bearbeiten** → Aktion **Flow erstellen** → Feld **Anzeigename** leeren → **fx** → Inhalt von `diagnostics/automation/flows/COPY-8-display-name.txt` einfügen → **Hinzufügen** → **Speichern**. Danach trägt jeder Flow den Namen aus seiner Definition.

1. Installer wie gewohnt aktualisieren (`python install_access_approvals.py` im Installationsordner).
2. In der Anaconda Prompt im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py
   ```
3. Das Skript fragt **einmal** nach der Adresse des Daten-Ordners: in Edge den Ordner aus Schritt 1 in SharePoint öffnen und die **Adresse aus der Adresszeile** einfügen. Dann nach der **ID der Bibliothek**: Bibliothek öffnen → Zahnrad → **Bibliothekseinstellungen** → Adresse aus der Adresszeile einfügen (sie enthält `List=…`); das Skript liest die ID selbst heraus. Mit dem Namen „Dokumente“ meldete die Fabrik *List not found* (09.12.2026); die ID ist eindeutig.
4. Für jeden der fünf Flows: Er liegt in der Zwischenablage → in Power Automate **„ZZ Flow factory“** → **Ausführen** → Feld **definitionJson** → **Strg+V** → **Flow ausführen** → im Skript **Enter**.
5. Unter **Meine Flows** stehen danach fünf neue Flows, **ausgeschaltet**.

Kommt im Lauf der Fabrik „Für den Flow fehlt eine Verbindung für die API …“: Verbindung für diesen Connector anlegen (oben, Schritt 2) und den Flow noch einmal einfügen. Nur diesen: `python power-automate\scripts\prepare_flows.py approval` (oder `reminder`, `rotation-reminder`, `identity-stamp-events`, `identity-stamp-imports`).

## Danach (wie in `identity-stamp-flow.md`, *Setup order*)

1. Ordner `stamps` schützen (Mitglieder nur Lesen, das Konto der Flows Mitwirken).
2. `stamps/_bootstrap.json` mit den ersten Admins anlegen.
3. Die zwei Stempel-Flows **einschalten**, dann den Ordner im Tool verbinden.
4. Test nach `identity-stamp-flow.md` (*Test*). Erst danach Freigabe- und Erinnerungs-Flows einschalten und testen (`approval-flow.md`, `reminder-flow.md`, `rotation-reminder-flow.md`).
5. **Rotations-Flow:** das Konto, unter dem er läuft, im Tool unter **More ▾ › Settings › Workflows** in der Karte **Flow accounts** eintragen (Menüpfade Stand 13.12.2026). Sonst wird sein Versandprotokoll (`reminder_sent`) ignoriert. Das Team-Postfach steht unter **More ▾ › Settings › People, roles and rules › Rotation reminders**; ist es leer, geht die Mail an die Team-Adressen.

## Was im ersten echten Lauf zu prüfen ist

Diese Punkte stehen nicht auf Microsofts Connector-Seiten; die Definitionen nehmen die Form, die Power Automate selbst beim Export schreibt:

- Genehmigungstyp `Basic` (= „Genehmigen/Ablehnen – Erste Antwort“) und die Felder `WebhookApprovalCreationInput/title`, `/assignedTo`, `/details`.
- Outlook-Felder `emailMessage/To`, `/Subject`, `/Body`: **bestätigt am 11.12.2026** (Test-Flow, `TEST-ERINNERUNG.md`).
- **Vertraulichkeitsbezeichnung:** Mails aus Power Platform ohne Bezeichnung weist eine Exchange-Regel ab, *nachdem* der Lauf grün war (11.12.2026). Jede Mail-Aktion trägt deshalb `emailMessage/Sensitivity`; `prepare_flows.py` fragt einmal nach der ID (Herkunft: `TEST-ERINNERUNG.md`, Schritt 2a). Im ersten echten Lauf prüfen, ob die Mail **ankommt**, nicht nur, ob der Lauf grün ist.
- Ob der Trigger für `imports/` auch Dateien in Unterordnern meldet (`identity-stamp-flow.md`, Test Schritt 6).

Schlägt ein Lauf der Fabrik mit einer Meldung fehl: Foto der Meldung; die Definition wird im Generator (`scripts/build_flow_definitions.py`) korrigiert, nicht von Hand.
