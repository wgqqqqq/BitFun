// Platform-native back-navigation gesture wrapper:
// - iOS & HarmonyOS: 1:1 interactive left-edge swipe back (`x0 <= 24`) when a
//   pushed sub-scene can pop (`canGoBack()`), releasing smoothly forward on commit
//   (no snap-back flash) or springing cleanly back on cancel.
// - Android 14+: Live predictive-back subtle scale/shift preview driven by
//   `BackHandler.on("progress")` (`mobileBackProgress`).
// - Reduce Motion: Strips all spatial displacement and scaling.

import {
  Animated,
  PanResponder,
  View,
  cleanup,
  createAnimatedValue,
  windowSize,
  type CompositeAnimation,
  type JSX,
  type ViewStyle,
} from "nsh";
import { canGoBack, goBackScene } from "../state";
import { MOTION_EASE_DRAWER_BEZIER, motionReduced } from "../ui/motion";
import {
  isHarmonyOSHost,
  mobileBackProgress,
  mobileSpringConfig,
  nativeIOSPhone,
} from "./mobilePlatform";
import { mobileHaptics } from "./mobileState";

export function MobileEdgeBackGesture(props: { enabled: boolean; children?: JSX.Element }): JSX.Element {
  const edgeSwipeSupported = () => nativeIOSPhone() || isHarmonyOSHost();
  const dragX = createAnimatedValue(0);
  let activeAnim: CompositeAnimation | null = null;
  let dragging = false;

  const stopAnim = () => {
    activeAnim?.stop();
    activeAnim = null;
  };
  cleanup(stopAnim);

  const springBack = (vx?: number) => {
    stopAnim();
    if (motionReduced()) {
      dragX.set(0);
      return;
    }
    activeAnim = Animated.spring(dragX, {
      toValue: 0,
      ...mobileSpringConfig("sheet"),
      velocity: vx !== undefined ? Math.max(-2000, Math.min(2000, vx * 1000)) : undefined,
    });
    void activeAnim.start(() => {
      activeAnim = null;
    });
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: (_event, state) =>
      edgeSwipeSupported() && props.enabled && canGoBack() && state.x0 <= 24,
    onMoveShouldSetPanResponder: (_event, state) =>
      edgeSwipeSupported() &&
      props.enabled &&
      canGoBack() &&
      state.x0 <= 24 &&
      state.dx > 10 &&
      Math.abs(state.dx) > Math.abs(state.dy) * 1.2,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      dragging = true;
      stopAnim();
    },
    onPanResponderMove: (_event, state) => {
      if (!dragging) return;
      if (motionReduced()) return;
      const maxDrag = Math.max(160, Math.round((windowSize().width || 390) * 0.72));
      dragX.set(Math.max(0, Math.min(state.dx, maxDrag)));
    },
    onPanResponderRelease: (_event, state) => {
      if (!dragging) return;
      dragging = false;
      const shouldPop = (state.dx >= 72 || (state.dx >= 32 && state.vx > 0.55)) && Math.abs(state.dy) < 96;
      if (!shouldPop) {
        springBack(state.vx);
        return;
      }
      mobileHaptics.selection();
      if (motionReduced()) {
        dragX.set(0);
        goBackScene();
        return;
      }
      stopAnim();
      const targetX = Math.max(140, Math.round((windowSize().width || 390) * 0.42));
      activeAnim = Animated.timing(dragX, {
        toValue: targetX,
        duration: 120,
        easing: MOTION_EASE_DRAWER_BEZIER,
      });
      void activeAnim.start(({ finished }) => {
        activeAnim = null;
        if (finished) {
          goBackScene();
          dragX.set(0);
        } else {
          springBack();
        }
      });
    },
    onPanResponderTerminate: () => {
      if (!dragging) return;
      dragging = false;
      springBack();
    },
  });

  const gestureTransform = (): ViewStyle["transform"] | undefined => {
    if (motionReduced()) return undefined;
    const p = mobileBackProgress();
    if (p > 0.001) {
      return [
        { scale: 1 - p * 0.045 },
        { translateX: Math.round(p * 16) },
      ];
    }
    return [{ translateX: dragX }];
  };

  const gestureOpacity = () => {
    if (motionReduced()) return 1;
    const span = Math.max(240, windowSize().width || 390);
    return dragX.interpolate({
      inputRange: [0, span * 0.5],
      outputRange: [1, 0.88],
      extrapolate: "clamp",
    });
  };

  return (
    <View
      {...responder.panHandlers}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        flexDirection: "column",
        position: "relative",
        opacity: gestureOpacity(),
        transform: gestureTransform(),
      }}
    >
      {props.children}
    </View>
  );
}
