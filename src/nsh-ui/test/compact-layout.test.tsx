// Chat-First phone layout: under 720 px the phone opens directly on the chat
// canvas (no bottom tab bar) with a floating top bar (☰ drawer | centered
// context pill | workspace tools & actions), a ChatGPT-style push-over left
// drawer holding Search, Library, Devices & Workspaces, flat time-grouped
// sessions, and the bottom Account/Settings row, plus multi-detent bottom sheets
// for tools, context switching, and menus.

import { expect, open, test } from "nsh/test";
import { createBackend, fleetDeviceRow, fleetObpHost, fleetSessionRow } from "./support";

const APP_SUPER_AGENT = "./fixtures/obpAppSuperAgent.tsx";
const PHONE = { width: 375, height: 812, platform: "ios" as const };
const DESKTOP = { width: 1440, height: 900, platform: "macos" as const };
const MEDIUM = { width: 860, height: 800, platform: "macos" as const };
const ENTRY = { protocol: 1, cursorState: {}, deviceId: "dev-a" };

function host() {
  const backend = createBackend();
  return fleetObpHost(backend, {
    fleet: ENTRY,
    navigator: {
      revision: 2,
      full: true,
      removedDeviceIds: [],
      totals: { running: 0, waiting: 2, unread: 0 },
      devices: [
        fleetDeviceRow("dev-a", "MacBook", [
          {
            workspaceId: "workspace-1",
            name: "openbitfun",
            rootPath: "/repo",
            isHostCurrent: true,
            sessions: [fleetSessionRow("dev-a", "workspace-1", "session-1", "NSH skeleton")],
          },
        ], { isClientDevice: true }),
      ],
    },
  });
}

test("a phone opens directly on the Chat-First canvas with push-over drawer, no bottom tab bar, and full destinations", async () => {
  const entry = host();
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("phone-drawer-toggle");
  expect(app.shows("phone-tab-bar")).toBe(false);
  expect(app.shows("mobile-context-pill")).toBe(true);
  expect(app.texts().some(text => text.includes("Super Agent"))).toBe(false);

  // Tapping ☰ slides open the ChatGPT-style left drawer with search, library, workspaces, flat sessions, and account.
  await app.press("phone-drawer-toggle");
  await app.waitFor("mobile-nav-drawer");
  expect(app.shows("mobile-drawer-search")).toBe(true);
  expect(app.shows("mobile-drawer-new-chat")).toBe(true);
  expect(app.shows("mobile-drawer-library")).toBe(true);
  expect(app.shows("mobile-drawer-devices")).toBe(true);
  await app.waitFor("NSH skeleton");

  // Navigating to Library shows the mobile top bar and back returns to chat.
  await app.press("mobile-drawer-library");
  await app.waitFor("library-tab-assistants");
  expect(app.shows("phone-top-bar")).toBe(true);
  await app.press("phone-back");
  await app.waitFor("phone-drawer-toggle");

  // Opening Settings from the drawer's pinned account row works and back returns to chat.
  await app.press("phone-drawer-toggle");
  await app.waitFor("phone-account");
  await app.press("phone-account");
  await app.waitFor("text:Preferences");
  expect(app.shows("phone-tab-bar")).toBe(false);
  await app.press("phone-back");
  await app.waitFor("phone-drawer-toggle");
});

test("tapping the centered context pill opens the mobile Devices & Workspaces sheet", async () => {
  const entry = host();
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("mobile-context-pill");
  await app.press("mobile-context-pill");
  await app.waitFor("mobile-context-sheet");
  await app.waitFor("mobile-context-workspace-workspace-1");
  await app.press("mobile-context-close");
  await app.waitUntil(() => !app.shows("mobile-context-sheet"));
});

test("with Super Agent on, ☰ opens the unified mobile drawer with cloud history and account settings", async () => {
  const entry = host();
  const app = await open(APP_SUPER_AGENT, { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("phone-drawer-toggle");
  expect(app.shows("phone-tab-bar")).toBe(false);
  expect(app.shows("phone-top-bar")).toBe(true);
  await app.press("phone-drawer-toggle");
  await app.waitFor("mobile-nav-drawer");
  await app.press("mobile-drawer-scrim");
  await app.waitUntil(() => !app.shows("mobile-nav-drawer"));

  await app.press("phone-drawer-toggle");
  await app.waitFor("phone-account");
  await app.press("phone-account");
  await app.waitFor("text:Preferences");
  expect(app.shows("phone-tab-bar")).toBe(false);
});

test("user and assistant message actions have the same compact spacing on a phone", async () => {
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: host().handlers } });
  await app.waitFor("phone-drawer-toggle");
  await app.press("phone-drawer-toggle");
  await app.waitFor("label:NSH skeleton");
  await app.press("label:NSH skeleton");
  await app.waitFor("fork-turn-turn-2");

  const answerCopy = app.layout("copy-answer-turn-2")!;
  const fork = app.layout("fork-turn-turn-2")!;
  const actions = app.layout("id:message-actions-turn-2")!;
  const userCopy = app.layout("copy-user-message-turn-2|user|Add the plan and fix the imports.")!;
  for (const button of [userCopy, actions]) {
    expect(button.width).toBe(answerCopy.width);
    expect(button.height).toBe(answerCopy.height);
  }
  const gap = fork.x - (answerCopy.x + answerCopy.width);
  expect(actions.x - (userCopy.x + userCopy.width)).toBe(gap);
});

