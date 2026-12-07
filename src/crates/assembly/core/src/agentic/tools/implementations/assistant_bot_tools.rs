//! Built-in Claw tools for Assistant Bot 2.0.X:
//! - `AssistantHandoff`: hand off or spawn a subtask to a named assistant by stable `assistant_id`
//! - `AssistantReport`: submit an explicit Hob-style completion report + authorized artifacts
//! - `AssistantCheckBack`: schedule a follow-up check-back or CI external event watch without occupying turns

use async_trait::async_trait;
use serde_json::{json, Value};

use crate::agentic::tools::framework::{
    PermissionIntent, Tool, ToolExposure, ToolResult, ToolUseContext,
};
use crate::util::errors::{OpenBitFunError, OpenBitFunResult};

#[cfg(feature = "assistant-bot")]
use crate::service::assistant_bot::{get_global_assistant_bot_service, StartRunOutcome};
#[cfg(feature = "assistant-bot")]
use openbitfun_product_domains::assistant_bot::*;

pub const ASSISTANT_HANDOFF_TOOL_NAME: &str = "AssistantHandoff";
pub const ASSISTANT_REPORT_TOOL_NAME: &str = "AssistantReport";
pub const ASSISTANT_CHECK_BACK_TOOL_NAME: &str = "AssistantCheckBack";

// ── AssistantHandoffTool ─────────────────────────────────────────────────────

pub struct AssistantHandoffTool;

impl AssistantHandoffTool {
    pub fn new() -> Self {
        Self
    }
}

impl Default for AssistantHandoffTool {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Tool for AssistantHandoffTool {
    fn name(&self) -> &str {
        ASSISTANT_HANDOFF_TOOL_NAME
    }

    async fn description(&self) -> OpenBitFunResult<String> {
        Ok("Hand off a task or spawn a parallel subtask to another named assistant by stable assistant_id with an explicit brief and explicitly authorized artifact IDs only.".to_string())
    }

    fn short_description(&self) -> String {
        "Delegate or hand off work to a named assistant.".to_string()
    }

    fn default_exposure(&self) -> ToolExposure {
        ToolExposure::Deferred
    }

    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "task_id": { "type": "string", "description": "Existing task ID to hand off or spawn a subtask under." },
                "from_assistant_id": { "type": "string", "description": "Stable ID of the delegating assistant." },
                "to_assistant_id": { "type": "string", "description": "Stable ID of the recipient specialist assistant." },
                "brief": { "type": "string", "description": "Explicit concise brief for the recipient (never bulk-copies private chat history)." },
                "mode": { "type": "string", "enum": ["handoff", "subtask"], "description": "handoff transfers ownership; subtask spawns a parallel child task." },
                "authorized_artifact_ids": { "type": "array", "items": { "type": "string" } },
                "target_device_id": { "type": "string" },
                "target_workspace_id": { "type": "string" }
            },
            "required": ["task_id", "from_assistant_id", "to_assistant_id", "brief"],
            "additionalProperties": false
        })
    }

    fn is_readonly(&self) -> bool {
        false
    }

    fn is_concurrency_safe(&self, _input: Option<&Value>) -> bool {
        true
    }

    fn permission_intents(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<PermissionIntent>> {
        let target = input
            .get("to_assistant_id")
            .and_then(Value::as_str)
            .unwrap_or("assistant");
        Ok(vec![PermissionIntent::new(
            "assistant.handoff",
            vec![format!("assistant:{target}")],
        )])
    }

    async fn call_impl(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<ToolResult>> {
        #[cfg(not(feature = "assistant-bot"))]
        {
            let _ = input;
            return Err(OpenBitFunError::NotImplemented(
                "assistant-bot feature is not enabled in this build".to_string(),
            ));
        }
        #[cfg(feature = "assistant-bot")]
        {
            let svc = get_global_assistant_bot_service().ok_or_else(|| {
                OpenBitFunError::tool("Assistant Bot service is unavailable".to_string())
            })?;
            let task_id = input
                .get("task_id")
                .and_then(Value::as_str)
                .ok_or_else(|| OpenBitFunError::validation("task_id is required".to_string()))?;
            let from_id = input
                .get("from_assistant_id")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    OpenBitFunError::validation("from_assistant_id is required".to_string())
                })?;
            let to_id = input
                .get("to_assistant_id")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    OpenBitFunError::validation("to_assistant_id is required".to_string())
                })?;
            let brief = input
                .get("brief")
                .and_then(Value::as_str)
                .ok_or_else(|| OpenBitFunError::validation("brief is required".to_string()))?;
            let mode = input
                .get("mode")
                .and_then(Value::as_str)
                .unwrap_or("handoff");
            let auth_artifacts: Vec<String> = input
                .get("authorized_artifact_ids")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let target_device_id = input
                .get("target_device_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            let target_workspace_id = input
                .get("target_workspace_id")
                .and_then(Value::as_str)
                .map(str::to_string);

            let task = if mode == "subtask" {
                svc.store()
                    .spawn_subtask(
                        task_id,
                        from_id.to_string(),
                        to_id.to_string(),
                        brief.to_string(),
                        auth_artifacts,
                        target_device_id.clone(),
                    )
                    .map_err(|e| OpenBitFunError::tool(e.to_string()))?
            } else {
                svc.store()
                    .handoff_or_reassign_task(
                        task_id,
                        TaskActor::Assistant {
                            assistant_id: from_id.to_string(),
                        },
                        to_id.to_string(),
                        brief.to_string(),
                        auth_artifacts,
                        true,
                    )
                    .map_err(|e| OpenBitFunError::tool(e.to_string()))?
            };

            let run_device = target_device_id
                .or_else(|| task.target_device_id.clone())
                .unwrap_or_else(|| svc.local_device_id());
            let run_outcome = svc
                .start_run(
                    &task.id,
                    run_device,
                    target_workspace_id,
                    None,
                    None,
                    None,
                    None,
                )
                .map_err(|e| OpenBitFunError::tool(e.to_string()))?;

            let live_dispatch = match &run_outcome {
                StartRunOutcome::Started(run) => svc.dispatch_run_live(run, &task, true).await.ok(),
                StartRunOutcome::WaitingForDevice { .. } => None,
            };

            let run_started = matches!(run_outcome, StartRunOutcome::Started(_));
            let result_text = format!(
                "Handed off task '{}' to assistant '{}' (run_started={}).",
                task.id, task.owner_assistant_id, run_started
            );
            Ok(vec![ToolResult::ok(
                json!({
                    "task": task,
                    "runStarted": run_started,
                    "liveDispatch": live_dispatch,
                }),
                Some(result_text),
            )])
        }
    }
}

