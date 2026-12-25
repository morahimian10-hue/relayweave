FROM node:22-alpine

WORKDIR /app
RUN addgroup -S relayweave && adduser -S relayweave -G relayweave

COPY package.json LICENSE README.md ./
COPY bin ./bin
COPY src ./src

RUN mkdir -p /data && chown -R relayweave:relayweave /data /app
USER relayweave

ENV RELAYWEAVE_HOST=0.0.0.0
ENV RELAYWEAVE_PORT=8787
ENV RELAYWEAVE_DATA_DIR=/data

EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "bin/relayweave.js", "start"]
