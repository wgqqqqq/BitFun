// Single authoritative display-and-intent store for Assistant Bot 2.0.X in NSH UI.
//
// All business rules, identity resolution, routing, task/run ownership, approvals,
// trigger deduplication, and memory visibility live in the Rust host (`assistant_bot_*`).
// This store manages one process-scoped event lifecycle, projects host state into the
// unified OpenBitFun conversation workspace (`SessionsScene`), drives the contextual
// Task Inspector (`AuxPane`), and serves Assistant management inside `AssistantsScene`.

import { computed, signal } from "nsh";
import { invokeCommand, listenEvent, type InvokeCommandOptions } from "./bridge";
import { isCommandUnavailable } from "./hostCommands";
import {
  auxPaneOpen,
  navigateScene,
  openInAuxPane,
  registerSessionSelectedListener,
} from "./state";
import { openImageLightbox } from "./ui/ImageLightbox";

export type AssistantEngineKind =
  | { kind: "built_in_claw" }
  | { kind: "acp_agent"; agentId: string; profileId?: string | null };

export interface AssistantWorkspaceBindingView {
  deviceId: string;
  workspaceId: string;
  displayName?: string;
  supportsAcp?: boolean;
  supportsGitDispatch?: boolean;
  isAssistantHome?: boolean;
}

export interface AssistantProfileView {
  id: string;
  name: string;
  role: string;
  personaSummary?: string;
  avatar?: string | null;
  emoji?: string | null;
  defaultEngine: AssistantEngineKind;
  allowedEngines: AssistantEngineKind[];
  primaryTopicId?: string | null;
  writerHostDeviceId: string;
  authorizedDevices: string[];
  authorizedWorkspaces: AssistantWorkspaceBindingView[];
  isPrimaryForDevice?: boolean;
  isAccountDefault?: boolean;
  version: number;
}

export interface TopicRecordView {
  id: string;
  kind: "primary_chat" | "direct_chat" | "group_chat" | "side_topic" | string;
  title: string;
  writerHostDeviceId: string;
  ownerAssistantId?: string | null;
  memberAssistantIds: string[];
  backingSessionId?: string | null;
  backingWorkspaceId?: string | null;
  pinnedTaskIds: string[];
  version: number;
}

export interface ArtifactRefView {
  artifactId: string;
  sourceDeviceId: string;
  sourceWorkspaceId?: string | null;
  taskId: string;
  runId: string;
  runGeneration: number;
  mediaType: string;
  title: string;
  sizeBytes: number;
  visibility: string;
  fetchLocator: string;
  revoked?: boolean;
}

export interface TopicMessageView {
  id: string;
  topicId: string;
  clientMessageId?: string | null;
  sender:
    | { kind: "user"; deviceId: string }
    | { kind: "assistant"; assistantId: string }
    | { kind: "system" };
  body: string;
  mentions: string[];
  deliveryState:
    | { kind: "pending_delivery" }
    | { kind: "confirmed" }
    | { kind: "delivered" }
    | { kind: "failed"; reason: string };
  linkedTaskId?: string | null;
  linkedRunId?: string | null;
  artifactRefs: ArtifactRefView[];
  createdAtMs: number;
}

export interface TaskRecordView {
  id: string;
  parentTaskId?: string | null;
  ownerAssistantId: string;
  replyTopicId: string;
  title: string;
  objective: string;
  constraints: string[];
  status: { kind: string; reason?: string; deviceId?: string; approvalId?: string };
  ownershipGeneration: number;
  activeRunId?: string | null;
  targetDeviceId?: string | null;
  summary?: string | null;
  artifactRefs: ArtifactRefView[];
}

export interface RunCheckpointView {
  seq: number;
  label: string;
  detail?: string | null;
  createdAtMs?: number;
}

export interface RunRecordView {
  runId: string;
  taskId: string;
  ownershipGeneration: number;
  assistantId: string;
  engine: AssistantEngineKind;
  targetDeviceId: string;
  targetWorkspaceId?: string | null;
  routineId?: string | null;
  routineVersion?: number | null;
  status: string;
  checkpoints?: RunCheckpointView[];
  resultSummary?: string | null;
  errorMessage?: string | null;
}

export interface TriggerSpecView {
  triggerId: string;
  title: string;
  assistantId: string;
  targetDeviceId: string;
  replyTopicId: string;
  state: string;
  occurrenceCount: number;
}

