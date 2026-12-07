import { expect, open, test } from "nsh/test";
import { createBackend } from "./support";

const DESKTOP = { width: 1440, height: 900, platform: "macos" as const };

async function openAssistantDetail(app: Awaited<ReturnType<typeof open>>): Promise<void> {
  await app.waitFor("nav-library");
  if (!app.shows("library-tab-assistants")) await app.press("nav-library");
  await app.press("library-tab-assistants");
  await app.waitFor("assistant-card-asst-1");
  await app.press("assistant-card-asst-1");
  await app.waitFor("assistant-tab-sessions");
  await app.press("assistant-tab-sessions");
}

function assistantBotHost() {
  const base = createBackend();
  const originalInvoke = base.handlers["openbitfun.invoke"];
  const calls: Array<{ action: string; request: Record<string, unknown> }> = [];
  let topicHostOnline = true;
  let takeoverActive = false;
  let unreadCount = 1;
  let defaultEngine: { kind: string; agentId?: string } = { kind: "built_in_claw" };

  const messages: Array<Record<string, unknown>> = [];
  const tasks: Array<Record<string, unknown>> = [];
  const approvals: Array<Record<string, unknown>> = [
    {
      approvalId: "appr_1",
      taskId: "task_1",
      runId: "run_1",
      assistantId: "asst_muse",
      topicId: "topic_primary_muse",
      executionHostDeviceId: "gpu_5090",
      title: "Publish Eval Report",
      summary: "Upload report to release channel",
      binding: {
        actionKind: "http_post",
        target: "releases",
        canonicalPayloadSha256: "sha_1",
      },
      status: "pending",
    },
  ];

  base.handlers["openbitfun.invoke"] = (data: unknown) => {
    const args = (data ?? {}) as { action?: string; request?: unknown; raw?: unknown };
    const action = args.action ?? "";
    const req = ((args.request ?? args.raw ?? {}) as Record<string, unknown>);
    calls.push({ action, request: req });
    const ok = (value: unknown) => ({ ok: true, value, transport: "dev" });

    if (action === "get_assistant_workspaces") {
      return ok([
        {
          id: "asst-1",
          name: "Muse",
          rootPath: "/tmp/assistants/asst-1",
          workspaceKind: "assistant",
          identity: { name: "Muse", emoji: "🦊" },
        },
      ]);
    }
    if (action === "get_primary_assistant_workspace") return ok({ id: "asst-1" });
    if (action === "assistant_bot_bootstrap") {
      return ok({
        assistants: [
          {
            id: "asst_muse",
            name: "Muse",
            role: "Primary Assistant",
            defaultEngine,
            allowedEngines: [{ kind: "built_in_claw" }, { kind: "acp_agent", agentId: "codex" }],
            primaryTopicId: "topic_primary_muse",
            writerHostDeviceId: "mac_desktop",
            authorizedDevices: ["mac_desktop", "gpu_5090"],
            authorizedWorkspaces: [],
            version: 1,
          },
        ],
        topics: [
          {
            id: "topic_primary_muse",
            kind: "primary_chat",
            title: "Muse Primary Chat",
            writerHostDeviceId: "mac_desktop",
            ownerAssistantId: "asst_muse",
            memberAssistantIds: ["asst_muse"],
            pinnedTaskIds: [],
            version: 1,
          },
        ],
        tasks,
        triggers: [],
        deviceCapabilities: [],
        primaryAssistantId: "asst_muse",
        revision: 1,
      });
    }
    if (action === "assistant_bot_open_primary_chat") {
      return ok({
        topic: {
          id: "topic_primary_muse",
          kind: "primary_chat",
          title: "Muse Primary Chat",
          writerHostDeviceId: "mac_desktop",
          ownerAssistantId: "asst_muse",
          memberAssistantIds: ["asst_muse"],
          pinnedTaskIds: [],
          version: 1,
        },
        messages,
        tasks,
        revision: 2,
      });
    }
    if (action === "assistant_bot_send_message") {
      if (!topicHostOnline) {
        return { ok: false, error: "topic host offline", transport: "dev" };
      }
      const msg = {
        id: `msg_${messages.length + 1}`,
        topicId: String(req.topicId ?? "topic_primary_muse"),
        clientMessageId: req.clientMessageId,
        sender: { kind: "user", deviceId: "controller" },
        body: String(req.body ?? ""),
        mentions: [],
        deliveryState: { kind: "confirmed" },
        artifactRefs: [],
        createdAtMs: Date.now(),
      };
      messages.push(msg);
      const task = {
        id: `task_${tasks.length + 1}`,
        ownerAssistantId: "asst_muse",
        replyTopicId: "topic_primary_muse",
        title: String(req.body ?? ""),
        objective: String(req.body ?? ""),
        constraints: [],
        status: { kind: "queued" },
        ownershipGeneration: 1,
        artifactRefs: [],
      };
      tasks.push(task);
      return ok({ message: msg, deduplicated: false, routeDecision: "Assigned", task, revision: 3 });
    }
    if (action === "assistant_bot_set_default_engine") {
      defaultEngine = req.engine as { kind: string; agentId?: string };
      return ok({
        assistant: {
          id: "asst_muse",
          name: "Muse",
          role: "Primary Assistant",
          defaultEngine,
          allowedEngines: [{ kind: "built_in_claw" }, { kind: "acp_agent", agentId: "codex" }],
          writerHostDeviceId: "mac_desktop",
          authorizedDevices: ["mac_desktop"],
          authorizedWorkspaces: [],
          version: 2,
        },
      });
    }
    if (action === "assistant_bot_inbox") {
      if (req.action === "mark_read") {
        unreadCount = 0;
        return ok({ marked: 1, revision: 4 });
      }
      return ok({
        revision: 3,
        unreadCount,
        notifications: [
          {
            notificationId: "notif_1",
            assistantId: "asst_muse",
            topicId: "topic_primary_muse",
            title: "5090 Eval Ready",
            summary: "2 Fail samples found",
            kind: "task_report",
            readState: { read: unreadCount === 0 },
            revision: 3,
          },
        ],
        pendingApprovals: approvals,
      });
    }
    if (action === "assistant_bot_approval") {
      approvals.length = 0;
      return ok({ outcome: { kind: "accepted" } });
    }
    if (action === "assistant_bot_desktop_takeover") {
      takeoverActive = req.action === "trigger_takeover";
      return ok({ lease: { humanTakeoverActive: takeoverActive }, nativeTakeoverActive: takeoverActive });
    }
    return originalInvoke(data);
  };

  return {
    backend: base,
    calls,
    setTopicHostOnline: (v: boolean) => {
      topicHostOnline = v;
    },
  };
}

