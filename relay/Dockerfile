# NodeGSM relay image. Build context is THIS folder:  docker build -t nodegsm-relay .
FROM node:20-slim
ENV NODE_ENV=production RELAY_DATA=/data RELAY_HOST=0.0.0.0 RELAY_PORT=8740
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
RUN useradd --create-home --uid 10002 relay && mkdir -p /data && chown -R relay:relay /data /app
USER relay
VOLUME ["/data"]
EXPOSE 8740
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get({host:'127.0.0.1',port:process.env.RELAY_PORT||8740,path:'/healthz',timeout:4000},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "src/index.js"]
