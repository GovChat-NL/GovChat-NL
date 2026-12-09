FROM node:20-alpine

WORKDIR /app

# pandoc makes the Word and PDF files of a complete Rapport or Factsheet
# (lib/beleidskompas/export), with typst as its PDF engine.
RUN apk add --no-cache pandoc-cli typst

COPY package.json ./
RUN npm install --omit=dev

COPY server.js ./
COPY db/ ./db/
COPY lib/ ./lib/
COPY views/ ./views/
COPY defaults/ ./defaults/

EXPOSE 3002

CMD ["node", "server.js"]
