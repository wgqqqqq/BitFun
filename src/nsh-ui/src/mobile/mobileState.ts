// Shared reactive state and native haptic helpers for the Chat-First mobile shell.

import { computed, platform, signal, type ViewRef } from "nsh";
import { Haptics, type HapticImpact, type HapticNotification } from "nsh/mobile";
import { deviceTree, type DeviceTreeNode, type DeviceTreeSession, type DeviceTreeWorkspace } from "../deviceTree";

/** Opens the unified Device & Workspace context switcher sheet on phone. */
export const mobileContextSheetOpen = signal(false);

/** Trigger button refs stored so closing mobile drawers/sheets restores accessibility focus. */
export const mobileDrawerTriggerRef = signal<ViewRef | null>(null);
export const mobileContextTriggerRef = signal<ViewRef | null>(null);
export const mobileAuxTriggerRef = signal<ViewRef | null>(null);

/** Multi-detent height of the mobile workspace tools bottom sheet. */
export type MobileSheetDetent = "medium" | "large";
export const mobileAuxDetent = signal<MobileSheetDetent>("medium");

/** A flattened session entry projected from `deviceTree()` for mobile lists and banners. */
export interface MobileSessionEntry {
  readonly key: string;
  readonly device: DeviceTreeNode;
  readonly workspace: DeviceTreeWorkspace;
  readonly session: DeviceTreeSession;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type MobileTimeBucketId = "needs_you" | "today" | "yesterday" | "week" | "older";

export interface MobileSessionGroup {
  readonly id: MobileTimeBucketId;
  readonly rows: readonly MobileSessionEntry[];
}

/**
 * `DeviceTreeSession.ageMs` carries the session's last activity timestamp in
 * epoch milliseconds (despite the field name). Guard against synthetic small
 * durations as well as missing timestamps.
 */
function sessionActivityTs(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  // Values >= year 2000 in ms are epoch timestamps; smaller values are elapsed ms.
  return value >= 946_684_800_000 ? value : Date.now() - value;
}

/** Flattened sessions across all online runtime devices and workspaces, ordered newest first. */
export const mobileFlatSessions = computed<readonly MobileSessionEntry[]>(() => {
  const flat: MobileSessionEntry[] = [];
  for (const device of deviceTree()) {
    for (const workspace of device.workspaces) {
      for (const session of workspace.sessions) {
        flat.push({
          key: `${device.deviceId}/${workspace.workspaceId}/${session.sessionId}`,
          device,
          workspace,
          session,
        });
      }
    }
  }
  flat.sort((a, b) => {
    const aTs = sessionActivityTs(a.session.ageMs) ?? 0;
    const bTs = sessionActivityTs(b.session.ageMs) ?? 0;
    return bTs - aTs;
  });
  return flat;
});

/** Sessions currently waiting for user approval or input across all devices. */
export const mobileNeedsAttentionSessions = computed<readonly MobileSessionEntry[]>(() =>
  mobileFlatSessions().filter(entry => entry.session.mark === "needs_you"),
);

/** Sessions grouped into ChatGPT-style time buckets (`Needs you`, `Today`, `Yesterday`, `Previous 7 days`, `Older`). */
export const mobileGroupedSessions = computed<readonly MobileSessionGroup[]>(() => {
  const needsYou: MobileSessionEntry[] = [];
  const today: MobileSessionEntry[] = [];
  const yesterday: MobileSessionEntry[] = [];
  const week: MobileSessionEntry[] = [];
  const older: MobileSessionEntry[] = [];

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - DAY_MS;
  const startOfWeek = startOfToday - 7 * DAY_MS;

  for (const entry of mobileFlatSessions()) {
    if (entry.session.mark === "needs_you") {
      needsYou.push(entry);
      continue;
    }
    const ts = sessionActivityTs(entry.session.ageMs);
    if (ts === null || ts >= startOfToday) {
      today.push(entry);
    } else if (ts >= startOfYesterday) {
      yesterday.push(entry);
    } else if (ts >= startOfWeek) {
      week.push(entry);
    } else {
      older.push(entry);
    }
  }

  const groups: MobileSessionGroup[] = [];
  if (needsYou.length > 0) groups.push({ id: "needs_you", rows: needsYou });
  if (today.length > 0) groups.push({ id: "today", rows: today });
  if (yesterday.length > 0) groups.push({ id: "yesterday", rows: yesterday });
  if (week.length > 0) groups.push({ id: "week", rows: week });
  if (older.length > 0) groups.push({ id: "older", rows: older });
  return groups;
});

const touchHapticsSupported = platform.os === "ios" || platform.os === "android";

/** Safe wrapper over NSH native `Haptics`; no-ops cleanly on desktop/web/headless. */
export const mobileHaptics = {
  selection(): void {
    if (!touchHapticsSupported) return;
    try {
      Haptics.selection();
    } catch {
      // Haptics unavailable on this host.
    }
  },
  impact(style: HapticImpact = "light"): void {
    if (!touchHapticsSupported) return;
    try {
      Haptics.impact(style);
    } catch {
      // Haptics unavailable on this host.
    }
  },
  notification(kind: HapticNotification = "success"): void {
    if (!touchHapticsSupported) return;
    try {
      Haptics.notification(kind);
    } catch {
      // Haptics unavailable on this host.
    }
  },
};
