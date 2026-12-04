import { View, type JSX, type ViewRef } from "nsh";
import { designTokens } from "../generated/designTokens";
import { MobileSurface } from "../mobile/MobileSurface";
import { mobileSpringTransition } from "../mobile/mobilePlatform";
import { designControlColors, palette, space } from "../theme";
import { MOTION_DURATION, paintTransition } from "./motion";

export const chatComposerMetrics = designTokens.metrics.chatComposer;
export const CHAT_COMPOSER_MAX_LINES = 5;
const metrics = chatComposerMetrics;
const border = metrics.borderWidth;

export function ChatComposer(props: {
  editor: JSX.Element;
  startActions: JSX.Element;
  endActions: JSX.Element;
  /** Detached leading control (ChatGPT-style circular "+" button) rendered outside the pill on phone. */
  leadingExternal?: JSX.Element;
  /** Compact mobile pill presentation (`borderRadius: 24`, single-row inline actions). */
  pill?: boolean;
  attachmentStrip?: JSX.Element;
  cardRef?: (view: ViewRef | null) => void;
  dragging?: boolean;
}) {
  return (
    <If
      when={Boolean(props.pill)}
      else={
        <View
          ref={node => props.cardRef?.(node)}
          testID="chat-composer-surface"
          style={{
            flexDirection: "column",
            width: "100%",
            minWidth: 0,
            boxSizing: "border-box",
            gap: space.sm,
            paddingHorizontal: metrics.expandedPadding,
            paddingVertical: metrics.expandedPadding,
            borderRadius: metrics.radius,
            borderCurve: "continuous",
            borderWidth: border,
            borderColor: props.dragging ? palette().accent : designControlColors()?.composerBorder ?? palette().border,
            backgroundColor: props.dragging ? palette().accentSoft : palette().panelRaised,
            boxShadow: palette().shadowComposer,
            overflow: "hidden",
            ...paintTransition(MOTION_DURATION.fast),
          }}
          hoverStyle={{ borderColor: props.dragging ? palette().accent : palette().borderStrong }}
          focusWithinStyle={{ borderColor: props.dragging ? palette().accent : palette().border }}
        >
          <View style={{ minWidth: 0, padding: metrics.editorPadding }}>
            {props.attachmentStrip}
            {props.editor}
          </View>
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: metrics.expandedGap,
            minWidth: 0,
          }}>
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center" }}>
              {props.startActions}
            </View>
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
              {props.endActions}
            </View>
          </View>
        </View>
      }
    >
      <View
        ref={node => props.cardRef?.(node)}
        testID="chat-composer-surface"
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          width: "100%",
          minWidth: 0,
          gap: space.sm,
        }}
      >
        <If when={Boolean(props.leadingExternal)}>
          <View style={{ flexShrink: 0, marginBottom: 0 }}>{props.leadingExternal}</View>
        </If>
        <MobileSurface
          role="glassCapsule"
          iosBackdropMaterial="thin"
          androidElevation={3}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 44,
            boxSizing: "border-box",
            flexDirection: "column",
            gap: space.xs,
            paddingLeft: space.lg,
            paddingRight: space.chip,
            paddingVertical: space.chip,
            borderRadius: 22,
            borderCurve: "continuous",
            ...(props.dragging
              ? {
                  borderWidth: border,
                  borderColor: palette().accent,
                  backgroundColor: palette().accentSoft,
                }
              : {}),
            ...mobileSpringTransition("transform, border-color, background-color", "control"),
          }}
          focusVisibleStyle={{ borderColor: props.dragging ? palette().accent : palette().borderStrong }}
        >
          {props.attachmentStrip}
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              gap: space.xs,
              minWidth: 0,
            }}
          >
            <If when={!props.leadingExternal}>
              <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center" }}>
                {props.startActions}
              </View>
            </If>
            <View
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: 32,
                justifyContent: "center",
                paddingVertical: 3,
              }}
            >
              {props.editor}
            </View>
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
              {props.endActions}
            </View>
          </View>
        </MobileSurface>
      </View>
    </If>
  );
}
