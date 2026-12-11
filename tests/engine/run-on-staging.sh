#!/usr/bin/env bash
# Motor testini staging konteynerinde çalıştırır (gerçek arama yapılmaz, Vapi sahte).
# Kullanım: bash tests/engine/run-on-staging.sh
# railway ssh'ta scp yok ve komut satırı uzunluğu sınırlı — dosya base64 parçalarıyla
# /tmp'ye yazılır, sonra çözülüp çalıştırılır.
set -euo pipefail
cd "$(dirname "$0")/../.."
SSH="railway ssh --service propcall-app-staging --environment staging --"
B64=$(base64 -w0 tests/engine/retry-engine.test.js)
$SSH sh -c "rm -f /tmp/engine-test.b64" >/dev/null
CHUNK=2500
for ((i = 0; i < ${#B64}; i += CHUNK)); do
  part=${B64:i:CHUNK}
  $SSH sh -c "printf %s $part >> /tmp/engine-test.b64" >/dev/null
done
$SSH sh -c "base64 -d /tmp/engine-test.b64 > /tmp/engine-test.js && cd /app && node /tmp/engine-test.js"