export interface ApprovalRecordView {
  approvalId: string;
  taskId: string;
  runId: string;
  assistantId: string;
  topicId: string;
  executionHostDeviceId: string;
  title: string;
  summary: string;
  binding: { actionKind: string; target: string; canonicalPayloadSha256: string };
  status: string;
  decidedByDeviceId?: string | null;
}

export interface NotificationRecordView {
  notificationId: string;
  assistantId: string;
  taskId?: string | null;
  topicId: string;
  title: string;
  summary: string;
  kind: string;
  readState: { read: boolean };
  revision: number;
}

export interface DeviceExecutionCapabilitiesView {
  deviceId: string;
  deviceName: string;
  online: boolean;
  isAlwaysOnHost: boolean;
  hasGraphicalSession: boolean;
  hasBrowser: boolean;
  availableAcpAgents: string[];
}

export interface PendingOutboundMessage {
  clientMessageId: string;
  topicId: string;
  body: string;
  mentions: string[];
  intent:
    | { kind: "auto" }
    | { kind: "new_task" }
    | { kind: "supplement_task"; taskId: string };
  targetDeviceId?: string;
  createdAtMs: number;
}

export interface MemoryEntryView {
  id: string;
  title: string;
  content: string;
  scope: { kind: string; assistantId?: string; topicId?: string; projectId?: string };
  sharingRevoked?: boolean;
  forgotten?: boolean;
  createdAtMs: number;
}

export interface DemoStepView {
  stepId: string;
  actionKind: string;
  targetSummary: string;
  parameterizedArgs: Record<string, string>;
  redacted: boolean;
}

export interface DemoRecordingView {
  recordingId: string;
  title: string;
  deviceId: string;
  status: string;
  steps: DemoStepView[];
}

export interface SkillDraftView {
  draftId: string;
  title: string;
  dryRunPassed: boolean;
  persistentGrantApproved: boolean;
  steps: Array<{ stepId: string; summary: string; actionKind: string }>;
}

export interface PublishedRoutineView {
  routineId: string;
  version: number;
  title: string;
  assistantId: string;
}

export interface ArtifactPreviewView {
  artifactId: string;
  title: string;
  mediaType: string;
  contentBase64: string;
  decodedText?: string;
  dataUrl?: string;
}

export interface LiveToolActivityView {
  toolId: string;
  toolName: string;
  status: "running" | "completed" | "error";
  summary?: string;
}

// ── Core Host Projections ────────────────────────────────────────────────────

export const botSupported = signal(true);
export const botBootstrapped = signal(false);
export const botLoading = signal(false);
export const botError = signal("");
export const botNotice = signal("");
export const botRevision = signal(0);

export const botAssistants = signal<AssistantProfileView[]>([]);
export const botTopics = signal<TopicRecordView[]>([]);
export const botTasks = signal<TaskRecordView[]>([]);
export const botTriggers = signal<TriggerSpecView[]>([]);
export const botDevices = signal<DeviceExecutionCapabilitiesView[]>([]);
export const botPrimaryAssistantId = signal<string | null>(null);

// ── Unified Conversation & Inspector State ───────────────────────────────────

/** True when the unified `SessionsScene` is displaying an Assistant Bot topic. */
export const botTopicActive = signal(false);
export const activeBotTopic = signal<TopicRecordView | null>(null);
export const activeBotMessages = signal<TopicMessageView[]>([]);
export const activeBotTasks = signal<TaskRecordView[]>([]);
export const activeBotRuns = signal<RunRecordView[]>([]);
export const pendingOutboundMessages = signal<PendingOutboundMessage[]>([]);

/** Right-hand AuxPane / mobile sheet Inspector target (`task` tab). */
export const inspectedBotTaskId = signal<string | null>(null);
export const botArtifactPreview = signal<ArtifactPreviewView | null>(null);

/** Lightweight composer draft & optional explicit supplement binding. */
export const botDraftInput = signal("");
export const botSupplementTaskId = signal<string | null>(null);

/** Live execution stream observed directly from real AgenticEvent telemetry. */
export const botStreamingTurnId = signal<string | null>(null);
export const botStreamingSessionId = signal<string | null>(null);
export const botLiveStreamText = signal("");
export const botLiveThinking = signal("");
export const botLiveTools = signal<LiveToolActivityView[]>([]);
export const botLiveStreaming = computed(() => botStreamingTurnId() !== null);

