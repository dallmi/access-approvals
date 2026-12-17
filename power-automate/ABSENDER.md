# Erinnerungen von einem gemeinsamen Postfach senden

Stand: 17.12.2026. Gebaut, aber in der echten Umgebung noch nicht gelaufen. Gilt für den Test-Flow und die drei Rotations-Flows (wöchentliche Erinnerung, Eskalation, Erinnerung von Hand). Ohne Absender senden sie wie bisher aus dem Postfach der Outlook-Verbindung.

**Ergebnis:** Der Empfänger sieht „‹Servicekonto› im Auftrag von ‹gemeinsames Postfach›“. Antworten gehen an das gemeinsame Postfach.

**Dauer:** etwa 15 Minuten, sobald die Berechtigung da ist.

## 1. Voraussetzungen (IT)

- Das Servicekonto hat ein eigenes Postfach, und du kannst dich damit in Power Automate anmelden.
- Das Servicekonto hat auf dem gemeinsamen Postfach das Recht **Send on Behalf** (`Set-Mailbox -GrantSendOnBehalfTo`). **Nicht zusätzlich Send As:** Hat es beides, gilt Send As, und der Empfänger sieht nur das gemeinsame Postfach.
- Das gemeinsame Postfach ist nicht aus der Adressliste ausgeblendet. Sonst scheitert der Versand.

## 2. Test-Flow mit Absender erzeugen

1. Installer aktualisieren, dann in der Anaconda Prompt im Installationsordner:
   ```
   python power-automate\scripts\prepare_flows.py test-mail
   ```
2. Bei **Absender-Adresse** die Adresse des gemeinsamen Postfachs eingeben → **Enter**. Sie bleibt nur auf diesem Rechner. Ändern: beim nächsten Start bei „Weiter damit?“ **n** eingeben. Leer lassen = kein eigener Absender.
3. Wie gewohnt in **„ZZ Flow factory“** einfügen und ausführen. Der neue Flow ist ausgeschaltet.

## 3. Outlook-Verbindung auf das Servicekonto stellen

Die Fabrik nimmt immer die erste Outlook-Verbindung in deiner Liste, meist deine eigene. Deshalb in jedem neuen Flow prüfen, **bevor** du ihn einschaltest:

1. **Meine Flows** → den Flow → **Bearbeiten**.
2. Den Mail-Schritt anklicken (Name beginnt mit **Send_**). Unten steht die Verbindung → **Verbindung ändern**.
3. Die Verbindung des Servicekontos wählen. Fehlt sie: **Neu hinzufügen** und mit dem Servicekonto anmelden.
4. Die wöchentliche Erinnerung hat drei Mail-Schritte: `Send_held_mail`, `Send_team_mail`, `Send_group_mail`. Alle drei prüfen.
5. **Speichern**.

Die **SharePoint**-Verbindung bleibt, wie sie ist. Das Versandprotokoll schreibt weiter dasselbe Konto, also bleibt auch der Eintrag unter **Flow accounts** im Tool gleich.

## 4. Testen

Den Test-Flow einschalten (`TEST-ERINNERUNG.md`, Schritte 3 bis 5) und prüfen:

- Die Mail **kommt an**. Ein grüner Lauf allein reicht nicht.
- Als Absender steht „‹Servicekonto› im Auftrag von ‹gemeinsames Postfach›“.
- **Antworten** trägt das gemeinsame Postfach ein.

Erst danach die Rotations-Flows neu erzeugen, mit denselben Schritten 2 und 3:

```
python power-automate\scripts\prepare_flows.py rotation-reminder rotation-escalation rotation-reminder-now
```

Nur die Flows nennen, die ihr nutzt. Die Fabrik legt **neue** Flows an und ändert keine vorhandenen: den alten Flow **ausschalten**, bevor der neue läuft, sonst gehen die Mails doppelt raus.

## Falls etwas nicht klappt

| Was du siehst | Woran es liegt |
|---|---|
| Roter Mail-Schritt, Meldung mit **ErrorSendAsDenied** oder „not allowed to send as“ | Das Recht fehlt, ist noch nicht aktiv (nach der Vergabe etwas warten) oder der Schritt nutzt noch die falsche Verbindung (Abschnitt 3) |
| Der Empfänger sieht nur das gemeinsame Postfach | Das Konto hat auch **Send As**. Die IT muss es entfernen |
| Der Empfänger sieht deinen Namen | Der Schritt nutzt noch deine Outlook-Verbindung (Abschnitt 3) |
| *Unzustellbar*, „must have a sensitivity label assigned“ | Das Servicekonto darf die Vertraulichkeitsbezeichnung vermutlich nicht verwenden. Mit der IT klären. Der Bericht landet eventuell im Postfach des Servicekontos |
