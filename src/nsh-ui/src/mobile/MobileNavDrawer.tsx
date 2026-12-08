// ChatGPT-style mobile left navigation drawer reusing OpenBitFun's chrome surface,
// `deviceTree()` projection, `SpaceShortcuts`, `sessionMenuItems`, and account row.
// Sessions are presented as a calm, borderless time-grouped list (`Needs you`,
// `Today`, `Yesterday`, `Previous 7 days`, `Older`) with zero desktop indentation.

import { Scroll, Text, View, effect, safeArea, signal, untracked, type JSX, type ViewRef } from "nsh";
import { accountDisplay } from "../accountDisplay";
import {
  SESSION_PAGE,
  deviceTree,
  loadWorkspaceSessions,
  newSessionHere,
  openSessionRow,
  sessionTarget,
} from "../deviceTree";
import { openGlobalSearchFromRef } from "../globalSearchStore";
import { tr, type MessageKey } from "../i18n";
import { superAgentUi } from "../productGates";
import { closeSpacePage } from "../spaceViewStore";
import {
  activeScene,
  activeSessionDevice,
  activeSessionId,
  activeWorkspaceId,
  deviceContext,
  navigateScene,
} from "../state";
import { newConversation } from "../superagentStore";
import { SurfaceContext, layout, palette, radii, space, textStyle } from "../theme";
import { StateMark } from "../ui/fleet";
import { Icon, type IconName } from "../ui/icons";
import {
  MOTION_DURATION,
  animateLayout,
  isHeadlessMotionSync,
  paintTransition,
  pressTransition,
  tactileActiveStyle,
} from "../ui/motion";
import { DropdownMenu, type DropdownMenuItem } from "../ui/overlays";
import { IconButton, focusRingStyle } from "../ui/primitives";
import { sessionMenuItems } from "../ui/sessionActions";
import { SpaceShortcuts, spaceShortcutActive } from "../ui/SpaceShortcuts";
import {
  mobileAndroidRipple,
  mobileSpringProfile,
  mobileSpringTransition,
} from "./mobilePlatform";
import { MobileSurface } from "./MobileSurface";
import {
  mobileContextSheetOpen,
  mobileGroupedSessions,
  mobileHaptics,
  type MobileSessionEntry,
  type MobileTimeBucketId,
} from "./mobileState";

function bucketLabelKey(id: MobileTimeBucketId): MessageKey {
  switch (id) {
    case "needs_you":
      return "state.needsYou";
    case "today":
      return "history.today";
    case "yesterday":
      return "history.yesterday";
    case "week":
      return "history.week";
    default:
      return "history.older";
  }
}

function DrawerNavItem(props: {
  icon: IconName;
  label: string;
  active?: boolean;
  accessibilityLabel: string;
  trailing?: JSX.Element;
  onPress: () => void;
}): JSX.Element {
  return (
    <View
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: Boolean(props.active) }}
      onPress={props.onPress}
      android={{ ripple: mobileAndroidRipple() }}
      activeStyle={tactileActiveStyle(mobileSpringProfile().pressScale)}
      focusVisibleStyle={focusRingStyle("chrome")}
      style={{
        minHeight: layout.touchTarget,
        paddingHorizontal: space.md,
        borderRadius: radii.md,
        borderCurve: "continuous",
        flexDirection: "row",
        alignItems: "center",
        gap: space.md,
        backgroundColor: props.active ? palette().chromeActive : "transparent",
        cursor: "pointer",
        userSelect: "none",
        ...mobileSpringTransition("transform, background-color", "control"),
      }}
    >
      <Icon name={props.icon} size={17} color={palette().chromeText} />
      <Text
        style={{
          ...textStyle("body", { color: palette().chromeText }),
          fontWeight: props.active ? "600" : "500",
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
      <If when={Boolean(props.trailing)}>{props.trailing}</If>
    </View>
  );
}

