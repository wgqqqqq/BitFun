// Thin display-and-intent store for Assistant Bot 2.0.X in NSH UI.
//
// All business rules, identity resolution, routing, task/run ownership, approvals,
// trigger deduplication, and memory visibility live in the Rust host (`assistant_bot_*`).
// This store keeps only host projections, fine-grained signals, and a client-side
// pending-delivery queue (keyed by stable `clientMessageId`) for when a mobile or
// browser controller temporarily cannot reach the topic host.

import { computed, signal } from "nsh";
import { invokeCommand, listenEvent, type InvokeCommandOptions } from "./bridge";
import { isCommandUnavailable } from "./hostCommands";
import { navigateScene } from "./state";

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
  resultSummary?: string | null;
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

export const botSupported = signal(true);
export const botBootstrapped = signal(false);
export const botLoading = signal(false);
export const botError = signal("");
export const botNotice = signal("");
export const botRevision = signal(0);

export const botStreamingTurnId = signal<string | null>(null);
export const botStreamingSessionId = signal<string | null>(null);
export const botLiveStreamText = signal("");
export const botLiveStreaming = computed(() => botStreamingTurnId() !== null);

export const botAssistants = signal<AssistantProfileView[]>([]);
export const botTopics = signal<TopicRecordView[]>([]);
export const botTasks = signal<TaskRecordView[]>([]);
export const botTriggers = signal<TriggerSpecView[]>([]);
export const botDevices = signal<DeviceExecutionCapabilitiesView[]>([]);
export const botPrimaryAssistantId = signal<string | null>(null);

export const activeBotTopic = signal<TopicRecordView | null>(null);
export const activeBotMessages = signal<TopicMessageView[]>([]);
export const activeBotTasks = signal<TaskRecordView[]>([]);
export const activeBotRuns = signal<RunRecordView[]>([]);
export const pendingOutboundMessages = signal<PendingOutboundMessage[]>([]);

export const botInboxUnread = signal(0);
export const botInboxNotifications = signal<NotificationRecordView[]>([]);
export const botPendingApprovals = signal<ApprovalRecordView[]>([]);
export const botTakeoverActive = signal(false);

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
}

export const botActiveTab = signal<"chat" | "tasks" | "triggers" | "routines" | "memory" | "inbox">("chat");
export const botDraftInput = signal("");
export const botSelectedMentions = signal<string[]>([]);
export const botSupplementTaskId = signal<string | null>(null);
export const botNewGroupTitle = signal("");
export const botArtifactPreview = signal<ArtifactPreviewView | null>(null);
export const botMemories = signal<MemoryEntryView[]>([]);
export const botDemoRecording = signal<DemoRecordingView | null>(null);
export const botSkillDraft = signal<SkillDraftView | null>(null);
export const botPublishedRoutines = signal<PublishedRoutineView[]>([]);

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

let unlistenBotChanged: (() => void) | null = null;
let unlistenTextChunk: (() => void) | null = null;
let unlistenTurnCompleted: (() => void) | null = null;
let unlistenTurnFailed: (() => void) | null = null;
let unlistenTurnCancelled: (() => void) | null = null;
let bootstrapPromise: Promise<boolean> | null = null;

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asPayloadRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
}

function matchesActiveStream(rec: Record<string, unknown>): boolean {
  const turnId = typeof rec.turnId === "string" ? rec.turnId : typeof rec.turn_id === "string" ? rec.turn_id : "";
  const sessionId =
    typeof rec.sessionId === "string" ? rec.sessionId : typeof rec.session_id === "string" ? rec.session_id : "";
  const activeTurn = botStreamingTurnId();
  const activeSession = botStreamingSessionId();
  if (activeTurn && turnId) return turnId === activeTurn;
  if (activeSession && sessionId) return sessionId === activeSession;
  return false;
}

