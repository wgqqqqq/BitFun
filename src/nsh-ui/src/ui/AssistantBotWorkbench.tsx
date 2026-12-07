import { cleanup, effect, Text, View } from "nsh";
import {
  activeBotTasks,
  activeBotTopic,
  activeTopicCombinedMessages,
  bootstrapAssistantBot,
  botActiveTab,
  botAssistants,
  botDraftInput,
  botError,
  botInboxNotifications,
  botInboxUnread,
  botNotice,
  botPendingApprovals,
  botSupplementTaskId,
  botSupported,
  botTakeoverActive,
  botTriggers,
  decideBotApproval,
  disposeAssistantBotListener,
  flushPendingOutboundMessages,
  markBotInboxRead,
  openAssistantPrimaryChat,
  pendingOutboundMessages,
  refreshBotInbox,
  sendBotTopicMessage,
  setAssistantDefaultEngine,
  toggleDesktopHumanTakeover,
} from "../assistantBotStore";
import { palette, radii, space, textSize } from "../theme";
import { Badge, Button, FieldInput, SegmentedTabs } from "./primitives";

export interface AssistantBotWorkbenchProps {
  assistantWorkspaceId: string;
}

const TAB_ITEMS = [
  { value: "chat" as const, label: "Primary Chat", accessibilityLabel: "bot-tab-chat" },
  { value: "tasks" as const, label: "Tasks & Handoffs", accessibilityLabel: "bot-tab-tasks" },
  { value: "triggers" as const, label: "Engines & Triggers", accessibilityLabel: "bot-tab-triggers" },
  { value: "inbox" as const, label: "Inbox & Takeover", accessibilityLabel: "bot-tab-inbox" },
];

