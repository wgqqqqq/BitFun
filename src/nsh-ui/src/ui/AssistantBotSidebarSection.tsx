import { effect, signal, Text, View, type JSX } from "nsh";
import { UiTheme } from "../../../../design-system/packages/nsh-ui/src/appearance";
import { NavigationHeading } from "../../../../design-system/packages/nsh-ui/src/navigation";
import {
  activeBotTopic,
  botAssistants,
  botAttentionBadge,
  botInboxNotifications,
  botNotificationsOpen,
  botPendingApprovals,
  botPrimaryAssistantId,
  botSupported,
  botTopicActive,
  botTopics,
  createBotGroupTopic,
  decideBotApproval,
  ensureAssistantBotBootstrapped,
  markBotInboxRead,
  openAssistantBotChat,
  openAssistantBotTopic,
} from "../assistantBotStore";
import { activeScene } from "../state";
import { componentChromeAppearance, layout, palette, radii, space, textSize } from "../theme";
import { Badge, Button, FieldInput, IconButton } from "./primitives";
import { SidebarRow } from "./SidebarRow";
import { AssistantAvatar, assistantAvatarPreset } from "./studio";

const sidebarGroupOpen = signal(false);
const sidebarGroupDraft = signal("");

/**
 * Lightweight Assistant Contacts & Group Chats section integrated directly into
 * OpenBitFun's existing sidebar above `Workspaces`. Clicking any contact opens its
 * unique primary chat right inside OpenBitFun's unified conversation workspace.
 */
