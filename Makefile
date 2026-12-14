COMPOSE_DEV = docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.dev.yaml
COMPOSE_PROD = docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.prod.yaml
COMPOSE_CI = docker compose -f compose.yaml -f compose.ci.yaml

.PHONY: dev prod down logs ps seed test lint cert health monitoring-urls

dev:
	$(COMPOSE_DEV) up -d --build

prod:
	$(COMPOSE_PROD) up -d

down:
	$(COMPOSE_DEV) down

logs:
	$(COMPOSE_DEV) logs -f --tail=200

ps:
	$(COMPOSE_DEV) ps

seed:
	$(COMPOSE_DEV) run --rm seed

test:
	npm test
	npm run test:e2e
	npm --prefix frontend run lint
	npm --prefix frontend run build

lint:
	npx eslint "{src,apps,libs,test}/**/*.ts"
	npm --prefix frontend run lint

cert:
	sh scripts/generate-self-signed-cert.sh

health:
	curl -fsS http://localhost/api/health

monitoring-urls:
	@echo "App:      http://localhost"
	@echo "API:      http://localhost/api/health"
	@echo "Grafana:  http://localhost/grafana/ (admin / GRAFANA_ADMIN_PASSWORD)"
	@echo "Prometheus (interno): http://prometheus:9090"
