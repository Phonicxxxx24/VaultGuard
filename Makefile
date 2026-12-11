.PHONY: help setup doctor devnet dev dev-all daemon-once demo-reset smoke test e2e build check

help: ## Show available VaultGuard developer & judge targets
	@echo "VaultGuard — Quick Targets"
	@echo "  make setup        Copy .env.example -> .env (if missing) and install dependencies"
	@echo "  make doctor       Verify CoinGecko key, Node >=20, and Solana RPC reachability"
	@echo "  make devnet       Bootstrap Devnet 2-of-3 Squads v4 multisig & Vault 0 tokens"
	@echo "  make dev          Start Web Console (:3000) + MCP Server (:4001)"
	@echo "  make dev-all      Start Web Console + MCP Server + Autonomous Daemon"
	@echo "  make daemon-once  Run one autonomous daemon evaluation cycle and exit"
	@echo "  make demo-reset   Re-settle Active Devnet proposals and top up Vault 0 balances"
	@echo "  make smoke        Run live CoinGecko and MCP smoke checks"
	@echo "  make test         Run all workspace unit tests"
	@echo "  make e2e          Run live Solana Devnet end-to-end test"
	@echo "  make check        Run secret scan, strict typecheck, tests, and web build"

setup: ## Copy .env.example -> .env if absent and install npm dependencies
	node -e "const fs=require('fs'); if(!fs.existsSync('.env')){fs.copyFileSync('.env.example','.env'); console.log('Created .env from .env.example — add COINGECKO_PRO_API_KEY inside .env.');} else {console.log('.env already exists — keeping current file.');}"
	npm install

doctor: ## Check environment readiness and live API/RPC connectivity
	npm run doctor

devnet: ## Bootstrap Devnet 2-of-3 Squads v4 multisig, Initiate-only agent, and Vault 0
	npm run setup:devnet

dev: ## Start Web Console (http://localhost:3000) and MCP Server (http://localhost:4001/mcp)
	npm run dev

dev-all: ## Start Web Console, MCP Server, and Autonomous Daemon
	npm run dev:all

daemon-once: ## Execute a single autonomous daemon cycle (RUN_ONCE=true)
	node -e "const {spawnSync}=require('child_process'); const r=spawnSync('npm',['run','dev:daemon'],{stdio:'inherit',shell:true,env:{...process.env,RUN_ONCE:'true'}}); process.exit(r.status??1);"

demo-reset: ## Re-settle Active Devnet proposals and top up Vault 0 balances
	npm run demo:reset

smoke: ## Run live CoinGecko SDK and MCP server verification scripts
	npm run smoke:coingecko
	npm run smoke:mcp

test: ## Run Vitest unit tests across all workspaces
	npm test

e2e: ## Run live Solana Devnet Squads v4 E2E test
	npm run test:e2e --workspace=packages/core

build: ## Build production Next.js bundle
	npm run build

check: ## Full pre-submission gate: check:secrets, tsc, npm test, and web build
	npm run check:secrets
	npx tsc --noEmit
	npm test
	npm run build --workspace=apps/web
