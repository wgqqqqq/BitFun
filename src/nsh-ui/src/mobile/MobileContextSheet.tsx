// Unified mobile Context & Workspace switcher sheet (opened from the centered top
// pill or the drawer's Devices & Workspaces entry). Preserves every desktop device
// and workspace action (switch workspace, new session, new workspace, SSH/terminal,
// device overflow menu, workspace overflow menu) inside a clean native pageSheet.

import { Scroll, Text, View, signal, type JSX, type ViewRef } from "nsh";
import {
  deviceCanCreateWorkspace,
  deviceMenuItems,
  newWorkspaceOn,
} from "../deviceActions";
import {
  deviceTree,
  newSessionHere,
  remoteWorkspaceHost,
  workspaceTarget,
  type DeviceTreeNode,
  type DeviceTreeWorkspace,
} from "../deviceTree";
import { tr } from "../i18n";
import {
  activeSessionId,
  activeWorkspaceId,
  deviceContext,
  navigateScene,
  selectWorkspace,
} from "../state";
import { layout, palette, radii, space, textStyle, touchSlop } from "../theme";
import { DeviceBadge, StateMark, deviceException } from "../ui/fleet";
import { Icon } from "../ui/icons";
import { tactileActiveStyle } from "../ui/motion";
import { DropdownMenu, type DropdownMenuItem } from "../ui/overlays";
import { Button, IconButton, focusRingStyle } from "../ui/primitives";
import { InsetGroup, InsetRow, StudioSection } from "../ui/studio";
import { defaultWorkspaceIcon, workspaceGlyphIcon, workspaceMenuItems } from "../ui/workspaceActions";
import { mobileAndroidRipple, mobileSpringProfile, mobileSpringTransition } from "./mobilePlatform";
import { MobileSheet } from "./MobileSheet";
import { mobileContextSheetOpen, mobileHaptics } from "./mobileState";

function MobileWorkspaceRow(props: {
  device: DeviceTreeNode;
  workspace: DeviceTreeWorkspace;
  first: boolean;
  onClose: () => void;
}): JSX.Element {
  const menuOpen = signal(false);
  const menuAnchor = signal<ViewRef | null>(null);
  const selected = () =>
    activeWorkspaceId() === props.workspace.workspaceId &&
    deviceContext() === props.device.deviceId;
  const host = () => remoteWorkspaceHost(props.workspace);
  const iconName = () => workspaceGlyphIcon(props.workspace.iconGlyph, defaultWorkspaceIcon(props.workspace, false));

  const openHere = () => {
    mobileHaptics.selection();
    selectWorkspace(props.workspace.workspaceId, { deviceId: props.device.deviceId });
    navigateScene("sessions");
    props.onClose();
  };

  return (
    <View>
      <InsetRow
        first={props.first}
        leading={<Icon name={iconName()} size={16} color={selected() ? palette().accent : palette().textMuted} />}
        label={props.workspace.name}
        detail={host() ? `${host()} · ${props.workspace.rootPath}` : props.workspace.rootPath}
        selected={selected()}
        accessibilityLabel={`mobile-context-workspace-${props.workspace.workspaceId}`}
        onPress={openHere}
        trailing={
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
            <If when={selected()}>
              <Icon name="check" size={16} color={palette().accent} />
            </If>
            <View ref={el => menuAnchor.set(el)}>
              <IconButton
                icon="more"
                size="sm"
                accessibilityLabel={`mobile-context-workspace-actions-${props.workspace.workspaceId}`}
                style={{ width: 32, height: 32, borderRadius: 16 }}
                onPress={() => {
                  mobileHaptics.selection();
                  menuOpen.update(v => !v);
                }}
              />
            </View>
          </View>
        }
      />
      <DropdownMenu
        open={menuOpen()}
        anchor={menuAnchor()}
        items={workspaceMenuItems(workspaceTarget(props.device, props.workspace)) as ReadonlyArray<DropdownMenuItem>}
        onClose={() => menuOpen.set(false)}
      />
    </View>
  );
}

