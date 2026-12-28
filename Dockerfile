FROM node:24-alpine AS build
WORKDIR /app/web

COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts

# O Vite embute estas variáveis no JavaScript durante o build.
# No Dokploy, preencha em Environment > Build-time Arguments.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_KEY

# O front valida a importação com o mesmo schema da skill.
COPY .claude/skills/extrair-prova/references/questoes.schema.json /app/.claude/skills/extrair-prova/references/
COPY web/ ./
RUN : "${VITE_SUPABASE_URL:?defina o build arg VITE_SUPABASE_URL}" \
 && : "${VITE_SUPABASE_KEY:?defina o build arg VITE_SUPABASE_KEY}" \
 && npm run build

FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
