#!/usr/bin/env bash
# Lädt ein Image in die Registry, bei einem Abbruch der Verbindung bis zu viermal.
# Schon übertragene Schichten überspringt docker beim nächsten Versuch.
set -euo pipefail

for wait in 15 30 60; do
  if docker push "$1"; then exit 0; fi
  echo "::warning::Hochladen von $1 abgebrochen, neuer Versuch in $wait Sekunden."
  sleep "$wait"
done
docker push "$1" && exit 0
echo "::error::$1 ließ sich nicht hochladen. Den Lauf später erneut starten."
exit 1
