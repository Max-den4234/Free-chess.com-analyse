# Free Chess.com Analyse

Eine browserbasierte Website zum kostenlosen Laden und Analysieren öffentlicher Chess.com-Partien mit Stockfish.

## Features

- Läd öffentliche Partien über die Chess.com API
- Unterstützt die letzten 1, 3 oder 6 Monate
- Stellt die Partien auf einem Schachbrett dar
- Analysiert Züge lokal im Browser mit Stockfish
- Kennzeichnet grobe Fehler, Fehler und Ungenauigkeiten

## Lokale Nutzung

Einfach einen lokalen Webserver starten, da Browserdateien Worker und Fetch-Anfragen nicht immer direkt erlauben:

```bash
python3 -m http.server 8080
```

Dann `http://localhost:8080` öffnen.

## Hosting

Die statische Website kann direkt über GitHub Pages gehostet werden.
