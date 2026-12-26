FROM node:22-bookworm

USER root

RUN apt-get update && \
    apt-get install -y ffmpeg && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 8000
VOLUME ["/app/session", "/app/data"]

CMD ["node", "index.js"]
