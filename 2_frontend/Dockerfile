FROM node:22-bookworm-slim AS build

WORKDIR /app
ENV CYPRESS_INSTALL_BINARY=0
COPY package*.json ./
RUN npm ci
COPY react ./react
RUN npm run build:react

FROM nginx:1.29-alpine AS runtime
ENV NGINX_ENVSUBST_FILTER=^(DNS_RESOLVER|BACKEND_UPSTREAM|GRAFANA_UPSTREAM)$
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY nginx/dns-resolver.envsh /docker-entrypoint.d/05-dns-resolver.envsh
COPY --from=build /app/dist-react/ /usr/share/nginx/html/
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
	CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
