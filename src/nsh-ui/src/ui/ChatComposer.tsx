import { effect, untracked, View, type JSX, type ViewRef } from "nsh";
import { ChatComposer as SharedChatComposer } from "../../../../design-system/packages/nsh-ui/src/flowChat";
import { designTokens } from "../generated/designTokens";
import { MobileSurface } from "../mobile/MobileSurface";
import { mobileSpringTransition } from "../mobile/mobilePlatform";
import { designControlColors, elevationShadow, palette, radii, space } from "../theme";
import { MOTION_DURATION, animateLayout, isHeadlessMotionSync, paintTransition } from "./motion";
import { phoneGlassStyle } from "./phone/PhoneMaterial";
import { nativeIOSPhone } from "./phone/phoneTokens";

export const chatComposerMetrics = designTokens.metrics.chatComposer;
export const CHAT_COMPOSER_MAX_LINES = 5;

export function ChatComposer(props: {
  editor: JSX.Element;
  startActions: JSX.Element;
  endActions: JSX.Element;
  /** Compact mobile pill presentation (`borderRadius: 24` single-row pill, expanding seamlessly to a unified 2-row card). */
  pill?: boolean;
  /** True when the mobile composer should present its 2-row full-width editor + bottom action bar layout. */
  expanded?: boolean;
  attachmentStrip?: JSX.Element;
  contextBar?: JSX.Element;
  cardRef?: (view: ViewRef | null) => void;
  dragging?: boolean;
  compact?: boolean;
}) {
  const glass = nativeIOSPhone();
  const pillExpanded = () => Boolean(props.expanded || props.contextBar != null);
  let lastExpanded = untracked(pillExpanded);
  effect(() => {
    const next = pillExpanded();
    if (next !== lastExpanded) {
      lastExpanded = next;
      if (props.pill && !isHeadlessMotionSync()) {
        animateLayout(undefined, "spring");
      }
    }
  });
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
      <MobileSurface
        viewRef={node => props.cardRef?.(node)}
        testID="chat-composer-surface"
        role="glassCapsule"
        iosBackdropMaterial="thin"
        androidElevation={3}
        style={{
          width: "100%",
          minWidth: 0,
          minHeight: pillExpanded() ? 86 : 48,
          boxSizing: "border-box",
          display: "grid",
          alignItems: "center",
          columnGap: space.sm,
          rowGap: pillExpanded() ? space.xs : 0,
          gridTemplateColumns: "auto minmax(0, 1fr) auto",
          gridTemplateRows: pillExpanded() ? "auto minmax(34px, auto)" : "minmax(34px, auto)",
          paddingLeft: pillExpanded() ? 10 : 7,
          paddingRight: pillExpanded() ? 10 : 7,
          paddingTop: pillExpanded() ? 10 : 7,
          paddingBottom: 7,
          borderRadius: pillExpanded() ? 22 : 24,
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
        {/* Keep the editor mounted in the same slot as controls shift between 1-row pill and 2-row card. */}
        <View
          style={{
            minWidth: 0,
            gridRow: 1,
            gridColumn: pillExpanded() ? "1 / 4" : 2,
            alignSelf: pillExpanded() ? "stretch" : "center",
            justifyContent: "center",
            gap: pillExpanded() ? space.xs : 0,
            paddingHorizontal: pillExpanded() ? 4 : 0,
          }}
        >
          {props.contextBar}
          {props.attachmentStrip}
          {props.editor}
        </View>
        <View
          style={{
            gridRow: pillExpanded() ? 2 : 1,
            gridColumn: 1,
            justifySelf: "start",
            flexDirection: "row",
            alignItems: "center",
          }}
        >
          {props.startActions}
        </View>
        <View
          style={{
            gridRow: pillExpanded() ? 2 : 1,
            gridColumn: 3,
            justifySelf: "end",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
          }}
        >
          {props.endActions}
        </View>
      </MobileSurface>
    </If>
  );
}
