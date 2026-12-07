import { Scroll, Text, View, openUrl, type JSX } from "nsh";
import { TextView } from "nsh/base";
import {
  activeBotTasks,
  activeBotTopic,
  botArtifactPreview,
  botAssistants,
  botDesktopAutomationActive,
  botDevices,
  botSupplementTaskId,
  botTakeoverActive,
  handoffBotTask,
  inspectedBotRuns,
  inspectedBotTask,
  inspectedBotTaskId,
  previewBotArtifact,
  revokeBotArtifact,
  startBotRun,
  toggleDesktopHumanTakeover,
} from "../assistantBotStore";
import {
  assistantDisplayName,
  humanDeviceName,
  taskStatusPresentation,
} from "../assistantBotProjection";
import { palette, radii, space, textLineHeight, textSize } from "../theme";
import { StateMark } from "./fleet";
import { createMarkdownCodeActions, createMarkdownStyles, STATIC_MARKDOWN_OPTIONS } from "./markdown";
import { Badge, Button } from "./primitives";

function handleLink(event: { url: string }): void {
  const url = event.url.trim();
  if (/^(https?:|mailto:)/i.test(url)) void openUrl(url).catch(() => undefined);
}

/**
 * Contextual Task & Artifact Inspector rendered inside OpenBitFun's existing `AuxPane`
 * (right-hand inspector on desktop, native sheet on mobile). Opened only on demand
 * when the user clicks a task card or artifact in chat.
 */
