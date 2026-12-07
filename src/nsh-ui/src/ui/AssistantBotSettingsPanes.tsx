import { effect, Scroll, Text, View, type JSX } from "nsh";
import {
  activeBotTopic,
  approveDraftDryRunAndGrant,
  botAssistants,
  botDemoRecording,
  botDevices,
  botMemories,
  botPrimaryAssistantId,
  botPublishedRoutines,
  botSkillDraft,
  botSupported,
  botTriggers,
  deleteDemoStep,
  ensureAssistantBotBootstrapped,
  forgetBotMemory,
  publishSkillRoutine,
  refreshBotMemories,
  revokeBotMemorySharing,
  setAssistantDefaultEngine,
  startDemoRecording,
  stopDemoRecording,
  synthesizeSkillDraft,
} from "../assistantBotStore";
import type { AssistantWorkspaceView } from "../assistantStore";
import { palette, radii, space, textLineHeight, textSize } from "../theme";
import { Badge, Button } from "./primitives";
import { studioGutter } from "./studio";

const CONTENT_MAX = 720;

/**
 * Assistant capabilities, engine selection, authorized devices, scoped memory,
 * and demonstration-learning routines — hosted exclusively inside `Library → Assistants`
 * so everyday chat remains uncluttered.
 */
export function AssistantCapabilitiesPane(props: { assistant: AssistantWorkspaceView }): JSX.Element {
  const matchedProfile = () =>
    botAssistants().find(
      a =>
        a.authorizedWorkspaces?.some(w => w.workspaceId === props.assistant.id && w.isAssistantHome) ||
        a.id === props.assistant.id ||
        a.name === props.assistant.name,
    ) ?? botAssistants()[0] ?? null;

  effect(() => {
    void props.assistant.id;
    void (async () => {
      const ok = await ensureAssistantBotBootstrapped();
      if (!ok) return;
      const profile = matchedProfile();
      await refreshBotMemories(profile?.id);
    })();
  });

  const assistantTriggers = () => {
    const pid = matchedProfile()?.id;
    return pid ? botTriggers().filter(t => t.assistantId === pid) : botTriggers();
  };

  return (
    <Scroll
      smoothWheel
      accessibilityLabel="assistant-capabilities-pane"
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{
        paddingHorizontal: studioGutter(),
        paddingTop: space.xl,
        paddingBottom: space.xxl,
        alignItems: "center",
      }}
    >
      <View style={{ width: "100%", maxWidth: CONTENT_MAX, gap: space.xl }}>
        <If
          when={botSupported() && matchedProfile() !== null}
          else={
            <Text style={{ color: palette().textMuted, fontSize: textSize(13) }}>
              当前宿主暂未启用 Assistant Bot 2.0.X 能力配置。
            </Text>
          }
        >
          {() => {
            const profile = () => matchedProfile()!;
            return (
              <>
                {/* Section 1: Default Engine & Devices */}
                <View style={{ gap: space.sm }}>
                  <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
                    执行引擎与授权设备
                  </Text>
                  <View
                    style={{
                      padding: space.md,
                      borderRadius: radii.md,
                      backgroundColor: palette().panelRaised,
                      borderWidth: 1,
                      borderColor: palette().borderSubtle,
                      gap: space.md,
                    }}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm }}>
                      <View style={{ gap: space.hair, flex: 1 }}>
                        <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "500" }}>
                          默认执行引擎
                        </Text>
                        <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                          {profile().defaultEngine.kind === "acp_agent"
                            ? `当前：ACP (${(profile().defaultEngine as { agentId: string }).agentId}) · 切换后对下一次新任务生效`
                            : "当前：Built-in Claw · 切换后对下一次新任务生效"}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", gap: space.xs }}>
                        <Button
                          label="Claw"
                          size="sm"
                          variant={profile().defaultEngine.kind === "built_in_claw" ? "primary" : "secondary"}
                          accessibilityLabel={`bot-engine-claw-${profile().id}`}
                          onPress={() => void setAssistantDefaultEngine(profile().id, { kind: "built_in_claw" })}
                        />
                        <Button
                          label="ACP (Codex)"
                          size="sm"
                          variant={profile().defaultEngine.kind === "acp_agent" ? "primary" : "secondary"}
                          accessibilityLabel={`bot-engine-acp-${profile().id}`}
                          onPress={() =>
                            void setAssistantDefaultEngine(profile().id, {
                              kind: "acp_agent",
                              agentId: "codex",
                            })
                          }
                        />
                      </View>
                    </View>

                    <View
                      style={{
                        paddingTop: space.sm,
                        borderTopWidth: 1,
                        borderColor: palette().borderSubtle,
                        gap: space.xs,
                      }}
                    >
                      <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                        {`已授权设备：${profile().authorizedDevices.length} 台 · 已授权工作区：${profile().authorizedWorkspaces.length} 个`}
                      </Text>
                      <If when={botDevices().length > 0}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                          <Each of={botDevices()} key={d => d.deviceId}>
                            {dev => (
                              <Badge
                                label={`${dev().deviceName}${dev().online ? " · 在线" : " · 离线"}`}
                              />
                            )}
                          </Each>
                        </View>
                      </If>
                    </View>
                  </View>
                </View>

                {/* Section 2: Scoped Memory */}
                <View style={{ gap: space.sm }}>
                  <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
                    记忆管理
                  </Text>
                  <If
                    when={botMemories().length > 0}
                    else={
                      <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                        暂无已记录的作用域记忆。助理的私密记忆不会跨助理泄漏。
                      </Text>
                    }
                  >
                    <View style={{ gap: space.xs }}>
                      <Each of={botMemories()} key={m => m.id}>
                        {mem => (
                          <View
                            accessibilityLabel={`bot-memory-${mem().id}`}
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
                              <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "500" }}>
                                {mem().title}
                              </Text>
                              <Badge
                                label={
                                  mem().sharingRevoked
                                    ? `${mem().scope.kind} · 已撤销共享`
                                    : mem().scope.kind
                                }
                              />
                            </View>
                            <Text style={{ color: palette().textMuted, fontSize: textSize(12), lineHeight: textLineHeight(12, 1.45) }}>
                              {mem().content}
                            </Text>
                            <View style={{ flexDirection: "row", gap: space.xs }}>
                              <Button
                                label="撤销共享"
                                size="sm"
                                variant="secondary"
                                accessibilityLabel={`bot-memory-revoke-${mem().id}`}
                                onPress={() => void revokeBotMemorySharing(mem().id)}
                              />
                              <Button
                                label="遗忘"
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
                </View>

                {/* Section 3: Demonstration Learning, Versioned Routines & Triggers */}
                <View style={{ gap: space.sm }}>
                  <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600" }}>
                    示范学习与自动化流程
                  </Text>
                  <View
                    style={{
                      padding: space.md,
                      borderRadius: radii.md,
                      backgroundColor: palette().panelRaised,
                      borderWidth: 1,
                      borderColor: palette().borderSubtle,
                      gap: space.sm,
                    }}
                  >
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                      <Button
                        label="开始示范录制"
                        size="sm"
                        variant="primary"
                        accessibilityLabel="bot-demo-start"
                        onPress={() => void startDemoRecording(`${profile().name} 示范流程`)}
                      />
                      <If when={botDemoRecording() !== null}>
                        <Button
                          label="停止录制"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel="bot-demo-stop"
                          onPress={() => void stopDemoRecording(botDemoRecording()!.recordingId)}
                        />
                        <Button
                          label="生成 SkillDraft"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel="bot-demo-synthesize"
                          onPress={() => void synthesizeSkillDraft(botDemoRecording()!.recordingId)}
                        />
                      </If>
                    </View>

                    <If when={botDemoRecording() !== null}>
                      <View style={{ gap: space.xs }}>
                        <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "500" }}>
                          {`示范录制：${botDemoRecording()!.title} (${botDemoRecording()!.status})`}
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
                          gap: space.xs,
                        }}
                      >
                        <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "500" }}>
                          {`SkillDraft: ${botSkillDraft()!.title} · 试跑=${botSkillDraft()!.dryRunPassed} · 授权=${botSkillDraft()!.persistentGrantApproved}`}
                        </Text>
                        <View style={{ flexDirection: "row", gap: space.xs }}>
                          <Button
                            label="试跑并通过授权"
                            size="sm"
                            variant="secondary"
                            accessibilityLabel="bot-draft-approve"
                            onPress={() => void approveDraftDryRunAndGrant(botSkillDraft()!.draftId)}
                          />
                          <Button
                            label="发布 Routine"
                            size="sm"
                            variant="primary"
                            accessibilityLabel="bot-draft-publish"
                            onPress={() => {
                              const aid = profile().id || botPrimaryAssistantId() || "asst_default";
                              const tid =
                                profile().primaryTopicId ?? activeBotTopic()?.id ?? "topic_default";
                              void publishSkillRoutine(botSkillDraft()!.draftId, aid, tid);
                            }}
                          />
                        </View>
                      </View>
                    </If>

                    <Each of={botPublishedRoutines()} key={r => `${r.routineId}_v${r.version}`}>
                      {routine => (
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                            {`${routine().title} (v${routine().version})`}
                          </Text>
                          <Badge label={`Published v${routine().version}`} />
                        </View>
                      )}
                    </Each>

                    <If when={assistantTriggers().length > 0}>
                      <View
                        style={{
                          paddingTop: space.sm,
                          borderTopWidth: 1,
                          borderColor: palette().borderSubtle,
                          gap: space.xs,
                        }}
                      >
                        <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "500" }}>
                          主动回访与触发器
                        </Text>
                        <Each of={assistantTriggers()} key={tr => tr.triggerId}>
                          {trig => (
                            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                              <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                                {trig().title}
                              </Text>
                              <Badge label={`${trig().state} · ${trig().occurrenceCount}`} />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </View>
              </>
            );
          }}
        </If>
      </View>
    </Scroll>
  );
}
