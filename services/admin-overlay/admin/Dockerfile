FROM node:24.24.0-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

WORKDIR /app

# ffmpeg converts uploaded recordings for the transcription app.
RUN apk add --no-cache ffmpeg

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY lib/ ./lib/
COPY views/ ./views/
COPY defaults/ ./defaults/
# Font for the preview image of shared links (SIL Open Font License).
COPY fonts/ ./fonts/

EXPOSE 3002

CMD ["node", "server.js"]
