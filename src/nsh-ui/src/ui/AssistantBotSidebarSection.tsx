import { effect, signal, Text, View, type JSX } from "nsh";
import { UiTheme } from "../../../../design-system/packages/nsh-ui/src/appearance";
import { NavigationHeading } from "../../../../design-system/packages/nsh-ui/src/navigation";
import {
  activeBotTopic,
  botActiveTab,
  botAssistants,
  botInboxUnread,
  botPendingApprovals,
  botPrimaryAssistantId,
  botSupported,
  botTopics,
  createBotGroupTopic,
  ensureAssistantBotBootstrapped,
  openAssistantBotChat,
  openAssistantBotInbox,
  openAssistantBotTopic,
} from "../assistantBotStore";
import { activeScene, openLibrary } from "../state";
import { componentChromeAppearance, layout, palette, radii, space, textSize } from "../theme";
import { Badge, Button, FieldInput, IconButton } from "./primitives";
import { SidebarRow } from "./SidebarRow";
import { AssistantAvatar, assistantAvatarPreset } from "./studio";

const sidebarGroupOpen = signal(false);
const sidebarGroupDraft = signal("");

export function AssistantBotSidebarSection(props: { onNavigate?: () => void }): JSX.Element {
  effect(() => {
    void ensureAssistantBotBootstrapped();
  });

  const groupTopics = () => botTopics().filter(t => t.kind === "group_chat");
  const inboxCount = () => botInboxUnread() + botPendingApprovals().length;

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
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.hair }}>
                <IconButton
                  icon="plus"
                  size="xs"
                  surface="chrome"
                  tooltip="新建助理群聊"
                  accessibilityLabel="sidebar-bot-new-group"
                  onPress={() => sidebarGroupOpen.update(v => !v)}
                />
                <IconButton
                  icon="settings"
                  size="xs"
                  surface="chrome"
                  tooltip="管理助理人设与设置"
                  accessibilityLabel="sidebar-bot-manage"
                  onPress={() => {
                    openLibrary("assistants");
                    props.onNavigate?.();
                  }}
                />
              </View>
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
                  label="创建群聊"
                  size="sm"
                  variant="primary"
                  accessibilityLabel="sidebar-bot-group-confirm"
                  onPress={() => void handleCreateGroup()}
                />
              </View>
            </View>
          </If>

          <SidebarRow
            label="收件箱"
            icon="inbox"
            accessibilityLabel="sidebar-bot-inbox"
            active={activeScene() === "assistant-bot" && botActiveTab() === "inbox"}
            trailing={
              <If when={inboxCount() > 0}>
                <Badge label={String(inboxCount())} />
              </If>
            }
            onPress={() => {
              void openAssistantBotInbox();
              props.onNavigate?.();
            }}
          />

          <Each of={botAssistants()} key={a => a.id}>
            {asst => (
              <SidebarRow
                label={asst().name}
                accessibilityLabel={`sidebar-bot-contact-${asst().id}`}
                tooltip={`${asst().name} · ${asst().role || "唯一主聊"}`}
                active={
                  activeScene() === "assistant-bot" &&
                  botActiveTab() !== "inbox" &&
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
                trailing={
                  <If when={asst().defaultEngine.kind === "acp_agent"}>
                    <Text style={{ color: palette().chromeTextMuted, fontSize: textSize(10) }}>
                      ACP
                    </Text>
                  </If>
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
                tooltip={`群聊 · ${topic().memberAssistantIds.length} 位助理`}
                active={
                  activeScene() === "assistant-bot" &&
                  botActiveTab() !== "inbox" &&
                  activeBotTopic()?.id === topic().id
                }
                onPress={() => {
                  void openAssistantBotTopic(topic().id);
                  props.onNavigate?.();
                }}
              />
            )}
          </Each>
        </View>
      </UiTheme.Provider>
    </If>
  );
}