export function AssistantTaskInspector(): JSX.Element {
  const task = () => inspectedBotTask() ?? activeBotTasks()[0] ?? null;
  const runs = () => inspectedBotRuns();
  const preview = () => botArtifactPreview();

  return (
    <Scroll
      smoothWheel
      accessibilityLabel="assistant-task-inspector"
      style={{ flex: 1, minHeight: 0, backgroundColor: palette().canvas }}
      contentStyle={{ padding: space.md, gap: space.md }}
    >
      {/* Real formatted Artifact Preview (Markdown / Text) */}
      <If when={preview()}>
        {art => (
          <View
            accessibilityLabel="bot-inspector-artifact-preview"
            style={{
              padding: space.md,
              borderRadius: radii.md,
              backgroundColor: palette().panelRaised,
              borderWidth: 1,
              borderColor: palette().border,
              gap: space.sm,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.xs }}>
              <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600", flex: 1, numberOfLines: 1 }}>
                {art().title}
              </Text>
              <Button
                label="关闭预览"
                size="sm"
                variant="secondary"
                accessibilityLabel="bot-inspector-close-preview"
                onPress={() => botArtifactPreview.set(null)}
              />
            </View>
            <If
              when={typeof art().decodedText === "string"}
              else={
                <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                  {`文件类型: ${art().mediaType}`}
                </Text>
              }
            >
              <TextView
                markdown={art().decodedText ?? ""}
                selectable
                links="report"
                onLinkPress={handleLink}
                options={STATIC_MARKDOWN_OPTIONS}
                codeBlockActions={createMarkdownCodeActions()}
                styles={createMarkdownStyles({ compact: true })}
              />
            </If>
          </View>
        )}
      </If>

      {/* Selected task detail */}
      <If
        when={task()}
        else={
          <View style={{ padding: space.md, gap: space.xs }}>
            <Text style={{ color: palette().text, fontSize: textSize(13), fontWeight: "600" }}>
              暂无进行中的任务
            </Text>
            <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
              在对话中直接告诉助理你想做什么，点击消息流中的任务卡片即可在这里查看委派链、执行记录和产物。
            </Text>
          </View>
        }
      >
        {current => {
          const pres = () => taskStatusPresentation(current().status);
          const ownerName = () => assistantDisplayName(current().ownerAssistantId, botAssistants());
          const devName = () => humanDeviceName(current().targetDeviceId, botDevices());
          const peers = () => botAssistants().filter(a => a.id !== current().ownerAssistantId);

          return (
            <View style={{ gap: space.md }}>
              <View style={{ gap: space.xs }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                  <StateMark state={pres().markState} />
                  <Text style={{ color: palette().text, fontSize: textSize(14), fontWeight: "600", flex: 1 }}>
                    {current().title}
                  </Text>
                  <Badge label={pres().label} />
                </View>
                <Text style={{ color: palette().textMuted, fontSize: textSize(12), lineHeight: textLineHeight(12, 1.45) }}>
                  {current().objective}
                </Text>
              </View>

              {/* Metadata summary in human terms */}
              <View
                style={{
                  padding: space.sm,
                  borderRadius: radii.sm,
                  backgroundColor: palette().canvasSubtle,
                  borderWidth: 1,
                  borderColor: palette().borderSubtle,
                  gap: space.hair,
                }}
              >
                <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                  {`当前负责：${ownerName()}`}
                </Text>
                <If when={Boolean(devName())}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`执行设备：${devName()}`}
                  </Text>
                </If>
                <If when={current().ownershipGeneration > 1}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                    {`已历经 ${current().ownershipGeneration - 1} 次交接`}
                  </Text>
                </If>
              </View>

              {/* Constraints / user supplements */}
              <If when={current().constraints.length > 0}>
                <View style={{ gap: space.xs }}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                    补充约束
                  </Text>
                  <Each of={current().constraints} key={(c, i) => `${i}:${c}`}>
                    {item => (
                      <Text style={{ color: palette().text, fontSize: textSize(12) }}>
                        {`• ${item()}`}
                      </Text>
                    )}
                  </Each>
                </View>
              </If>

              {/* Execution runs & real checkpoints */}
              <If when={runs().length > 0}>
                <View style={{ gap: space.xs }}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                    执行记录
                  </Text>
                  <Each of={runs()} key={r => r.runId}>
                    {run => (
                      <View
                        style={{
                          padding: space.sm,
                          borderRadius: radii.sm,
                          backgroundColor: palette().canvasSubtle,
                          gap: space.hair,
                        }}
                      >
                        <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "500" }}>
                          {`${assistantDisplayName(run().assistantId, botAssistants())} · ${
                            run().engine.kind === "acp_agent"
                              ? `ACP (${(run().engine as { agentId: string }).agentId})`
                              : "内置引擎"
                          } · ${run().status}`}
                        </Text>
                        <If when={Boolean(run().resultSummary)}>
                          <Text style={{ color: palette().textMuted, fontSize: textSize(12) }}>
                            {run().resultSummary ?? ""}
                          </Text>
                        </If>
                        <If when={Boolean(run().errorMessage)}>
                          <Text style={{ color: palette().danger, fontSize: textSize(12) }}>
                            {run().errorMessage ?? ""}
                          </Text>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              {/* Artifacts */}
              <If when={current().artifactRefs.length > 0}>
                <View style={{ gap: space.xs }}>
                  <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
                    {`产物 (${current().artifactRefs.length})`}
                  </Text>
                  <Each of={current().artifactRefs} key={a => a.artifactId}>
                    {art => (
                      <View
                        style={{
                          padding: space.sm,
                          borderRadius: radii.sm,
                          backgroundColor: palette().canvasSubtle,
                          borderWidth: 1,
                          borderColor: palette().borderSubtle,
                          gap: space.xs,
                        }}
                      >
                        <Text style={{ color: palette().text, fontSize: textSize(12), fontWeight: "500" }}>
                          {art().title}
                        </Text>
                        <View style={{ flexDirection: "row", gap: space.xs }}>
                          <Button
                            label="查看内容"
                            size="sm"
                            variant="secondary"
                            accessibilityLabel={`bot-inspector-preview-${art().artifactId}`}
                            onPress={() => void previewBotArtifact(art(), activeBotTopic()?.id)}
                          />
                          <Button
                            label="撤销访问"
                            size="sm"
                            variant="secondary"
                            accessibilityLabel={`bot-inspector-revoke-${art().artifactId}`}
                            onPress={() => void revokeBotArtifact(art().artifactId)}
                          />
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              {/* Contextual actions */}
              <View style={{ gap: space.xs }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                  <Button
                    label="在聊天中补充"
                    size="sm"
                    variant="secondary"
                    accessibilityLabel={`bot-inspector-supplement-${current().id}`}
                    onPress={() => botSupplementTaskId.set(current().id)}
                  />
                  <If when={current().status.kind === "queued" || current().status.kind === "failed"}>
                    <Button
                      label="重新执行"
                      size="sm"
                      variant="primary"
                      accessibilityLabel={`bot-inspector-run-${current().id}`}
                      onPress={() => void startBotRun(current().id, { executeNow: true })}
                    />
                  </If>
                </View>

                <If when={peers().length > 0}>
                  <View style={{ gap: space.hair, marginTop: space.xs }}>
                    <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>
                      转交其他助理
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                      <Each of={peers()} key={p => p.id}>
                        {peer => (
                          <Button
                            label={`交给 ${peer().name}`}
                            size="sm"
                            variant="secondary"
                            accessibilityLabel={`bot-inspector-handoff-${current().id}-${peer().id}`}
                            onPress={() =>
                              void handoffBotTask(
                                current().id,
                                peer().id,
                                `转交任务：${current().title}`,
                                current().artifactRefs.map(r => r.artifactId),
                              )
                            }
                          />
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </View>

              {/* Contextual physical desktop takeover (only surfaced inside task/device context) */}
              <If when={botTakeoverActive() || botDesktopAutomationActive() || current().status.kind === "running"}>
                <View
                  style={{
                    paddingTop: space.sm,
                    borderTopWidth: 1,
                    borderColor: palette().borderSubtle,
                    gap: space.xs,
                  }}
                >
                  <Text style={{ color: palette().textMuted, fontSize: textSize(11) }}>
                    物理桌面控制
                  </Text>
                  <Button
                    label={botTakeoverActive() ? "恢复自动化" : "接管桌面"}
                    size="sm"
                    variant={botTakeoverActive() ? "primary" : "secondary"}
                    accessibilityLabel="bot-desktop-takeover-toggle"
                    onPress={() => void toggleDesktopHumanTakeover(!botTakeoverActive())}
                  />
                </View>
              </If>
            </View>
          );
        }}
      </If>

      {/* Switch between tasks in current topic when multiple exist */}
      <If when={activeBotTasks().length > 1}>
        <View
          style={{
            paddingTop: space.sm,
            borderTopWidth: 1,
            borderColor: palette().borderSubtle,
            gap: space.xs,
          }}
        >
          <Text style={{ color: palette().textMuted, fontSize: textSize(12), fontWeight: "600" }}>
            本话题其他任务
          </Text>
          <Each of={activeBotTasks()} key={t => t.id}>
            {item => (
              <Button
                label={`${item().title} (${taskStatusPresentation(item().status).label})`}
                size="sm"
                variant={inspectedBotTaskId() === item().id ? "primary" : "secondary"}
                accessibilityLabel={`bot-inspector-select-${item().id}`}
                onPress={() => inspectedBotTaskId.set(item().id)}
              />
            )}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}