/** Durable notifications & approvals (merged into Attention / Notification surfaces). */
export const botInboxUnread = signal(0);
export const botInboxNotifications = signal<NotificationRecordView[]>([]);
export const botPendingApprovals = signal<ApprovalRecordView[]>([]);
export const botNotificationsOpen = signal(false);

/** Physical desktop takeover state (surfaced contextually when automation touches desktop). */
export const botTakeoverActive = signal(false);
export const botDesktopAutomationActive = signal(false);

/** Assistant management slices (consumed exclusively inside `AssistantsScene`). */
export const botMemories = signal<MemoryEntryView[]>([]);
export const botDemoRecording = signal<DemoRecordingView | null>(null);
export const botSkillDraft = signal<SkillDraftView | null>(null);
export const botPublishedRoutines = signal<PublishedRoutineView[]>([]);

export const botAttentionBadge = computed(
  () => botInboxUnread() + botPendingApprovals().length,
);

export const inspectedBotTask = computed<TaskRecordView | null>(() => {
  const id = inspectedBotTaskId();
  if (!id) return null;
  return (
    activeBotTasks().find(t => t.id === id) ??
    botTasks().find(t => t.id === id) ??
    null
  );
});

export const inspectedBotRuns = computed<RunRecordView[]>(() => {
  const id = inspectedBotTaskId();
  if (!id) return [];
  return activeBotRuns().filter(r => r.taskId === id);
});

export const activeTopicCombinedMessages = computed<TopicMessageView[]>(() => {
  const topicId = activeBotTopic()?.id;
  const confirmed = activeBotMessages();
  if (!topicId) return confirmed;
  const pending: TopicMessageView[] = pendingOutboundMessages()
    .filter(item => item.topicId === topicId)
    .map(item => ({
      id: `local_${item.clientMessageId}`,
      topicId: item.topicId,
      clientMessageId: item.clientMessageId,
      sender: { kind: "user", deviceId: "local" },
      body: item.body,
      mentions: item.mentions,
      deliveryState: { kind: "pending_delivery" },
      artifactRefs: [],
      createdAtMs: item.createdAtMs,
    }));
  return [...confirmed, ...pending];
});

// Automatically deactivate Bot Topic view when the user switches to a normal workspace session.
registerSessionSelectedListener(() => {
  if (botTopicActive()) {
    botTopicActive.set(false);
  }
});

// ── Process-scoped Event Lifecycle (never destroyed by child view unmount) ───

let eventsBound = false;
let bootstrapPromise: Promise<boolean> | null = null;

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asPayloadRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
}

function matchesActiveStream(rec: Record<string, unknown>): boolean {
  const turnId =
    typeof rec.turnId === "string"
      ? rec.turnId
      : typeof rec.turn_id === "string"
        ? rec.turn_id
        : "";
  const sessionId =
    typeof rec.sessionId === "string"
      ? rec.sessionId
      : typeof rec.session_id === "string"
        ? rec.session_id
        : "";
  const activeTurn = botStreamingTurnId();
  const activeSession = botStreamingSessionId();
  if (activeTurn && turnId) return turnId === activeTurn;
  if (activeSession && sessionId) return sessionId === activeSession;
  return false;
}

function decodeBase64ToUtf8(base64: string): string | undefined {
  try {
    const cleaned = base64.replace(/\s+/g, "");
    if (!cleaned) return "";
    const bin = typeof atob === "function" ? atob(cleaned) : "";
    if (!bin) return undefined;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    return bin;
  } catch {
    return undefined;
  }
}