/** Bootstrap the Assistant Bot host state and subscribe to live events. */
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

    if (!unlistenBotChanged) {
      unlistenBotChanged = await listenEvent("assistant_bot://changed", () => {
        const topic = activeBotTopic();
        if (topic) {
          void loadTopicView(topic.id, invokeOpts);
        }
        void refreshBotInbox(undefined, invokeOpts);
      });
    }
    if (!unlistenTextChunk) {
      unlistenTextChunk = await listenEvent("agentic://text-chunk", payload => {
        const rec = asPayloadRecord(payload);
        if (!matchesActiveStream(rec)) return;
        const text = typeof rec.text === "string" ? rec.text : "";
        if (text) {
          botLiveStreamText.update(prev => prev + text);
        }
      });
    }
    const finishStream = (payload: unknown) => {
      const rec = asPayloadRecord(payload);
      if (!matchesActiveStream(rec)) return;
      botStreamingTurnId.set(null);
      botStreamingSessionId.set(null);
      botLiveStreamText.set("");
      const topic = activeBotTopic();
      if (topic) {
        void loadTopicView(topic.id, invokeOpts);
      }
      void refreshBotInbox(undefined, invokeOpts);
    };
    if (!unlistenTurnCompleted) {
      unlistenTurnCompleted = await listenEvent("agentic://dialog-turn-completed", finishStream);
    }
    if (!unlistenTurnFailed) {
      unlistenTurnFailed = await listenEvent("agentic://dialog-turn-failed", finishStream);
    }
    if (!unlistenTurnCancelled) {
      unlistenTurnCancelled = await listenEvent("agentic://dialog-turn-cancelled", finishStream);
    }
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

export function disposeAssistantBotListener(): void {
  if (unlistenBotChanged) {
    unlistenBotChanged();
    unlistenBotChanged = null;
  }
  if (unlistenTextChunk) {
    unlistenTextChunk();
    unlistenTextChunk = null;
  }
  if (unlistenTurnCompleted) {
    unlistenTurnCompleted();
    unlistenTurnCompleted = null;
  }
  if (unlistenTurnFailed) {
    unlistenTurnFailed();
    unlistenTurnFailed = null;
  }
  if (unlistenTurnCancelled) {
    unlistenTurnCancelled();
    unlistenTurnCancelled = null;
  }
}

/** Navigate straight into an assistant's unique Primary Chat scene. */
export async function openAssistantBotChat(
  assistantId?: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<TopicRecordView | null> {
  const ok = botBootstrapped() ? true : await bootstrapAssistantBot({}, invokeOpts);
  if (!ok) return null;
  const topic = await openAssistantPrimaryChat(assistantId, invokeOpts);
  botActiveTab.set("chat");
  navigateScene("assistant-bot");
  void refreshBotInbox(undefined, invokeOpts);
  void refreshBotMemories(assistantId, topic?.id, invokeOpts);
  return topic;
}

/** Navigate straight into a Group Chat or specific Topic in the Bot scene. */
export async function openAssistantBotTopic(
  topicId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<void> {
  if (!botBootstrapped()) {
    await bootstrapAssistantBot({}, invokeOpts);
  }
  await loadTopicView(topicId, invokeOpts);
  botActiveTab.set("chat");
  navigateScene("assistant-bot");
  void refreshBotInbox(undefined, invokeOpts);
}

/** Navigate straight into the durable Bot Inbox tab. */
export async function openAssistantBotInbox(invokeOpts?: InvokeCommandOptions): Promise<void> {
  if (!botBootstrapped()) {
    await bootstrapAssistantBot({}, invokeOpts);
  }
  await refreshBotInbox(undefined, invokeOpts);
  botActiveTab.set("inbox");
  navigateScene("assistant-bot");
}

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

/**
 * Send a message into the active topic.
 * If the topic host is unreachable, stages the message locally as `PendingDelivery`
 * with a stable `clientMessageId` so reconnecting flushes it idempotently.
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
  const intent = params.intent ?? { kind: "new_task" };
  const mentions = params.mentions ?? [];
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
      activeBotTasks.set(idx >= 0 ? [...prev.slice(0, idx), task, ...prev.slice(idx + 1)] : [...prev, task]);
    }
    pendingOutboundMessages.update(list =>
      list.filter(item => item.clientMessageId !== clientMessageId),
    );
    botRevision.set(Number(res.revision ?? botRevision()));
    if (params.autoExecute && task && intent.kind !== "supplement_task") {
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
    // Stage locally as PendingDelivery when topic host cannot be reached.
    const staged: PendingOutboundMessage = {
      clientMessageId,
      topicId: params.topicId,
      body: params.body,
      mentions,
      intent,
      targetDeviceId: params.targetDeviceId,
      createdAtMs: Date.now(),
    };
    pendingOutboundMessages.update(list =>
      list.some(item => item.clientMessageId === clientMessageId) ? list : [...list, staged],
    );
    botNotice.set("Pending delivery — topic host unreachable; will send on reconnect.");
    botError.set(errMsg(error));
    return { delivered: false };
  }
}

/** Flush queued offline messages idempotently when the topic host reconnects. */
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

/** Switch an assistant's default engine (BuiltInClaw or ACP); takes effect on next new run. */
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

/** Create a group chat topic with explicit room owner & server-enforced members. */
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
    activeBotTopic.set(topic);
    return topic;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

/** Refresh durable Inbox projection (filtered optionally by assistant or task). */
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

/** Submit an atomic approval decision directly to the execution host (even if topic host is offline). */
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
    return res;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

/** Immediately halt automated physical desktop input (human takeover) or release takeover. */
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
        reason: enableTakeover ? "User clicked Take Over Desktop" : undefined,
      },
      invokeOpts,
    );
    botTakeoverActive.set(enableTakeover);
    return true;
  } catch (error) {
    botError.set(errMsg(error));
    return false;
  }
}

