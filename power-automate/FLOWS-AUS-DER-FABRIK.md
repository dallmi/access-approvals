# Die vier Flows aus der Flow-Fabrik anlegen

Stand: 09.12.2026. Noch nicht in der echten Umgebung ausgeführt.

Statt jeden Flow nach den Anleitungen in diesem Ordner von Hand zu bauen, erzeugt die Flow-Fabrik („ZZ Flow factory“, siehe `diagnostics/automation/README.md`) sie aus fertigen Definitionen. Pro Flow: einmal einfügen.

| Flow | Was er tut | Verbindungen |
|---|---|---|
| Approval Desk - identity stamp events | schreibt zu jeder neuen Datei in `events/` einen Stempel nach `stamps/` (wer hat es wirklich getan) | SharePoint |
| Approval Desk - identity stamp imports | dasselbe für `imports/` | SharePoint |
| Approval Desk - approval in Teams and Outlook | startet für `approval_requested` eine Genehmigung und schreibt das Ergebnis zurück | SharePoint, Genehmigungen |
| Approval Desk - weekday reminder | werktags 8 Uhr eine E-Mail aus `state/digest.json` | SharePoint, Office 365 Outlook |

Fachliche Regeln und was der Tool mit den Ergebnissen macht: `identity-stamp-flow.md`, `approval-flow.md`, `reminder-flow.md`. Die Definitionen in `definitions/` entsprechen deren Bautabellen.

## Einmal vorher (etwa 15 Minuten)

1. **Daten-Ordner anlegen.** Im synchronisierten SharePoint-Ordner (Explorer) einen Ordner für das Tool anlegen und darin vier leere Ordner: `events`, `imports`, `stamps`, `state`.
   > Die Team-Site steht unter einer Aufbewahrungsrichtlinie: Ordner und Dateien dort lassen sich später nicht restlos löschen. Namen also gleich endgültig wählen.
2. **Verbindungen.** In Power Automate links **Verbindungen**. Für **SharePoint** gibt es schon eine. Fehlen **Genehmigungen** (Approvals) oder **Office 365 Outlook**: **+ Neue Verbindung** → Namen suchen → **Erstellen**.
3. **Versionierung** der Bibliothek einschalten: Bibliothek → Zahnrad → **Bibliothekseinstellungen** → **Versionsverwaltungseinstellungen** → **Hauptversionen erstellen**.

## Flows erzeugen (etwa 10 Minuten)

1. Installer wie gewohnt aktualisieren (`python install_access_approvals.py` im Installationsordner).
2. In der Anaconda Prompt im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py
   ```
3. Das Skript fragt **einmal** nach der Adresse des Daten-Ordners: in Edge den Ordner aus Schritt 1 in SharePoint öffnen und die **Adresse aus der Adresszeile** einfügen. Dann nach dem Namen der Bibliothek: **Enter** (= „Documents“). Die Standard-Bibliothek heißt intern fast immer „Documents“, auch wenn SharePoint sie deutsch als „Dokumente“ anzeigt. In der echten Umgebung meldete die Fabrik mit „Dokumente“: *List not found* (09.12.2026). Beides bleibt nur auf diesem Rechner (`_diagnostics\automation.local.json`).
4. Für jeden der vier Flows: Er liegt in der Zwischenablage → in Power Automate **„ZZ Flow factory“** → **Ausführen** → Feld **definitionJson** → **Strg+V** → **Flow ausführen** → im Skript **Enter**.
5. Unter **Meine Flows** stehen danach vier neue Flows, **ausgeschaltet**.

Kommt im Lauf der Fabrik „Für den Flow fehlt eine Verbindung für die API …“: Verbindung für diesen Connector anlegen (oben, Schritt 2) und den Flow noch einmal einfügen. Nur diesen: `python power-automate\scripts\prepare_flows.py approval` (oder `reminder`, `identity-stamp-events`, `identity-stamp-imports`).

## Danach (wie in `identity-stamp-flow.md`, *Setup order*)

1. Ordner `stamps` schützen (Mitglieder nur Lesen, das Konto der Flows Mitwirken).
2. `stamps/_bootstrap.json` mit den ersten Admins anlegen.
3. Die zwei Stempel-Flows **einschalten**, dann den Ordner im Tool verbinden.
4. Test nach `identity-stamp-flow.md` (*Test*). Erst danach Freigabe- und Erinnerungs-Flow einschalten und testen (`approval-flow.md`, `reminder-flow.md`).

## Was im ersten echten Lauf zu prüfen ist

Diese Punkte stehen nicht auf Microsofts Connector-Seiten; die Definitionen nehmen die Form, die Power Automate selbst beim Export schreibt:

- Genehmigungstyp `Basic` (= „Genehmigen/Ablehnen – Erste Antwort“) und die Felder `WebhookApprovalCreationInput/title`, `/assignedTo`, `/details`.
- Outlook-Felder `emailMessage/To`, `/Subject`, `/Body`.
- Die Bibliothek wird mit ihrem **internen Namen** angegeben („Documents“; laut Microsoft möglich, außer bei Namen mit Punkt). Geht das nicht, die ID der Bibliothek nehmen (Bibliothekseinstellungen, in der Adresse nach `List=`).
- Ob der Trigger für `imports/` auch Dateien in Unterordnern meldet (`identity-stamp-flow.md`, Test Schritt 6).

Schlägt ein Lauf der Fabrik mit einer Meldung fehl: Foto der Meldung; die Definition wird im Generator (`scripts/build_flow_definitions.py`) korrigiert, nicht von Hand.
