FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4310 DATA_DIR=/app/storage CONTENT_DIR=/app/content
COPY homepage/package.json homepage/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY homepage/src ./src
COPY homepage/public ./public
COPY homepage/LICENSE ./LICENSE
RUN mkdir -p /app/storage /app/content && chown -R node:node /app/storage /app/content
USER node
EXPOSE 4310
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:4310/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.mjs"]
