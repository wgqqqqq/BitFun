# OpenBitFun Always-On Assistant Execution Host

This directory provides reproducible deployment templates for running an always-on OpenBitFun 2.0.X execution host (such as an online GPU workstation or a self-hosted Linux VM) using the built-in CLI daemon (`openbitfun daemon run`).

## Prerequisites

Sign in once on the host so the persisted account session is stored under `$HOME`:

```bash
openbitfun
# Inside the CLI, authenticate with `/login`, then exit.
```

## What this enables

- **Controller-independent execution**: Tasks delegated from desktop or mobile continue executing after all UI clients disconnect; reports and permission-scoped `ArtifactRef`s are persisted and delivered when controllers reconnect.
- **Explicit capability reporting**: The host advertises its online status, workspaces, available ACP agents, browser availability, and graphical/virtual-display session via `assistant_bot_desktop_takeover` (`register_device`).
- **Isolated concurrency & takeover safety**: Independent workspaces and isolated browser contexts run concurrently; shared physical desktop sessions enforce single-operator mutual exclusion and halt immediately on human takeover.
- **Built-in service manager integration**: On Linux and macOS, `openbitfun daemon install` / `openbitfun daemon status` / `openbitfun daemon uninstall` manages a systemd user unit or macOS LaunchAgent automatically.

## Deployment options

### 1. Built-in CLI daemon installer (Recommended for bare-metal Linux / macOS)

```bash
openbitfun daemon install
openbitfun daemon status
```

### 2. Custom systemd user unit (Headless GPU workstation / Linux host)

```bash
mkdir -p ~/.config/systemd/user
install -m 0644 openbitfun-assistant-host.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now openbitfun-assistant-host.service
loginctl enable-linger "$USER"
```

### 3. Docker (Self-hosted VM with Xvfb + Chromium)

```bash
# Copy the built Linux `openbitfun` binary next to Dockerfile, then:
docker build -t openbitfun-assistant-host .
docker run -d --name openbitfun-host --restart unless-stopped \
  -v openbitfun-data:/var/lib/openbitfun \
  openbitfun-assistant-host
```
