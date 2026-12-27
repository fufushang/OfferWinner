#!/usr/bin/env bash
# Refresh the existing user-level WSL service, preserving the account database.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
svc="$HOME/interview-accounts"
web="$svc/web"
cd "$repo"
mkdir -p "$svc" "$web/src/renderer" "$web/src/shared" "$web/assets" "$HOME/.config/systemd/user"
install -m 600 backend/{server,beta_web,ip_language,windows_releases,support,site_chat,managed_ai,managed_voice,google_login,account_access,partners,admin,materials_sync}.py src/shared/preferences.json "$svc/"
install -m 600 src/shared/{preferences.json,access-time.js} "$web/src/shared/"
install -m 600 src/renderer/{partners.css,partners.js,partner-qr.js,web-login.html,web-login.js,web-login.css,dashboard.html,dashboard.css,notebook.css,dashboard-web.js,dashboard-pages.js,dashboard-resources.js,practice-examples.js,practice-journal.js,answer-check.js,answer-format.js,dashboard.js} "$web/src/renderer/"
mkdir -p "$web/website"
install -m 600 website/{affiliate-en.html,affiliate.html,affiliate.js,index.html,en.html,home.css,home.js,chat.js,practice-answer.png,admin.html,admin.css,admin.js,my-account.html,my-account.js} "$web/website/"
install -m 600 website/{terms,privacy-policy,refund-policy,interview,written,pricing,manual,privacy}{,-en}.html \
  website/{questions,ai-interview,cpp-interview,java-interview,python-interview}.html \
  website/{product.css,product.js,questions.css,questions.js,events.js,sitemap.xml} "$web/website/"
WINDOWS_ARCHIVE="$repo/dist/Interview-Assistant-Windows-x64.zip" bash tools/package-demo-downloads.sh "$svc/releases" --windows-only
install -m 600 backend/interview-accounts.service "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user restart interview-accounts
curl --retry 8 --retry-connrefused -fsS http://127.0.0.1:18745/login -o /dev/null
curl -fsS http://127.0.0.1:18745/release/windows
