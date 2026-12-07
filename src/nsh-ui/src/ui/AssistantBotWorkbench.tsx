import { cleanup, effect, Text, View } from "nsh";
import {
  activeBotTasks,
  activeBotTopic,
  activeTopicCombinedMessages,
  approveDraftDryRunAndGrant,
  bootstrapAssistantBot,
  botActiveTab,
  botArtifactPreview,
  botAssistants,
  botDemoRecording,
  botDraftInput,
  botError,
  botInboxNotifications,
  botInboxUnread,
  botMemories,
  botNewGroupTitle,
  botNotice,
  botPendingApprovals,
  botPrimaryAssistantId,
  botPublishedRoutines,
  botSelectedMentions,
  botSkillDraft,
  botSupplementTaskId,
  botSupported,
  botTakeoverActive,
  botTopics,
  botTriggers,
  createBotGroupTopic,
  decideBotApproval,
  deleteDemoStep,
  disposeAssistantBotListener,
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
import { palette, radii, space, textSize } from "../theme";
import { Badge, Button, FieldInput, SegmentedTabs } from "./primitives";

export interface AssistantBotWorkbenchProps {
  assistantWorkspaceId: string;
}

const TAB_ITEMS = [
  { value: "chat" as const, label: "Chat", accessibilityLabel: "bot-tab-chat" },
  { value: "tasks" as const, label: "Tasks", accessibilityLabel: "bot-tab-tasks" },
  { value: "triggers" as const, label: "Engines", accessibilityLabel: "bot-tab-triggers" },
  { value: "routines" as const, label: "Routines", accessibilityLabel: "bot-tab-routines" },
  { value: "memory" as const, label: "Memory", accessibilityLabel: "bot-tab-memory" },
  { value: "inbox" as const, label: "Inbox", accessibilityLabel: "bot-tab-inbox" },
];

export function AssistantBotWorkbench(props: AssistantBotWorkbenchProps) {
  effect(() => {
    void props.assistantWorkspaceId;
    void (async () => {
      const ok = await bootstrapAssistantBot();
      if (!ok) return;
      await openAssistantPrimaryChat();
      await refreshBotInbox();
      await refreshBotMemories();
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
    const mentions = botSelectedMentions();
    botDraftInput.set("");
    botSelectedMentions.set([]);
    await sendBotTopicMessage({
      topicId: topic.id,
      body: text,
      mentions,
      intent: suppId ? { kind: "supplement_task", taskId: suppId } : { kind: "new_task" },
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
          onChange={tab => {
            botActiveTab.set(tab);
            if (tab === "memory") void refreshBotMemories();
            if (tab === "inbox") void refreshBotInbox();
          }}
        />

        <If when={botNotice() !== ""}>
          <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>{botNotice()}</Text>
        </If>
        <If when={botError() !== ""}>
          <Text style={{ color: palette().danger, fontSize: textSize(12) }}>{botError()}</Text>
        </If>

        <If when={botActiveTab() === "chat"}>
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, alignItems: "center" }}>
              <Each of={botTopics()} key={t => t.id}>
                {topic => (
                  <Button
                    label={topic().title}
                    size="sm"
                    variant={activeBotTopic()?.id === topic().id ? "primary" : "secondary"}
                    accessibilityLabel={`bot-topic-${topic().id}`}
                    onPress={() => void loadTopicView(topic().id)}
                  />
                )}
              </Each>
            </View>

            <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <FieldInput
                  value={botNewGroupTitle()}
                  onChange={event => botNewGroupTitle.set(event.value)}
                  placeholder="New group topic title (e.g. Research Squad)..."
                  accessibilityLabel="bot-new-group-title"
                  style={{
                    color: palette().text,
                    placeholderColor: palette().textMuted,
                    backgroundColor: palette().inputBg,
                    borderColor: palette().border,
                  }}
                />
              </View>
              <Button
                label="Create Group"
                size="sm"
                variant="secondary"
                accessibilityLabel="bot-create-group"
                onPress={() => void handleCreateGroup()}
              />
            </View>

            <If when={botArtifactPreview() !== null}>
              <View
                accessibilityLabel="bot-artifact-preview"
                style={{
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().canvasSubtle,
                  borderWidth: 1,
                  borderColor: palette().border,
                  gap: space.xxs,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "600" }}>
                    {`Artifact Preview: ${botArtifactPreview()!.title} (${botArtifactPreview()!.mediaType})`}
                  </Text>
                  <Button
                    label="Close"
                    size="sm"
                    variant="secondary"
                    accessibilityLabel="bot-close-artifact-preview"
                    onPress={() => botArtifactPreview.set(null)}
                  />
                </View>
                <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>
                  {`Base64 payload (${botArtifactPreview()!.contentBase64.length} chars)`}
                </Text>
              </View>
            </If>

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
                          {art => (
                            <View style={{ flexDirection: "row", gap: space.xxs, alignItems: "center" }}>
                              <Badge label={`${art().title} (${art().sourceDeviceId})`} />
                              <Button
                                label="Preview"
                                size="sm"
                                variant="secondary"
                                accessibilityLabel={`bot-preview-artifact-${art().artifactId}`}
                                onPress={() => void previewBotArtifact(art(), msg().topicId)}
                              />
                              <Button
                                label="Revoke"
                                size="sm"
                                variant="secondary"
                                accessibilityLabel={`bot-revoke-artifact-${art().artifactId}`}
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
            </View>

            <If when={botAssistants().length > 1}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, alignItems: "center" }}>
                <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>@Mention:</Text>
                <Each of={botAssistants()} key={a => a.id}>
                  {asst => (
                    <Button
                      label={`@${asst().name}`}
                      size="sm"
                      variant={botSelectedMentions().includes(asst().id) ? "primary" : "secondary"}
                      accessibilityLabel={`bot-mention-${asst().id}`}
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
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                    <Button
                      label="Run Live"
                      size="sm"
                      variant="primary"
                      accessibilityLabel={`bot-run-live-${task().id}`}
                      onPress={() => void startBotRun(task().id, { executeNow: true })}
                    />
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
                    <Each of={botAssistants().filter(a => a.id !== task().ownerAssistantId)} key={a => a.id}>
                      {peer => (
                        <Button
                          label={`Handoff -> ${peer().name}`}
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={`bot-handoff-${task().id}-${peer().id}`}
                          onPress={() =>
                            void handoffBotTask(
                              task().id,
                              peer().id,
                              `Handoff requested from workbench for ${task().title}`,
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

        <If when={botActiveTab() === "routines"}>
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", gap: space.xs, alignItems: "center" }}>
              <Button
                label="Start Demo Recording"
                size="sm"
                variant="primary"
                accessibilityLabel="bot-demo-start"
                onPress={() => void startDemoRecording("Recorded Routine")}
              />
              <If when={botDemoRecording() !== null}>
                <Button
                  label="Stop Recording"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel="bot-demo-stop"
                  onPress={() => void stopDemoRecording(botDemoRecording()!.recordingId)}
                />
                <Button
                  label="Synthesize SkillDraft"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel="bot-demo-synthesize"
                  onPress={() => void synthesizeSkillDraft(botDemoRecording()!.recordingId)}
                />
              </If>
            </View>

            <If when={botDemoRecording() !== null}>
              <View
                style={{
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().canvasSubtle,
                  gap: space.xs,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "600" }}>
                  {`Recording: ${botDemoRecording()!.title} (${botDemoRecording()!.status})`}
                </Text>
                <Each of={botDemoRecording()!.steps} key={st => st.stepId}>
                  {step => (
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                      <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                        {`${step().actionKind}: ${step().targetSummary}`}
                      </Text>
                      <Button
                        label="Delete Step"
                        size="sm"
                        variant="secondary"
                        accessibilityLabel={`bot-demo-delete-${step().stepId}`}
                        onPress={() =>
                          void deleteDemoStep(botDemoRecording()!.recordingId, step().stepId)
                        }
                      />
                    </View>
                  )}
                </Each>
              </View>
            </If>

            <If when={botSkillDraft() !== null}>
              <View
                accessibilityLabel="bot-skill-draft"
                style={{
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().canvasSubtle,
                  borderWidth: 1,
                  borderColor: palette().border,
                  gap: space.xs,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "600" }}>
                  {`SkillDraft: ${botSkillDraft()!.title} · DryRun=${botSkillDraft()!.dryRunPassed} · Grant=${botSkillDraft()!.persistentGrantApproved}`}
                </Text>
                <View style={{ flexDirection: "row", gap: space.xs }}>
                  <Button
                    label="Approve Dry-Run & Grant"
                    size="sm"
                    variant="secondary"
                    accessibilityLabel="bot-draft-approve"
                    onPress={() => void approveDraftDryRunAndGrant(botSkillDraft()!.draftId)}
                  />
                  <Button
                    label="Publish Routine"
                    size="sm"
                    variant="primary"
                    accessibilityLabel="bot-draft-publish"
                    onPress={() => {
                      const aid = botPrimaryAssistantId() ?? botAssistants()[0]?.id ?? "asst_default";
                      const tid = activeBotTopic()?.id ?? "topic_default";
                      void publishSkillRoutine(botSkillDraft()!.draftId, aid, tid);
                    }}
                  />
                </View>
              </View>
            </If>

            <Each of={botPublishedRoutines()} key={r => `${r.routineId}_v${r.version}`}>
              {routine => (
                <View style={{ flexDirection: "row", justifyContent: "space-between", padding: space.xs }}>
                  <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                    {`${routine().title} (v${routine().version})`}
                  </Text>
                  <Badge label={`Published v${routine().version}`} />
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={botActiveTab() === "memory"}>
          <View style={{ gap: space.xs }}>
            <Each of={botMemories()} key={m => m.id}>
              {mem => (
                <View
                  accessibilityLabel={`bot-memory-${mem().id}`}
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
                      {mem().title}
                    </Text>
                    <Badge
                      label={mem().sharingRevoked ? `${mem().scope.kind} (Revoked)` : mem().scope.kind}
                    />
                  </View>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {mem().content}
                  </Text>
                  <View style={{ flexDirection: "row", gap: space.xs }}>
                    <Button
                      label="Revoke Sharing"
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={`bot-memory-revoke-${mem().id}`}
                      onPress={() => void revokeBotMemorySharing(mem().id)}
                    />
                    <Button
                      label="Forget"
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={`bot-memory-forget-${mem().id}`}
                      onPress={() => void forgetBotMemory(mem().id)}
                    />
                  </View>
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