// ── AssistantReportTool ──────────────────────────────────────────────────────

pub struct AssistantReportTool;

impl AssistantReportTool {
    pub fn new() -> Self {
        Self
    }
}

impl Default for AssistantReportTool {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Tool for AssistantReportTool {
    fn name(&self) -> &str {
        ASSISTANT_REPORT_TOOL_NAME
    }

    async fn description(&self) -> OpenBitFunResult<String> {
        Ok("Explicitly report completion results and permission-scoped artifact references for an Assistant Bot run back to its authorized reply topic.".to_string())
    }

    fn short_description(&self) -> String {
        "Submit explicit completion report for an assistant run.".to_string()
    }

    fn default_exposure(&self) -> ToolExposure {
        ToolExposure::Deferred
    }

    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "run_id": { "type": "string", "description": "Active Assistant Bot run_id." },
                "summary": { "type": "string", "description": "Actionable completion summary returned to the reply topic." },
                "artifacts": {
                    "type": "array",
                    "description": "Optional permission-scoped ArtifactRef objects produced by this run.",
                    "items": { "type": "object" }
                }
            },
            "required": ["run_id", "summary"],
            "additionalProperties": false
        })
    }

    fn is_readonly(&self) -> bool {
        false
    }

    fn is_concurrency_safe(&self, _input: Option<&Value>) -> bool {
        true
    }

    fn permission_intents(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<PermissionIntent>> {
        let run_id = input
            .get("run_id")
            .and_then(Value::as_str)
            .unwrap_or("current");
        Ok(vec![PermissionIntent::new(
            "assistant.report",
            vec![format!("run:{run_id}")],
        )])
    }

    async fn call_impl(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<ToolResult>> {
        #[cfg(not(feature = "assistant-bot"))]
        {
            let _ = input;
            return Err(OpenBitFunError::NotImplemented(
                "assistant-bot feature is not enabled in this build".to_string(),
            ));
        }
        #[cfg(feature = "assistant-bot")]
        {
            let svc = get_global_assistant_bot_service().ok_or_else(|| {
                OpenBitFunError::tool("Assistant Bot service is unavailable".to_string())
            })?;
            let run_id = input
                .get("run_id")
                .and_then(Value::as_str)
                .ok_or_else(|| OpenBitFunError::validation("run_id is required".to_string()))?;
            let summary = input
                .get("summary")
                .and_then(Value::as_str)
                .ok_or_else(|| OpenBitFunError::validation("summary is required".to_string()))?;
            let artifacts: Vec<ArtifactRef> = input
                .get("artifacts")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| OpenBitFunError::validation(format!("invalid artifacts: {e}")))?
                .unwrap_or_default();

            let res = svc
                .submit_run_report(run_id, Some(summary.to_string()), artifacts)
                .map_err(|e| OpenBitFunError::tool(e.to_string()))?;

            let result_text = format!(
                "Recorded explicit report for run '{}' (outcome={:?}, reply_topic='{}').",
                res.run.run_id, res.outcome, res.task.reply_topic_id
            );
            Ok(vec![ToolResult::ok(
                json!({
                    "outcome": format!("{:?}", res.outcome),
                    "runId": res.run.run_id,
                    "taskId": res.task.id,
                    "replyTopicId": res.task.reply_topic_id,
                }),
                Some(result_text),
            )])
        }
    }
}

// ── AssistantCheckBackTool ───────────────────────────────────────────────────

pub struct AssistantCheckBackTool;

