# Passwort-Erinnerungen direkt aus den Exporten

Stand: 18.12.2026. Versionen 2 bis 4 liefen am 18.12.2026 in der echten Umgebung im Testmodus (echte Exporte, Mails nur an den Tester). Version 5 (Stufen 4, 2 und 1 Woche, ein Flow an Werktagen, Hinweis auf den Stand des Exports) lief am 18.12.2026 im Testmodus. Version 6 (die Liste der Access Admins pro Konto für das Tool) ist lokal durchgespielt, in der echten Umgebung noch nicht gelaufen. Voraussetzung ist der bestandene Test aus `TEST-EXPORT-ORDNER.md`: Ordner, Office Script und Probe-Flow gibt es dann schon.

## Was passiert

1. Das Team lädt den CyberArk-Export und das Entitlements Log in den Export-Ordner, in der Regel einmal pro Woche. Dateinamen sind egal.
2. Ein Flow läuft **jeden Werktag um 8 Uhr** (Montag bis Freitag, nicht am Wochenende) und nimmt den neuesten Export jeder Art.
3. Er verknüpft `SAFE` (ohne `SM-` und ohne die letzte Endung) mit `AccessRightName` (ohne `_PWADM`).
4. Jeder Access Admin bekommt eine Erinnerung **4 Wochen, 2 Wochen und 1 Woche vor dem Fälligkeitstag**, also am selben Wochentag wie die Fälligkeit. Fällt dieser Tag auf ein Wochenende, kommt die Mail am Freitag davor. Pro Lauf **eine** Mail pro Person mit allen Konten, die an diesem Tag eine Stufe erreichen. Das Team-Postfach steht in CC.
5. Nach dem Fälligkeitstag: einmal pro Woche, bis ein neuer Export ein neues Fälligkeitsdatum zeigt.
6. Jede Mail nennt den Stand des CyberArk-Exports und bittet, sie zu ignorieren, falls das Passwort inzwischen schon geändert wurde. Der Export ist nur wöchentlich aktuell.

**Die Stufen ändern, ohne Code:** Sie stehen im Flow in der Aktion **Settings** als `"stages": [28, 14, 7]` (Tage vor der Fälligkeit). Dort ändern, zum Beispiel auf `[30, 14, 7]`, und speichern. Das Tool liest die Stufen aus dem Versandprotokoll und rechnet ab dem nächsten Lauf mit den neuen. Einstellungen im Tool ändern an den Flows nichts.

**Verpasste Stufe:** Ist ein Konto erst spät im Export, fällt ein Lauf aus oder liegt ein Feiertag dazwischen, holt der nächste Werktag die Stufe nach. Pro Stufe gibt es trotzdem nur eine Mail. Wer ein Konto erst bei 10 Tagen bekommt, erhält die 2-Wochen-Mail und dann die 1-Wochen-Mail, nicht drei Mails auf einmal.

| Regel | Im Einzelnen |
|---|---|
| Wer ist Access Admin? | Pro Person und Berechtigung zählt nur die neueste Zeile (`UpdateDate`). Sie muss *Active* und gültig sein und eine E-Mail-Adresse haben |
| Konto ohne Access Admin oder ohne Datum, ab der ersten Stufe | Mail an das Team-Postfach, einmal pro Woche |
| Lücken in den Daten | Eine Mail an **eine** feste Adresse (Frage in `prepare_flows.py`), unabhängig von der Fälligkeit: Konten ohne Access Admin (mit der gesuchten Berechtigung), Konten ohne Fälligkeitsdatum, `_PWADM`-Berechtigungen ohne Safe in CyberArk (oft der Gegenpart eines Kontos ohne Admin), aktive Access Admins ohne E-Mail. Sie kommt sofort, wenn eine Lücke neu ist, sonst höchstens einmal pro Woche, solange Lücken bestehen. Neue Lücken sind mit *new* markiert |
| Es geht keine Erinnerung raus, nur ein Hinweis ans Team | Ein Export fehlt, ist älter als 14 Tage, unvollständig oder nicht lesbar, oder weniger als die Hälfte der Konten findet einen Access Admin |
| Access Admins pro Konto | `state/access-admins.json` im Daten-Ordner, bei jedem Lauf neu geschrieben, der nicht angehalten wurde: für jedes Konto die Access Admins, an die seine Erinnerungen gehen. Das Tool zeigt sie in der Übersicht (Spalte *Reminder to*, Filter *Reminder to*, Schnellsuche) und im Datensatz eines Kontos |
| Versandprotokoll | `state/password-reminder-log.json` im Daten-Ordner: wann, an wen, CC, welche Konten, welches Fälligkeitsdatum, welche Stufe. Im Testmodus getrennt: `password-reminder-log-test.json` |

**Im Tool (seit 18.12.2026):** Das Tool liest das Versandprotokoll im Ordnermodus und zeigt die Erinnerungen in der Übersicht, im Datensatz eines Kontos und im Audit Report. Voraussetzung: Im Tool ist derselbe CyberArk-Export importiert, den der Flow gelesen hat. Das Tool findet die Konten über Safe und Konto (Office Script ab Version 4); Konten, die es nicht findet, nennt **Set-up › Reminder flows from the exports folder**.

