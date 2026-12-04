// Layer-4 overlay primitives: ModalDialog (Dialog), anchored DropdownMenu,
// SelectDropdown, ContextMenuOverlay, and Sonner-grade ToastHost.
// Built with origin-aware popover transitions, transparent outside-press targets,
// flex-bounded scrolling, pause-on-hover toasts, and Break-UI overflow guards.

import { bindPickerNavigation } from "./pickerNavigation";
import { PopupOverlay, PopupPresence, usePopupOpen, usePopupProgress } from "./popupPresence";
import {
  Clipboard,
  Overlay,
  Scroll,
  Text,
  View,
  cleanup,
  computed,
  createMotion,
  effect,
  keymap,
  lifecycle,
  platform,
  safeArea,
  signal,
  untracked,
  windowSize,
  type Align,
  type Bounds,
  type JSX,
  type KeyEvent,
  type Placement,
  type Point,
  type StyleProp,
  type InputRef,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Dialog, Input } from "nsh/base";
import { designTokens } from "../generated/designTokens";
import { tr } from "../i18n";
import { openMobileActionSheet } from "../mobile/MobileActionSheet";
import { MobileSheet } from "../mobile/MobileSheet";
import { iosLiquidGlassAvailable, mobilePlatformProfile, nativeIOSPhone } from "../mobile/mobilePlatform";
import {
  compactLayout,
  controlHeight,
  designControlColors,
  elevationShadow,
  fontMono,
  inputFontSans,
  isLightAppearance,
  layout,
  palette,
  radii,
  space,
  textLineHeight,
  textSize,
  textStyle,
  touchSlop,
} from "../theme";
import { Icon, type IconName } from "./icons";
import {
  MOTION_DURATION,
  MOTION_EASE_DRAWER_BEZIER,
  MOTION_EASE_STANDARD,
  MOTION_EASE_STANDARD_BEZIER,
  REDUCED_MOTION_FADE_MS,
  SlidingRowHighlight,
  createMenuItemStaggerOpacity,
  createSheetMotion,
  enterMotion,
  motionDuration,
  motionReduced,
  paintTransition,
  popoverOrigin,
  popupMenuTransform,
  pressTransition,
  tactileActiveStyle,
} from "./motion";
import { ModalFormContext, type ModalFormBinding } from "./modalForm";
import { Button, IconButton, TooltipBubble, focusRingStyle } from "./primitives";

export type ModalSize = "sm" | "md" | "lg" | "xl";
const dialog = designTokens.metrics.dialog;
const menu = designTokens.metrics.menu;
const select = designTokens.metrics.select;

/** How long a first Escape over typed input waits for the second one. */
const ESCAPE_CONFIRM_MS = 2500;
/** Within this, a second Escape is the same key press heard by two listeners. */
const ESCAPE_SAME_PRESS_MS = 150;

// ---------------------------------------------------------------------------
// Menu-like surfaces and rows: one system for selects, menus, the command
// palette and picker lists.
//
// Hierarchy comes from layout, not colour: the leading glyph and any trailing
// mark sit on the title line (never centred between title and subtitle), the
// subtitle hangs under the title text in a smaller, quieter style, and the
// current value is a check plus weight rather than a tinted fill.
// ---------------------------------------------------------------------------

/** Line height of a list row's title; glyphs and trailing marks centre on it. */
export function listRowTitleLineHeight(): number {
  return textLineHeight(13, 1.35);
}

/** Hover / keyboard-active fill that stays visible on any surface, popovers included. */
export function listRowHoverBg(): string {
  return designControlColors()?.quietActionHover ?? palette().buttonSecondaryBg;
}

/** Let the rendered rows determine width up to the reading width and the overlay's window margins. */
export function popoverWidth(maxWidth = 340): Pick<ViewStyle, "width" | "maxWidth"> {
  const insets = safeArea();
  return {
    width: "fit-content",
    maxWidth: Math.max(0, Math.min(maxWidth, windowSize().width - insets.left - insets.right - 2 * space.sm)),
  };
}

/** The floating surface of menus, selects and pickers. */
export function menuSurfaceStyle(): ViewStyle {
  return {
    borderRadius: menu.radius,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: palette().border,
    backgroundColor: designControlColors()?.menuSurface ?? palette().popoverBg,
    boxShadow: designControlColors()?.menuShadow ?? palette().shadowOverlay,
  };
}

export interface ListRowContentProps {
  icon?: IconName;
  iconColor?: string;
  /** A custom glyph in place of `icon` (avatar, device glyph, state mark). */
  leading?: JSX.Element;
  title: string;
  titleColor?: string;
  titleWeight?: "400" | "500" | "600";
  titleOverflow?: "ellipsis" | "ellipsis-middle";
  subtitle?: string;
  subtitleOverflow?: "ellipsis" | "ellipsis-middle";
  subtitleLines?: number;
  /** Marks on the title line: a check, a shortcut, a ↵ hint. */
  trailing?: JSX.Element;
}

export function ListRowContent(props: ListRowContentProps) {
  const lineHeight = () => listRowTitleLineHeight();
  return (
    <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: menu.itemGap }}>
      <If when={Boolean(props.leading) || Boolean(props.icon)}>
        <View
          style={{
            height: lineHeight(),
            minWidth: 16,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <If
            when={Boolean(props.leading)}
            else={
              <Icon
                name={(props.icon ?? "dot") as IconName}
                size={menu.itemIconSize}
                color={props.iconColor ?? palette().textMuted}
              />
            }
          >
            {props.leading}
          </If>
        </View>
      </If>
      <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{
            color: props.titleColor ?? palette().text,
            fontSize: textSize(13),
            fontWeight: props.titleWeight ?? "400",
            lineHeight: lineHeight(),
            numberOfLines: 1,
            textOverflow: props.titleOverflow ?? "ellipsis",
          }}
        >
          {props.title}
        </Text>
        <If when={props.subtitle ?? ""}>
          {sub => (
            <Text
              style={{
                color: palette().textMuted,
                fontSize: textSize(12),
                lineHeight: textLineHeight(12, 1.35),
                fontVariant: ["tabular-nums"],
                numberOfLines: props.subtitleLines ?? 1,
                textOverflow: props.subtitleOverflow ?? "ellipsis",
              }}
            >
              {sub()}
            </Text>
          )}
        </If>
      </View>
      <If when={Boolean(props.trailing)}>
        <View
          style={{
            height: lineHeight(),
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: space.sm,
          }}
        >
          {props.trailing}
        </View>
      </If>
    </View>
  );
}

// LIFO Escape stack so Escape always dismisses only the topmost open modal,
// menu, drawer, or sheet — even when a focused `<Input>`, `<Editor>`,
// `<RichEditor>`, or `<Terminal>` is beneath or inside it. Each entry owns its
// own `keymap.bind` handle so unmounting an earlier overlay while a later one
// stays open never tears down the shared Escape binding via owner cleanup.
interface EscapeEntry {
  onDismiss: () => void;
  unbind: (() => void) | null;
}
const escapeStack: EscapeEntry[] = [];

function dispatchTopEscape(): void {
  const top = escapeStack[escapeStack.length - 1];
  if (top) top.onDismiss();
}

/**
 * Registers an Escape-key dismiss handler on the topmost overlay stack and
 * returns an unregister callback. Call inside a mounted overlay/sheet/drawer
 * and pair with `cleanup(...)`.
 */
export function registerEscapeDismiss(onDismiss: () => void): () => void {
  let unbind: (() => void) | null = null;
  try {
    // "always" + "overFocused": a focused field, editor, or terminal must not
    // trap Escape while a modal, popover, or menu is open above it.
    unbind = keymap.bind("escape", dispatchTopEscape, { when: "always", overFocused: true });
  } catch {
    unbind = null;
  }
  const entry: EscapeEntry = { onDismiss, unbind };
  escapeStack.push(entry);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const idx = escapeStack.lastIndexOf(entry);
    if (idx >= 0) escapeStack.splice(idx, 1);
    const stop = entry.unbind;
    entry.unbind = null;
    stop?.();
  };
}

export interface ModalHeaderProps {
  title: string;
  subtitle?: string;
  leading?: JSX.Element;
  right?: JSX.Element;
  onClose?: () => void;
}

export function ModalHeader(props: ModalHeaderProps) {
  const hasSubtitle = () => Boolean(props.subtitle);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: hasSubtitle() ? "flex-start" : "center",
        flexShrink: 0,
        gap: space.md,
        paddingHorizontal: compactLayout() ? space.lg : dialog.headerPaddingInline,
        paddingTop: compactLayout() ? space.lg : dialog.headerPaddingTop,
        paddingBottom: compactLayout() ? space.md : dialog.headerPaddingBottom,
      }}
    >
      <If when={Boolean(props.leading)}>
        <View style={{ flexShrink: 0, marginLeft: -space.xs, marginTop: hasSubtitle() ? -2 : 0 }}>
          {props.leading}
        </View>
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: space.hair }}>
        <Text style={textStyle("modalTitle")}>
          {props.title}
        </Text>
        <If when={props.subtitle ?? ""}>
          {subtitleText => (
            <Text style={textStyle("caption")}>
              {subtitleText()}
            </Text>
          )}
        </If>
      </View>
      <If when={Boolean(props.right)}>
        <View style={{ flexShrink: 0 }}>{props.right}</View>
      </If>
      <If when={Boolean(props.onClose)}>
        <View
          role="button"
          accessibilityLabel="modal-close"
          hitSlop={touchSlop(controlHeight.sm)}
          onPress={props.onClose}
          style={{
            width: controlHeight.sm,
            height: controlHeight.sm,
            marginTop: hasSubtitle() ? -2 : 0,
            marginRight: -space.xs,
            flexShrink: 0,
            borderRadius: radii.pill,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            userSelect: "none",
            ...pressTransition(MOTION_DURATION.fast),
          }}
          hoverStyle={{ backgroundColor: palette().buttonSecondaryHover }}
          activeStyle={tactileActiveStyle(0.95, { backgroundColor: palette().buttonSecondaryPressed })}
          focusVisibleStyle={focusRingStyle()}
        >
          <Icon name="close" size={15} color={palette().textMuted} />
        </View>
      </If>
    </View>
  );
}

