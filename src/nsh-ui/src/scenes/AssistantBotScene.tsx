import { effect, Scroll, Text, View, type JSX } from "nsh";
import {
  activeBotTasks,
  activeBotTopic,
  activeTopicCombinedMessages,
  approveDraftDryRunAndGrant,
  botActiveTab,
  botArtifactPreview,
  botAssistants,
  botDemoRecording,
  botDraftInput,
  botError,
  botInboxNotifications,
  botInboxUnread,
  botLiveStreaming,
  botLiveStreamText,
  botMemories,
  botNewGroupTitle,
  botNotice,
  botPendingApprovals,
  botPrimaryAssistantId,
  botPublishedRoutines,
  botSelectedMentions,
  botSkillDraft,
  botSupplementTaskId,
  botTakeoverActive,
  botTopics,
  botTriggers,
  createBotGroupTopic,
  decideBotApproval,
  deleteDemoStep,
  ensureAssistantBotBootstrapped,
  flushPendingOutboundMessages,
  forgetBotMemory,
  handoffBotTask,
  loadTopicView,
  markBotInboxRead,
  openAssistantPrimaryChat,
  pendingOutboundMessages,
  previewBotArtifact,
  publishSkillRoutine,
  refreshBotInbox,
  refreshBotMemories,
  revokeBotArtifact,
  revokeBotMemorySharing,
  sendBotTopicMessage,
  setAssistantDefaultEngine,
  startBotRun,
  startDemoRecording,
  stopDemoRecording,
  synthesizeSkillDraft,
  toggleDesktopHumanTakeover,
} from "../assistantBotStore";
import { assistants, openAssistantConfig } from "../assistantStore";
import { openLibrary } from "../state";
import { palette, radii, space, textLineHeight, textSize } from "../theme";
import { Badge, Button, FieldInput, SegmentedTabs } from "../ui/primitives";
import { AssistantAvatar, assistantAvatarPreset } from "../ui/studio";
import { SceneCaptionInset } from "../ui/titleBar";

const SCENE_TABS = [
  { value: "chat" as const, label: "主聊", accessibilityLabel: "bot-scene-tab-chat" },
  { value: "tasks" as const, label: "任务与交接", accessibilityLabel: "bot-scene-tab-tasks" },
  { value: "triggers" as const, label: "引擎与触发", accessibilityLabel: "bot-scene-tab-triggers" },
  { value: "routines" as const, label: "示范与流程", accessibilityLabel: "bot-scene-tab-routines" },
  { value: "memory" as const, label: "记忆", accessibilityLabel: "bot-scene-tab-memory" },
  { value: "inbox" as const, label: "收件箱", accessibilityLabel: "bot-scene-tab-inbox" },
];

