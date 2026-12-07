# Always-On OpenBitFun Assistant Execution Host (Linux / GPU Workstation / Cloud VM)
# Runs OpenBitFun CLI in headless peer-host mode with Xvfb virtual display & Chromium support
# so assistant runs, evaluations, and browser routines finish even when all desktop/mobile
# controllers are offline.

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    xvfb \
    chromium \
    dbus-x11 \
    fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

ENV OPENBITFUN_ALWAYS_ON_HOST=1
ENV DISPLAY=:99
ENV CHROME_BIN=/usr/bin/chromium

WORKDIR /var/lib/openbitfun
COPY openbitfun /usr/local/bin/openbitfun
RUN chmod +x /usr/local/bin/openbitfun

EXPOSE 18420

ENTRYPOINT ["/bin/sh", "-c", "Xvfb :99 -screen 0 1440x900x24 & exec /usr/local/bin/openbitfun peer-host --always-on --data-dir /var/lib/openbitfun"]