export function AssistantBotWorkbench(props: AssistantBotWorkbenchProps) {
  effect(() => {
    void props.assistantWorkspaceId;
    void (async () => {
      const ok = await bootstrapAssistantBot();
      if (!ok) return;
      await openAssistantPrimaryChat();
      await refreshBotInbox();
    })();
  });

  cleanup(() => {
    disposeAssistantBotListener();
  });

  const handleSend = async (mode: "new" | "supplement") => {
    const topic = activeBotTopic();
    const text = botDraftInput().trim();
    if (!topic || !text) return;
    const suppId = mode === "supplement" ? botSupplementTaskId() : null;
    botDraftInput.set("");
    await sendBotTopicMessage({
      topicId: topic.id,
      body: text,
      intent: suppId ? { kind: "supplement_task", taskId: suppId } : { kind: "new_task" },
    });
  };

  return (
    <If when={botSupported() && (botAssistants().length > 0 || activeBotTopic() !== null)}>
      <View
        accessibilityLabel="assistant-bot-workbench"
        style={{
          marginTop: space.md,
          padding: space.md,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().panelRaised,
          gap: space.sm,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: space.sm,
          }}
        >
          <View style={{ gap: space.xxs }}>
            <Text style={{ color: palette().text, fontSize: textSize(15), fontWeight: "600" }}>
              {activeBotTopic()?.title ?? "Assistant Workbench"}
            </Text>
            <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
              {`${activeBotTopic() ? `Host: ${activeBotTopic()!.writerHostDeviceId}` : "Host synced"} · Unread: ${botInboxUnread()}${
                pendingOutboundMessages().length > 0
                  ? ` · Pending delivery: ${pendingOutboundMessages().length}`
                  : ""
              }`}
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: space.xs }}>
            <If when={pendingOutboundMessages().length > 0}>
              <Button
                label="Retry pending"
                size="sm"
                variant="secondary"
                accessibilityLabel="bot-retry-pending"
                onPress={() => void flushPendingOutboundMessages(activeBotTopic()?.id)}
              />
            </If>
            <Button
              label={botTakeoverActive() ? "Resume Automation" : "Take Over Desktop"}
              size="sm"
              variant={botTakeoverActive() ? "primary" : "secondary"}
              accessibilityLabel="bot-desktop-takeover-toggle"
              onPress={() => void toggleDesktopHumanTakeover(!botTakeoverActive())}
            />
          </View>
        </View>

        <SegmentedTabs
          options={TAB_ITEMS}
          value={botActiveTab()}
          onChange={tab => botActiveTab.set(tab)}
        />

        <If when={botNotice() !== ""}>
          <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>{botNotice()}</Text>
        </If>
        <If when={botError() !== ""}>
          <Text style={{ color: palette().danger, fontSize: textSize(12) }}>{botError()}</Text>
        </If>

        <If when={botActiveTab() === "chat"}>
          <View style={{ gap: space.sm }}>
            <View style={{ gap: space.xs }}>
              <Each of={activeTopicCombinedMessages()} key={msg => msg.id}>
                {msg => (
                  <View
                    accessibilityLabel={`bot-msg-${msg().id}`}
                    style={{
                      padding: space.sm,
                      borderRadius: radii.sm,
                      backgroundColor: palette().canvasSubtle,
                      borderWidth: 1,
                      borderColor: palette().borderSubtle,
                      gap: space.xxs,
                    }}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.xs }}>
                      <Text style={{ color: palette().textMuted, fontSize: textSize(11), fontWeight: "600" }}>
                        {msg().sender.kind === "assistant"
                          ? `Assistant (${(msg().sender as { assistantId: string }).assistantId})`
                          : msg().sender.kind === "user"
                            ? `You (${(msg().sender as { deviceId: string }).deviceId})`
                            : "System"}
                      </Text>
                      <Badge
                        label={
                          msg().deliveryState.kind === "pending_delivery"
                            ? "Pending delivery"
                            : msg().deliveryState.kind
                        }
                      />
                    </View>
                    <Text style={{ color: palette().text, fontSize: textSize(13) }}>
                      {msg().body}
                    </Text>
                    <If when={msg().artifactRefs.length > 0}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                        <Each of={msg().artifactRefs} key={art => art.artifactId}>
                          {art => <Badge label={`${art().title} (${art().sourceDeviceId})`} />}
                        </Each>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </View>

            <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <FieldInput
                  value={botDraftInput()}
                  onChange={event => botDraftInput.set(event.value)}
                  placeholder="Delegate a task or @mention a specialist..."
                  accessibilityLabel="bot-composer-input"
                  style={{
                    color: palette().text,
                    placeholderColor: palette().textMuted,
                    backgroundColor: palette().inputBg,
                    borderColor: palette().border,
                  }}
                />
              </View>
              <Button
                label="Send Task"
                size="sm"
                variant="primary"
                accessibilityLabel="bot-send-new-task"
                onPress={() => void handleSend("new")}
              />
              <If when={botSupplementTaskId() !== null}>
                <Button
                  label="Supplement"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel="bot-send-supplement"
                  onPress={() => void handleSend("supplement")}
                />
              </If>
            </View>
          </View>
        </If>

        <If when={botActiveTab() === "tasks"}>
          <View style={{ gap: space.xs }}>
            <Each of={activeBotTasks()} key={t => t.id}>
              {task => (
                <View
                  accessibilityLabel={`bot-task-${task().id}`}
                  style={{
                    padding: space.sm,
                    borderRadius: radii.sm,
                    backgroundColor: palette().canvasSubtle,
                    borderWidth: 1,
                    borderColor: palette().borderSubtle,
                    gap: space.xxs,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                      {task().title}
                    </Text>
                    <Badge label={task().status.kind} />
                  </View>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`Owner: ${task().ownerAssistantId} · Gen #${task().ownershipGeneration}${
                      task().targetDeviceId ? ` · Device: ${task().targetDeviceId}` : ""
                    }`}
                  </Text>
                  <If when={task().constraints.length > 0}>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>
                      {`Supplements: ${task().constraints.join(" | ")}`}
                    </Text>
                  </If>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <Button
                      label="Select to Supplement"
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={`bot-select-supplement-${task().id}`}
                      onPress={() => {
                        botSupplementTaskId.set(task().id);
                        botActiveTab.set("chat");
                      }}
                    />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={botActiveTab() === "triggers"}>
          <View style={{ gap: space.sm }}>
            <Each of={botAssistants()} key={a => a.id}>
              {asst => (
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: space.sm,
                    borderRadius: radii.sm,
                    backgroundColor: palette().canvasSubtle,
                  }}
                >
                  <View style={{ gap: space.xxs }}>
                    <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                      {asst().name}
                    </Text>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                      {asst().defaultEngine.kind === "acp_agent"
                        ? `Engine: ACP (${(asst().defaultEngine as { agentId: string }).agentId})`
                        : "Engine: Built-in Claw"}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <Button
                      label="Claw"
                      size="sm"
                      variant={asst().defaultEngine.kind === "built_in_claw" ? "primary" : "secondary"}
                      accessibilityLabel={`bot-engine-claw-${asst().id}`}
                      onPress={() => void setAssistantDefaultEngine(asst().id, { kind: "built_in_claw" })}
                    />
                    <Button
                      label="ACP (Codex)"
                      size="sm"
                      variant={asst().defaultEngine.kind === "acp_agent" ? "primary" : "secondary"}
                      accessibilityLabel={`bot-engine-acp-${asst().id}`}
                      onPress={() =>
                        void setAssistantDefaultEngine(asst().id, {
                          kind: "acp_agent",
                          agentId: "codex",
                        })
                      }
                    />
                  </View>
                </View>
              )}
            </Each>
            <Each of={botTriggers()} key={tr => tr.triggerId}>
              {trig => (
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    padding: space.xs,
                  }}
                >
                  <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                    {`${trig().title} (${trig().targetDeviceId})`}
                  </Text>
                  <Badge label={`${trig().state} · ${trig().occurrenceCount}`} />
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={botActiveTab() === "inbox"}>
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                {`Durable unread: ${botInboxUnread()}`}
              </Text>
              <Button
                label="Mark all read"
                size="sm"
                variant="secondary"
                accessibilityLabel="bot-inbox-mark-read"
                onPress={() => void markBotInboxRead()}
              />
            </View>
            <Each of={botPendingApprovals()} key={ap => ap.approvalId}>
              {appr => (
                <View
                  accessibilityLabel={`bot-approval-${appr().approvalId}`}
                  style={{
                    padding: space.sm,
                    borderRadius: radii.sm,
                    backgroundColor: palette().canvasSubtle,
                    borderWidth: 1,
                    borderColor: palette().border,
                    gap: space.xs,
                  }}
                >
                  <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
                    {appr().title}
                  </Text>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`${appr().summary} · Exec host: ${appr().executionHostDeviceId}`}
                  </Text>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <Button
                      label="Approve"
                      size="sm"
                      variant="primary"
                      accessibilityLabel={`bot-approve-${appr().approvalId}`}
                      onPress={() => void decideBotApproval(appr(), true)}
                    />
                    <Button
                      label="Deny"
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={`bot-deny-${appr().approvalId}`}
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
                    padding: space.xs,
                  }}
                >
                  <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                    {`${notif().title}: ${notif().summary}`}
                  </Text>
                  <Badge label={notif().readState.read ? "Read" : "Unread"} />
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}