test("a wrapped turn footer on a phone expands vertically without overlapping the next user message", async () => {
  const backend = createBackend();
  const baseInvoke = backend.handlers["openbitfun.invoke"];
  backend.handlers["openbitfun.invoke"] = (data: unknown) => {
    const args = (data ?? {}) as { action?: string; request?: Record<string, unknown> };
    if (args.action === "load_session_turns" && args.request?.session_id === "session-1") {
      return {
        ok: true,
        value: [
          {
            turnId: "turn-1",
            turnIndex: 0,
            status: "completed",
            modelName: "DeepSeek-V4.1-Flash-1017-Long-Model-Name",
            durationMs: 2272100,
            tokenUsage: { inputTokens: 13_400_000, outputTokens: 62_900, cachedTokens: 13_300_000 },
            userMessage: { content: "First question" },
            modelRounds: [{ assistantMessage: { content: "First reply." } }],
          },
          {
            turnId: "turn-2",
            turnIndex: 1,
            status: "completed",
            userMessage: { content: "Follow-up question after long metadata" },
            modelRounds: [{ assistantMessage: { content: "Second reply." } }],
          },
        ],
        transport: "dev",
      };
    }
    return baseInvoke(data);
  };
  const entry = fleetObpHost(backend, {
    fleet: ENTRY,
    navigator: {
      revision: 2,
      full: true,
      removedDeviceIds: [],
      totals: { running: 0, waiting: 2, unread: 0 },
      devices: [
        fleetDeviceRow("dev-a", "MacBook", [
          {
            workspaceId: "workspace-1",
            name: "openbitfun",
            rootPath: "/repo",
            isHostCurrent: true,
            sessions: [fleetSessionRow("dev-a", "workspace-1", "session-1", "NSH skeleton")],
          },
        ], { isClientDevice: true }),
      ],
    },
  });
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("phone-drawer-toggle");
  await app.press("phone-drawer-toggle");
  await app.waitFor("label:NSH skeleton");
  await app.press("label:NSH skeleton");
  await app.waitFor("turn-footer-turn-1");
  await app.waitFor("text:Follow-up question after long metadata");

  const copyBox = app.layout("copy-answer-turn-1")!;
  const footerBox = app.layout("turn-footer-turn-1")!;
  const nextUserBox = app.layout("text:Follow-up question after long metadata")!;
  expect(footerBox.height).toBeGreaterThan(copyBox.height);
  expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(nextUserBox.y);
});

test("a long prompt suggestion on a phone stays single-line inside the unified composer and expands cleanly on accept", async () => {
  const longSuggestion =
    "Post a summary comment with the public PR link and three-platform green checks so both repos stay in sync";
  const backend = createBackend();
  const baseInvoke = backend.handlers["openbitfun.invoke"]!;
  backend.handlers["openbitfun.invoke"] = (data: unknown) => {
    const res = baseInvoke(data) as { ok?: boolean; value?: Record<string, unknown> };
    const args = (data ?? {}) as { action?: string };
    if (args.action === "get_session_transcript_view" && res?.ok && res.value) {
      return {
        ...res,
        value: {
          ...res.value,
          promptSuggestion: {
            sourceTurnId: "turn-2",
            suggestion: longSuggestion,
          },
        },
      };
    }
    return res;
  };
  const entry = fleetObpHost(backend, {
    fleet: ENTRY,
    navigator: {
      revision: 2,
      full: true,
      removedDeviceIds: [],
      totals: { running: 0, waiting: 2, unread: 0 },
      devices: [
        fleetDeviceRow("dev-a", "MacBook", [
          {
            workspaceId: "workspace-1",
            name: "openbitfun",
            rootPath: "/repo",
            isHostCurrent: true,
            sessions: [fleetSessionRow("dev-a", "workspace-1", "session-1", "NSH skeleton")],
          },
        ], { isClientDevice: true }),
      ],
    },
  });
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("phone-drawer-toggle");
  await app.press("phone-drawer-toggle");
  await app.waitFor("label:NSH skeleton");
  await app.press("label:NSH skeleton");
  await app.waitFor("accept-prompt-suggestion");

  // Single-line pill: long ghost suggestion must not inflate the composer, and + / Send sit symmetrically inside it.
  expect(app.shows("label:accept-prompt-suggestion >> text:Tab")).toBe(false);
  const idleSurface = app.layout("id:chat-composer-surface")!;
  const idlePlus = app.layout("composer-plus")!;
  const idleSend = app.layout("Send")!;
  expect(idleSurface.height).toBeLessThanOrEqual(56);
  expect(idlePlus.x).toBeGreaterThanOrEqual(idleSurface.x);
  expect(idleSend.x + idleSend.width).toBeLessThanOrEqual(idleSurface.x + idleSurface.width + 1);
  expect(Math.abs(idlePlus.y - idleSend.y)).toBeLessThanOrEqual(1);

  // Accepting fills the long draft and expands into the unified 2-row card with + and Send aligned on the bottom row.
  await app.press("accept-prompt-suggestion");
  await app.waitFor("accept-prompt-suggestion", { state: "gone" });
  await app.waitUntil(() => {
    const surface = app.layout("id:chat-composer-surface");
    const plus = app.layout("composer-plus");
    const editor = app.layout("id:composer-draft");
    return Boolean(surface && plus && editor && surface.height > idleSurface.height && plus.y > editor.y);
  });
  const expandedSurface = app.layout("id:chat-composer-surface")!;
  const expandedPlus = app.layout("composer-plus")!;
  const expandedSend = app.layout("Send")!;
  const expandedEditor = app.layout("id:composer-draft")!;
  expect(expandedPlus.x).toBeGreaterThanOrEqual(expandedSurface.x);
  expect(Math.abs(expandedPlus.y - expandedSend.y)).toBeLessThanOrEqual(1);
  expect(expandedEditor.width).toBeGreaterThan(expandedSurface.width - 40);
});

