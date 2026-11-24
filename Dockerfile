FROM node:20-alpine

ENV NODE_ENV=production

# KRB raporu PDF'i için sistem Chromium (puppeteer-core kendi tarayıcısını indirmez).
# Mustafa'nın kararı 2026-11-24: PDF Chromium ile, imaj büyümesi (~300 MB) kabul.
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

WORKDIR /app

COPY package*.json ./
# NODE_ENV=production tek başına devDependencies'i (typescript) atlardı — build için gerekli.
RUN npm ci --include=dev

COPY . .

RUN npm run build

EXPOSE 3000

CMD ["node", "dist/server.js"]