impl AssistantCheckBackTool {
    pub fn new() -> Self {
        Self
    }
}

impl Default for AssistantCheckBackTool {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Tool for AssistantCheckBackTool {
    fn name(&self) -> &str {
        ASSISTANT_CHECK_BACK_TOOL_NAME
    }

    async fn description(&self) -> OpenBitFunResult<String> {
        Ok("Schedule a follow-up check-back returning to the original topic after a delay, or register a CI external event watch that notifies only on failure or delta without occupying model turns while waiting.".to_string())
    }

    fn short_description(&self) -> String {
        "Schedule a topic check-back or CI event watch.".to_string()
    }

    fn default_exposure(&self) -> ToolExposure {
        ToolExposure::Deferred
    }

    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "title": { "type": "string" },
                "assistant_id": { "type": "string" },
                "reply_topic_id": { "type": "string" },
                "kind": { "type": "string", "enum": ["check_back", "ci_watch"] },
                "delay_seconds": { "type": "integer", "description": "For check_back: seconds from now to check back." },
                "linked_task_id": { "type": "string" },
                "repo": { "type": "string", "description": "For ci_watch: repository name (owner/repo)." },
                "pr_number": { "type": "integer" },
                "check_name": { "type": "string" },
                "only_notify_on_failure_or_delta": { "type": "boolean" }
            },
            "required": ["title", "assistant_id", "reply_topic_id", "kind"],
            "additionalProperties": false
        })
    }

    fn is_readonly(&self) -> bool {
        false
    }

    fn is_concurrency_safe(&self, _input: Option<&Value>) -> bool {
        true
    }

    fn permission_intents(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<PermissionIntent>> {
        let topic = input
            .get("reply_topic_id")
            .and_then(Value::as_str)
            .unwrap_or("topic");
        Ok(vec![PermissionIntent::new(
            "assistant.trigger",
            vec![format!("topic:{topic}")],
        )])
    }

    async fn call_impl(
        &self,
        input: &Value,
        _context: &ToolUseContext,
    ) -> OpenBitFunResult<Vec<ToolResult>> {
        #[cfg(not(feature = "assistant-bot"))]
        {
            let _ = input;
            return Err(OpenBitFunError::NotImplemented(
                "assistant-bot feature is not enabled in this build".to_string(),
            ));
        }
        #[cfg(feature = "assistant-bot")]
        {
            let svc = get_global_assistant_bot_service().ok_or_else(|| {
                OpenBitFunError::tool("Assistant Bot service is unavailable".to_string())
            })?;
            let title = input
                .get("title")
                .and_then(Value::as_str)
                .ok_or_else(|| OpenBitFunError::validation("title is required".to_string()))?;
            let assistant_id = input
                .get("assistant_id")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    OpenBitFunError::validation("assistant_id is required".to_string())
                })?;
            let reply_topic_id = input
                .get("reply_topic_id")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    OpenBitFunError::validation("reply_topic_id is required".to_string())
                })?;
            let kind_str = input
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("check_back");
            let now = chrono::Utc::now().timestamp_millis();

            let trigger_kind = if kind_str == "ci_watch" {
                let repo = input.get("repo").and_then(Value::as_str).ok_or_else(|| {
                    OpenBitFunError::validation("repo is required for ci_watch".to_string())
                })?;
                TriggerKind::ExternalEvent {
                    source: ExternalEventSource::CiCheck {
                        repo: repo.to_string(),
                        pr_number: input.get("pr_number").and_then(Value::as_u64),
                        check_name: input
                            .get("check_name")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                    },
                    notify_filter: Some("failure".to_string()),
                }
            } else {
                let delay_secs = input
                    .get("delay_seconds")
                    .and_then(Value::as_i64)
                    .unwrap_or(300)
                    .max(1);
                TriggerKind::CheckBack {
                    check_at_ms: now + delay_secs * 1000,
                    linked_task_id: input
                        .get("linked_task_id")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                }
            };

            let saved = svc
                .store()
                .register_trigger(TriggerSpec {
                    trigger_id: String::new(),
                    title: title.to_string(),
                    assistant_id: assistant_id.to_string(),
                    target_device_id: svc.local_device_id(),
                    reply_topic_id: reply_topic_id.to_string(),
                    routine_id: None,
                    routine_version: None,
                    kind: trigger_kind,
                    stop_condition: TriggerStopCondition {
                        only_notify_on_failure_or_delta: input
                            .get("only_notify_on_failure_or_delta")
                            .and_then(Value::as_bool)
                            .unwrap_or(kind_str == "ci_watch"),
                        ..Default::default()
                    },
                    state: TriggerState::Active,
                    ownership_generation: 1,
                    occurrence_count: 0,
                    last_cursor: None,
                    created_at_ms: now,
                    updated_at_ms: now,
                })
                .map_err(|e| OpenBitFunError::tool(e.to_string()))?;
            svc.notify_background_loop();

            let result_text = format!("Scheduled check-back trigger '{}'.", saved.trigger_id);
            Ok(vec![ToolResult::ok(
                json!({ "trigger": saved }),
                Some(result_text),
            )])
        }
    }
}