test("a phone session exposes workspace tools in a multi-detent bottom sheet and omits desktop split-only entries", async () => {
  const entry = host();
  const app = await open("./fixtures/obpApp.tsx", { ...PHONE, host: { handlers: entry.handlers } });
  await app.waitFor("phone-drawer-toggle");
  await app.press("phone-drawer-toggle");
  await app.waitFor("NSH skeleton");

  // Drawer session overflow menu opens as a native sheet and omits desktop-only split view.
  await app.press("sidebar-session-actions-session-1");
  await app.waitFor("session-menu-rename-session-1");
  expect(app.shows("session-menu-split-session-1")).toBe(false);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("session-menu-rename-session-1"));

  // Open the session: workspace tools sit beside ⋯; split button stays hidden.
  await app.press("label:NSH skeleton");
  await app.waitFor("id:session-tools-toggle");
  await app.waitFor("thread-actions-trigger");
  expect(app.shows("id:session-split-toggle")).toBe(false);
  const toolsBox = app.layout("id:session-tools-toggle")!;
  const moreBox = app.layout("thread-actions-trigger")!;
  expect(toolsBox.width).toBeGreaterThanOrEqual(44);
  expect(toolsBox.height).toBeGreaterThanOrEqual(44);
  expect(toolsBox.x + toolsBox.width).toBeLessThanOrEqual(moreBox.x + 1);

  // Opening workspace tools presents a multi-detent bottom sheet without desktop dock/expand controls.
  await app.press("id:session-tools-toggle");
  await app.waitFor("aux-pane-sheet");
  await app.waitFor("id:aux-pane-header");
  expect(app.shows("aux-pane-detent-toggle")).toBe(true);
  expect(app.shows("aux-dock-toggle")).toBe(false);
  expect(app.shows("aux-expand")).toBe(false);
  expect(app.shows("aux-dock-drag-handle")).toBe(false);
  const auxHeader = app.layout("id:aux-pane-header")!;
  const closeBox = app.layout("aux-close")!;
  expect(auxHeader.height).toBe(56);
  expect(closeBox.width).toBeGreaterThanOrEqual(44);
  expect(closeBox.height).toBeGreaterThanOrEqual(44);

  // Tabs switch cleanly and closing returns directly to the session header.
  await app.press("aux-tab-git");
  expect(app.accessibility("aux-tab-git")?.selected).toBe(true);
  await app.press("aux-close");
  await app.waitUntil(() => !app.shows("id:aux-pane-header"));
  await app.waitFor("id:session-tools-toggle");
});

test("between 720 and 959 the sidebar is an overlay drawer; at 1200 and above it docks", async () => {
  const medium = await open("./fixtures/obpApp.tsx", { ...MEDIUM, host: { handlers: host().handlers } });
  await medium.waitFor("toggle-drawer");
  expect(medium.shows("nav-all-sessions")).toBe(false);
  await medium.press("toggle-drawer");
  await medium.waitFor("overlay-sidebar");
  await medium.press("overlay-sidebar-scrim");
  await medium.waitUntil(() => !medium.shows("overlay-sidebar"));

  const wide = await open("./fixtures/obpApp.tsx", { ...DESKTOP, host: { handlers: host().handlers } });
  await wide.waitFor("nav-library");
  expect(wide.shows("phone-tab-bar")).toBe(false);
  expect(wide.shows("global-search-trigger")).toBe(true);
  expect(wide.shows("nav-library")).toBe(true);
  expect(wide.shows("nav-inbox")).toBe(false);
  expect(wide.shows("nav-all-sessions")).toBe(false);
});