test("assistant bot workbench handles primary chat, offline pending retry, ACP toggle, inbox approval, and takeover", async () => {
  const host = assistantBotHost();
  const app = await open("../App.tsx", { ...DESKTOP, host: { handlers: host.backend.handlers } });
  await openAssistantDetail(app);

  await app.waitFor("Muse Primary Chat");

  // 1. Offline topic host stages message as Pending delivery, then reconnect flushes it.
  host.setTopicHostOnline(false);
  await app.type("bot-composer-input", "Compare model v1 and v2 on 5090");
  await app.press("bot-send-new-task");
  await app.waitFor("Pending delivery");

  host.setTopicHostOnline(true);
  await app.press("bot-retry-pending");
  await app.waitFor("confirmed");

  // 2. Switch default engine to ACP for subsequent runs.
  await app.press("bot-tab-triggers");
  await app.press("bot-engine-acp-asst_muse");
  await app.waitFor("Engine: ACP (codex)");

  // 3. Durable Inbox approval & mark read.
  await app.press("bot-tab-inbox");
  await app.waitFor("Publish Eval Report");
  await app.press("bot-approve-appr_1");
  await app.press("bot-inbox-mark-read");
  expect(host.calls.some(c => c.action === "assistant_bot_approval")).toBe(true);
  expect(host.calls.some(c => c.action === "assistant_bot_inbox" && c.request.action === "mark_read")).toBe(true);

  // 4. Physical desktop human takeover button halts automated input.
  await app.press("bot-desktop-takeover-toggle");
  await app.waitFor("Resume Automation");
  expect(
    host.calls.some(
      c => c.action === "assistant_bot_desktop_takeover" && c.request.action === "trigger_takeover",
    ),
  ).toBe(true);
});
