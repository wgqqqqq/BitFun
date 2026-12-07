import { expect, open, test } from "nsh/test";
import { createBackend } from "./support";

const DESKTOP = { width: 1440, height: 900, platform: "macos" as const };
const PHONE = { width: 390, height: 844, platform: "ios" as const };

function assistantBotHost() {
  const base = createBackend();
  const originalInvoke = base.handlers["openbitfun.invoke"];
  const calls: Array<{ action: string; request: Record<string, unknown> }> = [];
  let topicHostOnline = true;
  let takeoverActive = false;
  let unreadCount = 1;
  let defaultEngine: { kind: string; agentId?: string } = { kind: "built_in_claw" };

  const topics: Array<Record<string, unknown>> = [
    {
      id: "topic_primary_muse",
      kind: "primary_chat",
      title: "Muse",
      writerHostDeviceId: "mac_desktop",
      ownerAssistantId: "asst_muse",
      memberAssistantIds: ["asst_muse"],
      pinnedTaskIds: [],
      version: 1,
    },
  ];
  const messages: Array<Record<string, unknown>> = [
    {
      id: "msg_initial_report",
      topicId: "topic_primary_muse",
      sender: { kind: "assistant", assistantId: "asst_muse" },
      body: "5090 评测已完成，以下是汇总报告。",
      mentions: [],
      deliveryState: { kind: "delivered" },
      linkedTaskId: "task_eval_0",
      artifactRefs: [
        {
          artifactId: "art_eval_1",
          sourceDeviceId: "gpu_5090",
          taskId: "task_eval_0",
          runId: "run_eval_0",
          runGeneration: 1,
          mediaType: "text/markdown",
          title: "Eval Report.md",
          sizeBytes: 1024,
          visibility: "authorized_topics",
          fetchLocator: "obp://gpu_5090/artifacts/art_eval_1",
        },
      ],
      createdAtMs: Date.now() - 1000,
    },
  ];
  const tasks: Array<Record<string, unknown>> = [
    {
      id: "task_eval_0",
      ownerAssistantId: "asst_muse",
      replyTopicId: "topic_primary_muse",
      title: "5090 图片评测",
      objective: "对比模型 v1 与 v2 在 5090 上的评测表现",
      constraints: [],
      status: { kind: "running" },
      ownershipGeneration: 1,
      targetDeviceId: "gpu_5090",
      artifactRefs: [
        {
          artifactId: "art_eval_1",
          sourceDeviceId: "gpu_5090",
          taskId: "task_eval_0",
          runId: "run_eval_0",
          runGeneration: 1,
          mediaType: "text/markdown",
          title: "Eval Report.md",
          sizeBytes: 1024,
          visibility: "authorized_topics",
          fetchLocator: "obp://gpu_5090/artifacts/art_eval_1",
        },
      ],
    },
  ];
  const memories: Array<Record<string, unknown>> = [
    {
      id: "mem_1",
      title: "偏好简洁 Markdown 表格",
      content: "评测对比结论默认用 Markdown 表格呈现。",
      scope: { kind: "user_shared" },
      sharingRevoked: false,
      forgotten: false,
      createdAtMs: Date.now(),
    },
  ];
  let demoRecording: Record<string, unknown> | null = null;
  let skillDraft: Record<string, unknown> | null = null;
  const approvals: Array<Record<string, unknown>> = [
    {
      approvalId: "appr_1",
      taskId: "task_eval_0",
      runId: "run_eval_0",
      assistantId: "asst_muse",
      topicId: "topic_primary_muse",
      executionHostDeviceId: "gpu_5090",
      title: "发布评测报告到团队频道",
      summary: "上传 Eval Report.md 到 release 频道",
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
    const req = (args.request ?? args.raw ?? {}) as Record<string, unknown>;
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
            role: "主助理",
            defaultEngine,
            allowedEngines: [{ kind: "built_in_claw" }, { kind: "acp_agent", agentId: "codex" }],
            primaryTopicId: "topic_primary_muse",
            writerHostDeviceId: "mac_desktop",
            authorizedDevices: ["mac_desktop", "gpu_5090"],
            authorizedWorkspaces: [{ deviceId: "mac_desktop", workspaceId: "asst-1", isAssistantHome: true }],
            version: 1,
          },
          {
            id: "asst_eval",
            name: "EvalBot",
            role: "GPU 评测专家",
            defaultEngine: { kind: "built_in_claw" },
            allowedEngines: [{ kind: "built_in_claw" }],
            writerHostDeviceId: "gpu_5090",
            authorizedDevices: ["gpu_5090"],
            authorizedWorkspaces: [],
            version: 1,
          },
        ],
        topics,
        tasks,
        triggers: [],
        deviceCapabilities: [
          { deviceId: "mac_desktop", deviceName: "MacBook Pro", online: true, isAlwaysOnHost: false, hasGraphicalSession: true, hasBrowser: true, availableAcpAgents: ["codex"] },
          { deviceId: "gpu_5090", deviceName: "GPU-5090", online: true, isAlwaysOnHost: true, hasGraphicalSession: false, hasBrowser: true, availableAcpAgents: [] },
        ],
        primaryAssistantId: "asst_muse",
        revision: 1,
      });
    }
    if (action === "assistant_bot_open_primary_chat") {
      return ok({ topic: topics[0], messages, tasks, revision: 2 });
    }
    if (action === "assistant_bot_get_topic_view") {
      const found = topics.find(t => t.id === req.topicId) ?? topics[0];
      return ok({
        topic: found,
        messages: messages.filter(m => m.topicId === found.id),
        tasks,
        runs: [],
        revision: 3,
      });
    }
    if (action === "assistant_bot_create_group_topic") {
      const group = {
        id: "topic_group_squad",
        kind: "group_chat",
        title: String(req.title ?? "Group"),
        writerHostDeviceId: "mac_desktop",
        ownerAssistantId: String(req.ownerAssistantId ?? "asst_muse"),
        memberAssistantIds: (req.memberAssistantIds as string[]) ?? ["asst_muse", "asst_eval"],
        pinnedTaskIds: [],
        version: 1,
      };
      topics.push(group);
      return ok({ topic: group, revision: 4 });
    }
    if (action === "assistant_bot_send_message") {
      if (!topicHostOnline) {
        return { ok: false, error: "topic host offline", transport: "dev" };
      }
      const tid = String(req.topicId ?? "topic_primary_muse");
      const msg = {
        id: `msg_${messages.length + 1}`,
        topicId: tid,
        clientMessageId: req.clientMessageId,
        sender: { kind: "user", deviceId: "controller" },
        body: String(req.body ?? ""),
        mentions: (req.mentions as string[]) ?? [],
        deliveryState: { kind: "confirmed" },
        artifactRefs: [],
        createdAtMs: Date.now(),
      };
      messages.push(msg);
      const task = {
        id: `task_${tasks.length + 1}`,
        ownerAssistantId: ((req.mentions as string[]) ?? [])[0] ?? "asst_muse",
        replyTopicId: tid,
        title: String(req.body ?? ""),
        objective: String(req.body ?? ""),
        constraints: [],
        status: { kind: "running" },
        ownershipGeneration: 1,
        targetDeviceId: "mac_desktop",
        artifactRefs: [],
      };
      tasks.push(task);
      return ok({ message: msg, deduplicated: false, routeDecision: "Assigned", task, revision: 5 });
    }
    if (action === "assistant_bot_start_run") {
      return ok({
        outcome: "started",
        run: {
          runId: "run_live_1",
          taskId: String(req.taskId ?? "task_eval_0"),
          ownershipGeneration: 1,
          assistantId: "asst_muse",
          engine: defaultEngine,
          targetDeviceId: String(req.targetDeviceId ?? "mac_desktop"),
          status: "running",
        },
        liveDispatch: {
          kind: "submitted_claw_turn",
          sessionId: "sess_live_1",
          turnId: "ab_turn_live_1",
        },
      });
    }
    if (action === "assistant_bot_handoff_task") {
      const idx = tasks.findIndex(t => t.id === req.taskId);
      const updated = {
        ...(tasks[idx] ?? tasks[0]),
        ownerAssistantId: String(req.toAssistantId ?? "asst_eval"),
        ownershipGeneration: 2,
      };
      if (idx >= 0) tasks[idx] = updated;
      return ok({ task: updated });
    }
    if (action === "assistant_bot_artifact") {
      if (req.action === "read_bytes") {
        // "# Eval Report\nPass: 98%"
        return ok({ artifact: { artifactId: req.artifactId }, contentBase64: "IyBFdmFsIFJlcG9ydApQYXNzOiA5OCU=" });
      }
      return ok({ artifact: { artifactId: req.artifactId, revoked: true } });
    }
    if (action === "assistant_bot_set_default_engine") {
      defaultEngine = req.engine as { kind: string; agentId?: string };
      return ok({
        assistant: {
          id: "asst_muse",
          name: "Muse",
          role: "主助理",
          defaultEngine,
          allowedEngines: [{ kind: "built_in_claw" }, { kind: "acp_agent", agentId: "codex" }],
          primaryTopicId: "topic_primary_muse",
          writerHostDeviceId: "mac_desktop",
          authorizedDevices: ["mac_desktop", "gpu_5090"],
          authorizedWorkspaces: [{ deviceId: "mac_desktop", workspaceId: "asst-1", isAssistantHome: true }],
          version: 2,
        },
      });
    }
    if (action === "assistant_bot_demo_routine") {
      if (req.action === "start_recording") {
        demoRecording = {
          recordingId: "rec_1",
          title: "Muse 示范流程",
          deviceId: "mac_desktop",
          status: "recording",
          steps: [
            { stepId: "step_1", actionKind: "open_url", targetSummary: "https://internal/report", parameterizedArgs: {}, redacted: false },
            { stepId: "step_bad", actionKind: "click", targetSummary: "误触点击", parameterizedArgs: {}, redacted: false },
          ],
        };
        return ok({ recording: demoRecording });
      }
      if (req.action === "delete_step" && demoRecording) {
        demoRecording = {
          ...demoRecording,
          steps: (demoRecording.steps as Array<{ stepId: string }>).filter(s => s.stepId !== req.stepId),
        };
        return ok({ recording: demoRecording });
      }
      if (req.action === "stop_recording" && demoRecording) {
        demoRecording = { ...demoRecording, status: "stopped" };
        return ok({ recording: demoRecording });
      }
      if (req.action === "synthesize_draft") {
        skillDraft = {
          draftId: "draft_1",
          title: "Muse 示范流程",
          dryRunPassed: false,
          persistentGrantApproved: false,
          steps: [{ stepId: "step_1", summary: "Open report", actionKind: "open_url" }],
        };
        return ok({ draft: skillDraft });
      }
      if (req.action === "update_draft" && skillDraft) {
        skillDraft = { ...skillDraft, dryRunPassed: true, persistentGrantApproved: true };
        return ok({ draft: skillDraft });
      }
      if (req.action === "publish_routine") {
        return ok({
          routine: {
            routineId: "rtn_1",
            version: 1,
            title: "Muse 示范流程",
            assistantId: String(req.assistantId ?? "asst_muse"),
          },
        });
      }
    }
    if (action === "assistant_bot_memory") {
      if (req.action === "query") return ok({ memories });
      if (req.action === "revoke_sharing") {
        memories[0] = { ...memories[0], sharingRevoked: true };
        return ok({ memory: memories[0] });
      }
      if (req.action === "forget") {
        memories.length = 0;
        return ok({ forgotten: true });
      }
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
            title: "5090 评测完成",
            summary: "发现 2 条高置信误判样本",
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

test("desktop: unified FlowChat conversation, @mention autocomplete, inline task inspector, real artifact preview, approval, and Library capabilities", async () => {
  const host = assistantBotHost();
  const app = await open("../App.tsx", { ...DESKTOP, host: { handlers: host.backend.handlers } });

  // 1. Sidebar lists contacts without legacy new-session creation; clicking enters unified FlowChat thread.
  await app.waitFor("sidebar-bot-contact-asst_muse");
  expect(app.shows("sidebar-new-session-asst-1")).toBe(false);
  await app.press("sidebar-bot-contact-asst_muse");
  await app.waitFor("assistant-bot-thread");

  // Confirm no 6-tab management console pollutes everyday chat.
  expect(app.shows("bot-scene-tab-triggers")).toBe(false);
  expect(app.shows("bot-scene-tab-routines")).toBe(false);

  // 2. Inline task card opens contextual right-hand AuxPane Inspector; real Markdown artifact renders and revokes.
  await app.waitFor("bot-task-card-task_eval_0");
  await app.press("bot-artifact-open-art_eval_1");
  await app.waitFor("assistant-task-inspector");
  await app.waitFor("bot-inspector-artifact-preview");
  expect(host.calls.some(c => c.action === "assistant_bot_artifact" && c.request.action === "read_bytes")).toBe(true);
  await app.press("bot-inspector-revoke-art_eval_1");
  expect(host.calls.some(c => c.action === "assistant_bot_artifact" && c.request.action === "revoke")).toBe(true);

  // 3. Handoff & contextual desktop takeover live inside the Task Inspector.
  await app.press("bot-inspector-handoff-task_eval_0-asst_eval");
  expect(host.calls.some(c => c.action === "assistant_bot_handoff_task")).toBe(true);
  await app.press("bot-desktop-takeover-toggle");
  expect(
    host.calls.some(
      c => c.action === "assistant_bot_desktop_takeover" && c.request.action === "trigger_takeover",
    ),
  ).toBe(true);

  // 4. Inline AttentionItem approval right in conversation context.
  await app.waitFor("bot-approve-appr_1");
  await app.press("bot-approve-appr_1");
  expect(host.calls.some(c => c.action === "assistant_bot_approval")).toBe(true);

  // 5. Offline message stages cleanly as 待送达 and retries on reconnect.
  host.setTopicHostOnline(false);
  await app.type("bot-composer-input", "整理失败样本");
  await app.press("bot-composer-send");
  await app.waitFor("待送达");
  host.setTopicHostOnline(true);
  await app.press("bot-retry-pending");
  await app.waitFor("bot-live-stream");

  // 6. Natural `@` mention popover in composer inserts @EvalBot cleanly.
  await app.type("bot-composer-input", "请帮我看一下 @Eval");
  await app.waitFor("bot-mention-popover");
  await app.press("bot-mention-option-asst_eval");
  await app.press("bot-composer-send");
  expect(
    host.calls.some(
      c =>
        c.action === "assistant_bot_send_message" &&
        Array.isArray(c.request.mentions) &&
        c.request.mentions.includes("asst_eval"),
    ),
  ).toBe(true);

  // 7. Assistant capabilities (ACP engine, scoped memory, demo->routine) live inside Library -> Assistants.
  await app.press("bot-header-identity");
  await app.waitFor("assistant-tab-capabilities");
  await app.press("assistant-tab-capabilities");
  await app.waitFor("assistant-capabilities-pane");

  await app.press("bot-engine-acp-asst_muse");
  expect(host.calls.some(c => c.action === "assistant_bot_set_default_engine")).toBe(true);

  await app.press("bot-memory-revoke-mem_1");
  await app.press("bot-memory-forget-mem_1");
  expect(host.calls.some(c => c.action === "assistant_bot_memory" && c.request.action === "forget")).toBe(true);

  await app.press("bot-demo-start");
  await app.waitFor("bot-demo-delete-step_bad");
  await app.press("bot-demo-delete-step_bad");
  await app.press("bot-demo-stop");
  await app.press("bot-demo-synthesize");
  await app.waitFor("bot-draft-approve");
  await app.press("bot-draft-approve");
  await app.press("bot-draft-publish");
  await app.waitFor("Published v1");
});

test("mobile: single-column contact conversation, native back navigation, inline approval, and task detail sheet", async () => {
  const host = assistantBotHost();
  const app = await open("../App.tsx", { ...PHONE, host: { handlers: host.backend.handlers } });

  // Mobile contact list opens single-column conversation with mobile back button and zero desktop tabs.
  await app.waitFor("sidebar-bot-contact-asst_muse");
  await app.press("sidebar-bot-contact-asst_muse");
  await app.waitFor("assistant-bot-thread");
  await app.waitFor("bot-mobile-back");
  expect(app.shows("bot-scene-tab-triggers")).toBe(false);

  // Tapping inline task card opens the native inspector sheet on mobile.
  await app.waitFor("bot-task-card-task_eval_0");
  await app.press("bot-task-card-task_eval_0");
  await app.waitFor("assistant-task-inspector");
});