export interface ModalBodyProps {
  children?: JSX.Element;
  style?: StyleProp<ViewStyle>;
  hasHeader?: boolean;
  /** Whether the modal body itself scrolls (default true). Set false for self-scrolling viewports (DiffView, WebView, split panes). */
  scrollable?: boolean;
}

export function ModalBody(props: ModalBodyProps) {
  const paddingStyle = (): ViewStyle => ({
    paddingHorizontal: compactLayout() ? space.lg : dialog.contentPadding,
    paddingTop: props.hasHeader ? 0 : compactLayout() ? space.lg : dialog.contentPadding,
    paddingBottom: compactLayout() ? space.lg : dialog.contentPadding,
    gap: space.lg,
  });
  return (
    <If
      when={props.scrollable !== false}
      else={
        <View
          style={[
            {
              flexShrink: 1,
              minHeight: 0,
              ...paddingStyle(),
            },
            props.style,
          ]}
        >
          {props.children}
        </View>
      }
    >
      <Scroll
        smoothWheel
        scrollbar={{
          mode: "always",
          minThumbLength: 40,
          vertical: {
            accessibilityLabel: tr("common.verticalScrollbar"),
            style: { position: "absolute", top: 0, bottom: 0, right: 0, width: 12, paddingHorizontal: 3, paddingVertical: 4 },
            thumbStyle: { borderRadius: radii.pill, backgroundColor: palette().scrollbarThumbHover },
          },
        }}
        style={[{ flexShrink: 1, minHeight: 0 }, props.style]}
        contentStyle={paddingStyle()}
      >
        {props.children}
      </Scroll>
    </If>
  );
}

export interface ModalFooterProps {
  children?: JSX.Element;
  onHeightChange?: (height: number) => void;
}

export function ModalFooter(props: ModalFooterProps) {
  return (
    <View
      onLayout={event => props.onHeightChange?.(event.bounds.size.height)}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "flex-end",
        gap: space.sm,
        paddingHorizontal: compactLayout() ? space.lg : dialog.footerPaddingInline,
        paddingTop: space.md,
        paddingBottom: compactLayout() ? space.md + safeArea().bottom : dialog.footerPaddingBottom,
        borderTopWidth: 1,
        borderColor: palette().borderSubtle,
        backgroundColor: palette().surfaceElevated,
      }}
    >
      {props.children}
    </View>
  );
}

export interface ModalDialogProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  leading?: JSX.Element;
  headerActions?: JSX.Element;
  hideCloseButton?: boolean;
  size?: ModalSize;
  /** Keep the card at this height, capped by the viewport, while its body scrolls. */
  height?: number;
  /** Whether the modal body itself scrolls (default true). Set false when children own scrolling (DiffView, WebView, inner Scroll). */
  scrollable?: boolean;
  footer?: JSX.Element;
  closeOnBackdropPress?: boolean;
  closeOnEscape?: boolean;
  /**
   * Keep the dialog on a click beside it even before anything is typed: a flow
   * that is waiting on something outside the app (a code in the mail, a browser
   * sign-in) would otherwise be lost to a stray click.
   */
  keepOpenOnBackdrop?: boolean;
  /** The dialog's primary action: Return in a single-line field without its own submit runs it. */
  onSubmit?: () => void;
  /**
   * What is typed here survives closing (kept in a store and shown again on the
   * next opening), so Escape closes at once even after an edit.
   */
  keepsInputOnClose?: boolean;
  accessibilityLabel?: string;
  onClose: () => void;
  children?: JSX.Element;
}

function ModalCard(props: ModalDialogProps & {
  onEscapeKey: () => void;
  escapeArmed: () => boolean;
  onFooterHeight: (height: number) => void;
  onSheetHeight: (height: number) => void;
  sheet: ReturnType<typeof createSheetMotion>;
}) {
  // Centered modal on desktop; full-travel 1:1 draggable bottom sheet on phone (<720).
  effect(() => {
    if (!props.open || props.closeOnEscape === false) return;
    return registerEscapeDismiss(() => props.onEscapeKey());
  });
  return (
    <View
      role="dialog"
      accessibilityLabel={props.accessibilityLabel ?? props.title ?? "Dialog"}
      accessibilityElementsHidden={!props.open}
      onLayout={event => {
        if (event.bounds.size.height > 0) props.onSheetHeight(event.bounds.size.height);
      }}
      style={{
        width: "100%",
        maxWidth: compactLayout() ? "100%" : dialog.width[props.size ?? "md"],
        height: props.height,
        maxHeight: compactLayout() ? "90%" : "100%",
        flexShrink: 1,
        borderTopLeftRadius: dialog.surfaceRadius,
        borderTopRightRadius: dialog.surfaceRadius,
        borderBottomLeftRadius: compactLayout() ? 0 : dialog.surfaceRadius,
        borderBottomRightRadius: compactLayout() ? 0 : dialog.surfaceRadius,
        borderCurve: "continuous",
        borderWidth: 1,
        borderBottomWidth: compactLayout() ? 0 : 1,
        borderColor: palette().borderSubtle,
        backgroundColor: palette().surfaceElevated,
        boxShadow: palette().shadowOverlay,
        overflow: "hidden",
        flexDirection: "column",
        paddingBottom: compactLayout() && !props.footer ? safeArea().bottom : 0,
        transformOrigin: compactLayout() ? "bottom center" : "center",
        opacity: props.sheet.surfaceOpacity(),
        transform: props.sheet.surfaceTransform(),
        pointerEvents: props.open ? "auto" : "none",
      }}
    >
      <View {...(compactLayout() ? props.sheet.panHandlers : undefined)} style={{ flexShrink: 0 }}>
        <If when={compactLayout()}>
          <View
            accessibilityLabel="sheet-drag-handle"
            style={{ alignItems: "center", paddingTop: space.sm, paddingBottom: space.xs, flexShrink: 0 }}
          >
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: radii.pill,
                backgroundColor: palette().borderStrong,
              }}
            />
          </View>
        </If>
        <If when={props.title ?? ""}>
          {titleText => (
            <ModalHeader
              title={titleText()}
              subtitle={props.subtitle}
              leading={props.leading}
              right={props.headerActions}
              onClose={props.hideCloseButton ? undefined : props.onClose}
            />
          )}
        </If>
      </View>
      <ModalBody
        hasHeader={Boolean(props.title)}
        scrollable={props.scrollable}
        style={props.height === undefined ? undefined : { flexGrow: 1 }}
      >
        {props.children}
      </ModalBody>
      <If when={props.escapeArmed()}>
        <Text
          accessibilityLabel="modal-escape-again"
          style={{
            alignSelf: "center",
            paddingHorizontal: space.lg,
            paddingTop: space.sm,
            color: palette().textMuted,
            fontSize: textSize(12),
            lineHeight: textLineHeight(12, 1.4),
            textAlign: "center",
          }}
        >
          {tr("common.escapeAgainToDiscard")}
        </Text>
      </If>
      <If when={Boolean(props.footer)}>
        <ModalFooter onHeightChange={props.onFooterHeight}>{props.footer}</ModalFooter>
      </If>
    </View>
  );
}

