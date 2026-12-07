FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY capture_and_upload.js ./

ENV BROWSER_PATH=/usr/bin/chromium \
    NO_FILE_LOG=1 \
    CAPTURE_RID_SNAPSHOTS=true \
    CAPTURE_WEBRTC_STREAMS=true \
    INTERVAL_MINUTES=15

CMD ["node", "capture_and_upload.js", "--daemon"]
