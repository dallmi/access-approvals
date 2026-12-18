# Passwort-Erinnerungen direkt aus den Exporten

Stand: 17.12.2026. Als Ganzes lokal durchgespielt (Flow im Simulator mit dem echten Office Script), in der echten Umgebung noch nicht gelaufen. Voraussetzung ist der bestandene Test aus `TEST-EXPORT-ORDNER.md`: Ordner, Office Script und Probe-Flow gibt es dann schon.

## Was passiert

1. Das Team lädt den CyberArk-Export und das Entitlements Log in den Export-Ordner. Dateinamen sind egal.
2. Der Flow wartet 5 Minuten auf die zweite Datei und nimmt dann den neuesten Export jeder Art.
3. Er verknüpft `SAFE` (ohne `SM-` und ohne die letzte Endung) mit `AccessRightName` (ohne `_PWADM`).
4. Jeder Access Admin bekommt **eine** Mail mit allen eigenen Konten, die in höchstens 30 Tagen fällig oder überfällig sind. Das Team-Postfach steht in CC.
5. Dieselbe Person wird zum selben Konto frühestens nach 7 Tagen wieder erinnert, so lange, bis ein neuer Export ein neues Fälligkeitsdatum zeigt.

Dasselbe läuft zusätzlich **jeden Montag um 8 Uhr**, auch ohne neuen Export.

| Regel | Im Einzelnen |
|---|---|
| Wer ist Access Admin? | Pro Person und Berechtigung zählt nur die neueste Zeile (`UpdateDate`). Sie muss *Active* und gültig sein und eine E-Mail-Adresse haben |
| Konto ohne Access Admin oder ohne Datum | Mail an das Team-Postfach |
| Es geht keine Erinnerung raus, nur ein Hinweis ans Team | Ein Export fehlt, ist älter als 14 Tage, unvollständig oder nicht lesbar, oder weniger als die Hälfte der Konten findet einen Access Admin |
| Versandprotokoll | `state/password-reminder-log.json` im Daten-Ordner: wann, an wen, CC, welche Konten, welches Fälligkeitsdatum. Im Testmodus getrennt: `password-reminder-log-test.json` |

Erinnerungen können bis zu 13 Tage auseinanderliegen, wenn ein Export mitten in der Woche die letzte Erinnerung ausgelöst hat und danach kein neuer kommt. Danach gilt wieder der Montagstakt.

**Noch nicht enthalten:** Das Tool zeigt diese Erinnerungen noch nicht an (Overview, Audit report). Der Nachweis ist vorerst das Versandprotokoll.

## 1. Installer und Office Script aktualisieren (5 Minuten)

1. `install_access_approvals.py` von GitHub kopieren (**Copy raw file**), über die alte Datei speichern, ausführen.
2. Eine Excel-Datei im Export-Ordner im Browser öffnen → **Automatisieren** → **`Access Approvals read export`** → **Bearbeiten**.
3. Den ganzen Code **ersetzen** durch den Inhalt von `power-automate\office-scripts\read-export.ts` (erste Zeile: `// VERSION 2`). **Kein neues Skript anlegen und nicht umbenennen**, sonst findet der Flow es nicht.
4. **Skript speichern** → **Ausführen**. Fragt Excel nach Werten, nichts ändern und bestätigen. Es darf kein Fehler erscheinen. Danach die Datei schließen.

## 2. Flows im Testmodus erzeugen (5 Minuten)

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py rotation-exports rotation-exports-monday
   ```
2. Gespeicherte Antworten mit **Enter** bestätigen. Neu ist das **Team-Postfach**. Absender-Adresse: leer lassen, bis die Berechtigung da ist (`ABSENDER.md`).
3. Im Fenster steht **Testmodus: Alle Mails gehen nur an dich.** Dann nacheinander beide Flows in **„ZZ Flow factory“** einfügen und ausführen.

## 3. Testen (10 Minuten)

Der Test schaut **60 statt 30 Tage** voraus, damit es etwas zu sehen gibt.

1. **Meine Flows** → **„Approval Desk - password reminders on Mondays (test)“** → **Einschalten** → **Ausführen**. Das geht sofort, ohne Upload.
2. Nach etwa 2 Minuten kommen eine Übersicht **`[TEST] Password reminders: … would go out now`** und bis zu 5 Beispielmails. Prüfen:
   - Stimmen Konten, Fälligkeit und Empfänger in der Übersicht? Ein oder zwei Konten im Entitlements Log nachsehen.
   - Passt der Text der Beispielmails?
3. Noch einmal **Ausführen**: Die Übersicht meldet jetzt **0**, weil alle gerade erinnert wurden.
4. **„Approval Desk - password reminders on new export (test)“** → **Einschalten**, dann einen Export unter neuem Namen hochladen. Nach 5 bis 10 Minuten kommt wieder eine Übersicht.

Soll der Test von vorn beginnen: `password-reminder-log-test.json` im Ordner `state` löschen.

## 4. Scharf schalten (erst nach geprüftem Test)

Vorher klären: Das Social-Media-Team ist mit Text, Empfängern und CC einverstanden, und die Access Admins wissen, dass solche Mails kommen.

1. Beide Test-Flows **ausschalten**. Läuft noch *Approval Desk - weekly rotation reminder*, auch diesen, sonst kommen Erinnerungen doppelt.
2. ```
   python power-automate\scripts\prepare_flows.py rotation-exports rotation-exports-monday --live
   ```
   Im Fenster steht **ECHTBETRIEB**. Beide Flows in die Fabrik einfügen und einschalten.

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Roter Schritt *Read_file* oder *Plan* | Office Script nicht aktualisiert (Schritt 1) oder Datei noch in Excel offen. Foto der Meldung |
| Mail „reminders on hold“ | Der Grund steht in der Mail. Meist fehlt ein Export oder er ist zu alt |
| Lauf rot, Code *NoExport* | Keine lesbare `.xlsx` im Export-Ordner |
| Lauf rot, Code *LogUnreadable* | Das Protokoll war nicht lesbar. Es wurde bewusst nichts verschickt |
| Lauf rot, Code *NotAllSent* | Einzelne Mails gingen nicht raus. Der nächste Lauf holt genau diese nach |
| Lauf rot, Code *LogNotWritten* | Mails gingen raus, stehen aber nicht im Protokoll. Vor dem nächsten Lauf melden, sonst kommen sie doppelt |

**Datenschutz:** Der Laufverlauf des Flows und das Protokoll enthalten Namen, E-Mail-Adressen und Kontonamen. Den Verlauf sehen alle Besitzer des Flows, das Protokoll alle mit Zugriff auf den Daten-Ordner.