export function ModalDialog(props: ModalDialogProps) {
  const footerHeight = signal(0);
  const sheetHeight = signal(0);
  // Once someone typed into the dialog, a click on the backdrop no longer closes it,
  // and Escape asks to be pressed a second time before it throws the input away.
  const edited = signal(false);
  /** A first Escape over typed input happened: the hint shows. */
  const escapeArmed = signal(false);
  /** The second Escape may close: set a moment after the first, so one key press heard twice never closes. */
  const escapeConfirmable = signal(false);
  let escapeArmTimer: ReturnType<typeof setTimeout> | null = null;
  let escapeReadyTimer: ReturnType<typeof setTimeout> | null = null;
  let autoFocusClaimed = false;
  const disarmEscape = () => {
    if (escapeArmTimer !== null) clearTimeout(escapeArmTimer);
    if (escapeReadyTimer !== null) clearTimeout(escapeReadyTimer);
    escapeArmTimer = null;
    escapeReadyTimer = null;
    if (escapeArmed()) escapeArmed.set(false);
    if (escapeConfirmable()) escapeConfirmable.set(false);
  };
  const armEscape = () => {
    disarmEscape();
    escapeArmed.set(true);
    escapeReadyTimer = setTimeout(() => {
      escapeReadyTimer = null;
      escapeConfirmable.set(true);
    }, ESCAPE_SAME_PRESS_MS);
    escapeArmTimer = setTimeout(() => {
      escapeArmTimer = null;
      disarmEscape();
    }, ESCAPE_CONFIRM_MS);
  };
  /** Input that closing would lose. */
  const guarded = (): boolean => edited() && !props.keepsInputOnClose;
  const escapeKey = (): void => {
    if (props.closeOnEscape === false) return;
    if (guarded() && !escapeConfirmable()) {
      if (!escapeArmed()) armEscape();
      return;
    }
    props.onClose();
  };
  /** A click beside the card: closes only a dialog with nothing typed and nothing under way. */
  const backdropPress = (): void => {
    if ((props.closeOnBackdropPress ?? true) && !edited() && !props.keepOpenOnBackdrop) props.onClose();
  };
  cleanup(disarmEscape);
  effect(() => {
    if (!props.open) {
      edited.set(false);
      autoFocusClaimed = false;
      disarmEscape();
    }
  });
  const sheet = createSheetMotion({
    open: () => props.open,
    edge: () => (compactLayout() ? "bottom" : "center"),
    extent: () => Math.max(280, sheetHeight() || Math.round(windowSize().height * 0.72)),
    canDismiss: () => (props.closeOnBackdropPress ?? true) && !edited() && !props.keepOpenOnBackdrop,
    onDismiss: () => props.onClose(),
  });
  const form: ModalFormBinding = {
    markEdited: () => {
      if (!edited()) edited.set(true);
    },
    claimAutoFocus: () => {
      // On a phone the keyboard would cover the sheet the moment it opens.
      if (autoFocusClaimed || compactLayout()) return false;
      autoFocusClaimed = true;
      return true;
    },
    submit: () => props.onSubmit?.(),
    hasSubmit: () => Boolean(props.onSubmit),
  };
  return (
    <If when={sheet.present()}>
      <Dialog
        open={sheet.present()}
        animation="fade"
        accessibilityLabel={props.accessibilityLabel ?? props.title ?? "Dialog"}
        // A transparent view handles outside presses separately from Escape, back and swipe.
        closeOnBackdropPress={false}
        // Escape, back and swipe arrive as cancel attempts and are decided here, in one
        // place: the dialog never closes itself, so `open` and what shows cannot drift.
        closeOnEscape={false}
        onOpenChange={event => {
          if (!event.open) props.onClose();
        }}
        onCancel={escapeKey}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          padding: compactLayout() ? 0 : dialog.viewportGutter,
          alignItems: compactLayout() ? "stretch" : "center",
          justifyContent: compactLayout() ? "flex-end" : "center",
          pointerEvents: props.open ? "box-none" : "none",
        }}
      >
        <View
          testID={`${props.accessibilityLabel ?? "dialog"}-backdrop`}
          focusable={false}
          onPress={props.open ? backdropPress : undefined}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            pointerEvents: props.open ? "auto" : "none",
          }}
        />
        {/* Bottom sheets reserve their measured footer so notices cannot cover actions. */}
        <ToastHost inOverlay bottomOffset={compactLayout() && props.footer
          ? Math.max(0, footerHeight() - safeArea().bottom) : 0} />
        <ModalFormContext.Provider value={form}>
          <ModalCard
            {...props}
            onEscapeKey={escapeKey}
            escapeArmed={escapeArmed}
            onFooterHeight={footerHeight.set}
            onSheetHeight={sheetHeight.set}
            sheet={sheet}
          />
        </ModalFormContext.Provider>
      </Dialog>
    </If>
  );
}

export interface DropdownMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Optional second-line muted description below `label`. */
  hint?: string;
  /** Optional hover tooltip helper (keeps the menu row single-line). */
  tooltip?: string;
  /** Compact single-line right-aligned muted hint on the same row as `label`. */
  trailingHint?: string;
  shortcut?: string;
  active?: boolean;
  /** Allow several selections without reopening the menu. */
  keepOpenOnSelect?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Renders a subtle hairline divider above this item. */
  separator?: boolean;
  /** Non-interactive section group header label (e.g. "Peer Devices", "SSH Hosts"). */
  header?: boolean;
  /** Transforms this menu row in-place into "Cancel | Confirm" instead of popping a modal. */
  confirmDelete?: boolean;
  /** Optional label for the in-place confirm button (defaults to `tr("common.confirm")`). */
  confirmLabel?: string;
  /** Optional accessibilityLabel for the in-place confirm button. */
  confirmAccessibilityLabel?: string;
  /** Optional accessibilityLabel for the in-place cancel button. */
  cancelAccessibilityLabel?: string;
  accessibilityLabel?: string;
  testID?: string;
  confirmTestID?: string;
  onSelect?: () => void;
}

export interface DropdownMenuProps {
  open: boolean;
  anchor: ViewRef | Point | Bounds | null | undefined;
  items: ReadonlyArray<DropdownMenuItem>;
  placement?: Placement;
  align?: Align;
  offset?: number;
  maxHeight?: number;
  onClose: () => void;
  onExitComplete?: () => void;
}