function DrawerSessionRow(props: {
  entry: MobileSessionEntry;
  multiWorkspace: boolean;
  multiDevice: boolean;
  onOpen: () => void;
}): JSX.Element {
  const menuOpen = signal(false);
  const menuAnchor = signal<ViewRef | null>(null);
  const active = () =>
    activeScene() === "sessions" &&
    activeSessionId() === props.entry.session.sessionId &&
    activeSessionDevice() === props.entry.device.deviceId;
  const subline = () => {
    if (props.multiDevice) return `${props.entry.workspace.name} · ${props.entry.device.name}`;
    if (props.multiWorkspace) return props.entry.workspace.name;
    return "";
  };

  const openRow = () => {
    mobileHaptics.impact("light");
    openSessionRow(
      props.entry.session.sessionId,
      props.entry.device.deviceId,
      props.entry.workspace.workspaceId,
    );
    props.onOpen();
  };

  const openMenu = () => {
    mobileHaptics.selection();
    menuOpen.set(true);
  };

  return (
    <View>
      <View
        style={{
          minHeight: subline() ? 48 : 44,
          paddingLeft: space.md,
          paddingRight: space.xs,
          paddingVertical: space.xs,
          borderRadius: radii.md,
          borderCurve: "continuous",
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          backgroundColor: active() ? palette().chromeActive : "transparent",
          ...paintTransition(MOTION_DURATION.fast),
        }}
      >
        <View
          role="button"
          accessibilityLabel={props.entry.session.title}
          accessibilityState={{ selected: active() }}
          onPress={openRow}
          onLongPress={openMenu}
          android={{ ripple: mobileAndroidRipple() }}
          activeStyle={tactileActiveStyle(0.98)}
          focusVisibleStyle={focusRingStyle("chrome")}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: space.sm,
            cursor: "pointer",
            userSelect: "none",
            ...mobileSpringTransition("transform", "control"),
          }}
        >
          <If when={props.entry.session.mark !== "idle"}>
            <StateMark state={props.entry.session.mark} size={12} />
          </If>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              style={{
                ...textStyle("body", { color: palette().chromeText }),
                fontWeight: active() ? "600" : "400",
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.entry.session.title}
            </Text>
            <If when={subline()}>
              {label => (
                <Text
                  style={{
                    ...textStyle("caption", { color: palette().chromeTextMuted }),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {label()}
                </Text>
              )}
            </If>
          </View>
        </View>
        <If when={active()}>
          <View ref={el => menuAnchor.set(el)} style={{ flexShrink: 0 }}>
            <IconButton
              icon="more"
              size="sm"
              surface="chrome"
              accessibilityLabel={`sidebar-session-actions-${props.entry.session.sessionId}`}
              style={{ width: 32, height: 32, borderRadius: 16 }}
              onPress={openMenu}
            />
          </View>
        </If>
      </View>
      <DropdownMenu
        open={menuOpen()}
        anchor={menuAnchor()}
        items={sessionMenuItems(
          sessionTarget(
            props.entry.session,
            props.entry.device.deviceId,
            props.entry.workspace.workspaceId,
          ),
        ) as ReadonlyArray<DropdownMenuItem>}
        onClose={() => menuOpen.set(false)}
      />
    </View>
  );
}

export interface MobileNavDrawerProps {
  width: number;
  onClose: () => void;
  accountAvatar: JSX.Element;
  cloudHistory?: JSX.Element;
  searchButtonRef?: (node: ViewRef | null) => void;
}

export function MobileNavDrawer(props: MobileNavDrawerProps): JSX.Element {
  const loadingMore = signal(false);
  let searchPillRef: ViewRef | null = null;
  let lastSessionCount = untracked(() => mobileGroupedSessions().reduce((acc, g) => acc + g.rows.length, 0));
  effect(() => {
    const nextCount = mobileGroupedSessions().reduce((acc, g) => acc + g.rows.length, 0);
    if (nextCount !== lastSessionCount) {
      lastSessionCount = nextCount;
      if (!isHeadlessMotionSync()) {
        animateLayout(undefined, "easeInEaseOut");
      }
    }
  });
  const multiDevice = () => deviceTree().length > 1;
  const totalWorkspaces = () => deviceTree().reduce((acc, node) => acc + node.workspaces.length, 0);
  const multiWorkspace = () => totalWorkspaces() > 1;
  const hasMoreSessions = () =>
    deviceTree().some(node => node.workspaces.some(ws => ws.sessions.length < ws.total));

  const startNewChat = () => {
    mobileHaptics.impact("light");
    props.onClose();
    if (superAgentUi() && activeScene() === "openbitfun") {
      newConversation();
      return;
    }
    const nodes = deviceTree();
    const wsId = activeWorkspaceId() ?? nodes[0]?.workspaces[0]?.workspaceId;
    const devId = deviceContext() || nodes[0]?.deviceId || "";
    if (wsId) {
      void newSessionHere(wsId, devId);
    } else {
      navigateScene("sessions");
    }
  };

  const loadMore = async () => {
    if (loadingMore()) return;
    loadingMore.set(true);
    try {
      if (!isHeadlessMotionSync()) animateLayout(undefined, "easeInEaseOut");
      const pending: Promise<unknown>[] = [];
      for (const node of deviceTree()) {
        for (const ws of node.workspaces) {
          if (ws.sessions.length < ws.total) {
            pending.push(loadWorkspaceSessions(node.deviceId, ws.workspaceId, ws.sessions.length + SESSION_PAGE));
          }
        }
      }
      await Promise.all(pending);
    } finally {
      loadingMore.set(false);
    }
  };

  return (
    <SurfaceContext.Provider value="chrome">
      <View
        role="navigation"
        accessibilityLabel="mobile-nav-drawer"
        style={{
          width: props.width,
          height: "100%",
          minHeight: 0,
          flexDirection: "column",
          paddingTop: safeArea().top + space.sm,
          paddingBottom: Math.max(space.md, safeArea().bottom + space.xs),
          backgroundColor: palette().chromeBg,
        }}
      >
        {/* Top Row: ChatGPT-style Search Pill + Circular New Chat Button */}
        <View
          style={{
            paddingHorizontal: space.md,
            paddingBottom: space.sm,
            flexDirection: "row",
            alignItems: "center",
            gap: space.sm,
            flexShrink: 0,
          }}
        >
          <MobileSurface
            viewRef={node => {
              searchPillRef = node;
              props.searchButtonRef?.(node);
            }}
            role="glassCapsule"
            accessibilityRole="button"
            accessibilityLabel="mobile-drawer-search"
            ripple
            onPress={() => {
              mobileHaptics.selection();
              void openGlobalSearchFromRef(searchPillRef).finally(() => props.onClose());
            }}
            activeStyle={tactileActiveStyle(mobileSpringProfile().pressScale)}
            focusVisibleStyle={focusRingStyle("chrome")}
            style={{
              flex: 1,
              minWidth: 0,
              height: 40,
              paddingHorizontal: space.md,
              borderRadius: 20,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: space.sm,
              cursor: "pointer",
              userSelect: "none",
              ...mobileSpringTransition("transform, opacity", "control"),
            }}
          >
            <Icon name="search" size={15} color={palette().chromeTextMuted} />
            <Text
              style={{
                ...textStyle("body", { color: palette().chromeTextMuted }),
                flex: 1,
                minWidth: 0,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {tr("nav.search")}
            </Text>
          </MobileSurface>
          <MobileSurface
            role="glassCapsule"
            accessibilityRole="button"
            accessibilityLabel="mobile-drawer-new-chat"
            ripple
            rippleBorderless
            onPress={startNewChat}
            activeStyle={tactileActiveStyle(mobileSpringProfile().pressScale)}
            focusVisibleStyle={focusRingStyle("chrome")}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              borderCurve: "continuous",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              userSelect: "none",
              ...mobileSpringTransition("transform, opacity", "control"),
            }}
          >
            <Icon name="edit" size={17} color={palette().chromeText} />
          </MobileSurface>
        </View>

        {/* Scrollable Destinations + Flat Time-Grouped Session History */}
        <Scroll
          smoothWheel
          scrollbar={true}
          accessibilityLabel="mobile-drawer-scroll"
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{
            paddingHorizontal: space.sm,
            paddingTop: space.xs,
            paddingBottom: space.xl,
            gap: space.xs,
          }}
        >
          <If when={superAgentUi()}>
            <DrawerNavItem
              icon="sparkles"
              label={tr("nav.superAgent")}
              active={activeScene() === "openbitfun"}
              accessibilityLabel="mobile-drawer-openbitfun"
              onPress={() => {
                mobileHaptics.selection();
                navigateScene("openbitfun");
                props.onClose();
              }}
            />
          </If>
          <DrawerNavItem
            icon="package"
            label={tr("nav.library")}
            active={activeScene() === "library" && !spaceShortcutActive()}
            accessibilityLabel="mobile-drawer-library"
            onPress={() => {
              mobileHaptics.selection();
              if (spaceShortcutActive()) closeSpacePage();
              navigateScene("library");
              props.onClose();
            }}
          />
          <DrawerNavItem
            icon="laptop"
            label={tr("tree.workspaces")}
            active={false}
            accessibilityLabel="mobile-drawer-devices"
            trailing={
              <Text style={{ ...textStyle("caption", { color: palette().chromeTextMuted, tabular: true }) }}>
                {String(deviceTree().reduce((acc, node) => acc + node.workspaces.length, 0))}
              </Text>
            }
            onPress={() => {
              mobileHaptics.selection();
              props.onClose();
              mobileContextSheetOpen.set(true);
            }}
          />

          <SpaceShortcuts onNavigate={props.onClose} />

          <If when={Boolean(props.cloudHistory)}>
            <View style={{ marginTop: space.sm }}>
              {props.cloudHistory}
            </View>
          </If>

          <View
            style={{
              height: 1,
              backgroundColor: palette().chromeBorder,
              marginHorizontal: space.sm,
              marginVertical: space.sm,
            }}
          />

          <If
            when={mobileGroupedSessions().length > 0}
            else={
              <DrawerNavItem
                icon="plus"
                label={tr("nav.newSession")}
                accessibilityLabel="mobile-drawer-empty-new-chat"
                onPress={startNewChat}
              />
            }
          >
            <Each of={mobileGroupedSessions()} key={group => group.id}>
              {group => (
                <View style={{ gap: space.hair, marginBottom: space.md }}>
                  <Text
                    style={{
                      ...textStyle("caption", {
                        color: group().id === "needs_you" ? palette().warning : palette().chromeTextMuted,
                      }),
                      fontWeight: group().id === "needs_you" ? "600" : "500",
                      paddingHorizontal: space.md,
                      paddingVertical: space.xs,
                    }}
                  >
                    {tr(bucketLabelKey(group().id))}
                  </Text>
                  <Each of={group().rows} key={row => row.key}>
                    {row => (
                      <DrawerSessionRow
                        entry={row()}
                        multiWorkspace={multiWorkspace()}
                        multiDevice={multiDevice()}
                        onOpen={props.onClose}
                      />
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </If>

          <If when={hasMoreSessions()}>
            <View
              role="button"
              accessibilityLabel="mobile-drawer-show-more"
              onPress={() => void loadMore()}
              activeStyle={tactileActiveStyle(0.98)}
              style={{
                height: layout.touchTarget,
                paddingHorizontal: space.md,
                borderRadius: radii.md,
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text style={textStyle("caption", { color: palette().chromeTextMuted })}>
                {loadingMore() ? tr("common.loading") : tr("history.showMore")}
              </Text>
            </View>
          </If>
        </Scroll>

        {/* Pinned Bottom Account Row -> Settings */}
        <View
          style={{
            flexShrink: 0,
            borderTopWidth: 1,
            borderColor: palette().chromeBorder,
            paddingHorizontal: space.sm,
            paddingTop: space.sm,
          }}
        >
          <View
            role="button"
            accessibilityLabel="phone-account"
            onPress={() => {
              mobileHaptics.selection();
              navigateScene("settings");
              props.onClose();
            }}
            android={{ ripple: mobileAndroidRipple() }}
            activeStyle={tactileActiveStyle(mobileSpringProfile().pressScale)}
            focusVisibleStyle={focusRingStyle("chrome")}
            style={{
              minHeight: layout.touchTarget + space.xs,
              paddingHorizontal: space.sm,
              borderRadius: radii.lg,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: space.md,
              cursor: "pointer",
              userSelect: "none",
              ...mobileSpringTransition("transform, background-color", "control"),
            }}
          >
            {props.accountAvatar}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={{
                  ...textStyle("body", { color: palette().chromeText }),
                  fontWeight: "500",
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {accountDisplay().identity?.displayName || tr("nav.settings")}
              </Text>
              <If when={Boolean(accountDisplay().identity?.displayName)}>
                <Text
                  style={{
                    ...textStyle("caption", { color: palette().chromeTextMuted }),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {tr("nav.settings")}
                </Text>
              </If>
            </View>
            <Icon name="more" size={16} color={palette().chromeTextMuted} />
          </View>
        </View>
      </View>
    </SurfaceContext.Provider>
  );
}
