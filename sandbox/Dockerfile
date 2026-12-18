FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
ENV PLAYWRIGHT_BROWSERS_PATH=/runner/browsers
RUN --mount=type=secret,id=ca,target=/etc/ssl/certs/ca-certificates.crt \
    export NODE_USE_SYSTEM_CA=1 NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt && \
    npm install -g bun@1.3.14 && npm install --prefix /runner playwright-core@1.66.0 zod@4.6.6 && \
    /runner/node_modules/.bin/playwright-core install ffmpeg
WORKDIR /app
COPY deps/ /runner/deps/
RUN --mount=type=secret,id=ca,target=/etc/ssl/certs/ca-certificates.crt \
    chmod 644 /runner/deps/* && cp /runner/deps/* . && \
    if test -f bun.lock; then NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt bun install --ignore-scripts --frozen-lockfile; else NODE_USE_SYSTEM_CA=1 npm ci --ignore-scripts; fi && \
    chown -R node:node /app
COPY --chmod=0644 check.ts protocol.ts /runner/
USER node
CMD ["sleep", "180"]