function MenuSurface(props: {
  items: ReadonlyArray<DropdownMenuItem>;
  placement: Placement;
  align: Align;
  maxHeight: number;
  confirmingId: string | null;
  sheet?: boolean;
  onConfirmingChange: (id: string | null) => void;
  onDismiss: () => void;
  onClose: () => void;
}) {
  const popupProgress = usePopupProgress();
  const open = usePopupOpen();
  const confirmingId = () => props.confirmingId;
  const enabledItems = () => props.items.filter(item => !item.header && !item.disabled && item.label);
  const activeId = signal<string | null>(enabledItems()[0]?.id ?? null);
  const activeDescendant = signal<ViewRef | null>(null);
  const rowRefs = new Map<string, ViewRef>();
  const rowMetrics = signal<Record<string, { wrapY: number; itemY: number; height: number }>>({});
  let menuRef: ViewRef | null = null;

  const updateRowMetric = (id: string, patch: Partial<{ wrapY: number; itemY: number; height: number }>) => {
    rowMetrics.update(current => {
      const prev = current[id] ?? { wrapY: 0, itemY: 0, height: 0 };
      const next = { ...prev, ...patch };
      if (prev.wrapY === next.wrapY && prev.itemY === next.itemY && prev.height === next.height) return current;
      return { ...current, [id]: next };
    });
  };
  const activeItem = () => {
    const id = activeId();
    if (!id || confirmingId() !== null) return null;
    return props.items.find(item => item.id === id && !item.header && !item.disabled) ?? null;
  };
  const activeHighlightRect = computed<{ y: number; height: number } | null>(() => {
    const item = activeItem();
    if (!item) return null;
    const metric = rowMetrics()[item.id];
    if (!metric || metric.height <= 0) return null;
    return { y: metric.wrapY + metric.itemY, height: metric.height };
  });

  const highlight = (id: string | null, reveal = false) => {
    const node = id === null ? null : rowRefs.get(id) ?? null;
    activeId.set(id);
    activeDescendant.set(node);
    if (reveal) node?.reveal({ vertical: "nearest", animated: false });
  };
  effect(() => {
    const items = enabledItems();
    untracked(() => {
      if (!items.some(item => item.id === activeId())) highlight(items[0]?.id ?? null);
    });
  });

  effect(() => {
    if (!open()) return;
    untracked(() => highlight(enabledItems()[0]?.id ?? null));
    return registerEscapeDismiss(props.onDismiss);
  });

  const activate = (item: DropdownMenuItem) => {
    if (!open() || item.disabled) return;
    highlight(item.id);
    if (item.confirmDelete) {
      props.onConfirmingChange(item.id);
      return;
    }
    if (!item.keepOpenOnSelect) props.onClose();
    item.onSelect?.();
  };

  const move = (step: 1 | -1) => {
    const items = enabledItems();
    if (!items.length) return;
    const current = items.findIndex(item => item.id === activeId());
    const index = current < 0 && step < 0 ? 0 : current;
    highlight(items[(index + step + items.length) % items.length].id, true);
  };
  const pick = () => {
    const item = enabledItems().find(item => item.id === activeId());
    if (item) activate(item);
  };
  effect(() => {
    if (!open() || confirmingId() !== null) return;
    menuRef?.focus();
    const unbindArrows = keymap.bind({
      up: () => move(-1),
      down: () => move(1),
    }, { when: "notEditing", forFocus: true, overFocused: true, repeat: true });
    const unbindActions = keymap.bind({
      home: () => highlight(enabledItems()[0]?.id ?? null, true),
      end: () => highlight(enabledItems().at(-1)?.id ?? null, true),
      enter: pick,
      space: pick,
    }, { when: "notEditing", forFocus: true, overFocused: true });
    return () => {
      unbindArrows();
      unbindActions();
    };
  });
  const typeahead = ({ key, modifiers, defaultPrevented }: KeyEvent) => {
    if (!open() || confirmingId() !== null || defaultPrevented || key.length !== 1 || !key.trim()
      || modifiers.alt || modifiers.control || modifiers.platform) return;
    const items = enabledItems();
    const after = items.findIndex(item => item.id === activeId()) + 1;
    const query = key.toLowerCase();
    const next = [...items.slice(after), ...items.slice(0, after)]
      .find(item => item.label.trimStart().toLowerCase().startsWith(query));
    if (next) highlight(next.id, true);
  };

  return (
    <View
      role="menu"
      ref={node => { menuRef = node; node?.focus(); }}
      focusable={true}
      accessibilityActiveDescendant={activeDescendant()}
      onKeyDown={typeahead}
      style={[
        props.sheet
          ? {
              width: "100%",
              maxHeight: props.maxHeight,
              paddingHorizontal: space.md,
              paddingBottom: space.sm,
            }
          : {
              ...menuSurfaceStyle(),
              ...popoverWidth(),
              maxHeight: props.maxHeight,
              padding: menu.padding,
              transformOrigin: popoverOrigin(props.placement, props.align),
              transform: popupMenuTransform(popupProgress, props.placement),
            },
      ]}
    >
      <Scroll
        smoothWheel
        style={{
          flexShrink: 1,
          minHeight: 0,
          maxHeight: Math.max(96, props.maxHeight - menu.padding * 2),
        }}
        scrollbar={true}
      >
        <View style={{ position: "relative", gap: menu.rowGap }}>
          <SlidingRowHighlight
            activeRect={activeHighlightRect}
            backgroundColor={() => (activeItem()?.danger ? palette().dangerSoft : listRowHoverBg())}
            radius={menu.itemRadius}
          />
          <Each of={props.items} key={item => item.id}>
            {(item, index) => {
              const rowOpacity = createMenuItemStaggerOpacity(index, open);
              return (
              <View
                onLayout={event => updateRowMetric(item().id, { wrapY: event.bounds.origin.y })}
                style={{ gap: menu.rowGap, opacity: rowOpacity() }}
              >
                <If when={Boolean(item().separator)}>
                  <View
                    style={{
                      height: 1,
                      marginVertical: menu.sectionGap / 2,
                      marginHorizontal: menu.itemPadding,
                      backgroundColor: palette().borderSubtle,
                    }}
                  />
                </If>
                <If when={Boolean(item().header) && Boolean(item().label)}>
                  <View
                    style={{
                      minHeight: menu.headingHeight,
                      justifyContent: "center",
                      paddingHorizontal: menu.headingPadding,
                      pointerEvents: "none",
                    }}
                  >
                    <Text
                      style={{
                        color: palette().textMuted,
                        fontSize: textSize(12),
                        fontWeight: "500",
                        lineHeight: textLineHeight(12, 1.3),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item().label}
                    </Text>
                  </View>
                </If>
                <If when={!item().header && Boolean(item().label)}>
                  <If
                    when={Boolean(item().confirmDelete && confirmingId() === item().id)}
                    else={
                      <View
                        ref={node => {
                          const id = item().id;
                          if (node) rowRefs.set(id, node);
                          else rowRefs.delete(id);
                          if (id === activeId()) activeDescendant.set(node);
                        }}
                        onLayout={event =>
                          updateRowMetric(item().id, {
                            itemY: event.bounds.origin.y,
                            height: event.bounds.size.height,
                          })}
                        role="menuitem"
                        testID={item().testID}
                        focusable={false}
                        disabled={item().disabled}
                        tooltip={item().tooltip && !compactLayout() ? <TooltipBubble text={item().tooltip!} /> : undefined}
                        accessibilityLabel={item().accessibilityLabel ?? item().label}
                        accessibilityHint={item().tooltip}
                        accessibilityState={{
                          disabled: Boolean(item().disabled),
                          selected: Boolean(item().active),
                        }}
                        onMouseEnter={() => { if (!item().disabled && confirmingId() === null) highlight(item().id); }}
                        onPress={() => activate(item())}
                        style={{
                          minHeight: compactLayout() ? layout.touchTarget : menu.itemHeight,
                          flexDirection: "row",
                          alignItems: "center",
                          paddingHorizontal: menu.itemPadding,
                          paddingVertical: space.xs,
                          borderRadius: menu.itemRadius,
                          borderCurve: "continuous",
                          backgroundColor:
                            confirmingId() === null &&
                            activeId() === item().id &&
                            !item().disabled &&
                            !activeHighlightRect()
                              ? (item().danger ? palette().dangerSoft : listRowHoverBg())
                              : "transparent",
                          cursor: item().disabled ? "not-allowed" : "pointer",
                          userSelect: "none",
                          ...pressTransition(MOTION_DURATION.fast),
                        }}
                        activeStyle={tactileActiveStyle(0.985, {
                          backgroundColor: item().danger
                            ? palette().dangerHoverBg
                            : palette().buttonSecondaryHover,
                        })}
                        focusVisibleStyle={{ ...focusRingStyle(), outlineOffset: -1 }}
                        disabledStyle={{ opacity: 0.45 }}
                      >
                        <ListRowContent
                          icon={item().icon}
                          iconColor={item().danger ? palette().danger : palette().textSecondary}
                          title={item().label}
                          titleColor={item().danger ? palette().danger : palette().text}
                          titleWeight={item().active ? "500" : "400"}
                          subtitle={item().hint}
                          subtitleLines={2}
                          trailing={
                            item().trailingHint || item().shortcut || item().active ? (
                              <>
                                <If when={item().trailingHint ?? ""}>
                                  {trailingText => (
                                    <Text
                                      style={{
                                        maxWidth: 120,
                                        color: palette().textMuted,
                                        fontSize: textSize(12),
                                        lineHeight: textLineHeight(12, 1.3),
                                        numberOfLines: 1,
                                        textOverflow: "ellipsis",
                                      }}
                                    >
                                      {trailingText()}
                                    </Text>
                                  )}
                                </If>
                                <If when={item().shortcut ?? ""}>
                                  {shortcutText => (
                                    <Text
                                      style={{
                                        color: palette().textMuted,
                                        fontSize: textSize(12),
                                        fontVariant: ["tabular-nums"],
                                        lineHeight: textLineHeight(12, 1.3),
                                      }}
                                    >
                                      {shortcutText()}
                                    </Text>
                                  )}
                                </If>
                                <If when={Boolean(item().active)}>
                                  <Icon name="check" size={13} color={palette().accent} />
                                </If>
                              </>
                            ) : undefined
                          }
                        />
                      </View>
                    }
                  >
                    <View
                      accessibilityLabel={`${item().id}-inline-confirm`}
                      style={{
                        minHeight: compactLayout() ? layout.touchTarget : menu.itemHeight,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: space.xs,
                        paddingHorizontal: space.xs,
                        paddingVertical: 3,
                        borderRadius: menu.itemRadius,
                        borderCurve: "continuous",
                        backgroundColor: palette().dangerSoft,
                      }}
                    >
                      <View
                        ref={node => node?.focus()}
                        role="button"
                        accessibilityLabel={item().cancelAccessibilityLabel ?? `${item().id}-cancel`}
                        onPress={() => props.onConfirmingChange(null)}
                        style={{
                          flexGrow: 1,
                          flexShrink: 1,
                          minWidth: 0,
                          minHeight: compactLayout() ? 32 : 24,
                          paddingHorizontal: space.sm,
                          borderRadius: radii.xs,
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          userSelect: "none",
                          ...pressTransition(MOTION_DURATION.fast),
                        }}
                        hoverStyle={{ backgroundColor: palette().panelHover }}
                        activeStyle={tactileActiveStyle(0.96)}
                        focusVisibleStyle={{ ...focusRingStyle(), outlineOffset: -1 }}
                      >
                        <Text
                          style={{
                            color: palette().text,
                            fontSize: textSize(12),
                            lineHeight: textLineHeight(12, 1.25),
                            fontWeight: "500",
                          }}
                        >
                          {tr("common.cancel")}
                        </Text>
                      </View>
                      <View style={{ width: 1, height: 14, backgroundColor: palette().borderSubtle }} />
                      <View
                        role="button"
                        testID={item().confirmTestID}
                        accessibilityLabel={item().confirmAccessibilityLabel ?? `${item().id}-confirm`}
                        onPress={() => {
                          props.onClose();
                          item().onSelect?.();
                        }}
                        style={{
                          flexGrow: 1,
                          flexShrink: 1,
                          minWidth: 0,
                          minHeight: compactLayout() ? 32 : 24,
                          paddingHorizontal: space.sm,
                          borderRadius: radii.xs,
                          borderWidth: 1,
                          borderColor: palette().dangerBorder,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: palette().dangerHoverBg,
                          cursor: "pointer",
                          userSelect: "none",
                          ...pressTransition(MOTION_DURATION.fast),
                        }}
                        hoverStyle={{ borderColor: palette().danger }}
                        activeStyle={tactileActiveStyle(0.96)}
                        focusVisibleStyle={{ ...focusRingStyle(), outlineOffset: -1 }}
                      >
                        <Text
                          style={{
                            color: palette().danger,
                            fontSize: textSize(12),
                            lineHeight: textLineHeight(12, 1.25),
                            fontWeight: "600",
                          }}
                        >
                          {item().confirmLabel ?? tr("common.confirm")}
                        </Text>
                      </View>
                    </View>
                  </If>
                </If>
              </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

export function DropdownMenu(props: DropdownMenuProps) {
  const nativePresented = signal(false);
  const useNativeActionSheet = () =>
    nativeIOSPhone() &&
    props.items.length > 0 &&
    !props.items.some(item => item.header || item.confirmDelete || item.keepOpenOnSelect || item.trailingHint || item.hint);
  const effectivePlacement = signal<Placement | null>(null);
  const availableHeight = signal<number | null>(null);
  const confirmingId = signal<string | null>(null);
  let lastInlineDismiss = -Infinity;
  const resetMenu = () => {
    effectivePlacement.set(null);
    availableHeight.set(null);
    confirmingId.set(null);
    lastInlineDismiss = -Infinity;
  };
  effect(() => { if (props.open) resetMenu(); });
  effect(() => {
    if (!useNativeActionSheet() || !props.open || nativePresented()) return;
    nativePresented.set(true);
    void openMobileActionSheet(undefined, props.items).finally(() => {
      props.onClose();
      props.onExitComplete?.();
      nativePresented.set(false);
    });
  });
  const closeMenu = (restoreFocus: boolean) => {
    const anchor = props.anchor;
    props.onClose();
    if (restoreFocus && anchor && "focus" in anchor) anchor.focus();
  };
  const dismiss = () => {
    // A single Escape can reach both the keymap and the platform overlay.
    const now = Date.now();
    if (confirmingId() !== null) {
      lastInlineDismiss = now;
      confirmingId.set(null);
    } else if (now - lastInlineDismiss > ESCAPE_SAME_PRESS_MS) {
      closeMenu(true);
    }
  };

  const resolvedPlacement = (): Placement =>
    effectivePlacement() ?? props.placement ?? "bottom";

  const resolvedMaxHeight = (): number => {
    const requested = props.maxHeight ?? menu.maxHeight;
    const avail = availableHeight();
    if (avail && avail > 0) return Math.max(120, Math.min(requested, Math.floor(avail - 4)));
    return requested;
  };

  return (
    <If
      when={compactLayout()}
      else={
        <PopupPresence
          when={props.open ? props.items : null}
          enterDuration={() => motionDuration(MOTION_DURATION.menuInMobile, { desktopMs: MOTION_DURATION.menuIn })}
          exitDuration={MOTION_DURATION.menuOut}
          easing={MOTION_EASE_DRAWER_BEZIER}
          onExitComplete={props.onExitComplete}
        >
          {items => <PopupOverlay
            opaqueSurface
            anchor={props.anchor ?? null}
            placement={props.placement ?? "bottom"}
            align={props.align ?? "start"}
            offset={props.offset ?? 6}
            margin={8}
            onPosition={pos => {
              effectivePlacement.set(pos.placement);
              availableHeight.set(pos.available.height);
            }}
            onPressOutside={() => closeMenu(false)}
            onCancel={dismiss}
          >
            <MenuSurface
              items={items()}
              placement={resolvedPlacement()}
              align={props.align ?? "start"}
              maxHeight={resolvedMaxHeight()}
              confirmingId={confirmingId()}
              onConfirmingChange={id => confirmingId.set(id)}
              onDismiss={dismiss}
              onClose={() => closeMenu(true)}
            />
          </PopupOverlay>}
        </PopupPresence>
      }
    >
      <MobileSheet
        open={props.open && !useNativeActionSheet()}
        onClose={dismiss}
        accessibilityLabel="mobile-action-sheet"
        detents={["medium", "large"]}
        maxHeightRatio={0.75}
      >
        <MenuSurface
          sheet
          items={props.items}
          placement="top"
          align="start"
          maxHeight={Math.max(280, Math.round(windowSize().height * 0.62))}
          confirmingId={confirmingId()}
          onConfirmingChange={id => confirmingId.set(id)}
          onDismiss={dismiss}
          onClose={() => closeMenu(true)}
        />
      </MobileSheet>
    </If>
  );
}

export interface ContextMenuOverlayProps {
  open: boolean;
  position: Point | null;
  items: ReadonlyArray<DropdownMenuItem>;
  onClose: () => void;
}

export function ContextMenuOverlay(props: ContextMenuOverlayProps) {
  return <DropdownMenu open={props.open && props.position !== null} anchor={props.position} items={props.items}
    maxHeight={400} offset={2} onClose={props.onClose} />;
}

export interface SelectDropdownOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  icon?: IconName;
  disabled?: boolean;
  /** Draws a hairline above this option, e.g. to set an action ("New…") apart from values. */
  separator?: boolean;
  accessibilityLabel?: string;
}

export type SelectDropdownVariant = "default" | "ghost";
export type SelectDropdownSize = "sm" | "md" | "lg";

export interface SelectDropdownProps<T extends string = string> {
  options: ReadonlyArray<SelectDropdownOption<T>>;
  value: T | null | undefined;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyLabel?: string;
  variant?: SelectDropdownVariant;
  size?: SelectDropdownSize;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityDescription?: string;
  testID?: string;
  minWidth?: number;
  maxWidth?: number;
  /** Stretch trigger horizontally to fill its parent container (e.g. a `ConfigRow` rail). */
  fullWidth?: boolean;
  placement?: Placement;
  align?: Align;
  style?: StyleProp<ViewStyle>;
  onChange: (value: T) => void;
}

function SelectPopoverSurface<T extends string>(props: {
  options: ReadonlyArray<SelectDropdownOption<T>>;
  value: T | null | undefined;
  placement: Placement;
  align: Align;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyLabel?: string;
  maxHeight: number;
  sheet?: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  onSelect: (value: T) => void;
  onClose: () => void;
  listRef: (node: ViewRef | null) => void;
  onActiveOption: (node: ViewRef | null) => void;
}) {
  const popupProgress = usePopupProgress();
  const open = usePopupOpen();
  let searchInput: InputRef | undefined;
  const queryFocused = signal(false);
  const composing = signal(false);
  effect(() => open() ? registerEscapeDismiss(props.onClose) : undefined);

  const enabledOptions = () => props.options.filter(option => !option.disabled);
  const startValue = (options: readonly SelectDropdownOption<T>[]) =>
    options.find(option => option.value === props.value)?.value ?? options[0]?.value ?? null;
  const highlighted = signal<T | null>(startValue(enabledOptions()));
  const activeOption = signal<ViewRef | null>(null);
  const rowRefs = new Map<string, ViewRef>();
  const rowMetrics = signal<Record<string, { wrapY: number; itemY: number; height: number }>>({});
  const updateRowMetric = (value: string, patch: Partial<{ wrapY: number; itemY: number; height: number }>) => {
    rowMetrics.update(current => {
      const prev = current[value] ?? { wrapY: 0, itemY: 0, height: 0 };
      const next = { ...prev, ...patch };
      if (prev.wrapY === next.wrapY && prev.itemY === next.itemY && prev.height === next.height) return current;
      return { ...current, [value]: next };
    });
  };
  const activeHighlightRect = computed<{ y: number; height: number } | null>(() => {
    const val = highlighted();
    if (!val) return null;
    const option = props.options.find(item => item.value === val && !item.disabled);
    if (!option) return null;
    const metric = rowMetrics()[val];
    if (!metric || metric.height <= 0) return null;
    return { y: metric.wrapY + metric.itemY, height: metric.height };
  });
  const highlight = (value: T | null, reveal = false) => {
    highlighted.set(value);
    const node = value === null ? null : rowRefs.get(value) ?? null;
    activeOption.set(node);
    props.onActiveOption(node);
    if (reveal) node?.reveal({ vertical: "nearest", animated: false });
  };
  let lastQuery = props.query;
  effect(() => {
    const query = props.query;
    const options = enabledOptions();
    untracked(() => {
      // A new filter starts at its first match; the list it opened with keeps the current value.
      if (query !== lastQuery) {
        lastQuery = query;
        highlight(options[0]?.value ?? null);
      } else if (!options.some(option => option.value === highlighted())) {
        highlight(startValue(options));
      }
    });
  });

  const moveHighlight = (step: 1 | -1) => {
    const options = enabledOptions();
    if (!options.length) return;
    const current = options.findIndex(option => option.value === highlighted());
    const from = current < 0 && step < 0 ? 0 : current;
    const next = options[(from + step + options.length) % options.length];
    highlight(next.value, true);
  };
  const pickHighlighted = () => {
    const options = enabledOptions();
    const option = options.find(candidate => candidate.value === highlighted()) ?? options[0];
    if (option) props.onSelect(option.value);
  };
  effect(() => {
    if (!open()) return;
    untracked(() => highlight(startValue(enabledOptions())));
    searchInput?.focus();
  });
  const arrows = { down: () => moveHighlight(1), up: () => moveHighlight(-1) };
  bindPickerNavigation(queryFocused, composing, () => open() && enabledOptions().length > 0, arrows);
  effect(() => {
    if (!open()) return;
    if (props.searchable) {
      if (!queryFocused() || composing()) return;
      // Re-anchor tab navigation before the portalled input is removed.
      return keymap.bind({ tab: props.onClose, "shift+tab": props.onClose },
        { when: "always", overFocused: true, passThrough: true });
    }
    cleanup(keymap.bind(arrows, { when: "notEditing", repeat: true, forFocus: true }));
    return keymap.bind({
      home: () => highlight(enabledOptions()[0]?.value ?? null, true),
      end: () => highlight(enabledOptions().at(-1)?.value ?? null, true),
      enter: pickHighlighted,
      space: pickHighlighted,
    }, { when: "notEditing", forFocus: true });
  });

  const listMaxHeight = () =>
    Math.max(96, props.maxHeight - (props.searchable ? 56 : 12));

  return (
    <View
      style={[
        props.sheet
          ? {
              width: "100%",
              maxHeight: props.maxHeight,
              paddingHorizontal: space.md,
              paddingBottom: space.sm,
              gap: space.sm,
            }
          : {
              ...menuSurfaceStyle(),
              ...popoverWidth(),
              maxHeight: props.maxHeight,
              padding: menu.padding,
              transformOrigin: popoverOrigin(props.placement, props.align),
              transform: popupMenuTransform(popupProgress, props.placement),
              gap: 6,
            },
      ]}
    >
      <If when={Boolean(props.searchable)}>
        <View
          style={{
            boxSizing: "border-box",
            height: compactLayout() ? 36 : controlHeight.sm,
            minHeight: compactLayout() ? 36 : controlHeight.sm,
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: space.chip,
            paddingHorizontal: space.sm,
            paddingVertical: 0,
            borderRadius: select.radius,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: palette().inputBg,
            ...paintTransition(MOTION_DURATION.fast),
          }}
          focusWithinStyle={{
            borderColor: palette().fieldFocusBorder,
            boxShadow: `0 0 0 2px ${palette().accentSoft}`,
          }}
        >
          <Icon name="search" size={13} color={palette().textElevatedMuted} />
          <Input
            ref={node => { searchInput = node; node?.focus(); }}
            value={props.query}
            placeholder={props.searchPlaceholder ?? `${tr("common.filter")}…`}
            accessibilityLabel={props.searchPlaceholder ?? tr("common.filter")}
            accessibilityActiveDescendant={activeOption()}
            style={{
              flex: 1,
              minWidth: 0,
              height: "100%",
              minHeight: compactLayout() ? 34 : controlHeight.sm - 2,
              color: palette().text,
              placeholderColor: palette().textElevatedMuted,
              caretColor: palette().accent,
              fontFamily: inputFontSans(),
              fontSize: compactLayout() ? Math.max(16, textSize(14)) : textSize(12),
            }}
            onChange={e => props.onQueryChange(e.value)}
            onFocus={() => queryFocused.set(true)}
            onBlur={() => { queryFocused.set(false); composing.set(false); }}
            onCompositionChange={event => composing.set(event.composing)}
            onSubmit={() => { if (!composing()) pickHighlighted(); }}
            onKeyPress={e => {
              if (e.key === "Escape") props.onClose();
            }}
          />
        </View>
      </If>
      <Scroll
        ref={props.listRef}
        role="listbox"
        smoothWheel
        style={{ flexShrink: 1, minHeight: 0, maxHeight: listMaxHeight() }}
        scrollbar={true}
      >
        <View style={{ position: "relative", gap: menu.rowGap }}>
          <SlidingRowHighlight
            activeRect={activeHighlightRect}
            backgroundColor={listRowHoverBg}
            radius={menu.itemRadius}
          />
          <Each of={props.options} key={opt => opt.value}>
            {(opt, index) => {
              const rowOpacity = createMenuItemStaggerOpacity(
                index,
                open,
                () => props.query.trim().length > 0,
              );
              return (
              <View
                onLayout={event => updateRowMetric(opt().value, { wrapY: event.bounds.origin.y })}
                style={{ gap: menu.rowGap, opacity: rowOpacity() }}
              >
                <If when={Boolean(opt().separator)}>
                  <View
                    style={{
                      height: 1,
                      marginVertical: space.xs,
                      marginHorizontal: space.chip,
                      backgroundColor: palette().borderSubtle,
                    }}
                  />
                </If>
                <View
                  ref={el => {
                    if (el) rowRefs.set(opt().value, el);
                    else rowRefs.delete(opt().value);
                    if (opt().value === highlighted()) {
                      activeOption.set(el);
                      props.onActiveOption(el);
                    }
                  }}
                  onLayout={event =>
                    updateRowMetric(opt().value, {
                      itemY: event.bounds.origin.y,
                      height: event.bounds.size.height,
                    })}
                  onMouseEnter={() => {
                    if (!opt().disabled) highlight(opt().value);
                  }}
                  role="option"
                  focusable={false}
                  disabled={opt().disabled}
                  accessibilityLabel={opt().accessibilityLabel ?? opt().label}
                  accessibilityState={{
                    selected: opt().value === props.value,
                    disabled: Boolean(opt().disabled),
                  }}
                  onPress={() => {
                    if (opt().disabled) return;
                    props.onSelect(opt().value);
                  }}
                  style={{
                    minHeight: compactLayout() ? layout.touchTarget : menu.itemHeight,
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: menu.itemPadding,
                    paddingVertical: space.xs,
                    borderRadius: menu.itemRadius,
                    borderCurve: "continuous",
                    backgroundColor:
                      highlighted() === opt().value && !activeHighlightRect()
                        ? listRowHoverBg()
                        : "transparent",
                    cursor: opt().disabled ? "not-allowed" : "pointer",
                    userSelect: "none",
                    ...pressTransition(MOTION_DURATION.fast),
                  }}
                  activeStyle={tactileActiveStyle(0.985, {
                    backgroundColor: palette().buttonSecondaryHover,
                  })}
                  focusVisibleStyle={{ ...focusRingStyle(), outlineOffset: -1 }}
                  disabledStyle={{ opacity: 0.45 }}
                >
                  <ListRowContent
                    icon={opt().icon}
                    iconColor={palette().textSecondary}
                    title={opt().label}
                    titleWeight={opt().value === props.value ? "500" : "400"}
                    subtitle={opt().description}
                    trailing={
                      opt().value === props.value ? (
                        <Icon name="check" size={13} color={palette().accent} />
                      ) : undefined
                    }
                  />
                </View>
              </View>
              );
            }}
          </Each>
          <If when={props.options.length === 0}>
            <View style={{ alignItems: "center", paddingHorizontal: space.md, paddingVertical: space.lg }}>
              <Text
                style={{
                  color: palette().textElevatedMuted,
                  fontSize: textSize(12),
                  lineHeight: textLineHeight(12, 1.4),
                  textAlign: "center",
                }}
              >
                {props.emptyLabel ?? tr("common.noMatchingOptions")}
              </Text>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}

export function SelectDropdown<T extends string = string>(props: SelectDropdownProps<T>) {
  const open = signal(false);
  const query = signal("");
  const anchorRef = signal<ViewRef | null>(null);
  const listRef = signal<ViewRef | null>(null);
  const activeOption = signal<ViewRef | null>(null);
  const effectivePlacement = signal<Placement | null>(null);
  const availableHeight = signal<number | null>(null);
  const ghost = () => props.variant === "ghost";
  const colors = designControlColors;
  const placeholderColor = () => colors()?.fieldPlaceholder ?? palette().textElevatedMuted;
  const selectedOption = () => props.options.find(opt => opt.value === props.value);

  const selectedLabel = () => selectedOption()?.label ?? props.placeholder ?? tr("common.selectEllipsis");

  const visibleOptions = () => {
    const needle = query().trim().toLowerCase();
    if (!needle) return props.options;
    return props.options.filter(
      opt =>
        opt.label.toLowerCase().includes(needle) ||
        (opt.description ?? "").toLowerCase().includes(needle),
    );
  };

  const openMenu = () => {
    query.set("");
    effectivePlacement.set(null);
    availableHeight.set(null);
    open.set(true);
  };
  const closeMenu = (restoreFocus: boolean) => {
    if (!open()) return;
    open.set(false);
    if (restoreFocus) anchorRef()?.focus();
  };

  effect(() => {
    if (props.disabled) untracked(() => closeMenu(false));
  });

  const onTriggerKey = ({ key, modifiers, defaultPrevented }: KeyEvent) => {
    if (props.disabled || open() || modifiers.alt || modifiers.control || modifiers.platform) return;
    if (key === "ArrowDown" || key === "ArrowUp") {
      openMenu();
      return;
    }
    const edge = key === "Home" || key === "End";
    const printable = !defaultPrevented && key.length === 1 && key.trim();
    if (!edge && !printable) return;
    const options = props.options.filter(option => !option.disabled);
    let match: SelectDropdownOption<T> | undefined;
    if (edge) {
      match = key === "Home" ? options[0] : options.at(-1);
    } else {
      const next = options.findIndex(option => option.value === props.value) + 1;
      const prefix = key.toLowerCase();
      match = [...options.slice(next), ...options.slice(0, next)]
        .find(option => option.label.trimStart().toLowerCase().startsWith(prefix));
    }
    if (match && match.value !== props.value) props.onChange(match.value);
  };

  const resolvedMinWidth = (): number | undefined => {
    if (props.minWidth !== undefined) return props.minWidth;
    if ((props.variant ?? "default") === "ghost") return 0;
    if (props.maxWidth !== undefined) return Math.min(160, props.maxWidth);
    return 160;
  };

  const resolvedMaxHeight = (): number => {
    const avail = availableHeight();
    if (avail && avail > 0) return Math.max(120, Math.min(340, Math.floor(avail - 4)));
    return 340;
  };

  return (
    <View
      onFocusOut={() => { if (!props.searchable) closeMenu(false); }}
      style={[
        {
          flex: props.fullWidth ? 1 : undefined,
          width: props.fullWidth ? "100%" : undefined,
          minWidth: props.fullWidth ? 0 : resolvedMinWidth(),
          maxWidth: props.maxWidth ?? "100%",
          flexShrink: 1,
        },
        props.style,
      ]}
    >
      <View
        ref={el => anchorRef.set(el)}
        role="combobox"
        testID={props.testID}
        disabled={props.disabled}
        focusable={!props.disabled}
        captureKeys={props.disabled || open() ? "none" : ["up", "down", "home", "end"]}
        onKeyDown={onTriggerKey}
        hitSlop={touchSlop(controlHeight[props.size ?? "md"])}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityDescription={props.accessibilityDescription}
        accessibilityControls={open() ? listRef() : null}
        accessibilityActiveDescendant={open() && !props.searchable ? activeOption() : null}
        accessibilityState={{
          expanded: open(),
          disabled: Boolean(props.disabled),
        }}
        onPress={() => {
          if (props.disabled) return;
          if (open()) closeMenu(true);
          else {
            if (!props.searchable) anchorRef()?.focus();
            openMenu();
          }
        }}
        style={{
          boxSizing: "border-box",
          height: controlHeight[props.size ?? "md"],
          minWidth: 0,
          maxWidth: "100%",
          paddingHorizontal: ghost() ? space.sm : select.padding,
          paddingVertical: 0,
          borderRadius: select.radius,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: ghost() ? open() ? palette().border : "transparent"
            : open() ? colors()?.fieldBorderHover ?? palette().borderFocus
            : colors()?.fieldBorder ?? (isLightAppearance() ? palette().border : "transparent"),
          backgroundColor: ghost() ? open() ? palette().surfaceSubtle : "transparent"
            : colors() ? palette().inputBg : isLightAppearance() ? palette().canvasSubtle : palette().surfaceSubtle,
          boxShadow: !ghost() && !colors() && open() ? `0 0 0 2px ${palette().accentSoft}` : undefined,
          flexDirection: "row",
          alignItems: "center",
          gap: ghost() ? space.xs : select.gap,
          cursor: props.disabled ? "not-allowed" : "pointer",
          userSelect: "none",
          ...pressTransition(MOTION_DURATION.fast),
        }}
        hoverStyle={props.disabled ? undefined : {
          borderColor: ghost() ? open() ? palette().border : "transparent"
            : colors()?.fieldBorderHover ?? (isLightAppearance() ? palette().borderStrong : palette().border),
          backgroundColor: ghost() ? palette().surfaceSubtle : colors()?.fieldBackgroundHover ?? palette().buttonSecondaryHover,
        }}
        activeStyle={tactileActiveStyle(0.98)}
        focusVisibleStyle={focusRingStyle()}
        disabledStyle={{ opacity: colors()?.disabledOpacity ?? 0.48 }}
      >
        <Text
          style={{
            ...textStyle("label", { color: props.disabled ? colors()?.contentDisabled ?? palette().textMuted
              : selectedOption() ? palette().text : placeholderColor() }),
            flex: ghost() ? undefined : 1,
            flexShrink: 1,
            minWidth: 0,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {selectedLabel()}
        </Text>
        <View
          style={{
            flexShrink: 0,
            transform: [{ rotate: open() ? "180deg" : "0deg" }],
            transitionProperty: motionReduced() ? "none" : "transform",
            transitionDuration: motionReduced() ? 0 : MOTION_DURATION.fast,
            transitionTimingFunction: MOTION_EASE_STANDARD,
          }}
        >
          <Icon
            name="chevron-down"
            size={select.indicator}
            color={placeholderColor()}
          />
        </View>
      </View>

      <If
        when={compactLayout()}
        else={
          <PopupPresence
            when={open()}
            enterDuration={() => motionDuration(MOTION_DURATION.menuInMobile, { desktopMs: MOTION_DURATION.menuIn })}
            exitDuration={MOTION_DURATION.menuOut}
            easing={MOTION_EASE_DRAWER_BEZIER}
          >
            <PopupOverlay
              opaqueSurface
              anchor={anchorRef()}
              placement={props.placement ?? "bottom"}
              align={props.align ?? "start"}
              offset={4}
              margin={8}
              onPosition={pos => {
                effectivePlacement.set(pos.placement);
                availableHeight.set(pos.available.height);
              }}
              onPressOutside={() => closeMenu(false)}
              onCancel={() => closeMenu(true)}
            >
              <SelectPopoverSurface
                options={visibleOptions()}
                value={props.value}
                placement={effectivePlacement() ?? props.placement ?? "bottom"}
                align={props.align ?? "start"}
                searchable={props.searchable}
                searchPlaceholder={props.searchPlaceholder}
                emptyLabel={props.emptyLabel}
                maxHeight={resolvedMaxHeight()}
                query={query()}
                listRef={listRef.set}
                onActiveOption={activeOption.set}
                onQueryChange={q => query.set(q)}
                onSelect={val => {
                  closeMenu(true);
                  if (!props.disabled) props.onChange(val);
                }}
                onClose={() => closeMenu(true)}
              />
            </PopupOverlay>
          </PopupPresence>
        }
      >
        <MobileSheet
          open={open()}
          onClose={() => closeMenu(true)}
          accessibilityLabel={props.accessibilityLabel ?? "mobile-select-sheet"}
          detents={["medium", "large"]}
          maxHeightRatio={0.78}
        >
          <SelectPopoverSurface
            sheet
            options={visibleOptions()}
            value={props.value}
            placement="top"
            align="start"
            searchable={props.searchable}
            searchPlaceholder={props.searchPlaceholder}
            emptyLabel={props.emptyLabel}
            maxHeight={Math.max(280, Math.round(windowSize().height * 0.64))}
            query={query()}
            listRef={listRef.set}
            onActiveOption={activeOption.set}
            onQueryChange={q => query.set(q)}
            onSelect={val => {
              closeMenu(true);
              if (!props.disabled) props.onChange(val);
            }}
            onClose={() => closeMenu(true)}
          />
        </MobileSheet>
      </If>
    </View>
  );
}

export type ToastTone = "neutral" | "info" | "success" | "warning" | "danger" | "error";

export interface ToastEntry {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  /**
   * Auto-dismiss duration in milliseconds. Defaults to `DEFAULT_TOAST_DURATION_MS` (10s).
   * Pass `0` or `persistent: true` only for live status or blocking confirmation prompts.
   */
  durationMs?: number;
  /** Keep visible until dismissed or removed by state (for live status or blocking prompts). */
  persistent?: boolean;
  title?: string;
  icon?: IconName;
  action?: JSX.Element;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  dismissible?: boolean;
  dismissLabel?: string;
  /** Panels that report the same underlying state share one visible card. */
  group?: string;
  testID?: string;
  accessibilityLabel?: string;
}

export type FloatingNoticeProps = ToastOptions;

interface InternalToastEntry extends ToastEntry {
  options: ToastOptions;
  exiting?: boolean;
}

interface ToastTimerState {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

const TOAST_EXIT_MS = 160;
const toasts = signal<InternalToastEntry[]>([]);
const visibleToasts = computed(() => {
  const entries = toasts();
  const latest = new Map<string, string>();
  for (const entry of entries) {
    const group = entry.options.group;
    if (group) latest.set(group, entry.id);
  }
  return entries.filter(entry => !entry.options.group || latest.get(entry.options.group) === entry.id);
});
const toastTimers = new Map<string, ToastTimerState>();
const toastExitTimers = new Map<string, ReturnType<typeof setTimeout>>();
let toastSeq = 0;
let toastStackHovered = false;

function clearToastTimer(id: string): void {
  const rec = toastTimers.get(id);
  if (rec?.timer) clearTimeout(rec.timer);
  toastTimers.delete(id);
}

function removeToastNow(id: string): void {
  clearToastTimer(id);
  const exitHandle = toastExitTimers.get(id);
  if (exitHandle) {
    clearTimeout(exitHandle);
    toastExitTimers.delete(id);
  }
  toasts.update(current => current.filter(item => item.id !== id));
}

function scheduleToastTimer(id: string, ms: number): void {
  clearToastTimer(id);
  if (ms <= 0) return;
  const record: ToastTimerState = { timer: null, remainingMs: ms, startedAt: 0 };
  toastTimers.set(id, record);
  if (toastStackHovered) return;
  record.startedAt = Date.now();
  record.timer = setTimeout(() => {
    toastTimers.delete(id);
    if (visibleToasts().some(entry => entry.id === id)) dismissToast(id);
    else removeToastNow(id);
  }, ms);
}

function setToastStackHovered(hovered: boolean): void {
  if (toastStackHovered === hovered) return;
  toastStackHovered = hovered;
  const now = Date.now();
  for (const [id, record] of Array.from(toastTimers.entries())) {
    if (toastStackHovered) {
      if (!record.timer) continue;
      clearTimeout(record.timer);
      const elapsed = Math.max(0, now - record.startedAt);
      record.remainingMs = Math.max(450, record.remainingMs - elapsed);
      record.timer = null;
      record.startedAt = 0;
    } else if (!record.timer) {
      scheduleToastTimer(id, record.remainingMs);
    }
  }
}

export function dismissToast(id: string): void {
  clearToastTimer(id);
  const existing = toasts().find(item => item.id === id);
  if (!existing || existing.exiting) return;
  const group = existing.options.group;
  if (group) {
    for (const other of toasts()) {
      if (other.id !== id && other.options.group === group) removeToastNow(other.id);
    }
  }
  toasts.update(current =>
    current.map(item => (item.id === id ? { ...item, exiting: true } : item)),
  );
  const exitHandle = setTimeout(() => {
    toastExitTimers.delete(id);
    removeToastNow(id);
  }, TOAST_EXIT_MS);
  toastExitTimers.set(id, exitHandle);
  existing.options.onDismiss?.();
}

export const DEFAULT_TOAST_DURATION_MS = 10_000;

/**
 * Unified bottom-left notification display interface.
 * All notifications default to auto-dismissing after 10 seconds unless explicitly
 * marked `persistent: true`, `dismissible: false`, or `durationMs: 0`.
 */
export function pushToast(options: ToastOptions): string;
export function pushToast(
  message: string,
  tone?: ToastTone,
  durationMs?: number,
): string;
export function pushToast(
  messageOrOptions: string | ToastOptions,
  tone: ToastTone = "neutral",
  durationMs?: number,
): string {
  const options: ToastOptions = typeof messageOrOptions === "string"
    ? { message: messageOrOptions, tone, durationMs }
    : messageOrOptions;
  const message = options.message;
  if (!message) return "";
  const resolvedTone = options.tone ?? "neutral";
  const persistent = options.persistent === true || options.dismissible === false;
  const requestedDuration = options.durationMs;
  const duration = persistent
    ? 0
    : typeof requestedDuration === "number" && Number.isFinite(requestedDuration)
      ? Math.max(0, requestedDuration)
      : DEFAULT_TOAST_DURATION_MS;
  const id = `toast-${++toastSeq}`;
  const entry: InternalToastEntry = { id, message, tone: resolvedTone, options };
  if (duration > 0) {
    const expiring = toasts().filter(item => toastTimers.has(item.id) && !item.exiting);
    for (const old of expiring.slice(0, Math.max(0, expiring.length - 2))) removeToastNow(old.id);
  }
  toasts.update(current => [...current, entry]);
  scheduleToastTimer(id, duration);
  return id;
}

/** Declarative scene-scoped adapter over `pushToast` for live status and state-owned notices. */
export function FloatingNotice(props: FloatingNoticeProps) {
  let id = "";
  effect(() => {
    const message = props.message;
    const tone = props.tone ?? "info";
    const persistent = props.persistent;
    const dismissible = props.dismissible;
    const durationMs = props.durationMs;
    untracked(() => {
      if (id) removeToastNow(id);
      id = message
        ? pushToast({
            message,
            tone,
            persistent,
            dismissible,
            durationMs,
            get title() { return props.title; },
            get icon() { return props.icon; },
            get action() { return props.action; },
            get actionLabel() { return props.actionLabel; },
            get onAction() { return props.onAction; },
            get onDismiss() { return props.onDismiss; },
            get dismissLabel() { return props.dismissLabel; },
            get group() { return props.group; },
            get testID() { return props.testID; },
            get accessibilityLabel() { return props.accessibilityLabel; },
          })
        : "";
    });
  });
  cleanup(() => { if (id) removeToastNow(id); });
  return <></>;
}

function toastToneTokens(tone: ToastTone): {
  color: string;
  border: string;
  icon: IconName;
} {
  if (tone === "success") {
    return {
      color: palette().success,
      border: palette().successBorder,
      icon: "check-circle",
    };
  }
  if (tone === "warning") {
    return {
      color: palette().warning,
      border: palette().warningBorder,
      icon: "warning",
    };
  }
  if (tone === "danger" || tone === "error") {
    return {
      color: palette().danger,
      border: palette().dangerBorder,
      icon: "alert-circle",
    };
  }
  if (tone === "info") {
    return {
      color: palette().accent,
      border: palette().accentBorder,
      icon: "info",
    };
  }
  return {
    color: palette().textSecondary,
    border: palette().border,
    icon: "info",
  };
}

function ToastCard(props: { entry: InternalToastEntry }) {
  const hovered = signal(false);
  const copyFocused = signal(false);
  const copied = signal(false);
  const touchFirst = platform.os === "ios" || platform.os === "android";
  const copyVisible = () => touchFirst || hovered() || copyFocused();
  const copyLabel = () => tr(copied() ? "common.copied" : "common.copy");

  async function copyNotice() {
    const title = props.entry.options.title;
    const text = title ? `${title}\n${props.entry.message}` : props.entry.message;
    const result = await Clipboard.writeText(text).catch(() => "failed" as const);
    if (result === "failed") {
      copied.set(false);
      pushToast(tr("common.copyFailed"), "error");
    } else {
      copied.set(true);
    }
  }

  const motion = createMotion({
    enter: motionReduced()
      ? {
          keyframes: { opacity: [0, 1] },
          duration: REDUCED_MOTION_FADE_MS,
          easing: MOTION_EASE_STANDARD_BEZIER,
          ignoreReduceMotion: true,
        }
      : {
          keyframes: {
            opacity: [0, 1],
            translateY: [10, 0],
            scale: [0.97, 1],
          },
          duration: MOTION_DURATION.toast,
          easing: MOTION_EASE_STANDARD_BEZIER,
        },
  });

  let exitPlayed = false;
  effect(() => {
    if (props.entry.exiting && !exitPlayed) {
      exitPlayed = true;
      void motion.play(
        motionReduced()
          ? {
              keyframes: { opacity: [1, 0] },
              duration: REDUCED_MOTION_FADE_MS,
              easing: MOTION_EASE_STANDARD_BEZIER,
              ignoreReduceMotion: true,
            }
          : {
              keyframes: {
                opacity: [1, 0],
                translateY: [0, 6],
                scale: [1, 0.97],
              },
              duration: TOAST_EXIT_MS,
              easing: MOTION_EASE_STANDARD_BEZIER,
            },
      );
    }
  });

  return (
    <View
      role="alert"
      testID={props.entry.options.testID}
      accessibilityLabel={props.entry.options.accessibilityLabel ?? props.entry.message}
      onMouseLeave={() => {
        hovered.set(false);
        copied.set(false);
      }}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          borderRadius: compactLayout() ? 20 : radii.lg,
          borderCurve: "continuous",
          ...(compactLayout() && iosLiquidGlassAvailable()
            ? {
                glassEffect: "regular" as const,
                backgroundColor: "transparent",
                backdropFilter: "blur(20px) saturate(1.35)",
              }
            : compactLayout() && mobilePlatformProfile() === "android"
              ? {
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: toastToneTokens(props.entry.tone).border,
                }
              : {
                  borderWidth: 1,
                  borderColor: toastToneTokens(props.entry.tone).border,
                  backgroundColor: palette().glassOverlayBg,
                  backdropFilter: mobilePlatformProfile() === "harmony" ? "blur(24px)" : "blur(16px)",
                  boxShadow: elevationShadow(2),
                }),
          width: compactLayout() ? "100%" : undefined,
          maxWidth: compactLayout() ? "100%" : 380,
          pointerEvents: "box-none",
        },
        motion.style,
      ]}
    >
      <View style={{ marginRight: space.sm, flexShrink: 0, pointerEvents: "none" }}>
        <Icon
          name={props.entry.options.icon ?? toastToneTokens(props.entry.tone).icon}
          size={15}
          color={toastToneTokens(props.entry.tone).color}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: space.xs, pointerEvents: "box-none" }}>
        <View selectable onMouseEnter={() => hovered.set(true)}
          style={{ minWidth: 0, gap: space.xs, userSelect: "text" }}>
          <If when={props.entry.options.title}>
            {title => <Text style={{ ...textStyle("label"), fontWeight: "600" }}>{title()}</Text>}
          </If>
          <Text testID="toast-message" style={{
            color: palette().text, fontSize: textSize(13), fontWeight: "500",
            lineHeight: textLineHeight(13, 1.4), numberOfLines: 3,
            textOverflow: "ellipsis",
          }}>
            {props.entry.message}
          </Text>
        </View>
        {props.entry.options.action}
        <If when={props.entry.options.onAction && props.entry.options.actionLabel}>
          {label => <Button label={label()} size="xs" variant="secondary" style={{ alignSelf: "flex-start" }}
            onPress={() => props.entry.options.onAction?.()} />}
        </If>
      </View>
      <View
        onFocusIn={() => copyFocused.set(true)}
        onFocusOut={() => copyFocused.set(false)}
        style={{
          width: copyVisible() ? space.sm + controlHeight.xs : 0,
          flexShrink: 0,
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "center",
          opacity: copyVisible() ? 1 : 0,
          pointerEvents: copyVisible() ? "auto" : "none",
        }}
      >
        <View testID="toast-copy-gap" style={{ width: space.sm, flexShrink: 0, alignSelf: "stretch" }} />
        <IconButton
          testID="toast-copy"
          icon={copied() ? "check" : "copy"}
          size="xs"
          tooltip={copyLabel()}
          accessibilityLabel={copyLabel()}
          onPress={() => void copyNotice()}
        />
      </View>
      <If when={props.entry.options.dismissible !== false}>
        <View
          role="button"
          testID="toast-dismiss"
          accessibilityLabel={props.entry.options.dismissLabel ?? `dismiss-${props.entry.id}`}
          hitSlop={touchSlop(controlHeight.xs)}
          onPress={() => dismissToast(props.entry.id)}
          style={{
            width: controlHeight.xs,
            height: controlHeight.xs,
            marginLeft: space.sm,
            flexShrink: 0,
            borderRadius: radii.xs,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            userSelect: "none",
            ...pressTransition(MOTION_DURATION.fast),
          }}
          hoverStyle={{ backgroundColor: palette().surfaceSubtle }}
          activeStyle={tactileActiveStyle(0.96, { backgroundColor: palette().panelHover })}
          focusVisibleStyle={focusRingStyle()}
        >
          <Icon name="close" size={12} color={palette().textElevatedMuted} />
        </View>
      </If>
    </View>
  );
}

// The active overlay owns notification hit testing, including presses outside an anchored picker.
const toastScopes = signal<symbol[]>([]);

export function ToastHost(props: { inOverlay?: boolean; bottomOffset?: number } = {}) {
  const hovered = signal(false);
  const owner = props.inOverlay ? Symbol("toast-scope") : undefined;
  const popupOpen = usePopupOpen();
  effect(() => {
    if (!owner || !popupOpen()) return;
    toastScopes.update(current => [...current, owner]);
    return () => toastScopes.update(current => current.filter(scope => scope !== owner));
  });
  const active = () => toastScopes().at(-1) === owner;
  effect(() => {
    if (!active() || !toasts().length || lifecycle() !== "active") hovered.set(false);
    if (active()) setToastStackHovered(hovered());
  });
  cleanup(() => {
    if (!owner || toastScopes().length === 0) setToastStackHovered(false);
  });

  return (
    <If when={active() && toasts().length > 0}>
      <Overlay
        accessibilityLabel="toast-host"
        style={
          compactLayout()
            ? {
                left: space.md + safeArea().left,
                right: space.md + safeArea().right,
                top: safeArea().top + layout.phoneTopBarHeight + space.xs,
                alignItems: "stretch",
                pointerEvents: "box-none",
              }
            : {
                left: space.lg,
                bottom: space.lg + (props.bottomOffset ?? 0),
                alignItems: "flex-start",
                pointerEvents: "box-none",
              }
        }
      >
        <View
          onMouseEnter={() => hovered.set(true)}
          onMouseLeave={() => hovered.set(false)}
          style={{
            gap: space.sm,
            alignItems: "flex-start",
            pointerEvents: "box-none",
          }}
        >
          <Each of={visibleToasts()} key={item => item.id}>
            {item => <ToastCard entry={item()} />}
          </Each>
        </View>
      </Overlay>
    </If>
  );
}
