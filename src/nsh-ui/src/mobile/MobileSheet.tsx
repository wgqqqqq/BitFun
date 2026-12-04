// Native-grade mobile bottom sheets built on NSH `<Dialog presentation="pageSheet">`
// (for menus, pickers, and context switchers) and an in-tree multi-detent sheet
// (for the workspace inspector so BrowserPageLayer and WhiteboardLayer stay above it).

import {
  PanResponder,
  View,
  keyboardFrame,
  platform,
  safeArea,
  type JSX,
  type SheetDetent,
  type StyleProp,
  type ViewStyle,
} from "nsh";
import { Dialog } from "nsh/base";
import { elevationShadow, layout, palette, radii, space } from "../theme";
import { MOTION_DURATION, MOTION_EASE_DRAWER, createPopupFade } from "../ui/motion";
import {
  mobileBlurCapable,
  mobilePlatformProfile,
  mobileSpringProfile,
  mobileSpringTransition,
} from "./mobilePlatform";
import { mobileHaptics, type MobileSheetDetent } from "./mobileState";

export interface MobileSheetProps {
  open: boolean;
  onClose: () => void;
  accessibilityLabel: string;
  detents?: SheetDetent[];
  detent?: SheetDetent;
  onDetentChange?: (detent: SheetDetent) => void;
  /** Optional max height fraction on non-iOS hosts (default 0.82). */
  maxHeightRatio?: number;
  background?: "canvas" | "canvasSubtle";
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
 * - On Android, web, and headless tests, draws a clean bottom-anchored sheet with
 *   scrim dismiss, swipe-down dismiss, and safe-area bottom inset.
 */
export function MobileSheet(props: MobileSheetProps): JSX.Element {
  const isIos = platform.os === "ios";
  return (
    <If when={props.open}>
      <MobileSheetInner {...props} isIos={isIos} />
    </If>
  );
}

function MobileSheetInner(props: MobileSheetProps & { isIos: boolean }): JSX.Element {
  const bg = () => (props.background === "canvas" ? palette().canvas : palette().canvasSubtle);
  const swipeResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => !props.isIos && gesture.dy > 14 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dy > 56 || gesture.vy > 0.65) {
        mobileHaptics.selection();
        props.onClose();
      }
    },
  });

  if (props.isIos) {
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

  const maxRatio = Math.round((props.maxHeightRatio ?? 0.84) * 100);
  const profile = () => mobilePlatformProfile();
  const sheetRadius = () => mobileSpringProfile().sheetRadius;
  const harmonyBlur = () => profile() === "harmony" && mobileBlurCapable();
  return (
    <Dialog
      animation="fade"
      closeOnEscape={true}
      closeOnBackdropPress={true}
      closeOnSwipe={true}
      accessibilityLabel={props.accessibilityLabel}
      onCancel={props.onClose}
      android={profile() === "android" ? { statusBarTranslucent: true } : undefined}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        justifyContent: "flex-end",
        paddingBottom: keyboardFrame().height,
        backgroundColor: palette().scrimBg,
      }}
    >
      <View
        role="button"
        accessibilityLabel={`${props.accessibilityLabel}-scrim`}
        onPress={props.onClose}
        style={{ flex: 1, minHeight: space.x4l }}
      />
      <View
        role="dialog"
        accessibilityLabel={props.accessibilityLabel}
        android={profile() === "android" ? { elevation: 8 } : undefined}
        style={[
          {
            width: "100%",
            maxHeight: `${maxRatio}%`,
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
          },
          props.style,
        ]}
      >
        <View {...swipeResponder.panHandlers}>
          <MobileSheetGrabber />
        </View>
        {props.children}
      </View>
    </Dialog>
  );
}

export interface MobileInTreeSheetProps {
  open: () => boolean;
  detent: () => MobileSheetDetent;
  onDetentChange: (next: MobileSheetDetent) => void;
  onClose: () => void;
  accessibilityLabel: string;
  children?: JSX.Element;
}

/**
 * Multi-detent bottom sheet mounted in the shell tree (not in `<Dialog>` / `<Overlay>`)
 * so native `<BrowserPageLayer />` and `<WhiteboardLayer />` continue to composite above it.
 */
export function MobileInTreeSheet(props: MobileInTreeSheetProps): JSX.Element {
  const fade = createPopupFade(props.open, MOTION_DURATION.drawerIn);
  const toggleDetent = () => {
    const next: MobileSheetDetent = props.detent() === "medium" ? "large" : "medium";
    mobileHaptics.selection();
    props.onDetentChange(next);
  };
  const dragResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dy) > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dy > 64 || gesture.vy > 0.7) {
        if (props.detent() === "large" && gesture.dy < 150) {
          mobileHaptics.selection();
          props.onDetentChange("medium");
        } else {
          mobileHaptics.selection();
          props.onClose();
        }
      } else if (gesture.dy < -42 || gesture.vy < -0.5) {
        if (props.detent() !== "large") {
          mobileHaptics.selection();
          props.onDetentChange("large");
        }
      }
    },
  });

  return (
    <If when={fade.present()}>
      <View
        accessibilityElementsHidden={!props.open()}
        style={{
          opacity: fade.opacity,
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
          backgroundColor: palette().scrimBg,
          transitionProperty: "opacity",
          transitionDuration: MOTION_DURATION.drawerIn,
          transitionTimingFunction: MOTION_EASE_DRAWER,
        }}
      >
        <View
          role="button"
          accessibilityLabel="aux-pane-sheet-scrim"
          onPress={props.onClose}
          style={{ flex: 1, minHeight: Math.max(layout.phoneTopBarHeight, safeArea().top + space.lg) }}
        />
        <View
          role="dialog"
          accessibilityLabel={props.accessibilityLabel}
          android={mobilePlatformProfile() === "android" ? { elevation: 8 } : undefined}
          style={{
            width: "100%",
            height: props.detent() === "large" ? "93%" : "68%",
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
            transform: [{ translateY: props.open() ? 0 : 48 }],
            ...mobileSpringTransition("transform", "sheet"),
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
