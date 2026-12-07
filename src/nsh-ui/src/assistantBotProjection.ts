// Pure projection adapter mapping Assistant Bot domain objects (`Topic`, `Message`,
// `Task`, `Run`, `Approval`, `ArtifactRef`) into OpenBitFun FlowChat display items.
//
// Keeps `Topic` / `Task` / `Run` domain identities intact while presenting natural,
// human-centered conversation rows without leaking raw internal IDs (`device_id`,
// `run_id`, `controller`) into everyday chat UI.

import type {
  ApprovalRecordView,
  ArtifactRefView,
  AssistantProfileView,
  DeviceExecutionCapabilitiesView,
  TaskRecordView,
  TopicMessageView,
} from "./assistantBotStore";
import type { MarkState } from "./ui/fleet";

export type ProjectedThreadRow =
  | {
      kind: "user";
      key: string;
      body: string;
      pendingDelivery: boolean;
      failedReason?: string;
    }
  | {
      kind: "assistant";
      key: string;
      assistantId: string;
      assistantName: string;
      avatar?: string | null;
      body: string;
      artifacts: ArtifactRefView[];
      linkedTaskId?: string | null;
    }
  | {
      kind: "task";
      key: string;
      task: TaskRecordView;
      ownerName: string;
      ownerAvatar?: string | null;
      deviceLabel?: string;
      statusLabel: string;
      markState: MarkState;
    }
  | {
      kind: "approval";
      key: string;
      approval: ApprovalRecordView;
      deviceLabel?: string;
    }
  | {
      kind: "system";
      key: string;
      body: string;
    };

export function assistantDisplayName(
  assistantId: string | null | undefined,
  assistants: ReadonlyArray<AssistantProfileView>,
): string {
  if (!assistantId) return "助理";
  return assistants.find(a => a.id === assistantId)?.name ?? "助理";
}

export function assistantDisplayAvatar(
  assistantId: string | null | undefined,
  assistants: ReadonlyArray<AssistantProfileView>,
): string | null {
  if (!assistantId) return null;
  return assistants.find(a => a.id === assistantId)?.avatar ?? null;
}

export function humanDeviceName(
  deviceId: string | null | undefined,
  devices: ReadonlyArray<DeviceExecutionCapabilitiesView>,
): string | undefined {
  if (!deviceId || deviceId === "local" || deviceId === "controller") return undefined;
  const matched = devices.find(d => d.deviceId === deviceId);
  return matched?.deviceName || undefined;
}

export function taskStatusPresentation(status: TaskRecordView["status"]): {
  label: string;
  markState: MarkState;
} {
  switch (status.kind) {
    case "running":
      return { label: "执行中", markState: "working" };
    case "queued":
      return { label: "排队中", markState: "queued" };
    case "waiting_user":
      return { label: "待你确认", markState: "needs_you" };
    case "waiting_device":
      return { label: "等待设备上线", markState: "needs_you" };
    case "waiting_external_event":
      return { label: "等待外部事件", markState: "waiting" };
    case "completed":
      return { label: "已完成", markState: "done" };
    case "failed":
      return { label: "执行失败", markState: "failed" };
    case "cancelled":
      return { label: "已取消", markState: "stopped" };
    default:
      return { label: "处理中", markState: "idle" };
  }
}

export function isTaskActive(task: TaskRecordView): boolean {
  return (
    task.status.kind === "running" ||
    task.status.kind === "queued" ||
    task.status.kind === "waiting_user" ||
    task.status.kind === "waiting_device" ||
    task.status.kind === "waiting_external_event"
  );
}

/**
 * Project a topic's messages, linked tasks, and pending approvals into a single
 * natural FlowChat timeline. Each task card appears inline right where it was
 * delegated or updated (never hidden inside a separate tab).
 */
export function projectBotThreadRows(input: {
  messages: ReadonlyArray<TopicMessageView>;
  tasks: ReadonlyArray<TaskRecordView>;
  approvals: ReadonlyArray<ApprovalRecordView>;
  assistants: ReadonlyArray<AssistantProfileView>;
  devices: ReadonlyArray<DeviceExecutionCapabilitiesView>;
}): ProjectedThreadRow[] {
  const rows: ProjectedThreadRow[] = [];
  const taskById = new Map(input.tasks.map(t => [t.id, t]));
  const emittedTaskIds = new Set<string>();

  const pushTaskCard = (task: TaskRecordView) => {
    if (emittedTaskIds.has(task.id)) return;
    emittedTaskIds.add(task.id);
    const { label, markState } = taskStatusPresentation(task.status);
    rows.push({
      kind: "task",
      key: `task:${task.id}`,
      task,
      ownerName: assistantDisplayName(task.ownerAssistantId, input.assistants),
      ownerAvatar: assistantDisplayAvatar(task.ownerAssistantId, input.assistants),
      deviceLabel: humanDeviceName(task.targetDeviceId, input.devices),
      statusLabel: label,
      markState,
    });
  };

  for (const msg of input.messages) {
    if (msg.sender.kind === "user") {
      rows.push({
        kind: "user",
        key: `msg:${msg.id}`,
        body: msg.body,
        pendingDelivery: msg.deliveryState.kind === "pending_delivery",
        failedReason: msg.deliveryState.kind === "failed" ? msg.deliveryState.reason : undefined,
      });
    } else if (msg.sender.kind === "assistant") {
      const aid = msg.sender.assistantId;
      rows.push({
        kind: "assistant",
        key: `msg:${msg.id}`,
        assistantId: aid,
        assistantName: assistantDisplayName(aid, input.assistants),
        avatar: assistantDisplayAvatar(aid, input.assistants),
        body: msg.body,
        artifacts: msg.artifactRefs ?? [],
        linkedTaskId: msg.linkedTaskId,
      });
    } else {
      rows.push({
        kind: "system",
        key: `msg:${msg.id}`,
        body: msg.body,
      });
    }

    if (msg.linkedTaskId) {
      const linked = taskById.get(msg.linkedTaskId);
      if (linked && (isTaskActive(linked) || linked.ownershipGeneration > 1 || linked.artifactRefs.length > 0)) {
        pushTaskCard(linked);
      }
    }
  }

  // Ensure any active or delegated tasks not anchored to a message still appear naturally.
  for (const task of input.tasks) {
    if (!emittedTaskIds.has(task.id) && (isTaskActive(task) || task.ownershipGeneration > 1)) {
      pushTaskCard(task);
    }
  }

  // Pending approvals appear directly in conversation context as AttentionItem cards.
  for (const approval of input.approvals) {
    if (approval.status === "pending") {
      rows.push({
        kind: "approval",
        key: `approval:${approval.approvalId}`,
        approval,
        deviceLabel: humanDeviceName(approval.executionHostDeviceId, input.devices),
      });
    }
  }

  return rows;
}
