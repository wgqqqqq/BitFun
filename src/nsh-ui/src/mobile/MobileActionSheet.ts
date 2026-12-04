// Native system Action Sheet bridge for simple mobile overflow/context menus.
// On real iOS devices (including iOS 26 Liquid Glass), presents UIKit's native
// `UIAlertController(.actionSheet)` via NSH's `AlertDialog.show`.

import { AlertDialog } from "nsh/base";
import { tr } from "../i18n";
import { nativeIOSPhone } from "./mobilePlatform";
import { mobileHaptics } from "./mobileState";

export interface MobileActionSheetItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

/**
 * Presents the native iOS system action sheet and runs the chosen action.
 * Returns `false` on non-iOS or headless runtimes so callers fall back to `MobileSheet`.
 */
export async function openMobileActionSheet(
  title: string | undefined,
  actions: readonly MobileActionSheetItem[],
): Promise<boolean> {
  if (!nativeIOSPhone()) return false;
  const enabled = actions.filter(action => !action.disabled);
  if (enabled.length === 0) return true;
  const result = await AlertDialog.show({
    title,
    presentation: "actionSheet",
    closeOnBackdropPress: true,
    closeOnEscape: true,
    actions: [
      ...enabled.map(action => ({
        id: action.id,
        label: action.label,
        role: action.danger ? ("destructive" as const) : ("default" as const),
      })),
      { id: "cancel", label: tr("common.cancel"), role: "cancel" as const },
    ],
  });
  const selected = enabled.find(action => action.id === result.action);
  if (selected) {
    mobileHaptics.selection();
    selected.onSelect?.();
  }
  return true;
}
