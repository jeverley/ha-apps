FROM mcr.microsoft.com/playwright:v1.49.0-jammy

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /opt/app

COPY package.json ./
RUN npm install --omit=dev

COPY server.js signin.html ui.html ./

ENV PORT=8099
CMD [ "xvfb-run", "-a", "node", "server.js" ]