/** Handoff an active task to another specialist assistant (bumps ownership generation). */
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

/** Start a run on the host (with `executeNow: true` to dispatch onto live Claw/ACP). */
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
      const turnId = typeof dispatch.turnId === "string" ? dispatch.turnId : typeof dispatch.turn_id === "string" ? dispatch.turn_id : null;
      const sessionId = typeof dispatch.sessionId === "string" ? dispatch.sessionId : typeof dispatch.session_id === "string" ? dispatch.session_id : null;
      if (turnId || sessionId) {
        botLiveStreamText.set("");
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

/** Fetch permission-scoped artifact bytes over OBP for inline preview. */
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
    const preview: ArtifactPreviewView = {
      artifactId: artifact.artifactId,
      title: artifact.title,
      mediaType: artifact.mediaType,
      contentBase64: String(res.contentBase64 ?? ""),
    };
    botArtifactPreview.set(preview);
    return preview;
  } catch (error) {
    botError.set(errMsg(error));
    return null;
  }
}

/** Revoke further access to a shared artifact reference. */
export async function revokeBotArtifact(
  artifactId: string,
  invokeOpts?: InvokeCommandOptions,
): Promise<boolean> {
  try {
    await invokeCommand(
      "assistant_bot_artifact",
      { action: "revoke", artifactId },
      invokeOpts,
    );
    if (botArtifactPreview()?.artifactId === artifactId) {
      botArtifactPreview.set(null);
    }
    botNotice.set(`Artifact ${artifactId} access revoked.`);
    return true;
  } catch (error) {
    botError.set(errMsg(error));
    return false;
  }
}

/** Query scoped memories authorized for the active assistant/topic context. */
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
    await invokeCommand(
      "assistant_bot_memory",
      { action: "forget", memoryId },
      invokeOpts,
    );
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
    await invokeCommand(
      "assistant_bot_memory",
      { action: "revoke_sharing", memoryId },
      invokeOpts,
    );
    botMemories.update(list =>
      list.map(m => (m.id === memoryId ? { ...m, sharingRevoked: true } : m)),
    );
  } catch (error) {
    botError.set(errMsg(error));
  }
}

/** Demonstration Learning -> Editable SkillDraft -> Dry-Run & Grant -> Versioned Routine. */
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
