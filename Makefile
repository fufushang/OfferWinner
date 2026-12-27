# OfferWinner developer commands
.DEFAULT_GOAL := run
.PHONY: install dev app run universal test lint format screenshot gif clean help
export electron_config_cache = $(CURDIR)/.electron-cache
CPU := $(shell node -p process.arch)
CACHE_DIR := $(firstword $(wildcard .electron-cache/*/))
LOCAL_CACHE := $(if $(CACHE_DIR),--electron-zip-dir=$(CACHE_DIR))
PACK = node tools/package-mac.cjs . OfferWinner --platform=darwin --icon=build/icon.icns --extend-info=extend-info.plist --app-bundle-id=com.offerwinner.desktop --prune=true --overwrite --out=dist $(LOCAL_CACHE)
node_modules: package-lock.json package.json
	npm ci
install: node_modules
ifeq ($(shell uname -s),Darwin)
run: dist/.ow-$(CPU)
	open "dist/OfferWinner-darwin-$(CPU)/OfferWinner.app"
dist/.ow-$(CPU): $(shell find src -type f) package.json build/icon.icns extend-info.plist | node_modules
	$(PACK) --arch=$(CPU)
	codesign -s - --deep --force "dist/OfferWinner-darwin-$(CPU)/OfferWinner.app"
	touch "$@"
else
run: install
	npm start
endif
app: install
	$(PACK) --arch=$(CPU)
	codesign -s - --deep --force "dist/OfferWinner-darwin-$(CPU)/OfferWinner.app"
	open "dist/OfferWinner-darwin-$(CPU)/OfferWinner.app"
universal: install
	$(PACK) --arch=universal
	codesign -s - --deep --force dist/OfferWinner-darwin-universal/OfferWinner.app
	open dist/OfferWinner-darwin-universal/OfferWinner.app
dev test lint format screenshot gif: install
	npm run $@
clean:
	node -e "for(const p of ['dist','node_modules'])require('node:fs').rmSync(p,{force:true,recursive:true})"
help:
	@echo "OfferWinner targets: run dev install app universal test lint format screenshot gif clean"
