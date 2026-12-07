# OpenBitFun Always-On Assistant Execution Host

This directory provides reproducible deployment templates for running an always-on OpenBitFun 2.0.X execution host (such as an online GPU workstation like a 5090 server or a self-hosted Linux VM).

## What this enables

- **Controller-independent execution**: Tasks delegated from desktop or mobile continue executing after all UI clients disconnect; reports and permission-scoped `ArtifactRef`s are persisted and delivered when controllers reconnect.
- **Explicit capability reporting**: The host advertises its online status, workspaces, available ACP agents, browser availability, and graphical/virtual-display session via `assistant_bot_desktop_takeover` (`register_device`).
- **Isolated concurrency & takeover safety**: Independent workspaces and isolated browser contexts run concurrently; shared physical desktop sessions enforce single-operator mutual exclusion and halt immediately on human takeover.

## Deployment options

### 1. systemd (Bare-metal GPU workstation / Linux host)

```bash
sudo install -m 0644 openbitfun-assistant-host.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now openbitfun-assistant-host.service
```

### 2. Docker (Self-hosted VM with Xvfb + Chromium)

```bash
# Copy the built Linux `openbitfun` binary next to Dockerfile, then:
docker build -t openbitfun-assistant-host .
docker run -d --name openbitfun-host --restart unless-stopped \
  -v openbitfun-data:/var/lib/openbitfun \
  openbitfun-assistant-host
```
