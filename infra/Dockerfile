# Three small images: the web pages, the background worker and the backups. Versions are fixed by their digest.
FROM node:24.12.0-alpine@sha256:c921b97d4b74f51744057454b306b418cf693865e73b8100559189605f6955b8 AS build
WORKDIR /app
RUN npm install -g pnpm@10.28.0 --ignore-scripts
COPY package.json pnpm-lock.yaml pnpm-workspace.yam[l] .npmr[c] ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY shared shared
COPY server server
COPY web web
COPY infra/build.mjs infra/build.mjs
# These are public: they are part of the web page.
ARG VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY VITE_APP_NAME VITE_BUSINESS_NAME VITE_BUSINESS_ADDRESS VITE_CONTACT_EMAIL VITE_LEGAL_REVIEWED_ON
RUN node infra/build.mjs /out

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /out/web /srv

FROM node:24.12.0-alpine@sha256:c921b97d4b74f51744057454b306b418cf693865e73b8100559189605f6955b8 AS worker
ENV NODE_ENV=production CRM_WORKER=1
COPY --from=build /out/worker /app
USER node
CMD ["node","/app/worker.mjs"]

FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325 AS backup
RUN apk add --no-cache age
COPY infra/backup.sh infra/restore.sh /usr/local/bin/
USER postgres
ENTRYPOINT []
CMD ["sh","/usr/local/bin/backup.sh"]