async function bindProcessEventListeners(invokeOpts?: InvokeCommandOptions): Promise<void> {
  if (eventsBound) return;
  eventsBound = true;

  await listenEvent("assistant_bot://changed", () => {
    const topic = activeBotTopic();
    if (topic) {
      void loadTopicView(topic.id, invokeOpts);
    }
    void refreshBotInbox(undefined, invokeOpts);
  });

  await listenEvent("agentic://text-chunk", payload => {
    const rec = asPayloadRecord(payload);
    if (!matchesActiveStream(rec)) return;
    const text = typeof rec.text === "string" ? rec.text : "";
    if (text) {
      botLiveStreamText.update(prev => prev + text);
    }
  });

  await listenEvent("agentic://thinking-chunk", payload => {
    const rec = asPayloadRecord(payload);
    if (!matchesActiveStream(rec)) return;
    const text =
      typeof rec.text === "string"
        ? rec.text
        : typeof rec.content === "string"
          ? rec.content
          : "";
    if (text) {
      botLiveThinking.update(prev => prev + text);
    }
  });

  await listenEvent("agentic://tool-execution-started", payload => {
    const rec = asPayloadRecord(payload);
    if (!matchesActiveStream(rec)) return;
    const toolId = String(rec.toolId ?? rec.tool_id ?? `tool_${Date.now()}`);
    const toolName = String(rec.toolName ?? rec.tool_name ?? "Tool");
    botLiveTools.update(list => {
      if (list.some(t => t.toolId === toolId)) return list;
      return [...list, { toolId, toolName, status: "running" }];
    });
  });

  await listenEvent("agentic://tool-execution-completed", payload => {
    const rec = asPayloadRecord(payload);
    if (!matchesActiveStream(rec)) return;
    const toolId = String(rec.toolId ?? rec.tool_id ?? "");
    const failed = rec.success === false || Boolean(rec.error);
    const summary =
      typeof rec.summary === "string"
        ? rec.summary
        : typeof rec.error === "string"
          ? rec.error
          : undefined;
    botLiveTools.update(list =>
      list.map(t =>
        t.toolId === toolId
          ? { ...t, status: failed ? "error" : "completed", summary }
          : t,
      ),
    );
  });

  const finishStream = (payload: unknown) => {
    const rec = asPayloadRecord(payload);
    if (!matchesActiveStream(rec)) return;
    botStreamingTurnId.set(null);
    botStreamingSessionId.set(null);
    botLiveStreamText.set("");
    botLiveThinking.set("");
    botLiveTools.set([]);
    const topic = activeBotTopic();
    if (topic) {
      void loadTopicView(topic.id, invokeOpts);
    }
    void refreshBotInbox(undefined, invokeOpts);
  };

  await listenEvent("agentic://dialog-turn-completed", finishStream);
  await listenEvent("agentic://dialog-turn-failed", finishStream);
  await listenEvent("agentic://dialog-turn-cancelled", finishStream);
}

/** Bootstrap the Assistant Bot host state and bind process-level listeners once. */
export async function bootstrapAssistantBot(
  opts: { deviceId?: string; accountId?: string } = {},
  invokeOpts?: InvokeCommandOptions,
): Promise<boolean> {
  botLoading.set(true);
  botError.set("");
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_bootstrap",
      opts,
      invokeOpts,
    );
    botSupported.set(true);
    botBootstrapped.set(true);
    botAssistants.set((res.assistants as AssistantProfileView[]) ?? []);
    botTopics.set((res.topics as TopicRecordView[]) ?? []);
    botTasks.set((res.tasks as TaskRecordView[]) ?? []);
    botTriggers.set((res.triggers as TriggerSpecView[]) ?? []);
    botDevices.set((res.deviceCapabilities as DeviceExecutionCapabilitiesView[]) ?? []);
    botPrimaryAssistantId.set((res.primaryAssistantId as string | null) ?? null);
    botRevision.set(Number(res.revision ?? 0));
    await bindProcessEventListeners(invokeOpts);
    return true;
  } catch (error) {
    if (isCommandUnavailable(error)) {
      botSupported.set(false);
      return false;
    }
    botError.set(errMsg(error));
    return false;
  } finally {
    botLoading.set(false);
  }
}

/** Idempotent one-time bootstrap for sidebar and startup hydration. */
export function ensureAssistantBotBootstrapped(): Promise<boolean> {
  if (botBootstrapped() && botAssistants().length > 0) {
    return Promise.resolve(true);
  }
  if (!bootstrapPromise) {
    bootstrapPromise = bootstrapAssistantBot()
      .then(async ok => {
        if (ok) {
          await refreshBotInbox();
        }
        return ok;
      })
      .finally(() => {
        bootstrapPromise = null;
      });
  }
  return bootstrapPromise;
}

// ── Navigation into Unified Conversation Workspace (`SessionsScene`) ─────────

