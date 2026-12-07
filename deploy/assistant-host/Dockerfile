# Always-On OpenBitFun Assistant Execution Host (Linux / GPU Workstation / Cloud VM)
# Runs the real `openbitfun daemon run` headless host with Xvfb virtual display & Chromium
# support so assistant runs, evaluations, and browser routines finish even when all desktop
# and mobile controllers are offline.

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

ENV HOME=/var/lib/openbitfun
ENV XDG_DATA_HOME=/var/lib/openbitfun/.local/share
ENV XDG_CONFIG_HOME=/var/lib/openbitfun/.config
ENV OPENBITFUN_ALWAYS_ON_HOST=1
ENV DISPLAY=:99
ENV CHROME_BIN=/usr/bin/chromium

WORKDIR /var/lib/openbitfun
COPY openbitfun /usr/local/bin/openbitfun
RUN chmod +x /usr/local/bin/openbitfun

EXPOSE 18420

ENTRYPOINT ["/bin/sh", "-c", "Xvfb :99 -screen 0 1440x900x24 & exec /usr/local/bin/openbitfun daemon run"]
