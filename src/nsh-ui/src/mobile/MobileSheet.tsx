// Native-grade mobile bottom sheets built on NSH `<Dialog presentation="pageSheet">`
// (on iOS for menus, pickers, and context switchers), `createSheetMotion` (1:1
// velocity-aware slide/drag on Android & HarmonyOS), and a pure GPU `translateY`
// multi-detent in-tree sheet (for the workspace inspector so BrowserPageLayer and
// WhiteboardLayer stay composited above it without height-reflow jitter).

import {
  Animated,
  PanResponder,
  View,
  cleanup,
  createAnimatedValue,
  effect,
  keyboardFrame,
  platform,
  safeArea,
  signal,
  untracked,
  windowSize,
  type CompositeAnimation,
  type JSX,
  type SheetDetent,
  type StyleProp,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Dialog } from "nsh/base";
import { elevationShadow, layout, palette, space } from "../theme";
import {
  MOTION_EASE_STANDARD_BEZIER,
  REDUCED_MOTION_FADE_MS,
  createSheetMotion,
  isHeadlessMotionSync,
  motionReduced,
} from "../ui/motion";
import {
  mobileBlurCapable,
  mobilePlatformProfile,
  mobileSpringConfig,
  mobileSpringProfile,
} from "./mobilePlatform";
import { mobileHaptics, type MobileSheetDetent } from "./mobileState";

export interface MobileSheetProps {
  open: boolean;
  onClose: () => void;
  accessibilityLabel: string;
  detents?: SheetDetent[];
  detent?: SheetDetent;
  onDetentChange?: (detent: SheetDetent) => void;
  /** Optional max height fraction on non-iOS hosts (default 0.84). */
  maxHeightRatio?: number;
  background?: "canvas" | "canvasSubtle";
  /** Trigger element to restore focus to when the sheet closes. */
  returnFocusTo?: () => ViewRef | null;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
}

/** Tactile pill grabber handle shown at the top of custom/non-iOS bottom sheets. */
export function MobileSheetGrabber(props: { onPress?: () => void; accessibilityLabel?: string }) {
  return (
    <View
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.accessibilityLabel ?? "mobile-sheet-grabber"}
      onPress={props.onPress}
      style={{
        width: "100%",
        height: space.xl,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        cursor: props.onPress ? "pointer" : undefined,
      }}
    >
      <View
        style={{
          width: mobileSpringProfile().grabberWidth,
          height: 4,
          borderRadius: 2,
          backgroundColor: palette().borderStrong,
        }}
      />
    </View>
  );
}

/**
 * Platform-adaptive modal bottom sheet:
 * - On iOS, delegates presentation, detents, grabber, and swipe-to-dismiss to UIKit `pageSheet`.
 * - On Android, HarmonyOS, web, and headless tests, drives slide + 1:1 drag-to-dismiss +
 *   backdrop fade through a single interruptible `createSheetMotion` AnimatedValue.
 */
export function MobileSheet(props: MobileSheetProps): JSX.Element {
  const isIos = platform.os === "ios";
  let wasOpen = untracked(() => props.open);
  effect(() => {
    const isOpen = props.open;
    if (wasOpen && !isOpen) {
      queueMicrotask(() => props.returnFocusTo?.()?.focus());
    }
    wasOpen = isOpen;
  });

  if (isIos) {
    return (
      <If when={props.open}>
        <MobileIosPageSheet {...props} />
      </If>
    );
  }
  return <MobileCustomBottomSheet {...props} />;
}