/** Open or converge onto an assistant's unique primary chat topic. */
export async function openAssistantPrimaryChat(
  assistantId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<TopicRecordView | null> {
  botError.set("");
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_open_primary_chat",
      assistantId ? { assistantId } : {},
      invokeOpts,
    );
    const topic = (res.topic as TopicRecordView) ?? null;
    activeBotTopic.set(topic);
    activeBotMessages.set((res.messages as TopicMessageView[]) ?? []);
    activeBotTasks.set((res.tasks as TaskRecordView[]) ?? []);
    botRevision.set(Number(res.revision ?? botRevision()));
    if (topic) {
      await flushPendingOutboundMessages(topic.id, invokeOpts);
    }
    return topic;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function loadTopicView(
  topicId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_get_topic_view",
      { topicId },
      invokeOpts,
    );
    activeBotTopic.set((res.topic as TopicRecordView) ?? null);
    activeBotMessages.set((res.messages as TopicMessageView[]) ?? []);
    activeBotTasks.set((res.tasks as TaskRecordView[]) ?? []);
    activeBotRuns.set((res.runs as RunRecordView[]) ?? []);
    botRevision.set(Number(res.revision ?? botRevision()));
  } catch (error) {
    botError.set(errMsg(error));
  }
}

/** Open an assistant's unique primary chat inside OpenBitFun's unified `SessionsScene`. */
export async function openAssistantBotChat(
  assistantId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<TopicRecordView | null> {
  const ok = botBootstrapped() ? true : await bootstrapAssistantBot({}, invokeOpts);
  if (!ok) return null;
  const topic = await openAssistantPrimaryChat(assistantId, invokeOpts);
  botTopicActive.set(true);
  botNotificationsOpen.set(false);
  navigateScene("sessions");
  void refreshBotInbox(undefined, invokeOpts);
  return topic;
}

/** Open a group chat or side topic inside OpenBitFun's unified `SessionsScene`. */
export async function openAssistantBotTopic(
  topicId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  if (!botBootstrapped()) {
    await bootstrapAssistantBot({}, invokeOpts);
  }
  await loadTopicView(topicId, invokeOpts);
  botTopicActive.set(true);
  botNotificationsOpen.set(false);
  navigateScene("sessions");
  void refreshBotInbox(undefined, invokeOpts);
}

/** Open the contextual Task Inspector in the right-hand AuxPane (desktop) or Sheet (mobile). */
export function inspectBotTask(taskId: string): void {
  inspectedBotTaskId.set(taskId);
  openInAuxPane("task");
}

export function closeBotTaskInspector(): void {
  inspectedBotTaskId.set(null);
  if (auxPaneOpen()) {
    auxPaneOpen.set(false);
  }
}

// ── Messaging, Delegation & Live Runs ────────────────────────────────────────

/** Extract inline `@AssistantName` mentions naturally from user text. */
export function extractInlineMentions(body: string, explicit: string[] = []): string[] {
  const ids = new Set<string>(explicit);
  const lower = body.toLowerCase();
  for (const asst of botAssistants()) {
    const token = `@${asst.name.toLowerCase()}`;
    if (asst.name.trim() && lower.includes(token)) {
      ids.add(asst.id);
    }
  }
  return Array.from(ids);
}

/**
 * Send a natural message into the active topic.
 * Defaults to `auto` intent so the assistant decides whether to reply directly,
 * spawn a task, or delegate — unless the user explicitly chooses to supplement a task.
 * If the topic host is unreachable, stages locally as `PendingDelivery` with a stable ID.
 */
export async function sendBotTopicMessage(
  params: {
    topicId: string;
    body: string;
    mentions?: string[];
    intent?:
      | { kind: "auto" }
      | { kind: "new_task" }
      | { kind: "supplement_task"; taskId: string };
    targetDeviceId?: string;
    clientMessageId?: string;
    autoExecute?: boolean;
  },
  invokeOpts?: InvokeCommandOptions,
): Promise<{ delivered: boolean; task?: TaskRecordView }> {
  const clientMessageId =
    params.clientMessageId ?? `cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const intent = params.intent ?? { kind: "auto" };
  const mentions = extractInlineMentions(params.body, params.mentions ?? []);
  const topic = activeBotTopic();
  const resolvedDeviceId =
    params.targetDeviceId ??
    topic?.writerHostDeviceId ??
    botAssistants()[0]?.writerHostDeviceId ??
    "local";

  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_send_message",
      {
        topicId: params.topicId,
        clientMessageId,
        sender: { kind: "user", deviceId: "controller" },
        body: params.body,
        mentions,
        intent,
        targetDeviceId: resolvedDeviceId,
      },
      invokeOpts,
    );
    const msg = res.message as TopicMessageView | undefined;
    const task = res.task as TaskRecordView | undefined;
    if (msg && activeBotTopic()?.id === params.topicId) {
      const existing = activeBotMessages();
      if (!existing.some(item => item.id === msg.id)) {
        activeBotMessages.set([...existing, msg]);
      }
    }
    if (task) {
      const prev = activeBotTasks();
      const idx = prev.findIndex(t => t.id === task.id);
      activeBotTasks.set(
        idx >= 0 ? [...prev.slice(0, idx), task, ...prev.slice(idx + 1)] : [...prev, task],
      );
    }
    pendingOutboundMessages.update(list =>
      list.filter(item => item.clientMessageId !== clientMessageId),
    );
    botError.set("");
    botNotice.set("");
    botRevision.set(Number(res.revision ?? botRevision()));

    if (params.autoExecute !== false && task && intent.kind !== "supplement_task") {
      void startBotRun(
        task.id,
        {
          targetDeviceId: task.targetDeviceId ?? resolvedDeviceId,
          executeNow: true,
          requireExplicitReport: false,
        },
        invokeOpts,
      );
    }
    return { delivered: true, task };
  } catch (error) {
    const staged: PendingOutboundMessage = {
      clientMessageId,
      topicId: params.topicId,
      body: params.body,
      mentions,
      intent,
      targetDeviceId: resolvedDeviceId,
      createdAtMs: Date.now(),
    };
    pendingOutboundMessages.update(list =>
      list.some(item => item.clientMessageId === clientMessageId) ? list : [...list, staged],
    );
    botNotice.set("暂时无法连接主宿主，消息已暂存为待送达。");
    botError.set(errMsg(error));
    return { delivered: false };
  }
}

export async function flushPendingOutboundMessages(
  topicId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<number> {
  const queue = pendingOutboundMessages().filter(item => !topicId || item.topicId === topicId);
  let sent = 0;
  for (const item of queue) {
    const res = await sendBotTopicMessage(item, invokeOpts);
    if (res.delivered) sent += 1;
  }
  return sent;
}

export async function startBotRun(
  taskId: string,
  opts: { targetDeviceId?: string; executeNow?: boolean; requireExplicitReport?: boolean } = {},
  invokeOpts?: InvokeCommandOptions,
): Promise<Record<string, unknown> | null> {
  const targetDeviceId =
    opts.targetDeviceId ??
    activeBotTopic()?.writerHostDeviceId ??
    botAssistants()[0]?.writerHostDeviceId ??
    "local";
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_start_run",
      {
        taskId,
        targetDeviceId,
        executeNow: opts.executeNow ?? true,
        requireExplicitReport: opts.requireExplicitReport ?? false,
      },
      invokeOpts,
    );
    const dispatch = asPayloadRecord(res.liveDispatch);
    if (dispatch.kind === "submitted_claw_turn" || dispatch.acpDispatched === true) {
      const turnId =
        typeof dispatch.turnId === "string"
          ? dispatch.turnId
          : typeof dispatch.turn_id === "string"
            ? dispatch.turn_id
            : null;
      const sessionId =
        typeof dispatch.sessionId === "string"
          ? dispatch.sessionId
          : typeof dispatch.session_id === "string"
            ? dispatch.session_id
            : null;
      if (turnId || sessionId) {
        botLiveStreamText.set("");
        botLiveThinking.set("");
        botLiveTools.set([]);
        botStreamingTurnId.set(turnId);
        botStreamingSessionId.set(sessionId);
      }
    } else if (dispatch.kind === "dispatch_error" && typeof dispatch.error === "string") {
      botError.set(dispatch.error);
    }
    const topic = activeBotTopic();
    if (topic) await loadTopicView(topic.id, invokeOpts);
    return res;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function handoffBotTask(
  taskId: string,
  toAssistantId: string,
  brief: string,
  authorizedArtifactIds: string[] = [],
  invokeOpts?: InvokeCommandOptions,
): Promise<TaskRecordView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_handoff_task",
      {
        taskId,
        fromActor: { kind: "user", deviceId: "controller" },
        toAssistantId,
        brief,
        authorizedArtifactIds,
        targetOnline: true,
      },
      invokeOpts,
    );
    const task = res.task as TaskRecordView;
    activeBotTasks.update(list => list.map(t => (t.id === task.id ? task : t)));
    return task;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function createBotGroupTopic(
  title: string,
  ownerAssistantId: string,
  memberAssistantIds: string[],
  invokeOpts?: InvokeCommandOptions,
): Promise<TopicRecordView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_create_group_topic",
      { title, ownerAssistantId, memberAssistantIds },
      invokeOpts,
    );
    const topic = res.topic as TopicRecordView;
    botTopics.update(list => [...list, topic]);
    return topic;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

// ── Real Artifact Preview & Revocation ───────────────────────────────────────

/** Fetch authorized artifact bytes over OBP and route into native Markdown / Image previewers. */
export async function previewBotArtifact(
  artifact: ArtifactRefView,
  topicId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<ArtifactPreviewView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_artifact",
      {
        action: "read_bytes",
        artifactId: artifact.artifactId,
        topicId: topicId ?? activeBotTopic()?.id,
      },
      invokeOpts,
    );
    const contentBase64 = String(res.contentBase64 ?? "");
    const mediaType = artifact.mediaType || "application/octet-stream";
    const isImage = mediaType.startsWith("image/");
    const isText =
      mediaType.startsWith("text/") ||
      mediaType === "application/json" ||
      mediaType === "application/xml";
    const dataUrl = isImage ? `data:${mediaType};base64,${contentBase64}` : undefined;
    const decodedText = isText ? decodeBase64ToUtf8(contentBase64) : undefined;

    const preview: ArtifactPreviewView = {
      artifactId: artifact.artifactId,
      title: artifact.title,
      mediaType,
      contentBase64,
      decodedText,
      dataUrl,
    };
    if (isImage && dataUrl) {
      openImageLightbox({ src: dataUrl, title: artifact.title, fileName: artifact.title });
    } else {
      botArtifactPreview.set(preview);
      if (artifact.taskId) {
        inspectBotTask(artifact.taskId);
      }
    }
    return preview;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function revokeBotArtifact(
  artifactId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<boolean> {
  try {
    await invokeCommand("assistant_bot_artifact", { action: "revoke", artifactId }, invokeOpts);
    if (botArtifactPreview()?.artifactId === artifactId) {
      botArtifactPreview.set(null);
    }
    botNotice.set("已撤销该产物的跨端访问权限。");
    return true;
  } catch (error) {
    botError.set(errMsg(error));
    return false;
  }
}

// ── Notifications, Approvals & Contextual Desktop Takeover ───────────────────

export async function refreshBotInbox(
  filter?: { assistantId?: string; taskId?: string },
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_inbox",
      { action: "project", ...filter },
      invokeOpts,
    );
    botInboxUnread.set(Number(res.unreadCount ?? 0));
    botInboxNotifications.set((res.notifications as NotificationRecordView[]) ?? []);
    botPendingApprovals.set((res.pendingApprovals as ApprovalRecordView[]) ?? []);
    botRevision.set(Number(res.revision ?? botRevision()));
  } catch (error) {
    if (!isCommandUnavailable(error)) botError.set(errMsg(error));
  }
}

export async function markBotInboxRead(
  assistantId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  try {
    await invokeCommand(
      "assistant_bot_inbox",
      { action: "mark_read", assistantId, throughRevision: botRevision() },
      invokeOpts,
    );
    await refreshBotInbox(assistantId ? { assistantId } : undefined, invokeOpts);
  } catch (error) {
    botError.set(errMsg(error));
  }
}

export async function decideBotApproval(
  approval: ApprovalRecordView,
  approve: boolean,
  topicHostOnline = true,
  invokeOpts?: InvokeCommandOptions,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_approval",
      {
        action: "decide",
        approvalId: approval.approvalId,
        approve,
        providedPayloadSha256: approval.binding.canonicalPayloadSha256,
        topicHostOnline,
      },
      { ...invokeOpts, target: approval.executionHostDeviceId },
    );
    await refreshBotInbox(undefined, invokeOpts);
    const topic = activeBotTopic();
    if (topic) void loadTopicView(topic.id, invokeOpts);
    return res;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function toggleDesktopHumanTakeover(
  enableTakeover: boolean,
  deviceId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<boolean> {
  try {
    await invokeCommand(
      "assistant_bot_desktop_takeover",
      {
        action: enableTakeover ? "trigger_takeover" : "clear_takeover",
        deviceId,
        reason: enableTakeover ? "User requested desktop takeover" : undefined,
      },
      invokeOpts,
    );
    botTakeoverActive.set(enableTakeover);
    if (enableTakeover) botDesktopAutomationActive.set(true);
    return true;
  } catch (error) {
    botError.set(errMsg(error));
    return false;
  }
}

// ── Assistant Management (consumed by Library → Assistants) ──────────────────

export async function setAssistantDefaultEngine(
  assistantId: string,
  engine: AssistantEngineKind,
  invokeOpts?: InvokeCommandOptions,
): Promise<AssistantProfileView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_set_default_engine",
      { assistantId, engine },
      invokeOpts,
    );
    const updated = res.assistant as AssistantProfileView;
    botAssistants.update(list => list.map(a => (a.id === updated.id ? updated : a)));
    return updated;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function refreshBotMemories(
  assistantId?: string,
  topicId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  const aid = assistantId ?? botPrimaryAssistantId() ?? botAssistants()[0]?.id;
  if (!aid) return;
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_memory",
      {
        action: "query",
        context: {
          callerAssistantId: aid,
          topicId: topicId ?? activeBotTopic()?.id ?? null,
          projectId: null,
        },
        checkpoint: "primary_chat",
      },
      invokeOpts,
    );
    botMemories.set((res.memories as MemoryEntryView[]) ?? []);
  } catch (error) {
    if (!isCommandUnavailable(error)) botError.set(errMsg(error));
  }
}

export async function forgetBotMemory(
  memoryId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  try {
    await invokeCommand("assistant_bot_memory", { action: "forget", memoryId }, invokeOpts);
    botMemories.update(list => list.filter(m => m.id !== memoryId));
  } catch (error) {
    botError.set(errMsg(error));
  }
}

export async function revokeBotMemorySharing(
  memoryId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  try {
    await invokeCommand("assistant_bot_memory", { action: "revoke_sharing", memoryId }, invokeOpts);
    botMemories.update(list =>
      list.map(m => (m.id === memoryId ? { ...m, sharingRevoked: true } : m)),
    );
  } catch (error) {
    botError.set(errMsg(error));
  }
}

export async function startDemoRecording(
  title: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<DemoRecordingView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      { action: "start_recording", title, allowedScopes: ["browser:demo"] },
      invokeOpts,
    );
    const rec = res.recording as DemoRecordingView;
    botDemoRecording.set(rec);
    return rec;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function stopDemoRecording(
  recordingId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<DemoRecordingView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      { action: "stop_recording", recordingId },
      invokeOpts,
    );
    const rec = res.recording as DemoRecordingView;
    botDemoRecording.set(rec);
    return rec;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function deleteDemoStep(
  recordingId: string,
  stepId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<DemoRecordingView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      { action: "delete_step", recordingId, stepId },
      invokeOpts,
    );
    const rec = res.recording as DemoRecordingView;
    botDemoRecording.set(rec);
    return rec;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function synthesizeSkillDraft(
  recordingId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<SkillDraftView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      { action: "synthesize_draft", recordingId },
      invokeOpts,
    );
    const draft = res.draft as SkillDraftView;
    botSkillDraft.set(draft);
    return draft;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function approveDraftDryRunAndGrant(
  draftId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<SkillDraftView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      {
        action: "update_draft",
        draftId,
        dryRunPassed: true,
        persistentGrantApproved: true,
      },
      invokeOpts,
    );
    const draft = res.draft as SkillDraftView;
    botSkillDraft.set(draft);
    return draft;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

export async function publishSkillRoutine(
  draftId: string,
  assistantId: string,
  replyTopicId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<PublishedRoutineView | null> {
  try {
    const res = await invokeCommand<Record<string, unknown>>(
      "assistant_bot_demo_routine",
      {
        action: "publish_routine",
        draftId,
        assistantId,
        replyTopicId,
        grantedPermissions: ["browser:demo"],
      },
      invokeOpts,
    );
    const routine = res.routine as PublishedRoutineView;
    botPublishedRoutines.update(list => [...list, routine]);
    return routine;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}
