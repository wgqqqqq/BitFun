import { computed, openUrl, Scroll, signal, Text, untracked, View, type JSX, type ViewRef } from "nsh";
import { TextView } from "nsh/base";
import {
  ChatComposerContext,
  FlowChatRuntimeStatus,
  ThinkingBlock,
} from "../../../../design-system/packages/nsh-ui/src/flowChat";
import { ToolCardSurface, TurnNotice } from "../../../../design-system/packages/nsh-ui/src/conversation";
import { ToolCard } from "../../../../design-system/packages/nsh-ui/src/toolCard";
import {
  activeBotTasks,
  activeBotTopic,
  activeTopicCombinedMessages,
  botAssistants,
  botDesktopAutomationActive,
  botDevices,
  botDraftInput,
  botError,
  botLiveStreaming,
  botLiveStreamText,
  botLiveThinking,
  botLiveTools,
  botNotice,
  botPendingApprovals,
  botPrimaryAssistantId,
  botSupplementTaskId,
  botTakeoverActive,
  decideBotApproval,
  flushPendingOutboundMessages,
  inspectBotTask,
  pendingOutboundMessages,
  previewBotArtifact,
  sendBotTopicMessage,
  toggleDesktopHumanTakeover,
  type AssistantProfileView,
} from "../assistantBotStore";
import {
  assistantDisplayName,
  isTaskActive,
  projectBotThreadRows,
  type ProjectedThreadRow,
} from "../assistantBotProjection";
import { assistants, requestOpenAssistantConfig } from "../assistantStore";
import { contentWidth } from "../contentWidthStore";
import { openLibrary, openSessionList } from "../state";
import { compactLayout, layout, palette, radii, space, textLineHeight, textSize, textStyle } from "../theme";
import { AttentionItem } from "./attention";
import { ChatComposer } from "./ChatComposer";
import { StateMark } from "./fleet";
import { Icon } from "./icons";
import {
  createMarkdownCodeActions,
  createMarkdownStyles,
  STATIC_MARKDOWN_OPTIONS,
  STREAMING_MARKDOWN_OPTIONS,
} from "./markdown";
import { MarkdownImageView, openMarkdownImageInLightbox } from "./markdownMedia";
import { DropdownMenu, type DropdownMenuItem } from "./overlays";
import { Button, FieldInput, IconButton } from "./primitives";
import { AssistantAvatar, assistantAvatarPreset } from "./studio";
import { SceneCaptionInset } from "./titleBar";

const USER_BUBBLE_MAX = 560;

function handleLink(event: { url: string }): void {
  const url = event.url.trim();
  if (/^(https?:|mailto:)/i.test(url)) void openUrl(url).catch(() => undefined);
}

/** Detect an active `@query` mention token at the end of the draft. */
function trailingMentionQuery(draft: string): string | null {
  const match = draft.match(/(?:^|\s)@([^\s@]*)$/);
  return match ? match[1] : null;
}

/**
 * Native OpenBitFun FlowChat thread for Assistant Bot primary chats and group chats.
 * Mounted inside `SessionsScene` so users stay inside OpenBitFun's single conversation
 * workspace — with zero management tabs, full Markdown/streaming/tool cards, inline
 * task/approval cards, and native `@` mention autocomplete.
 */
