import { type JSX, type ViewStyle } from "nsh";
import { MobileSurface, type MobileSurfaceRole } from "../../mobile/MobileSurface";

export const phoneGlassStyle = {
  glassEffect: "regular",
  backdropFilter: "blur(24px)",
  borderCurve: "continuous",
} satisfies ViewStyle;

export type PhoneMaterialTone = "canvas" | "chrome" | "surface" | "overlay";

interface PhoneMaterialProps {
  tone?: PhoneMaterialTone;
  style?: ViewStyle;
  accessibilityLabel?: string;
  testID?: string;
  children?: JSX.Element;
}

function mapToneToRole(tone: PhoneMaterialTone): MobileSurfaceRole {
  switch (tone) {
    case "canvas":
      return "canvas";
    case "surface":
      return "glassCapsule";
    case "overlay":
      return "sheet";
    default:
      return "glassChrome";
  }
}

/**
 * Legacy phone material adapter delegating to `MobileSurface` so every mobile
 * surface shares the same native iOS 26 Liquid Glass / Android M3 / HarmonyOS
 * ArkUI BackdropBlur material policy.
 */
export function PhoneMaterial(props: PhoneMaterialProps): JSX.Element {
  return (
    <MobileSurface
      role={mapToneToRole(props.tone ?? "chrome")}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      style={props.style}
    >
      {props.children}
    </MobileSurface>
  );
}
