FROM mcr.microsoft.com/playwright:v1.49.0-jammy

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /opt/app

RUN apt-get update \
  && apt-get install -y --no-install-recommends xvfb \
  && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev

COPY server.js signin.html ui.html entrypoint.sh ./
RUN chmod +x entrypoint.sh

# Headful under a virtual display: better odds the invisible reCAPTCHA passes.
ENV PORT=8099 HEADLESS=0 DISPLAY=:99
CMD [ "./entrypoint.sh" ]
