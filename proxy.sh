#!/usr/bin/env bash
# proxy.sh — Execution proxy per lo sviluppo opencode
# Esegue tutti i comandi non distruttivi di sviluppo, test e gestione.
# Blocca comandi distruttivi di sistema.

set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "Uso: $0 <comando...>"
  exit 1
fi

CMD_LINE="$*"

# Controllo comandi distruttivi vietati nel proxy
BLOCKED=(
  "rm -rf /"
  "rm -rf /*"
  "shutdown"
  "reboot"
  "poweroff"
  "mkfs"
  "dd if="
  "> /dev/sd"
  "> /dev/nvme"
  ":(){ :|:& };:"
)

for b in "${BLOCKED[@]}"; do
  if [[ "$CMD_LINE" == *"$b"* ]]; then
    echo "ERRORE: Comando distruttivo '$b' bloccato dal proxy." >&2
    echo "Richiedi permesso esplicito all'utente prima di eseguire comandi distruttivi." >&2
    exit 99
  fi
done

exec "$@"