function MobileIosPageSheet(props: MobileSheetProps): JSX.Element {
  const bg = () => (props.background === "canvas" ? palette().canvas : palette().canvasSubtle);
  return (
    <Dialog
      presentation="pageSheet"
      detents={props.detents ?? ["medium", "large"]}
      detent={props.detent}
      defaultDetent={props.detent ?? props.detents?.[0] ?? "medium"}
      grabber={true}
      closeOnSwipe={true}
      closeOnEscape={true}
      closeOnBackdropPress={true}
      accessibilityLabel={props.accessibilityLabel}
      onDetentChange={event => props.onDetentChange?.(event.detent)}
      onCancel={props.onClose}
      style={[
        {
          flex: 1,
          minHeight: 0,
          flexDirection: "column",
          backgroundColor: bg(),
          paddingTop: space.md,
          paddingBottom: safeArea().bottom,
        },
        props.style,
      ]}
    >
      {props.children}
    </Dialog>
  );
}

function MobileCustomBottomSheet(props: MobileSheetProps): JSX.Element {
  const bg = () => (props.background === "canvas" ? palette().canvas : palette().canvasSubtle);
  const ratio = () => props.maxHeightRatio ?? 0.84;
  const maxRatio = () => Math.round(ratio() * 100);
  const profile = () => mobilePlatformProfile();
  const sheetRadius = () => mobileSpringProfile().sheetRadius;
  const harmonyBlur = () => profile() === "harmony" && mobileBlurCapable();

  const sheet = createSheetMotion({
    open: () => props.open,
    edge: () => "bottom",
    extent: () => Math.max(260, Math.round((windowSize().height || 812) * ratio())),
    onDismiss: () => {
      mobileHaptics.selection();
      props.onClose();
    },
  });

  return (
    <If when={sheet.present()}>
      <Dialog
        open={true}
        animation="none"
        closeOnEscape={true}
        closeOnBackdropPress={false}
        closeOnSwipe={false}
        accessibilityLabel={props.accessibilityLabel}
        onCancel={props.onClose}
        android={profile() === "android" ? { statusBarTranslucent: true } : undefined}
        backdropStyle={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          backgroundColor: palette().scrimBg,
          opacity: sheet.backdropOpacity,
          pointerEvents: "none",
        }}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          justifyContent: "flex-end",
          paddingBottom: keyboardFrame().height,
          pointerEvents: props.open ? "box-none" : "none",
        }}
      >
        <View
          role="button"
          accessibilityLabel={`${props.accessibilityLabel}-scrim`}
          onPress={() => {
            mobileHaptics.selection();
            props.onClose();
          }}
          style={{ flex: 1, minHeight: space.x4l }}
        />
        <View
          {...sheet.panHandlers}
          role="dialog"
          accessibilityLabel={props.accessibilityLabel}
          android={profile() === "android" ? { elevation: 8 } : undefined}
          style={[
            {
              width: "100%",
              maxHeight: `${maxRatio()}%`,
              minHeight: 0,
              flexDirection: "column",
              borderTopLeftRadius: sheetRadius(),
              borderTopRightRadius: sheetRadius(),
              borderCurve: "continuous",
              borderTopWidth: profile() === "android" ? 0 : 1,
              borderColor: palette().borderSubtle,
              backgroundColor: harmonyBlur() ? palette().glassOverlayBg : bg(),
              ...(harmonyBlur() ? { backdropFilter: "blur(24px)" } : {}),
              boxShadow: profile() === "android" ? undefined : elevationShadow(3),
              paddingBottom: keyboardFrame().height > 0 ? space.sm : Math.max(space.md, safeArea().bottom),
              overflow: "hidden",
              opacity: sheet.surfaceOpacity(),
              transform: sheet.surfaceTransform(),
            },
            props.style,
          ]}
        >
          <MobileSheetGrabber />
          {props.children}
        </View>
      </Dialog>
    </If>
  );
}

export interface MobileInTreeSheetProps {
  open: () => boolean;
  detent: () => MobileSheetDetent;
  onDetentChange: (next: MobileSheetDetent) => void;
  onClose: () => void;
  accessibilityLabel: string;
  /** Trigger element to restore focus to when the sheet closes. */
  returnFocusTo?: () => ViewRef | null;
  children?: JSX.Element;
}