export function AssistantBotScene(): JSX.Element {
  const captionInset = SceneCaptionInset();

  effect(() => {
    void (async () => {
      const ok = await ensureAssistantBotBootstrapped();
      if (!ok) return;
      if (!activeBotTopic()) {
        await openAssistantPrimaryChat();
      }
      await refreshBotInbox();
      await refreshBotMemories();
    })();
  });

  const activeOwnerAssistant = () => {
    const topic = activeBotTopic();
    const ownerId = topic?.ownerAssistantId ?? botPrimaryAssistantId();
    return botAssistants().find(a => a.id === ownerId) ?? botAssistants()[0] ?? null;
  };

  const activeUnfinishedTask = () =>
    activeBotTasks().find(
      t =>
        t.status.kind === "running" ||
        t.status.kind === "queued" ||
        t.status.kind === "waiting_user" ||
        t.status.kind === "waiting_device" ||
        t.status.kind === "waiting_external_event",
    ) ?? null;

  const topicPendingApprovals = () => {
    const tid = activeBotTopic()?.id;
    return botPendingApprovals().filter(a => !tid || a.topicId === tid);
  };

  const handleSend = async (mode: "new" | "supplement") => {
    const topic = activeBotTopic();
    const text = botDraftInput().trim();
    if (!topic || !text) return;
    const suppId =
      mode === "supplement" ? (botSupplementTaskId() ?? activeUnfinishedTask()?.id ?? null) : null;
    const mentions = botSelectedMentions();
    botDraftInput.set("");
    botSelectedMentions.set([]);
    if (mode === "supplement") {
      botSupplementTaskId.set(null);
    }
    await sendBotTopicMessage({
      topicId: topic.id,
      body: text,
      mentions,
      intent: suppId ? { kind: "supplement_task", taskId: suppId } : { kind: "new_task" },
      autoExecute: mode !== "supplement",
    });
  };

  const handleCreateGroup = async () => {
    const title = botNewGroupTitle().trim();
    const owner = botPrimaryAssistantId() ?? botAssistants()[0]?.id;
    if (!title || !owner) return;
    const memberIds = botAssistants().map(a => a.id);
    botNewGroupTitle.set("");
    const created = await createBotGroupTopic(title, owner, memberIds);
    if (created) {
      await loadTopicView(created.id);
    }
  };

  const toggleMention = (assistantId: string) => {
    botSelectedMentions.update(prev =>
      prev.includes(assistantId) ? prev.filter(id => id !== assistantId) : [...prev, assistantId],
    );
  };

  const openOwnerSettings = () => {
    const owner = activeOwnerAssistant();
    const matchWs =
      assistants().find(
        w =>
          owner?.authorizedWorkspaces?.some(aw => aw.workspaceId === w.id && aw.isAssistantHome) ||
          w.name === owner?.name,
      ) ?? assistants()[0];
    openLibrary("assistants");
    if (matchWs) {
      openAssistantConfig(matchWs.id);
    }
  };

  return (
    <View
      accessibilityLabel="assistant-bot-scene"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: palette().canvas,
      }}
    >
      {/* Top header */}
      <View
        style={{
          paddingTop: captionInset() > 0 ? captionInset() + space.xs : space.md,
          paddingHorizontal: space.lg,
          paddingBottom: space.sm,
          borderBottomWidth: 1,
          borderColor: palette().borderSubtle,
          backgroundColor: palette().panelRaised,
          gap: space.sm,
          flexShrink: 0,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: space.md,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1, minWidth: 0 }}>
            <AssistantAvatar
              avatar={assistantAvatarPreset(activeOwnerAssistant()?.avatar)}
              size={32}
            />
            <View style={{ gap: space.hair, flex: 1, minWidth: 0 }}>
              <Text
                style={{
                  color: palette().text,
                  fontSize: textSize(15),
                  fontWeight: "600",
                  numberOfLines: 1,
                }}
              >
                {activeBotTopic()?.title ?? activeOwnerAssistant()?.name ?? "助理主聊"}
              </Text>
              <Text
                style={{
                  color: palette().textMuted,
                  fontSize: textSize(12),
                  numberOfLines: 1,
                }}
              >
                {`${
                  activeBotTopic()?.kind === "group_chat"
                    ? `群聊 (${activeBotTopic()!.memberAssistantIds.length} 位助理)`
                    : "唯一主聊"
                } · 宿主: ${activeBotTopic()?.writerHostDeviceId ?? "local"} · 引擎: ${
                  activeOwnerAssistant()?.defaultEngine.kind === "acp_agent"
                    ? `ACP (${(activeOwnerAssistant()!.defaultEngine as { agentId: string }).agentId})`
                    : "Claw"
                }${
                  pendingOutboundMessages().length > 0
                    ? ` · 待送达: ${pendingOutboundMessages().length}`
                    : ""
                }`}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 0 }}>
            <If when={pendingOutboundMessages().length > 0}>
              <Button
                label="重试待送达"
                size="sm"
                variant="secondary"
                accessibilityLabel="bot-scene-retry-pending"
                onPress={() => void flushPendingOutboundMessages(activeBotTopic()?.id)}
              />
            </If>
            <Button
              label={botTakeoverActive() ? "恢复自动化" : "接管桌面"}
              size="sm"
              variant={botTakeoverActive() ? "primary" : "secondary"}
              accessibilityLabel="bot-scene-takeover"
              onPress={() => void toggleDesktopHumanTakeover(!botTakeoverActive())}
            />
            <Button
              label="人设与历史"
              size="sm"
              variant="secondary"
              accessibilityLabel="bot-scene-open-settings"
              onPress={openOwnerSettings}
            />
          </View>
        </View>

        <SegmentedTabs
          options={SCENE_TABS}
          value={botActiveTab()}
          onChange={tab => {
            botActiveTab.set(tab);
            if (tab === "memory") void refreshBotMemories();
            if (tab === "inbox") void refreshBotInbox();
          }}
        />
      </View>

      {/* Notice / error bar */}
      <If when={botNotice() !== "" || botError() !== ""}>
        <View
          style={{
            paddingHorizontal: space.lg,
            paddingVertical: space.xs,
            backgroundColor: palette().canvasSubtle,
            borderBottomWidth: 1,
            borderColor: palette().borderSubtle,
            gap: space.xxs,
            flexShrink: 0,
          }}
        >
          <If when={botNotice() !== ""}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>{botNotice()}</Text>
          </If>
          <If when={botError() !== ""}>
            <Text style={{ color: palette().danger, fontSize: textSize(12) }}>{botError()}</Text>
          </If>
        </View>
      </If>

      {/* TAB 1: Primary & Group Chat */}
      <If when={botActiveTab() === "chat"}>
        <View style={{ flex: 1, minHeight: 0 }}>
          <Scroll
            smoothWheel
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{
              paddingHorizontal: space.lg,
              paddingVertical: space.md,
              gap: space.sm,
              maxWidth: 920,
              width: "100%",
              alignSelf: "center",
            }}
          >
            {/* Artifact preview card */}
            <If when={botArtifactPreview() !== null}>
              <View
                accessibilityLabel="bot-scene-artifact-preview"
                style={{
                  padding: space.sm,
                  borderRadius: radii.md,
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: palette().border,
                  gap: space.xs,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                    {`产物预览: ${botArtifactPreview()!.title} (${botArtifactPreview()!.mediaType})`}
                  </Text>
                  <Button
                    label="关闭"
                    size="sm"
                    variant="secondary"
                    onPress={() => botArtifactPreview.set(null)}
                  />
                </View>
                <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                  {`已校验权限并通过 OBP 拉取 (${botArtifactPreview()!.contentBase64.length} chars base64)`}
                </Text>
              </View>
            </If>

            {/* Empty welcome state */}
            <If when={activeTopicCombinedMessages().length === 0 && !botLiveStreaming()}>
              <View
                style={{
                  padding: space.xl,
                  borderRadius: radii.md,
                  backgroundColor: palette().canvasSubtle,
                  borderWidth: 1,
                  borderColor: palette().borderSubtle,
                  gap: space.xs,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
                  {`正在与 ${activeOwnerAssistant()?.name ?? "助理"} 的唯一主聊中`}
                </Text>
                <Text style={{ color: palette().textMuted, fontSize: textSize(13), lineHeight: textLineHeight(13, 1.5) }}>
                  无需每次新建会话：直接在这里发消息或派任务，结果、产物、定时回访和审批都会回到这个主聊。
                </Text>
              </View>
            </If>

            {/* Message timeline */}
            <Each of={activeTopicCombinedMessages()} key={msg => msg.id}>
              {msg => (
                <View
                  accessibilityLabel={`bot-scene-msg-${msg().id}`}
                  style={{
                    padding: space.md,
                    borderRadius: radii.md,
                    backgroundColor:
                      msg().sender.kind === "user" ? palette().panelRaised : palette().canvasSubtle,
                    borderWidth: 1,
                    borderColor: palette().borderSubtle,
                    gap: space.xs,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.xs }}>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                      {msg().sender.kind === "assistant"
                        ? `${botAssistants().find(a => a.id === (msg().sender as { assistantId: string }).assistantId)?.name ?? (msg().sender as { assistantId: string }).assistantId}`
                        : msg().sender.kind === "user"
                          ? `你 (${(msg().sender as { deviceId: string }).deviceId})`
                          : "系统"}
                    </Text>
                    <Badge
                      label={
                        msg().deliveryState.kind === "pending_delivery"
                          ? "待送达"
                          : msg().deliveryState.kind === "delivered"
                            ? "已回传"
                            : msg().deliveryState.kind === "confirmed"
                              ? "已确认"
                              : msg().deliveryState.kind
                      }
                    />
                  </View>
                  <Text
                    style={{
                      color: palette().text,
                      fontSize: textSize(14),
                      lineHeight: textLineHeight(14, 1.55),
                    }}
                  >
                    {msg().body}
                  </Text>
                  <If when={msg().artifactRefs.length > 0}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, marginTop: space.xxs }}>
                      <Each of={msg().artifactRefs} key={art => art.artifactId}>
                        {art => (
                          <View style={{ flexDirection: "row", gap: space.xxs, alignItems: "center" }}>
                            <Badge label={`${art().title} (${art().sourceDeviceId})`} />
                            <Button
                              label="预览"
                              size="sm"
                              variant="secondary"
                              accessibilityLabel={`bot-scene-preview-${art().artifactId}`}
                              onPress={() => void previewBotArtifact(art(), msg().topicId)}
                            />
                            <Button
                              label="撤销访问"
                              size="sm"
                              variant="secondary"
                              accessibilityLabel={`bot-scene-revoke-${art().artifactId}`}
                              onPress={() => void revokeBotArtifact(art().artifactId)}
                            />
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              )}
            </Each>

            {/* Live AI streaming response bubble */}
            <If when={botLiveStreaming()}>
              <View
                accessibilityLabel="bot-scene-live-stream"
                style={{
                  padding: space.md,
                  borderRadius: radii.md,
                  backgroundColor: palette().canvasSubtle,
                  borderWidth: 1,
                  borderColor: palette().border,
                  gap: space.xs,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                    {activeOwnerAssistant()?.name ?? "助理"}
                  </Text>
                  <Badge label="执行中..." />
                </View>
                <Text
                  style={{
                    color: palette().text,
                    fontSize: textSize(14),
                    lineHeight: textLineHeight(14, 1.55),
                  }}
                >
                  {botLiveStreamText() || "正在思考并执行任务..."}
                </Text>
              </View>
            </If>

            {/* Inline Pending Approvals for this topic */}
            <Each of={topicPendingApprovals()} key={ap => ap.approvalId}>
              {appr => (
                <View
                  accessibilityLabel={`bot-scene-inline-approval-${appr().approvalId}`}
                  style={{
                    padding: space.md,
                    borderRadius: radii.md,
                    backgroundColor: palette().panelRaised,
                    borderWidth: 1,
                    borderColor: palette().border,
                    gap: space.xs,
                  }}
                >
                  <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                    {`待审批: ${appr().title}`}
                  </Text>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`${appr().summary} · 执行宿主: ${appr().executionHostDeviceId}`}
                  </Text>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <Button
                      label="批准执行"
                      size="sm"
                      variant="primary"
                      onPress={() => void decideBotApproval(appr(), true)}
                    />
                    <Button
                      label="拒绝"
                      size="sm"
                      variant="secondary"
                      onPress={() => void decideBotApproval(appr(), false)}
                    />
                  </View>
                </View>
              )}
            </Each>
          </Scroll>

          {/* Bottom Composer */}
          <View
            style={{
              paddingHorizontal: space.lg,
              paddingVertical: space.sm,
              borderTopWidth: 1,
              borderColor: palette().borderSubtle,
              backgroundColor: palette().panelRaised,
              gap: space.xs,
              flexShrink: 0,
            }}
          >
            <View style={{ maxWidth: 920, width: "100%", alignSelf: "center", gap: space.xs }}>
              {/* Active Task supplement/new-task bar */}
              <If when={activeUnfinishedTask() !== null || botSupplementTaskId() !== null}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: space.xs,
                  }}
                >
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12), flex: 1, numberOfLines: 1 }}>
                    {botSupplementTaskId()
                      ? `当前模式: 补充任务 (${botSupplementTaskId()})`
                      : `进行中任务: ${activeUnfinishedTask()?.title ?? ""}`}
                  </Text>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <If when={botSupplementTaskId() === null && activeUnfinishedTask() !== null}>
                      <Button
                        label="补充上一件"
                        size="sm"
                        variant="secondary"
                        accessibilityLabel="bot-scene-mode-supplement"
                        onPress={() => botSupplementTaskId.set(activeUnfinishedTask()!.id)}
                      />
                    </If>
                    <If when={botSupplementTaskId() !== null}>
                      <Button
                        label="改为另开一件"
                        size="sm"
                        variant="secondary"
                        accessibilityLabel="bot-scene-mode-new"
                        onPress={() => botSupplementTaskId.set(null)}
                      />
                    </If>
                  </View>
                </View>
              </If>

              {/* @Mention chips when multiple assistants exist */}
              <If when={botAssistants().length > 1}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, alignItems: "center" }}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>@指派:</Text>
                  <Each of={botAssistants()} key={a => a.id}>
                    {asst => (
                      <Button
                        label={`@${asst().name}`}
                        size="sm"
                        variant={botSelectedMentions().includes(asst().id) ? "primary" : "secondary"}
                        accessibilityLabel={`bot-scene-mention-${asst().id}`}
                        onPress={() => toggleMention(asst().id)}
                      />
                    )}
                  </Each>
                </View>
              </If>

              <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <FieldInput
                    value={botDraftInput()}
                    onChange={event => botDraftInput.set(event.value)}
                    onSubmit={() => void handleSend(botSupplementTaskId() ? "supplement" : "new")}
                    placeholder={
                      botSupplementTaskId()
                        ? "输入要补充到当前任务的约束或材料，按回车发送..."
                        : "直接给助理发消息或派任务，按回车发送..."
                    }
                    accessibilityLabel="bot-scene-composer-input"
                    style={{
                      color: palette().text,
                      placeholderColor: palette().textMuted,
                      backgroundColor: palette().inputBg,
                      borderColor: palette().border,
                    }}
                  />
                </View>
                <Button
                  label={botSupplementTaskId() ? "补充发送" : "发送 / 派活"}
                  size="sm"
                  variant="primary"
                  accessibilityLabel="bot-scene-send"
                  onPress={() => void handleSend(botSupplementTaskId() ? "supplement" : "new")}
                />
              </View>
            </View>
          </View>
        </View>
      </If>

      {/* TAB 2: Tasks & Handoffs */}
      <If when={botActiveTab() === "tasks"}>
        <Scroll
          smoothWheel
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ padding: space.lg, gap: space.sm, maxWidth: 920, width: "100%", alignSelf: "center" }}
        >
          <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <FieldInput
                value={botNewGroupTitle()}
                onChange={event => botNewGroupTitle.set(event.value)}
                onSubmit={() => void handleCreateGroup()}
                placeholder="新建群聊名称（如：5090 评测协作群）..."
                accessibilityLabel="bot-scene-new-group-input"
                style={{
                  color: palette().text,
                  placeholderColor: palette().textMuted,
                  backgroundColor: palette().inputBg,
                  borderColor: palette().border,
                }}
              />
            </View>
            <Button
              label="新建群聊"
              size="sm"
              variant="secondary"
              accessibilityLabel="bot-scene-create-group"
              onPress={() => void handleCreateGroup()}
            />
          </View>
          <If when={activeBotTasks().length === 0}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(13) }}>
              当前话题还没有任务记录，在“主聊”里发一句话即可派单。
            </Text>
          </If>
          <Each of={activeBotTasks()} key={t => t.id}>
            {task => (
              <View
                accessibilityLabel={`bot-scene-task-${task().id}`}
                style={{
                  padding: space.md,
                  borderRadius: radii.md,
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: palette().borderSubtle,
                  gap: space.xs,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
                    {task().title}
                  </Text>
                  <Badge label={task().status.kind} />
                </View>
                <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                  {`负责人: ${task().ownerAssistantId} · 代次 Gen #${task().ownershipGeneration}${
                    task().targetDeviceId ? ` · 执行设备: ${task().targetDeviceId}` : ""
                  }`}
                </Text>
                <If when={task().constraints.length > 0}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`补充要求: ${task().constraints.join(" | ")}`}
                  </Text>
                </If>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                  <Button
                    label="立即执行"
                    size="sm"
                    variant="primary"
                    onPress={() => {
                      botActiveTab.set("chat");
                      void startBotRun(task().id, { executeNow: true });
                    }}
                  />
                  <Button
                    label="补充要求"
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      botSupplementTaskId.set(task().id);
                      botActiveTab.set("chat");
                    }}
                  />
                  <Each of={botAssistants().filter(a => a.id !== task().ownerAssistantId)} key={a => a.id}>
                    {peer => (
                      <Button
                        label={`交接给 ${peer().name}`}
                        size="sm"
                        variant="secondary"
                        onPress={() =>
                          void handoffBotTask(
                            task().id,
                            peer().id,
                            `从主工作台交接任务：${task().title}`,
                            task().artifactRefs.map(r => r.artifactId),
                          )
                        }
                      />
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </Scroll>
      </If>

      {/* TAB 3: Engines & Triggers */}
      <If when={botActiveTab() === "triggers"}>
        <Scroll
          smoothWheel
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ padding: space.lg, gap: space.sm, maxWidth: 920, width: "100%", alignSelf: "center" }}
        >
          <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
            助理默认执行引擎（切换后对下一次新执行生效）
          </Text>
          <Each of={botAssistants()} key={a => a.id}>
            {asst => (
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: space.md,
                  borderRadius: radii.md,
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: palette().borderSubtle,
                }}
              >
                <View style={{ gap: space.xxs }}>
                  <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                    {asst().name}
                  </Text>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {asst().defaultEngine.kind === "acp_agent"
                      ? `当前默认: ACP (${(asst().defaultEngine as { agentId: string }).agentId})`
                      : "当前默认: 内置 Claw"}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", gap: space.xs }}>
                  <Button
                    label="Claw"
                    size="sm"
                    variant={asst().defaultEngine.kind === "built_in_claw" ? "primary" : "secondary"}
                    onPress={() => void setAssistantDefaultEngine(asst().id, { kind: "built_in_claw" })}
                  />
                  <Button
                    label="ACP (Codex)"
                    size="sm"
                    variant={asst().defaultEngine.kind === "acp_agent" ? "primary" : "secondary"}
                    onPress={() =>
                      void setAssistantDefaultEngine(asst().id, { kind: "acp_agent", agentId: "codex" })
                    }
                  />
                </View>
              </View>
            )}
          </Each>
          <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600", marginTop: space.sm }}>
            主动触发器与定时回访
          </Text>
          <If when={botTriggers().length === 0}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
              暂无已注册的回访或事件触发器。
            </Text>
          </If>
          <Each of={botTriggers()} key={tr => tr.triggerId}>
            {trig => (
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().panelRaised,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                  {`${trig().title} (${trig().targetDeviceId})`}
                </Text>
                <Badge label={`${trig().state} · ${trig().occurrenceCount}`} />
              </View>
            )}
          </Each>
        </Scroll>
      </If>

      {/* TAB 4: Demo Learning & Versioned Routines */}
      <If when={botActiveTab() === "routines"}>
        <Scroll
          smoothWheel
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ padding: space.lg, gap: space.sm, maxWidth: 920, width: "100%", alignSelf: "center" }}
        >
          <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
            <Button
              label="开始示范录制"
              size="sm"
              variant="primary"
              onPress={() => void startDemoRecording("示范流程")}
            />
            <If when={botDemoRecording() !== null}>
              <Button
                label="停止录制"
                size="sm"
                variant="secondary"
                onPress={() => void stopDemoRecording(botDemoRecording()!.recordingId)}
              />
              <Button
                label="合成 SkillDraft"
                size="sm"
                variant="secondary"
                onPress={() => void synthesizeSkillDraft(botDemoRecording()!.recordingId)}
              />
            </If>
          </View>
          <If when={botDemoRecording() !== null}>
            <View
              style={{
                padding: space.md,
                borderRadius: radii.md,
                backgroundColor: palette().panelRaised,
                gap: space.xs,
              }}
            >
              <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                {`录制中: ${botDemoRecording()!.title} (${botDemoRecording()!.status})`}
              </Text>
              <Each of={botDemoRecording()!.steps} key={st => st.stepId}>
                {step => (
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                      {`${step().actionKind}: ${step().targetSummary}`}
                    </Text>
                    <Button
                      label="删除步骤"
                      size="sm"
                      variant="secondary"
                      onPress={() => void deleteDemoStep(botDemoRecording()!.recordingId, step().stepId)}
                    />
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={botSkillDraft() !== null}>
            <View
              style={{
                padding: space.md,
                borderRadius: radii.md,
                backgroundColor: palette().panelRaised,
                borderWidth: 1,
                borderColor: palette().border,
                gap: space.xs,
              }}
            >
              <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                {`SkillDraft: ${botSkillDraft()!.title} · 试跑=${botSkillDraft()!.dryRunPassed} · 授权=${botSkillDraft()!.persistentGrantApproved}`}
              </Text>
              <View style={{ flexDirection: "row", gap: space.xs }}>
                <Button
                  label="通过试跑与持久授权"
                  size="sm"
                  variant="secondary"
                  onPress={() => void approveDraftDryRunAndGrant(botSkillDraft()!.draftId)}
                />
                <Button
                  label="发布版本化 Routine"
                  size="sm"
                  variant="primary"
                  onPress={() => {
                    const aid = activeOwnerAssistant()?.id ?? "asst_default";
                    const tid = activeBotTopic()?.id ?? "topic_default";
                    void publishSkillRoutine(botSkillDraft()!.draftId, aid, tid);
                  }}
                />
              </View>
            </View>
          </If>
          <Each of={botPublishedRoutines()} key={r => `${r.routineId}_v${r.version}`}>
            {routine => (
              <View style={{ flexDirection: "row", justifyContent: "space-between", padding: space.sm }}>
                <Text style={{ color: palette().text, fontSize: textSize(13) }}>
                  {`${routine().title} (v${routine().version})`}
                </Text>
                <Badge label={`已发布 v${routine().version}`} />
              </View>
            )}
          </Each>
        </Scroll>
      </If>

      {/* TAB 5: Scoped Memory */}
      <If when={botActiveTab() === "memory"}>
        <Scroll
          smoothWheel
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ padding: space.lg, gap: space.sm, maxWidth: 920, width: "100%", alignSelf: "center" }}
        >
          <If when={botMemories().length === 0}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(13) }}>
              当前作用域下暂无持久化记忆条目。
            </Text>
          </If>
          <Each of={botMemories()} key={m => m.id}>
            {mem => (
              <View
                style={{
                  padding: space.md,
                  borderRadius: radii.md,
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: palette().borderSubtle,
                  gap: space.xs,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                    {mem().title}
                  </Text>
                  <Badge
                    label={mem().sharingRevoked ? `${mem().scope.kind} (已撤销共享)` : mem().scope.kind}
                  />
                </View>
                <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                  {mem().content}
                </Text>
                <View style={{ flexDirection: "row", gap: space.xs }}>
                  <Button
                    label="撤销共享"
                    size="sm"
                    variant="secondary"
                    onPress={() => void revokeBotMemorySharing(mem().id)}
                  />
                  <Button
                    label="遗忘"
                    size="sm"
                    variant="secondary"
                    onPress={() => void forgetBotMemory(mem().id)}
                  />
                </View>
              </View>
            )}
          </Each>
        </Scroll>
      </If>

      {/* TAB 6: Durable Inbox & Approvals */}
      <If when={botActiveTab() === "inbox"}>
        <Scroll
          smoothWheel
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ padding: space.lg, gap: space.sm, maxWidth: 920, width: "100%", alignSelf: "center" }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(13) }}>
              {`持久化未读通知: ${botInboxUnread()} · 待审批: ${botPendingApprovals().length}`}
            </Text>
            <Button
              label="全部标为已读"
              size="sm"
              variant="secondary"
              accessibilityLabel="bot-scene-inbox-mark-read"
              onPress={() => void markBotInboxRead()}
            />
          </View>
          <Each of={botPendingApprovals()} key={ap => ap.approvalId}>
            {appr => (
              <View
                style={{
                  padding: space.md,
                  borderRadius: radii.md,
                  backgroundColor: palette().panelRaised,
                  borderWidth: 1,
                  borderColor: palette().border,
                  gap: space.xs,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                  {appr().title}
                </Text>
                <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                  {`${appr().summary} · 执行宿主: ${appr().executionHostDeviceId}`}
                </Text>
                <View style={{ flexDirection: "row", gap: space.xs }}>
                  <Button
                    label="批准"
                    size="sm"
                    variant="primary"
                    onPress={() => void decideBotApproval(appr(), true)}
                  />
                  <Button
                    label="拒绝"
                    size="sm"
                    variant="secondary"
                    onPress={() => void decideBotApproval(appr(), false)}
                  />
                </View>
              </View>
            )}
          </Each>
          <Each of={botInboxNotifications()} key={n => n.notificationId}>
            {notif => (
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().panelRaised,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                  {`${notif().title}: ${notif().summary}`}
                </Text>
                <Badge label={notif().readState.read ? "已读" : "未读"} />
              </View>
            )}
          </Each>
          <If when={botInboxNotifications().length === 0 && botPendingApprovals().length === 0}>
            <Text style={{ color: palette().textMuted, fontSize: textSize(13) }}>
              收件箱已清空，暂无待处理的回报或审批。
            </Text>
          </If>
        </Scroll>
      </If>
    </View>
  );
}
