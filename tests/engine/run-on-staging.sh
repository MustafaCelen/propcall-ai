#!/usr/bin/env bash
# Motor testini staging konteynerinde çalıştırır (gerçek arama yapılmaz, Vapi sahte).
# Kullanım: bash tests/engine/run-on-staging.sh
# Not: tests/ klasörü imaja kopyalanır (Dockerfile COPY . .) ama deploy'u beklemek
# yerine dosyayı base64 ile gönderiyoruz — yerel sürüm her zaman çalışır.
set -euo pipefail
cd "$(dirname "$0")/../.."
B64=$(base64 -w0 tests/engine/retry-engine.test.js)
railway ssh --service propcall-app-staging --environment staging -- \
  node -e "const s=Buffer.from('$B64','base64').toString('utf8'); const m=new (require('module'))('engine-test'); m.filename='/app/engine-test.js'; m.paths=require('module')._nodeModulePaths('/app'); m._compile(s,'/app/engine-test.js');"