const IN_TREE_LARGE_RATIO = 0.93;
const IN_TREE_MEDIUM_RATIO = 0.68;

/**
 * Pure GPU `translateY` multi-detent bottom sheet mounted in the shell tree
 * (not in `<Dialog>` / `<Overlay>`) so native `<BrowserPageLayer />` and
 * `<WhiteboardLayer />` continue to composite above it with zero height-reflow
 * jitter and 1:1 velocity-aware drag across medium, large, and closed stops.
 */
export function MobileInTreeSheet(props: MobileInTreeSheetProps): JSX.Element {
  const maxHeight = () => Math.max(360, Math.round((windowSize().height || 812) * IN_TREE_LARGE_RATIO));
  const mediumOffset = () => Math.round(maxHeight() * (1 - IN_TREE_MEDIUM_RATIO / IN_TREE_LARGE_RATIO));
  const targetOffsetFor = (open: boolean, detent: MobileSheetDetent): number => {
    if (!open) return maxHeight();
    return detent === "large" ? 0 : mediumOffset();
  };

  const present = signal(untracked(props.open));
  const initialOpen = untracked(props.open);
  const initialOffset = targetOffsetFor(initialOpen, untracked(props.detent));
  const offsetY = createAnimatedValue(initialOffset);
  const reducedOpacity = createAnimatedValue(initialOpen ? 1 : 0);

  let activeAnim: CompositeAnimation | null = null;
  let dragging = false;
  let dragStartOffset = initialOffset;
  let liveOffset = initialOffset;
  let releaseSkipSignature: string | null = null;
  let wasOpen = initialOpen;

  const stopAnim = () => {
    activeAnim?.stop();
    activeAnim = null;
  };
  cleanup(stopAnim);

  const settleTo = (openTarget: boolean, detentTarget: MobileSheetDetent, velocityPxPerSec?: number) => {
    stopAnim();
    const destY = targetOffsetFor(openTarget, detentTarget);
    if (isHeadlessMotionSync()) {
      liveOffset = destY;
      offsetY.set(destY);
      reducedOpacity.set(openTarget ? 1 : 0);
      if (!openTarget) present.set(false);
      return;
    }
    if (motionReduced()) {
      liveOffset = destY;
      offsetY.set(destY);
      activeAnim = Animated.timing(reducedOpacity, {
        toValue: openTarget ? 1 : 0,
        duration: REDUCED_MOTION_FADE_MS,
        easing: MOTION_EASE_STANDARD_BEZIER,
      });
      void activeAnim.start(({ finished }) => {
        activeAnim = null;
        if (finished && !openTarget && !props.open() && !dragging) present.set(false);
      });
      return;
    }
    reducedOpacity.set(1);
    liveOffset = destY;
    activeAnim = Animated.spring(offsetY, {
      toValue: destY,
      ...mobileSpringConfig("sheet"),
      velocity: velocityPxPerSec,
    });
    void activeAnim.start(({ finished }) => {
      activeAnim = null;
      if (finished && !openTarget && !props.open() && !dragging) present.set(false);
    });
  };

  effect(() => {
    const isOpen = props.open();
    const det = props.detent();
    const sig = `${isOpen}:${det}`;
    if (wasOpen && !isOpen) {
      queueMicrotask(() => props.returnFocusTo?.()?.focus());
    }
    wasOpen = isOpen;

    if (releaseSkipSignature === sig) {
      releaseSkipSignature = null;
      return;
    }
    if (dragging) return;

    if (isOpen) {
      if (!untracked(present)) {
        const startY = maxHeight();
        liveOffset = startY;
        offsetY.set(motionReduced() ? targetOffsetFor(true, det) : startY);
        reducedOpacity.set(motionReduced() ? 0 : 1);
        present.set(true);
      }
      settleTo(true, det);
    } else if (untracked(present)) {
      settleTo(false, det);
    }
  });

  const toggleDetent = () => {
    const next: MobileSheetDetent = props.detent() === "medium" ? "large" : "medium";
    mobileHaptics.selection();
    props.onDetentChange(next);
  };

  const dragResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) =>
      props.open() && Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.15,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      dragging = true;
      stopAnim();
      dragStartOffset = targetOffsetFor(true, props.detent());
      liveOffset = dragStartOffset;
    },
    onPanResponderMove: (_event, gesture) => {
      if (!dragging) return;
      const maxH = maxHeight();
      const raw = dragStartOffset + gesture.dy;
      const nextY = raw < 0 ? Math.max(-24, raw * 0.22) : Math.min(maxH, raw);
      liveOffset = nextY;
      offsetY.set(nextY);
    },
    onPanResponderRelease: (_event, gesture) => {
      if (!dragging) return;
      dragging = false;
      const maxH = maxHeight();
      const medY = mediumOffset();
      const projected = liveOffset + gesture.vy * 180;
      const velPx = Math.max(-2400, Math.min(2400, gesture.vy * 1000));
      const closeThreshold = medY + (maxH - medY) * 0.42;

      if (projected > closeThreshold || (gesture.vy > 0.85 && liveOffset > medY * 0.6)) {
        mobileHaptics.selection();
        releaseSkipSignature = `false:${props.detent()}`;
        props.onClose();
        settleTo(false, props.detent(), velPx);
        return;
      }

      const nextDetent: MobileSheetDetent = projected < medY * 0.5 ? "large" : "medium";
      if (nextDetent !== props.detent()) {
        mobileHaptics.selection();
        releaseSkipSignature = `true:${nextDetent}`;
        props.onDetentChange(nextDetent);
      }
      settleTo(true, nextDetent, velPx);
    },
    onPanResponderTerminate: () => {
      if (!dragging) return;
      dragging = false;
      settleTo(props.open(), props.detent());
    },
  });

  const scrimOpacity = () => {
    if (motionReduced()) return reducedOpacity;
    const maxH = maxHeight();
    return offsetY.interpolate({
      inputRange: [0, maxH],
      outputRange: [1, 0],
      extrapolate: "clamp",
    });
  };

  return (
    <If when={present()}>
      <View
        accessibilityElementsHidden={!props.open()}
        style={{
          pointerEvents: props.open() ? "auto" : "none",
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          zIndex: 2,
          flexDirection: "column",
          justifyContent: "flex-end",
          paddingBottom: keyboardFrame().height,
        }}
      >
        <View
          role="button"
          accessibilityLabel="aux-pane-sheet-scrim"
          onPress={props.onClose}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            backgroundColor: palette().scrimBg,
            opacity: scrimOpacity(),
          }}
        />
        <View
          role="dialog"
          accessibilityLabel={props.accessibilityLabel}
          android={mobilePlatformProfile() === "android" ? { elevation: 8 } : undefined}
          style={{
            width: "100%",
            height: maxHeight(),
            minHeight: 0,
            flexDirection: "column",
            borderTopLeftRadius: mobileSpringProfile().sheetRadius,
            borderTopRightRadius: mobileSpringProfile().sheetRadius,
            borderCurve: "continuous",
            borderTopWidth: mobilePlatformProfile() === "android" ? 0 : 1,
            borderColor: palette().borderSubtle,
            backgroundColor: palette().canvas,
            boxShadow: mobilePlatformProfile() === "android" ? undefined : elevationShadow(3),
            overflow: "hidden",
            opacity: motionReduced() ? reducedOpacity : 1,
            transform: motionReduced() ? undefined : [{ translateY: offsetY }],
          }}
        >
          <View {...dragResponder.panHandlers}>
            <MobileSheetGrabber
              accessibilityLabel="aux-pane-detent-toggle"
              onPress={toggleDetent}
            />
          </View>
          <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
            {props.children}
          </View>
        </View>
      </View>
    </If>
  );
}