export function AssistantBotThread(): JSX.Element {
  const captionInset = SceneCaptionInset();
  const menuOpen = signal(false);
  const menuAnchor = signal<ViewRef | null>(null);
  const columnWidth = signal<number>(layout.conversationWidth);

  const ownerAssistant = computed<AssistantProfileView | null>(() => {
    const topic = activeBotTopic();
    const id = topic?.ownerAssistantId ?? botPrimaryAssistantId();
    return botAssistants().find(a => a.id === id) ?? botAssistants()[0] ?? null;
  });

  const isGroup = () => activeBotTopic()?.kind === "group_chat";

  const topicApprovals = computed(() => {
    const tid = activeBotTopic()?.id;
    return botPendingApprovals().filter(a => !tid || a.topicId === tid);
  });

  const activeTasks = computed(() => activeBotTasks().filter(isTaskActive));

  const projectedRows = computed<ProjectedThreadRow[]>(() =>
    projectBotThreadRows({
      messages: activeTopicCombinedMessages(),
      tasks: activeBotTasks(),
      approvals: topicApprovals(),
      assistants: botAssistants(),
      devices: botDevices(),
    }),
  );

  const mentionCandidates = computed(() => {
    const q = trailingMentionQuery(botDraftInput());
    if (q === null) return [];
    const lower = q.toLowerCase();
    return botAssistants().filter(
      a =>
        !lower ||
        a.name.toLowerCase().includes(lower) ||
        a.role.toLowerCase().includes(lower),
    );
  });

  const insertMention = (asst: AssistantProfileView) => {
    const current = botDraftInput();
    const replaced = current.replace(/(^|\s)@[^\s@]*$/, `$1@${asst.name} `);
    botDraftInput.set(replaced);
  };

  const openOwnerManagement = () => {
    const owner = ownerAssistant();
    const homeWsId =
      owner?.authorizedWorkspaces?.find(aw => aw.isAssistantHome)?.workspaceId ??
      assistants().find(w => w.name === owner?.name)?.id ??
      assistants()[0]?.id;
    if (homeWsId) {
      requestOpenAssistantConfig(homeWsId);
    }
    openLibrary("assistants");
  };

  const handleSend = async () => {
    const topic = activeBotTopic();
    const text = botDraftInput().trim();
    if (!topic || !text) return;
    const suppId = botSupplementTaskId();
    botDraftInput.set("");
    if (suppId) botSupplementTaskId.set(null);
    await sendBotTopicMessage({
      topicId: topic.id,
      body: text,
      intent: suppId ? { kind: "supplement_task", taskId: suppId } : { kind: "auto" },
      autoExecute: !suppId,
    });
  };

  const menuItems = computed<DropdownMenuItem[]>(() => {
    const items: DropdownMenuItem[] = [
      {
        id: "bot-open-settings",
        icon: "settings",
        label: "助理资料与设置",
        accessibilityLabel: "bot-menu-settings",
        onSelect: openOwnerManagement,
      },
    ];
    const firstTask = activeTasks()[0] ?? activeBotTasks()[0];
    if (firstTask) {
      items.push({
        id: "bot-inspect-tasks",
        icon: "layers",
        label: `任务详情 (${activeBotTasks().length})`,
        accessibilityLabel: "bot-menu-tasks",
        onSelect: () => inspectBotTask(firstTask.id),
      });
    }
    return items;
  });

  const headerSubtitle = () => {
    const topic = activeBotTopic();
    if (!topic) return "";
    if (topic.kind === "group_chat") {
      return `${topic.memberAssistantIds.length} 位助理`;
    }
    const owner = ownerAssistant();
    return owner?.role ? `${owner.role} · 在线` : "在线";
  };

  const supplementedTask = () => {
    const id = botSupplementTaskId();
    return id ? activeBotTasks().find(t => t.id === id) ?? null : null;
  };

  return (
    <View
      accessibilityLabel="assistant-bot-thread"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: palette().canvas,
      }}
    >
      {/* Minimal native conversation header (zero management tabs) */}
      <View
        style={{
          height: (compactLayout() ? layout.phoneTopBarHeight : layout.topBarHeight) + (captionInset() > 0 ? captionInset() : 0),
          paddingTop: captionInset() > 0 ? captionInset() : 0,
          paddingHorizontal: compactLayout() ? space.md : space.lg,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
          borderBottomWidth: 1,
          borderColor: palette().borderSubtle,
          backgroundColor: palette().canvas,
          flexShrink: 0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1, minWidth: 0 }}>
          <If when={compactLayout()}>
            <IconButton
              icon="chevron-left"
              size="md"
              accessibilityLabel="bot-mobile-back"
              onPress={() => openSessionList()}
            />
          </If>
          <View
            role="button"
            accessibilityLabel="bot-header-identity"
            onPress={openOwnerManagement}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space.sm,
              flex: 1,
              minWidth: 0,
              cursor: "pointer",
            }}
          >
            <If
              when={!isGroup()}
              else={
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: radii.md,
                    backgroundColor: palette().surfaceSubtle,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="hash" size={14} color={palette().textSecondary} />
                </View>
              }
            >
              <AssistantAvatar
                avatar={assistantAvatarPreset(ownerAssistant()?.avatar)}
                size={28}
              />
            </If>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={{
                  color: palette().text,
                  fontSize: textSize(14),
                  fontWeight: "600",
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {isGroup()
                  ? (activeBotTopic()?.title ?? "群聊")
                  : (ownerAssistant()?.name ?? activeBotTopic()?.title ?? "助理")}
              </Text>
              <Text
                style={{
                  color: palette().textMuted,
                  fontSize: textSize(11),
                  numberOfLines: 1,
                }}
              >
                {headerSubtitle()}
              </Text>
            </View>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 0 }}>
          {/* Contextual active-task indicator (click opens right-hand Inspector / mobile Sheet) */}
          <If when={activeTasks().length > 0}>
            <Button
              label={`${activeTasks().length} 项进行中`}
              size="sm"
              variant="secondary"
              accessibilityLabel="bot-header-active-tasks"
              onPress={() => inspectBotTask(activeTasks()[0]!.id)}
            />
          </If>

          {/* Contextual desktop takeover control (only surfaced when desktop automation is active) */}
          <If when={botTakeoverActive() || botDesktopAutomationActive()}>
            <Button
              label={botTakeoverActive() ? "恢复自动化" : "接管桌面"}
              size="sm"
              variant={botTakeoverActive() ? "primary" : "secondary"}
              accessibilityLabel="bot-header-takeover"
              onPress={() => void toggleDesktopHumanTakeover(!botTakeoverActive())}
            />
          </If>

          <View ref={el => menuAnchor.set(el)}>
            <IconButton
              icon="more"
              size="sm"
              accessibilityLabel="bot-header-menu"
              onPress={() => menuOpen.update(v => !v)}
            />
          </View>
          <DropdownMenu
            open={menuOpen()}
            anchor={menuAnchor()}
            items={menuItems()}
            onClose={() => menuOpen.set(false)}
          />
        </View>
      </View>

      {/* Main scrollable FlowChat transcript */}
      <Scroll
        smoothWheel
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: compactLayout() ? layout.phoneGutter : layout.pageGutter,
          paddingVertical: space.lg,
          alignItems: "center",
        }}
      >
        <View
          onLayout={event => {
            const w = Math.round(event.bounds.size.width);
            if (w > 0 && w !== untracked(() => columnWidth())) columnWidth.set(w);
          }}
          style={{
            width: "100%",
            maxWidth: contentWidth(),
            gap: space.lg,
          }}
        >
          {/* Quiet welcome state for brand-new primary chat */}
          <If when={projectedRows().length === 0 && !botLiveStreaming()}>
            <View style={{ paddingVertical: space.xxl, alignItems: "center", gap: space.sm }}>
              <AssistantAvatar
                avatar={assistantAvatarPreset(ownerAssistant()?.avatar)}
                size={48}
              />
              <Text style={{ color: palette().text, fontSize: textSize(16), fontWeight: "600" }}>
                {isGroup()
                  ? (activeBotTopic()?.title ?? "助理协作群")
                  : (ownerAssistant()?.name ?? "你的助理")}
              </Text>
              <Text
                style={{
                  color: palette().textMuted,
                  fontSize: textSize(13),
                  textAlign: "center",
                  maxWidth: 420,
                  lineHeight: textLineHeight(13, 1.5),
                }}
              >
                {isGroup()
                  ? "直接描述目标或输入 @ 提及某位助理，结果和产物会自动汇总回这里。"
                  : "直接告诉我你想做什么——我会自主规划、执行或协调其他助理，并在完成后把结果发回这里。"}
              </Text>
            </View>
          </If>

          {/* Unified FlowChat rows */}
          <Each of={projectedRows()} key={row => row.key}>
            {row => {
              const current = row();
              if (current.kind === "user") {
                return (
                  <View style={{ alignSelf: "flex-end", maxWidth: "78%", gap: space.xs }}>
                    <View
                      accessibilityLabel={`bot-user-msg-${current.key}`}
                      style={{
                        maxWidth: USER_BUBBLE_MAX,
                        paddingVertical: space.md,
                        paddingHorizontal: space.lg,
                        borderRadius: radii.lg,
                        borderCurve: "continuous",
                        backgroundColor: palette().userBubble,
                        opacity: current.pendingDelivery ? 0.72 : 1,
                      }}
                    >
                      <Text
                        style={{
                          ...textStyle("prose", { color: palette().userBubbleText }),
                          userSelect: "text",
                        }}
                      >
                        {current.body}
                      </Text>
                    </View>
                    <If when={current.pendingDelivery}>
                      <TurnNotice
                        tone="warning"
                        title="待送达"
                        summary="主宿主暂时不可达，恢复后将自动补发"
                        trailing={
                          <Button
                            label="立即重试"
                            size="sm"
                            variant="secondary"
                            accessibilityLabel="bot-retry-pending"
                            onPress={() => void flushPendingOutboundMessages(activeBotTopic()?.id)}
                          />
                        }
                      />
                    </If>
                  </View>
                );
              }

              if (current.kind === "assistant") {
                return (
                  <View accessibilityLabel={`bot-asst-msg-${current.key}`} style={{ gap: space.sm }}>
                    <If when={isGroup()}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                        <AssistantAvatar
                          avatar={assistantAvatarPreset(current.avatar)}
                          size={18}
                        />
                        <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                          {current.assistantName}
                        </Text>
                      </View>
                    </If>
                    <TextView
                      markdown={current.body}
                      selectable
                      links="report"
                      onLinkPress={handleLink}
                      renderImage={image => (
                        <MarkdownImageView image={image} containerWidth={() => columnWidth()} />
                      )}
                      onImagePress={event => void openMarkdownImageInLightbox(event.image)}
                      options={STATIC_MARKDOWN_OPTIONS}
                      codeBlockActions={createMarkdownCodeActions()}
                      styles={createMarkdownStyles({ baseFontSize: 15 })}
                    />
                    <If when={current.artifacts.length > 0}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                        <Each of={current.artifacts} key={art => art.artifactId}>
                          {art => (
                            <Button
                              label={art().title}
                              size="sm"
                              variant="secondary"
                              accessibilityLabel={`bot-artifact-open-${art().artifactId}`}
                              onPress={() => void previewBotArtifact(art(), activeBotTopic()?.id)}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                );
              }

              if (current.kind === "task") {
                const task = current.task;
                return (
                  <View
                    role="button"
                    accessibilityLabel={`bot-task-card-${task.id}`}
                    onPress={() => inspectBotTask(task.id)}
                    style={{ cursor: "pointer" }}
                  >
                    <ToolCardSurface appearance="prominent">
                      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                        <StateMark state={current.markState} />
                        <View style={{ flex: 1, minWidth: 0, gap: space.hair }}>
                          <Text
                            style={{
                              color: palette().text,
                              fontSize: textSize(13),
                              fontWeight: "600",
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {task.title}
                          </Text>
                          <Text
                            style={{
                              color: palette().textMuted,
                              fontSize: textSize(12),
                              numberOfLines: 1,
                            }}
                          >
                            {[
                              current.ownerName,
                              current.deviceLabel,
                              current.statusLabel,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </View>
                        <Icon name="chevron-right" size={14} color={palette().textMuted} />
                      </View>
                    </ToolCardSurface>
                  </View>
                );
              }

              if (current.kind === "approval") {
                const appr = current.approval;
                return (
                  <AttentionItem
                    accessibilityLabel={`bot-approval-${appr.approvalId}`}
                    state="needs_you"
                    header={false}
                    request={appr.title}
                    command={
                      current.deviceLabel
                        ? `${appr.summary} (${current.deviceLabel})`
                        : appr.summary
                    }
                    actions={
                      <View style={{ flexDirection: "row", gap: space.xs }}>
                        <Button
                          label="批准"
                          size="sm"
                          variant="primary"
                          accessibilityLabel={`bot-approve-${appr.approvalId}`}
                          onPress={() => void decideBotApproval(appr, true)}
                        />
                        <Button
                          label="拒绝"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={`bot-deny-${appr.approvalId}`}
                          onPress={() => void decideBotApproval(appr, false)}
                        />
                      </View>
                    }
                  />
                );
              }

              return (
                <Text style={{ color: palette().textMuted, fontSize: textSize(12), alignSelf: "center" }}>
                  {current.body}
                </Text>
              );
            }}
          </Each>

          {/* Live streaming assistant turn (real ThinkingBlock + ToolCard + streaming Markdown) */}
          <If when={botLiveStreaming()}>
            <View accessibilityLabel="bot-live-stream" style={{ gap: space.sm }}>
              <If when={botLiveThinking() !== ""}>
                <ThinkingBlock label="思考中">
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {botLiveThinking()}
                  </Text>
                </ThinkingBlock>
              </If>
              <Each of={botLiveTools()} key={t => t.toolId}>
                {tool => (
                  <ToolCard
                    action={tool().toolName}
                    status={tool().status === "running" ? "running" : tool().status === "error" ? "error" : "completed"}
                    summary={tool().summary}
                  />
                )}
              </Each>
              <If
                when={botLiveStreamText() !== ""}
                else={<FlowChatRuntimeStatus label="正在思考..." visible />}
              >
                <TextView
                  markdown={botLiveStreamText()}
                  selectable
                  links="report"
                  onLinkPress={handleLink}
                  options={STREAMING_MARKDOWN_OPTIONS}
                  codeBlockActions={createMarkdownCodeActions()}
                  styles={createMarkdownStyles({ baseFontSize: 15 })}
                />
              </If>
            </View>
          </If>
        </View>
      </Scroll>

      {/* Bottom docked native ChatComposer with inline @mention autocomplete */}
      <View
        style={{
          paddingHorizontal: compactLayout() ? layout.phoneGutter : layout.pageGutter,
          paddingTop: space.xs,
          paddingBottom: compactLayout() ? space.md : space.lg,
          alignItems: "center",
          flexShrink: 0,
        }}
      >
        <View style={{ width: "100%", maxWidth: contentWidth(), gap: space.xs }}>
          {/* Quiet error / offline notice */}
          <If when={botError() !== "" && pendingOutboundMessages().length === 0}>
            <Text style={{ color: palette().danger, fontSize: textSize(12) }}>{botError()}</Text>
          </If>
          <If when={botNotice() !== "" && pendingOutboundMessages().length === 0}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>{botNotice()}</Text>
          </If>

          {/* Natural `@` mention popover (appears only when user types `@`) */}
          <If when={mentionCandidates().length > 0}>
            <View
              accessibilityLabel="bot-mention-popover"
              style={{
                padding: space.xs,
                borderRadius: radii.md,
                backgroundColor: palette().panelRaised,
                borderWidth: 1,
                borderColor: palette().border,
                gap: space.hair,
              }}
            >
              <Each of={mentionCandidates()} key={a => a.id}>
                {asst => (
                  <View
                    role="option"
                    accessibilityLabel={`bot-mention-option-${asst().id}`}
                    onPress={() => insertMention(asst())}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: space.sm,
                      paddingHorizontal: space.sm,
                      paddingVertical: space.xs,
                      borderRadius: radii.sm,
                      cursor: "pointer",
                    }}
                    hoverStyle={{ backgroundColor: palette().panelHover }}
                  >
                    <AssistantAvatar avatar={assistantAvatarPreset(asst().avatar)} size={20} />
                    <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "500" }}>
                      {asst().name}
                    </Text>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(12), flex: 1, numberOfLines: 1 }}>
                      {asst().role}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <ChatComposer
            compact={compactLayout()}
            contextBar={
              supplementedTask() ? (
                <ChatComposerContext>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flex: 1 }}>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(12), numberOfLines: 1 }}>
                      {`补充任务：${supplementedTask()!.title}`}
                    </Text>
                    <IconButton
                      icon="close"
                      size="xs"
                      accessibilityLabel="bot-clear-supplement"
                      onPress={() => botSupplementTaskId.set(null)}
                    />
                  </View>
                </ChatComposerContext>
              ) : undefined
            }
            editor={
              <FieldInput
                value={botDraftInput()}
                onChange={event => botDraftInput.set(event.value)}
                onSubmit={() => void handleSend()}
                placeholder={
                  isGroup()
                    ? `在「${activeBotTopic()?.title ?? "群聊"}」发消息，输入 @ 可提及助理...`
                    : `向 ${ownerAssistant()?.name ?? "助理"} 发送消息...`
                }
                accessibilityLabel="bot-composer-input"
                style={{
                  color: palette().text,
                  placeholderColor: palette().textMuted,
                  backgroundColor: "transparent",
                  borderColor: "transparent",
                  borderWidth: 0,
                }}
              />
            }
            startActions={
              <IconButton
                icon="bot"
                size="xs"
                tooltip="提及助理 (@)"
                accessibilityLabel="bot-composer-mention-trigger"
                onPress={() => {
                  const cur = botDraftInput();
                  botDraftInput.set(cur && !cur.endsWith(" ") ? `${cur} @` : `${cur}@`);
                }}
              />
            }
            endActions={
              <Button
                label="发送"
                size="sm"
                variant="primary"
                accessibilityLabel="bot-composer-send"
                disabled={botDraftInput().trim() === ""}
                onPress={() => void handleSend()}
              />
            }
          />
        </View>
      </View>
    </View>
  );
}
