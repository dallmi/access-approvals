# Test: Kann ein Flow die Exporte aus einem SharePoint-Ordner lesen?

Stand: 17.12.2026. Lokal getestet, in der echten Umgebung noch nicht gelaufen. Office Scripts und der Excel-Connector sind dort erlaubt (in einem anderen Projekt gelaufen, 16.12.2026).

**Ziel:** Das Social-Media-Team legt die Exporte (CyberArk, Entitlements Log) in einen Ordner, und der Rest läuft von selbst. Dieser Test prüft nur den ersten Schritt: Eine neue Datei startet einen Flow, ein Office Script liest sie, und du bekommst eine Mail mit Zahlen. Es wird nichts importiert, und niemand sonst bekommt eine Mail.

**Dauer:** etwa 20 Minuten.

## 1. Installer aktualisieren (2 Minuten)

`install_access_approvals.py` von GitHub kopieren (**Copy raw file**), über die alte Datei speichern, ausführen.

## 2. Ordner und Office Script anlegen (6 Minuten)

1. In SharePoint einen Ordner **`Exports`** anlegen, **außerhalb** des Daten-Ordners des Tools (nicht neben `events`, `imports`, `stamps`, `state`).
2. **Zugriff einschränken**, bevor eine echte Datei hineinkommt: nur du und die Personen, die exportieren. Die Exporte enthalten Namen, Personalnummern und E-Mail-Adressen, und wegen der Aufbewahrungsrichtlinie behält SharePoint auch von gelöschten Dateien eine Kopie.
3. Den gefilterten CyberArk-Export hochladen und im Browser öffnen → Reiter **Automatisieren** → **Neues Skript**.
4. Den vorhandenen Code löschen und den ganzen Inhalt von `power-automate/office-scripts/read-export.ts` einfügen (auf GitHub öffnen → **Copy raw file**).
5. Umbenennen in **`Access Approvals read export`** → **Skript speichern** → **Ausführen**. Es darf kein Fehler erscheinen. Das Skript ändert nichts an der Datei.

Meldet Excel *Wir konnten Ihr Skript nicht freigeben*: **Schließen** und weitermachen. Der Flow läuft mit deinem Konto und liest das Skript aus deinem OneDrive.

## 3. Probe-Flow (5 Minuten)

Er liefert die internen Kennungen von Bibliothek und Skript. Man kann sie nicht von Hand eintippen.

1. Power Automate → **Erstellen** → **Direkter Cloud-Flow**, Name `ZZ Export Probe`, Trigger **Flow manuell auslösen**.
2. Aktion **Excel Online (Business) → Skript ausführen**. Nicht *Skript aus SharePoint-Bibliothek ausführen*.
   - **Speicherort:** die SharePoint-Seite mit dem Ordner `Exports` (nicht OneDrive)
   - **Dokumentbibliothek:** die Bibliothek mit dem Ordner
   - **Datei:** der hochgeladene Export
   - **Skript:** `Access Approvals read export`
3. **Speichern** → **Testen**. Die Aktion muss grün sein; in ihrer Ausgabe steht `"kind": "CyberArk"`.
4. **Bearbeiten** → die Aktion anklicken → Reiter **Codeansicht** → alles kopieren. Nirgends einfügen, das Skript im nächsten Schritt liest die Zwischenablage.

## 4. Test-Flow erzeugen (4 Minuten)

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py test-export
   ```
2. Zuerst fragt es nach dem **Export-Ordner** und der **ID der Bibliothek** (wie beim Daten-Ordner). Bei *Skript ausfuehren* muss die Codeansicht aus Schritt 3 in der Zwischenablage sein: notfalls noch einmal kopieren, dann im Fenster nur **Enter** drücken. Danach kommen deine E-Mail-Adresse und die Vertraulichkeitsbezeichnung; beides ist meist schon gespeichert.
3. **„ZZ Flow factory“** → **Ausführen** → Feld **definitionJson** → **Strg+V** → **Flow ausführen** → im Fenster **Enter**.

## 5. Einschalten und testen (5 Minuten)

1. **Meine Flows** → **„ZZ Test - read a new export“** → **Einschalten**.
2. **Erst danach** beide Exporte in `Exports` hochladen, jeweils unter einem **neuen Namen**. Eine Datei, die schon da war oder überschrieben wird, startet den Flow nicht.
3. Nach einigen Minuten kommt je Datei eine Mail:

| Datei | Betreff | Im Text |
|---|---|---|
| CyberArk | `[TEST] Export read: CyberArk, … usable rows` | Konten, verschiedene Safes, fällig in 30 Tagen, überfällig |
| Entitlements Log | `[TEST] Export read: Entitlements, … usable rows` | Zeilen mit `_PWADM`, davon nutzbar (aktiv, nicht abgelaufen, mit E-Mail) |

Darunter steht die Fußzeile der Datei mit den gesetzten Filtern. Steht im Betreff **PLEASE CHECK**, nennt der Text den Grund.

4. Danach den Flow und `ZZ Export Probe` **ausschalten**. Bescheid geben, welche Zahlen in den beiden Mails standen; ein Foto reicht.

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Fabrik: „Für den Flow fehlt eine Verbindung für die API … excelonlinebusiness“ | Schritt 3 legt sie an. Den Probe-Flow einmal speichern, dann Schritt 4 wiederholen |
| Meldung mit **Datenrichtlinie** oder **DLP** | SharePoint, Excel und Outlook dürfen nicht in einem Flow stehen. Foto der Meldung |
| Mail „Export could not be read“ | Im Lauf den roten Schritt *Read_export* öffnen, Foto. Häufig ist die Datei noch in Excel offen: schließen und unter neuem Namen noch einmal hochladen |
| Keine Mail, kein Lauf | Die Datei war schon vor dem Einschalten da, oder sie liegt in einem anderen Ordner |
| Lauf grün, aber keine Mail | Die Datei ist keine `.xlsx`, oder Exchange hat die Mail abgewiesen (Unzustellbarkeitsbericht im Posteingang) |