**Testläufe im Tool ansehen:** **Set-up › Reminder flows from the exports folder › Show the test runs as if they were sent** anhaken. Das gilt nur in deinem Browser. Oben steht dann ein gelber Hinweis, und jede Test-Erinnerung trägt im Datensatz die Marke *test* mit „would have gone to …“. Abhaken blendet sie wieder aus.

## 1. Installer und Office Script aktualisieren (5 Minuten)

1. `install_access_approvals.py` von GitHub kopieren (**Copy raw file**), über die alte Datei speichern, ausführen.
2. Eine Excel-Datei im Export-Ordner im Browser öffnen → **Automatisieren** → **`Access Approvals read export`** → **Bearbeiten**.
3. Den ganzen Code **ersetzen** durch den Inhalt von `power-automate\office-scripts\read-export.ts` (erste Zeile: `// VERSION 6`). **Kein neues Skript anlegen und nicht umbenennen**, sonst findet der Flow es nicht.
4. **Skript speichern** → **Ausführen**. Fragt Excel nach Werten, nichts ändern und bestätigen. Es darf kein Fehler erscheinen. Danach die Datei schließen.

## 2. Flows im Testmodus erzeugen (5 Minuten)

1. Anaconda Prompt, im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py rotation-exports
   ```
2. Gespeicherte Antworten mit **Enter** bestätigen. Neu ist das **Team-Postfach** und die Adresse für die **Mail zu Lücken in den Daten** (Enter = deine Testadresse). Absender-Adresse: leer lassen, bis die Berechtigung da ist (`ABSENDER.md`).
3. Im Fenster steht **Testmodus: Alle Mails gehen nur an dich.** Dann den Flow in **„ZZ Flow factory“** einfügen und ausführen.

## 3. Testen (10 Minuten)

Der Test rechnet nach denselben Regeln wie der echte Betrieb. Seine Übersicht schaut aber 60 Tage voraus: Für jedes Konto zeigt sie die Spalten **Reminder today** (welche Stufe heute fällig ist) und **Next reminders** (an welchen Tagen die nächsten Stufen kommen).

1. **Meine Flows** → **„Approval Desk - password reminders on weekdays (test)“** → **Einschalten** → **Ausführen**. Das geht sofort, ohne Upload. Danach läuft er jeden Werktag um 8 Uhr von selbst, im Test nur an dich.
2. Nach etwa 2 Minuten kommen eine Übersicht **`[TEST] Password reminders: … would go out now`**, die Mail zu Lücken in den Daten und bis zu 5 Beispielmails. Prüfen:
   - Die Übersicht hat eine Zeile **pro Konto**: Fälligkeit, alle Access Admins mit Anzahl, wer jetzt eine Mail bekäme. Stimmt das? Ein oder zwei Konten im Entitlements Log nachsehen.
   - Stehen in der Lücken-Mail die erwarteten Konten ohne Admin?
   - Passt der Text der Beispielmails?
3. Noch einmal **Ausführen**: Die Übersicht meldet jetzt **0**, weil die heutige Stufe schon verschickt ist.

Soll der Test von vorn beginnen: `password-reminder-log-test.json` im Ordner `state` löschen.

### Auf Version 6 umstellen

Das Office Script **nicht** in einer Datei des Export-Ordners bearbeiten: Eine dort offene Arbeitsmappe kann der Flow nicht lesen (BadGateway, 18.12.2026). Am besten eine beliebige andere Excel-Datei öffnen, das Script ist in jeder Datei dasselbe.

Von Version 5 aus: Schritt 1, den Flow mit „(test)“ löschen und Schritt 2 wiederholen. Das Protokoll bleibt stehen. Von älteren Versionen aus:

1. Installer holen und ausführen, Office Script ersetzen (Schritt 1, erste Zeile jetzt `// VERSION 6`).
2. Unter **Meine Flows** beide bisherigen Test-Flows löschen: *… on Mondays (test)* und *… on new export (test)*. Den neuen Flow gibt es nur noch einmal.
3. `password-reminder-log-test.json` in **Approval Desk data → state** löschen. Ältere Einträge kennen die Stufen noch nicht.
4. Schritt 2 und 3 wiederholen.

## 4. Scharf schalten (erst nach geprüftem Test)

Vorher klären: Das Social-Media-Team ist mit Text, Empfängern und CC einverstanden, und die Access Admins wissen, dass solche Mails kommen.

1. Den Test-Flow **ausschalten**. Läuft noch *Approval Desk - weekly rotation reminder*, auch diesen, sonst kommen Erinnerungen doppelt.
2. ```
   python power-automate\scripts\prepare_flows.py rotation-exports --live
   ```
   Im Fenster steht **ECHTBETRIEB**. Den Flow in die Fabrik einfügen und einschalten.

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
