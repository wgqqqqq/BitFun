// Platform-native back-navigation gesture wrapper:
// - iOS: Interactive left-edge swipe back (`x0 <= 24`) when a pushed sub-scene
//   can pop (`canGoBack()`), leaving left-edge swipe free for the drawer at root.
// - Android 14+: Live predictive-back subtle scale/shift preview driven by
//   `BackHandler.on("progress")` (`mobileBackProgress`).

import { PanResponder, View, signal, type JSX } from "nsh";
import { canGoBack, goBackScene } from "../state";
import { mobileBackProgress, mobileSpringTransition, nativeIOSPhone } from "./mobilePlatform";
import { mobileHaptics } from "./mobileState";

export function MobileEdgeBackGesture(props: { enabled: boolean; children?: JSX.Element }): JSX.Element {
  const iosDragX = signal(0);

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: (_event, state) =>
      nativeIOSPhone() && props.enabled && canGoBack() && state.x0 <= 24,
    onMoveShouldSetPanResponder: (_event, state) =>
      nativeIOSPhone() &&
      props.enabled &&
      canGoBack() &&
      state.x0 <= 24 &&
      state.dx > 12 &&
      Math.abs(state.dx) > Math.abs(state.dy),
    onPanResponderMove: (_event, state) => {
      iosDragX.set(Math.max(0, Math.min(state.dx, 140)));
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: (_event, state) => {
      const shouldPop = state.dx >= 72 || (state.dx >= 36 && state.vx > 0.65);
      iosDragX.set(0);
      if (shouldPop && Math.abs(state.dy) < 96) {
        mobileHaptics.selection();
        goBackScene();
      }
    },
    onPanResponderTerminate: () => {
      iosDragX.set(0);
    },
  });

  const gestureTransform = () => {
    const drag = iosDragX();
    if (drag > 0) return [{ translateX: Math.round(drag * 0.45) }];
    const p = mobileBackProgress();
    if (p > 0.001) {
      return [
        { scale: 1 - p * 0.045 },
        { translateX: Math.round(p * 16) },
      ];
    }
    return undefined;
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
        transform: gestureTransform(),
        ...(iosDragX() === 0 && mobileBackProgress() === 0
          ? mobileSpringTransition("transform", "sheet")
          : {}),
      }}
    >
      {props.children}
    </View>
  );
}
