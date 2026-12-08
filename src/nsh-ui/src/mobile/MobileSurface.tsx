// Platform-adaptive mobile surface & chrome primitive:
// - iOS 26+: Real Apple UIKit Liquid Glass (`glassEffect: "regular" | "clear"`)
//   for floating control-layer capsules & bars, with zero opaque fill blocking
//   optical refraction.
// - iOS < 26: Native UIBlurEffect system material (`backdropFilter` +
//   `ios.backdropMaterial`).
// - Android: Material 3 Expressive tonal elevated container (`android.elevation`,
//   borderless tonal differentiation, optional native ripple).
// - HarmonyOS NEXT: Native ArkUI `Attribute::BackdropBlur` frosted material
//   (pure single `blur(...)` without `saturate(...)` so `nsh-platform-harmonyos`
//   stays on its native ArkUI blur path instead of promoting the tree to offscreen
//   Scene readback planes) + continuous squircle geometry + subtle ambient elevation.

import { View, type BackdropMaterial, type JSX, type StyleProp, type ViewProps, type ViewRef, type ViewStyle } from "nsh";
import { elevationShadow, palette } from "../theme";
import {
  iosLiquidGlassAvailable,
  mobileAndroidRipple,
  mobileBlurCapable,
  mobilePlatformProfile,
} from "./mobilePlatform";

export type MobileSurfaceRole =
  /** Floating control island/capsule (top bar buttons, title pill, bottom composer). */
  | "glassCapsule"
  /** Floating bar or overlay chrome (sub-scene top bars, floating toasts). */
  | "glassChrome"
  /** Elevated modal sheet or overlay surface. */
  | "sheet"
  /** Solid reading canvas background (never glass, per HIG two-layer rule). */
  | "canvas";

export interface MobileSurfaceProps {
  role?: MobileSurfaceRole;
  /** iOS 26 glass variant (default `"regular"`). */
  glassVariant?: "regular" | "clear";
  /** iOS < 26 UIBlurEffect material fallback. */
  iosBackdropMaterial?: BackdropMaterial;
  /** Android Material 3 tonal elevation in dp (default varies by role). */
  androidElevation?: number;
  /** Enable native Android Material ripple on pressable surfaces. */
  ripple?: boolean;
  rippleBorderless?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: "button" | "dialog" | "navigation" | "none";
  testID?: string;
  tooltip?: string | JSX.Element;
  hitSlop?: ViewProps["hitSlop"];
  onPress?: () => void;
  onTouchStartCapture?: () => void;
  onTouchEndCapture?: () => void;
  onTouchCancelCapture?: () => void;
  activeStyle?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  focusVisibleStyle?: StyleProp<ViewStyle>;
  viewRef?: (node: ViewRef | null) => void;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
}

/**
 * Shared mobile material container delivering authentic platform optics while
 * keeping layout, spacing, and theme-token governance identical across OSes.
 */
export function MobileSurface(props: MobileSurfaceProps): JSX.Element {
  const surfaceRole = () => props.role ?? "glassCapsule";
  const profile = () => mobilePlatformProfile();
  const liquidGlass = () => surfaceRole() !== "canvas" && iosLiquidGlassAvailable();
  const useBlurFallback = () =>
    surfaceRole() !== "canvas" &&
    !liquidGlass() &&
    (profile() === "ios" || profile() === "harmony" || profile() === "generic") &&
    mobileBlurCapable();

  const surfaceStyle = (): ViewStyle => {
    const r = surfaceRole();
    const p = profile();
    if (r === "canvas") {
      return { backgroundColor: palette().canvas };
    }

    // 1. iOS 26+ Native Apple Liquid Glass (Control Layer only — transparent bg so refraction shines!)
    if (liquidGlass() && (r === "glassCapsule" || r === "glassChrome")) {
      return {
        backgroundColor: "transparent",
        glassEffect: props.glassVariant ?? "regular",
        backdropFilter: "blur(20px) saturate(1.35)",
        borderCurve: "continuous",
      };
    }

    // 2. Android Material 3 Expressive Tonal Elevated Container (zero fake iOS glass)
    if (p === "android") {
      if (r === "glassCapsule") {
        return {
          backgroundColor: palette().panelRaised,
          borderWidth: 0,
        };
      }
      if (r === "glassChrome") {
        return {
          backgroundColor: palette().canvasSubtle,
          borderBottomWidth: 0,
        };
      }
      return {
        backgroundColor: palette().canvasSubtle,
        borderWidth: 0,
      };
    }

    // 3. HarmonyOS NEXT ArkUI Frosted Material
    // Must stay a single pure `blur(...)` filter (no `saturate(...)`) so
    // `nsh-platform-harmonyos` renders via native ArkUI `Attribute::BackdropBlur`
    // rather than offscreen Scene composition readback planes.
    if (p === "harmony") {
      const bg = r === "sheet" ? palette().glassOverlayBg : r === "glassChrome" ? palette().glassChromeBg : palette().glassSurface;
      return {
        backgroundColor: bg,
        ...(useBlurFallback() ? { backdropFilter: "blur(24px)" } : {}),
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: palette().borderSubtle,
        boxShadow: r === "glassCapsule" ? elevationShadow(2) : palette().shadowCard,
      };
    }

    // 4. iOS < 26 UIBlurEffect / Web / Headless translucent fallback
    const bg =
      r === "sheet"
        ? palette().glassOverlayBg
        : r === "glassChrome"
          ? palette().glassChromeBg
          : palette().glassSurface;
    return {
      backgroundColor: bg,
      ...(useBlurFallback() ? { backdropFilter: "blur(20px)" } : {}),
      borderCurve: "continuous",
      borderWidth: r === "glassCapsule" ? 1 : 0,
      borderColor: palette().borderSubtle,
      boxShadow: r === "glassCapsule" ? palette().shadowCard : undefined,
    };
  };

  const iosProps = () => {
    const r = surfaceRole();
    if (profile() !== "ios" || r === "canvas") return undefined;
    const material: BackdropMaterial =
      props.iosBackdropMaterial ?? (r === "glassChrome" ? "chrome" : r === "sheet" ? "regular" : "thin");
    return { backdropMaterial: material };
  };

  const androidProps = () => {
    const r = surfaceRole();
    if (profile() !== "android") return undefined;
    const defaultElevation = r === "glassCapsule" ? 3 : r === "glassChrome" ? 2 : r === "sheet" ? 6 : 0;
    const elevation = props.androidElevation ?? defaultElevation;
    const ripple = props.ripple ? mobileAndroidRipple({ borderless: props.rippleBorderless }) : undefined;
    return {
      ...(elevation > 0 ? { elevation } : {}),
      ...(ripple ? { ripple } : {}),
    };
  };

  return (
    <View
      ref={props.viewRef}
      role={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      tooltip={props.tooltip}
      hitSlop={props.hitSlop}
      onPress={props.onPress}
      onTouchStartCapture={props.onTouchStartCapture}
      onTouchEndCapture={props.onTouchEndCapture}
      onTouchCancelCapture={props.onTouchCancelCapture}
      activeStyle={props.activeStyle}
      hoverStyle={props.hoverStyle}
      focusVisibleStyle={props.focusVisibleStyle}
      ios={iosProps()}
      android={androidProps()}
      style={[surfaceStyle(), props.style]}
    >
      {props.children}
    </View>
  );
}