function MobileDeviceSection(props: {
  device: DeviceTreeNode;
  singleDevice: boolean;
  onClose: () => void;
}): JSX.Element {
  const menuOpen = signal(false);
  const menuAnchor = signal<ViewRef | null>(null);
  const createGate = () => deviceCanCreateWorkspace(props.device);
  const exception = () => deviceException(props.device.state);
  const items = () => deviceMenuItems(props.device);

  return (
    <StudioSection
      title={props.singleDevice ? tr("tree.workspaces") : props.device.name}
      trailing={
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <If when={props.device.rollup}>
            {mark => <StateMark state={mark()} size={12} />}
          </If>
          <If when={!props.singleDevice && Boolean(exception())}>
            <DeviceBadge
              name=""
              kind={props.device.kind}
              exception={exception()}
            />
          </If>
          <If when={createGate().allowed}>
            <IconButton
              icon="folder-plus"
              size="sm"
              accessibilityLabel={`mobile-device-new-workspace-${props.device.deviceId}`}
              tooltip={tr("nav.newWorkspace")}
              style={{ width: 32, height: 32, borderRadius: 16 }}
              onPress={() => {
                props.onClose();
                void newWorkspaceOn(props.device);
              }}
            />
          </If>
          <If when={items().length > 0}>
            <View ref={el => menuAnchor.set(el)}>
              <IconButton
                icon="more"
                size="sm"
                accessibilityLabel={`mobile-device-actions-${props.device.deviceId}`}
                style={{ width: 32, height: 32, borderRadius: 16 }}
                onPress={() => menuOpen.update(v => !v)}
              />
            </View>
          </If>
        </View>
      }
    >
      <If
        when={props.device.workspaces.length > 0}
        else={
          <InsetGroup>
            <InsetRow
              first
              icon="folder-plus"
              label={tr("nav.newWorkspace")}
              tone="muted"
              onPress={createGate().allowed ? () => {
                props.onClose();
                void newWorkspaceOn(props.device);
              } : undefined}
            />
          </InsetGroup>
        }
      >
        <InsetGroup>
          <Each of={props.device.workspaces} key={ws => `${props.device.deviceId}/${ws.workspaceId}`}>
            {(ws, idx) => (
              <MobileWorkspaceRow
                device={props.device}
                workspace={ws()}
                first={idx() === 0}
                onClose={props.onClose}
              />
            )}
          </Each>
        </InsetGroup>
      </If>
      <DropdownMenu
        open={menuOpen()}
        anchor={menuAnchor()}
        items={items()}
        onClose={() => menuOpen.set(false)}
      />
    </StudioSection>
  );
}

/** Modal pageSheet for switching devices, workspaces, or creating a fresh session/workspace. */
export function MobileContextSheet(): JSX.Element {
  const close = () => mobileContextSheetOpen.set(false);
  const nodes = () => deviceTree();
  const singleDevice = () => nodes().length === 1;

  const startNewInActive = () => {
    const wsId = activeWorkspaceId() ?? nodes()[0]?.workspaces[0]?.workspaceId;
    const devId = deviceContext() || nodes()[0]?.deviceId || "";
    close();
    if (wsId) {
      mobileHaptics.impact("light");
      void newSessionHere(wsId, devId);
    } else if (activeSessionId()) {
      navigateScene("sessions");
    }
  };

  return (
    <MobileSheet
      open={mobileContextSheetOpen()}
      onClose={close}
      accessibilityLabel="mobile-context-sheet"
      detents={["medium", "large"]}
      maxHeightRatio={0.84}
    >
      <View
        style={{
          paddingHorizontal: layout.phoneGutter,
          paddingBottom: space.md,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
          flexShrink: 0,
        }}
      >
        <Text style={{ ...textStyle("sectionTitle"), fontWeight: "600", flex: 1 }}>
          {tr("tree.workspaces")}
        </Text>
        <Button
          label={tr("nav.newSession")}
          variant="secondary"
          size="sm"
          accessibilityLabel="mobile-context-quick-new"
          style={{ height: layout.touchTarget, borderRadius: radii.pill }}
          onPress={startNewInActive}
        />
        <View
          role="button"
          accessibilityLabel="mobile-context-close"
          hitSlop={touchSlop(34)}
          android={{ ripple: mobileAndroidRipple({ borderless: true }) }}
          onPress={() => {
            mobileHaptics.selection();
            close();
          }}
          activeStyle={tactileActiveStyle(mobileSpringProfile().pressScale)}
          focusVisibleStyle={focusRingStyle()}
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            borderCurve: "continuous",
            backgroundColor: palette().surfaceSubtle,
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            userSelect: "none",
            ...mobileSpringTransition("transform, opacity", "control"),
          }}
        >
          <Icon name="close" size={16} color={palette().textSecondary} />
        </View>
      </View>

      <Scroll
        smoothWheel
        scrollbar={true}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: layout.phoneGutter,
          paddingBottom: space.xxl,
          gap: space.xl,
        }}
      >
        <Each of={nodes()} key={node => node.deviceId}>
          {node => (
            <MobileDeviceSection
              device={node()}
              singleDevice={singleDevice()}
              onClose={close}
            />
          )}
        </Each>
      </Scroll>
    </MobileSheet>
  );
}
