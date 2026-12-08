// Unified 3-platform mobile policy (iOS 26 Liquid Glass, Android Material 3
// Expressive, HarmonyOS NEXT ArkUI) keeping layout and information architecture
// identical while adapting materials, shadows, ripples, and spring physics to
// each OS.

import { platform, shadersAvailable, signal, type ViewStyle } from "nsh";
import { palette } from "../theme";
import { MOTION_EASE_STANDARD, REDUCED_MOTION_FADE_MS, isHeadlessMotionSync, motionReduced } from "../ui/motion";

export type MobilePlatformProfile = "ios" | "android" | "harmony" | "generic";

/** Live Android 14+ predictive back gesture progress (0..1) for subtle scale/shift preview. */
export const mobileBackProgress = signal(0);

/** Parses the leading major OS version number (e.g. "26.3" -> 26, "0.0" -> 0). */
export function mobileOsMajorVersion(): number {
  const raw = String(platform.version ?? "");
  const match = raw.match(/^(\d+)/);
  return match ? Number(match[1]) : 0;
}

/** True on a real iOS phone runtime (headless `nsh test` reports version "0.0"). */
export function nativeIOSPhone(): boolean {
  return platform.os === "ios" && platform.idiom === "phone" && platform.version !== "0.0";
}

/** True on iOS 26+ where UIKit draws Apple's native Liquid Glass (`glassEffect`). */
export function iosLiquidGlassAvailable(): boolean {
  return nativeIOSPhone() && mobileOsMajorVersion() >= 26;
}

/** True on a real Android mobile runtime. */
export function nativeAndroidPhone(): boolean {
  return platform.os === "android" && platform.version !== "0.0";
}

/** True when running on HarmonyOS NEXT / OpenHarmony (`platform.name === "harmonyos"`, native ohos, or ArkWeb). */
export function isHarmonyOSHost(): boolean {
  const name = String((platform as { name?: string }).name ?? "").toLowerCase();
  if (name === "harmonyos" || name === "ohos") return true;
  const os = String(platform.os).toLowerCase();
  if (os === "ohos" || os === "harmony" || os === "harmonyos") return true;
  if (platform.os === "web") {
    const ua = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? "";
    if (/OpenHarmony|HarmonyOS/i.test(ua)) return true;
  }
  return false;
}

/** Resolves the active mobile design-language profile. */
export function mobilePlatformProfile(): MobilePlatformProfile {
  if (platform.os === "ios") return "ios";
  if (isHarmonyOSHost()) return "harmony";
  if (platform.os === "android") return "android";
  return "generic";
}

export type MobileSpringKind = "drawer" | "sheet" | "control" | "effects";

export interface MobileSpringProfile {
  /** Push-over drawer slide physics. */
  readonly drawer: `spring(${string})`;
  /** Bottom sheet & dialog motion physics. */
  readonly sheet: `spring(${string})`;
  /** Interactive capsule / pill press physics. */
  readonly control: `spring(${string})`;
  /** Critically damped non-spatial color/opacity physics. */
  readonly effects: `spring(${string})`;
  /** Tactile press scale for floating glass/tonal capsules. */
  readonly pressScale: number;
  /** Sheet top corner radius in points (iOS 24 continuous, Android M3 28, HarmonyOS 24). */
  readonly sheetRadius: number;
  /** Grabber pill width in points (iOS 36, Android M3 32, HarmonyOS 40). */
  readonly grabberWidth: number;
}

const IOS_SPRING_PROFILE: MobileSpringProfile = {
  // Apple iOS Fluid Interfaces & Liquid Glass spring physics
  drawer: "spring(360, 34, 1)",
  sheet: "spring(380, 35, 1)",
  control: "spring(520, 36, 1)",
  effects: "spring(500, 44, 1)",
  pressScale: 0.95,
  sheetRadius: 24,
  grabberWidth: 36,
};

const ANDROID_M3E_SPRING_PROFILE: MobileSpringProfile = {
  // Google Material 3 Expressive spatial vs effects spring tokens
  drawer: "spring(420, 30, 1)",
  sheet: "spring(440, 32, 1)",
  control: "spring(520, 32, 1)",
  effects: "spring(520, 46, 1)",
  pressScale: 0.97,
  sheetRadius: 28,
  grabberWidth: 32,
};

const HARMONY_ARKUI_SPRING_PROFILE: MobileSpringProfile = {
  // HarmonyOS NEXT ArkUI interpolatingSpring responsive curves
  drawer: "spring(300, 32, 1)",
  sheet: "spring(320, 33, 1)",
  control: "spring(420, 34, 1)",
  effects: "spring(460, 42, 1)",
  pressScale: 0.96,
  sheetRadius: 24,
  grabberWidth: 40,
};

/** Returns the platform-authentic spring & geometry profile for the active OS. */
export function mobileSpringProfile(): MobileSpringProfile {
  switch (mobilePlatformProfile()) {
    case "ios":
      return IOS_SPRING_PROFILE;
    case "android":
      return ANDROID_M3E_SPRING_PROFILE;
    case "harmony":
      return HARMONY_ARKUI_SPRING_PROFILE;
    default:
      return IOS_SPRING_PROFILE;
  }
}

export interface MobileSpringNumeric {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

/** Parses the active platform's numeric spring parameters for `Animated.spring`. */
export function mobileSpringConfig(kind: MobileSpringKind = "control"): MobileSpringNumeric {
  const raw = mobileSpringProfile()[kind];
  const match = raw.match(/spring\(\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!match) return { stiffness: 360, damping: 34, mass: 1 };
  return {
    stiffness: Number(match[1]),
    damping: Number(match[2]),
    mass: match[3] ? Number(match[3]) : 1,
  };
}

/**
 * Returns GPU-composited transition props backed by NSH's native spring solver
 * (automatically falling back to instant transitions in headless tests and
 * stripping spatial `transform` under system Reduce Motion).
 */
export function mobileSpringTransition(
  property: string,
  kind: MobileSpringKind = "control",
): Pick<ViewStyle, "transitionProperty" | "transitionDuration" | "transitionTimingFunction"> {
  if (isHeadlessMotionSync()) return {};
  if (motionReduced()) {
    const filtered = property
      .split(",")
      .map(part => part.trim())
      .filter(part => part && part !== "transform")
      .join(", ");
    if (!filtered) return {};
    return {
      transitionProperty: filtered,
      transitionDuration: REDUCED_MOTION_FADE_MS,
      transitionTimingFunction: MOTION_EASE_STANDARD,
    };
  }
  return {
    transitionProperty: property,
    transitionTimingFunction: mobileSpringProfile()[kind],
  };
}

/**
 * Returns native Android Material 3 ripple props for touch controls.
 * Returns `undefined` on iOS/HarmonyOS/desktop so non-Android surfaces stay clean.
 */
export function mobileAndroidRipple(opts: { borderless?: boolean; accent?: boolean } = {}):
  | { color: string; borderless?: boolean; foreground?: boolean }
  | undefined {
  if (platform.os !== "android") return undefined;
  return {
    color: opts.accent ? palette().accentSoft : palette().borderStrong,
    borderless: Boolean(opts.borderless),
    foreground: true,
  };
}

/** True when backdrop blur shaders can run on the current mobile host. */
export function mobileBlurCapable(): boolean {
  const profile = mobilePlatformProfile();
  if (profile === "android") return false;
  return shadersAvailable();
}
