FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY demo/package.json demo/package-lock.json demo/
RUN npm --prefix demo ci
COPY . .
RUN npm --prefix demo run build
ENV PORT=4000 BACKUP_DIR=/data/respaldos
# Sin privilegios de administrador: solo puede escribir en /data
RUN mkdir -p /data/respaldos && chown -R node:node /data
VOLUME /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--no-warnings", "backend/server.mjs"]
