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

  const topics: Array<Record<string, unknown>> = [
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
  ];
  const messages: Array<Record<string, unknown>> = [
    {
      id: "msg_initial_report",
      topicId: "topic_primary_muse",
      sender: { kind: "assistant", assistantId: "asst_muse" },
      body: "5090 eval finished with report attached.",
      mentions: [],
      deliveryState: { kind: "delivered" },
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
          visibility: "topic_scoped",
          fetchLocator: "obp://gpu_5090/artifacts/art_eval_1",
        },
      ],
      createdAtMs: Date.now() - 1000,
    },
  ];
  const tasks: Array<Record<string, unknown>> = [];
  const memories: Array<Record<string, unknown>> = [
    {
      id: "mem_1",
      title: "User prefers concise Markdown tables",
      content: "Always summarize eval diffs in Markdown tables.",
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
          {
            id: "asst_eval",
            name: "EvalBot",
            role: "GPU Evaluator",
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
        deviceCapabilities: [],
        primaryAssistantId: "asst_muse",
        revision: 1,
      });
    }
    if (action === "assistant_bot_open_primary_chat") {
      return ok({
        topic: topics[0],
        messages,
        tasks,
        revision: 2,
      });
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
        status: { kind: "queued" },
        ownershipGeneration: 1,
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
          taskId: String(req.taskId ?? "task_1"),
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
        ...(tasks[idx] ?? { id: String(req.taskId), title: "Task", constraints: [], status: { kind: "queued" }, artifactRefs: [] }),
        ownerAssistantId: String(req.toAssistantId ?? "asst_eval"),
        ownershipGeneration: 2,
      };
      if (idx >= 0) tasks[idx] = updated;
      return ok({ task: updated });
    }
    if (action === "assistant_bot_artifact") {
      if (req.action === "read_bytes") {
        return ok({ artifact: { artifactId: req.artifactId }, contentBase64: "IyBFdmFsIFJlcG9ydAo=" });
      }
      return ok({ artifact: { artifactId: req.artifactId, revoked: true } });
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
    if (action === "assistant_bot_demo_routine") {
      if (req.action === "start_recording") {
        demoRecording = {
          recordingId: "rec_1",
          title: String(req.title ?? "Recorded Routine"),
          deviceId: "mac_desktop",
          status: "recording",
          steps: [
            { stepId: "step_1", actionKind: "open_url", targetSummary: "https://internal/report", parameterizedArgs: {}, redacted: false },
            { stepId: "step_bad", actionKind: "click", targetSummary: "Accidental click", parameterizedArgs: {}, redacted: false },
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
          title: "Recorded Routine",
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
            title: "Recorded Routine",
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

test("assistant bot workbench handles primary & group chat, artifacts, handoff, ACP, demo routines, scoped memory, inbox, and takeover", async () => {
  const host = assistantBotHost();
  const app = await open("../App.tsx", { ...DESKTOP, host: { handlers: host.backend.handlers } });
  await openAssistantDetail(app);

  await app.waitFor("Muse Primary Chat");

  // 1. Artifact preview (read_bytes) and revoke in Primary Chat.
  await app.press("bot-preview-artifact-art_eval_1");
  await app.waitFor("Artifact Preview: Eval Report.md (text/markdown)");
  await app.press("bot-revoke-artifact-art_eval_1");
  expect(host.calls.some(c => c.action === "assistant_bot_artifact" && c.request.action === "read_bytes")).toBe(true);
  expect(host.calls.some(c => c.action === "assistant_bot_artifact" && c.request.action === "revoke")).toBe(true);

  // 2. Offline topic host stages message as Pending delivery, then reconnect flushes it.
  host.setTopicHostOnline(false);
  await app.type("bot-composer-input", "Compare model v1 and v2 on 5090");
  await app.press("bot-send-new-task");
  await app.waitFor("Pending delivery");

  host.setTopicHostOnline(true);
  await app.press("bot-retry-pending");
  await app.waitFor("confirmed");

  // 3. Create Group Chat and @mention EvalBot.
  await app.type("bot-new-group-title", "Research Squad");
  await app.press("bot-create-group");
  await app.waitFor("Research Squad");
  await app.press("bot-mention-asst_eval");
  await app.type("bot-composer-input", "Run eval suite");
  await app.press("bot-send-new-task");
  expect(
    host.calls.some(
      c =>
        c.action === "assistant_bot_send_message" &&
        Array.isArray(c.request.mentions) &&
        c.request.mentions.includes("asst_eval"),
    ),
  ).toBe(true);

  // 4. Handoff task to EvalBot in Tasks tab.
  await app.press("bot-tab-tasks");
  await app.waitFor("bot-handoff-task_1-asst_eval");
  await app.press("bot-handoff-task_1-asst_eval");
  await app.waitFor("Owner: asst_eval · Gen #2");

  // 5. Switch default engine to ACP for subsequent runs.
  await app.press("bot-tab-triggers");
  await app.press("bot-engine-acp-asst_muse");
  await app.waitFor("Engine: ACP (codex)");

  // 6. Demo learning -> delete erroneous step -> synthesize draft -> approve dry-run & grant -> publish v1.
  await app.press("bot-tab-routines");
  await app.press("bot-demo-start");
  await app.waitFor("text:click: Accidental click");
  await app.press("bot-demo-delete-step_bad");
  await app.press("bot-demo-stop");
  await app.press("bot-demo-synthesize");
  await app.waitFor("text:SkillDraft: Recorded Routine · DryRun=false · Grant=false");
  await app.press("bot-draft-approve");
  await app.press("bot-draft-publish");
  await app.waitFor("Published v1");

  // 7. Scoped Memory: revoke sharing then forget.
  await app.press("bot-tab-memory");
  await app.waitFor("User prefers concise Markdown tables");
  await app.press("bot-memory-revoke-mem_1");
  await app.waitFor("user_shared (Revoked)");
  await app.press("bot-memory-forget-mem_1");
  expect(host.calls.some(c => c.action === "assistant_bot_memory" && c.request.action === "forget")).toBe(true);

  // 8. Durable Inbox approval & mark read.
  await app.press("bot-tab-inbox");
  await app.waitFor("Publish Eval Report");
  await app.press("bot-approve-appr_1");
  await app.press("bot-inbox-mark-read");
  expect(host.calls.some(c => c.action === "assistant_bot_approval")).toBe(true);
  expect(host.calls.some(c => c.action === "assistant_bot_inbox" && c.request.action === "mark_read")).toBe(true);

  // 9. Physical desktop human takeover button halts automated input.
  await app.press("bot-desktop-takeover-toggle");
  await app.waitFor("Resume Automation");
  expect(
    host.calls.some(
      c => c.action === "assistant_bot_desktop_takeover" && c.request.action === "trigger_takeover",
    ),
  ).toBe(true);
});

test("sidebar opens bot primary chat directly without legacy new-session creation and dispatches live runs", async () => {
  const host = assistantBotHost();
  const app = await open("../App.tsx", { ...DESKTOP, host: { handlers: host.backend.handlers } });

  // Sidebar shows bot contacts and inbox right at top level.
  await app.waitFor("sidebar-bot-contact-asst_muse");
  await app.waitFor("sidebar-bot-inbox");
  expect(app.shows("sidebar-new-session-asst-1")).toBe(false);

  // Clicking the contact opens the full-screen primary chat scene directly.
  await app.press("sidebar-bot-contact-asst_muse");
  await app.waitFor("assistant-bot-scene");
  await app.waitFor("Muse Primary Chat");

  // Sending a message in the full-screen primary chat auto-dispatches a live run.
  await app.type("bot-scene-composer-input", "Summarize today's GPU benchmark");
  await app.press("bot-scene-send");
  await app.waitFor("bot-scene-live-stream");
  expect(
    host.calls.some(
      c =>
        c.action === "assistant_bot_start_run" &&
        c.request.executeNow === true &&
        c.request.targetDeviceId === "mac_desktop",
    ),
  ).toBe(true);

  // Creating a group chat directly from the sidebar opens the group topic in AssistantBotScene.
  await app.press("sidebar-bot-new-group");
  await app.type("sidebar-bot-group-input", "5090 Squad");
  await app.press("sidebar-bot-group-confirm");
  await app.waitFor("sidebar-bot-group-topic_group_squad");
  await app.waitFor("5090 Squad");
});