export function AssistantBotSidebarSection(props: { onNavigate?: () => void }): JSX.Element {
  effect(() => {
    void ensureAssistantBotBootstrapped();
  });

  const groupTopics = () => botTopics().filter(t => t.kind === "group_chat");

  const handleCreateGroup = async () => {
    const title = sidebarGroupDraft().trim();
    const owner = botPrimaryAssistantId() ?? botAssistants()[0]?.id;
    if (!title || !owner) return;
    const members = botAssistants().map(a => a.id);
    sidebarGroupDraft.set("");
    sidebarGroupOpen.set(false);
    const created = await createBotGroupTopic(title, owner, members);
    if (created) {
      await openAssistantBotTopic(created.id);
      props.onNavigate?.();
    }
  };

  return (
    <If when={botSupported() && botAssistants().length > 0}>
      <UiTheme.Provider value={componentChromeAppearance()}>
        <View
          accessibilityLabel="sidebar-assistant-bots"
          style={{ gap: layout.navItemGap, marginBottom: space.md }}
        >
          <NavigationHeading
            label="助理"
            actions={
              <IconButton
                icon="plus"
                size="xs"
                surface="chrome"
                tooltip="新建助理群聊"
                accessibilityLabel="sidebar-bot-new-group"
                onPress={() => sidebarGroupOpen.update(v => !v)}
              />
            }
          />

          <If when={sidebarGroupOpen()}>
            <View
              style={{
                padding: space.xs,
                gap: space.xs,
                borderRadius: radii.sm,
                backgroundColor: palette().panelRaised,
                borderWidth: 1,
                borderColor: palette().chromeBorder,
              }}
            >
              <FieldInput
                value={sidebarGroupDraft()}
                onChange={event => sidebarGroupDraft.set(event.value)}
                onSubmit={() => void handleCreateGroup()}
                placeholder="输入群聊名称..."
                accessibilityLabel="sidebar-bot-group-input"
                style={{
                  color: palette().text,
                  placeholderColor: palette().textMuted,
                  backgroundColor: palette().inputBg,
                  borderColor: palette().border,
                }}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.xs }}>
                <Button
                  label="取消"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel="sidebar-bot-group-cancel"
                  onPress={() => {
                    sidebarGroupDraft.set("");
                    sidebarGroupOpen.set(false);
                  }}
                />
                <Button
                  label="创建"
                  size="sm"
                  variant="primary"
                  accessibilityLabel="sidebar-bot-group-confirm"
                  onPress={() => void handleCreateGroup()}
                />
              </View>
            </View>
          </If>

          <Each of={botAssistants()} key={a => a.id}>
            {asst => (
              <SidebarRow
                label={asst().name}
                accessibilityLabel={`sidebar-bot-contact-${asst().id}`}
                tooltip={asst().role || asst().name}
                active={
                  activeScene() === "sessions" &&
                  botTopicActive() &&
                  (activeBotTopic()?.id === asst().primaryTopicId ||
                    (activeBotTopic()?.kind === "primary_chat" &&
                      activeBotTopic()?.ownerAssistantId === asst().id))
                }
                leading={
                  <AssistantAvatar
                    avatar={assistantAvatarPreset(asst().avatar)}
                    size={space.lg}
                    testID={`sidebar-bot-avatar-${asst().id}`}
                  />
                }
                onPress={() => {
                  void openAssistantBotChat(asst().id);
                  props.onNavigate?.();
                }}
              />
            )}
          </Each>

          <Each of={groupTopics()} key={t => t.id}>
            {topic => (
              <SidebarRow
                label={topic().title}
                icon="hash"
                accessibilityLabel={`sidebar-bot-group-${topic().id}`}
                tooltip={`${topic().memberAssistantIds.length} 位助理`}
                active={
                  activeScene() === "sessions" &&
                  botTopicActive() &&
                  activeBotTopic()?.id === topic().id
                }
                onPress={() => {
                  void openAssistantBotTopic(topic().id);
                  props.onNavigate?.();
                }}
              />
            )}
          </Each>

          {/* Unified notifications & approvals disclosure (only surfaced when items exist) */}
          <If when={botAttentionBadge() > 0 || botNotificationsOpen()}>
            <SidebarRow
              label="通知与审批"
              icon="inbox"
              accessibilityLabel="sidebar-bot-attention"
              active={botNotificationsOpen()}
              trailing={
                <If when={botAttentionBadge() > 0}>
                  <Badge label={String(botAttentionBadge())} />
                </If>
              }
              onPress={() => botNotificationsOpen.update(v => !v)}
            />
          </If>

          <If when={botNotificationsOpen()}>
            <View
              accessibilityLabel="sidebar-bot-attention-panel"
              style={{
                padding: space.sm,
                borderRadius: radii.sm,
                backgroundColor: palette().panelRaised,
                borderWidth: 1,
                borderColor: palette().chromeBorder,
                gap: space.xs,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: palette().textMuted, fontSize: textSize(11), fontWeight: "600" }}>
                  待处理事项
                </Text>
                <Button
                  label="全部已读"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel="bot-attention-mark-read"
                  onPress={() => void markBotInboxRead()}
                />
              </View>
              <Each of={botPendingApprovals()} key={a => a.approvalId}>
                {appr => (
                  <View style={{ gap: space.hair, paddingTop: space.hair }}>
                    <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "500" }}>
                      {appr().title}
                    </Text>
                    <View style={{ flexDirection: "row", gap: space.xs }}>
                      <Button
                        label="批准"
                        size="sm"
                        variant="primary"
                        accessibilityLabel={`sidebar-approve-${appr().approvalId}`}
                        onPress={() => void decideBotApproval(appr(), true)}
                      />
                      <Button
                        label="拒绝"
                        size="sm"
                        variant="secondary"
                        accessibilityLabel={`sidebar-deny-${appr().approvalId}`}
                        onPress={() => void decideBotApproval(appr(), false)}
                      />
                    </View>
                  </View>
                )}
              </Each>
              <Each of={botInboxNotifications().filter(n => !n.readState.read)} key={n => n.notificationId}>
                {notif => (
                  <View
                    role="button"
                    onPress={() => {
                      void openAssistantBotTopic(notif().topicId);
                      props.onNavigate?.();
                    }}
                    style={{ paddingVertical: space.hair, cursor: "pointer" }}
                  >
                    <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                      {notif().title}
                    </Text>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(11), numberOfLines: 1 }}>
                      {notif().summary}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </UiTheme.Provider>
    </If>
  );
}
