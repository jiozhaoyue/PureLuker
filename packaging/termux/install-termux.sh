#!/data/data/com.termux/files/usr/bin/bash
# PureLuker Termux quick installer (AGPL-3.0-only)
set -euo pipefail
pkg update -y
pkg install -y nodejs-lts
npm install -g @jiozhaoyue/pureluker@next
echo "Run: pureluker --port 8080 --proxy"
