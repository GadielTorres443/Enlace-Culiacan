FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY demo/package.json demo/package-lock.json demo/
RUN npm --prefix demo ci
COPY . .
RUN npm --prefix demo run build
ENV PORT=4000 BACKUP_DIR=/data/respaldos
VOLUME /data
EXPOSE 4000
CMD ["node", "--no-warnings", "backend/server.mjs"]
