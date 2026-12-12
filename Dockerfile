FROM node:24-slim
WORKDIR /app
COPY demo/package.json demo/package-lock.json demo/
RUN npm --prefix demo ci
COPY . .
RUN npm --prefix demo run build
ENV PORT=4000 DB_PATH=/data/enlace_culiacan.db BACKUP_DIR=/data/respaldos
VOLUME /data
EXPOSE 4000
CMD ["node", "--no-warnings", "backend/server.mjs"]
