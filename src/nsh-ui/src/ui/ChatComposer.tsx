import { View, type JSX, type ViewRef } from "nsh";
import { ChatComposer as SharedChatComposer } from "../../../../design-system/packages/nsh-ui/src/flowChat";
import { designTokens } from "../generated/designTokens";
import { MobileSurface } from "../mobile/MobileSurface";
import { mobileSpringTransition } from "../mobile/mobilePlatform";
import { designControlColors, elevationShadow, palette, radii, space } from "../theme";
import { MOTION_DURATION, paintTransition } from "./motion";
import { phoneGlassStyle } from "./phone/PhoneMaterial";
import { nativeIOSPhone } from "./phone/phoneTokens";

export const chatComposerMetrics = designTokens.metrics.chatComposer;
export const CHAT_COMPOSER_MAX_LINES = 5;

export function ChatComposer(props: {
  editor: JSX.Element;
  startActions: JSX.Element;
  endActions: JSX.Element;
  /** Detached leading control (ChatGPT-style circular "+" button) rendered outside the pill on phone. */
  leadingExternal?: JSX.Element;
  /** Compact mobile pill presentation (`borderRadius: 24`, single-row inline actions). */
  pill?: boolean;
  attachmentStrip?: JSX.Element;
  contextBar?: JSX.Element;
  cardRef?: (view: ViewRef | null) => void;
  dragging?: boolean;
  compact?: boolean;
}) {
  const glass = nativeIOSPhone();
  return (
    <If
      when={Boolean(props.pill)}
      else={
        <SharedChatComposer
          surfaceRef={props.cardRef}
          testID="chat-composer-surface"
          layout={props.compact ? "compact" : "expanded"}
          dragging={props.dragging}
          editor={props.editor}
          startActions={props.startActions}
          endActions={props.endActions}
          attachmentStrip={props.attachmentStrip}
          contextBar={props.contextBar}
          paint={{ surface: palette().panelRaised, border: designControlColors()?.composerBorder ?? palette().border,
            hoverBorder: palette().borderStrong, focusBorder: palette().border,
            dragFill: palette().accentSoft, dragBorder: palette().accent, shadow: palette().shadowComposer }}
          style={[paintTransition(MOTION_DURATION.fast),
            { borderRadius: radii.xl + space.xs },
            props.contextBar != null ? { minHeight: chatComposerMetrics.expandedHeight - space.md } : undefined,
            glass ? {
              ...phoneGlassStyle,
              borderRadius: space.xxl,
              ...(props.dragging ? {} : { borderWidth: 0 }),
              boxShadow: elevationShadow(1, { focused: true }),
              overflow: "visible",
            } : undefined]}
        />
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
                  borderWidth: 1,
                  borderColor: palette().accent,
                  backgroundColor: palette().accentSoft,
                }
              : {}),
            ...mobileSpringTransition("transform, border-color, background-color", "control"),
          }}
          focusVisibleStyle={{ borderColor: props.dragging ? palette().accent : palette().borderStrong }}
        >
          {props.contextBar}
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
