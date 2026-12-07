//! Live execution bridge connecting `AssistantBotService` to OpenBitFun's real
//! `ConversationCoordinator` (Claw), ACP workspaces, Detached Dispatch, and `EventRouter`.
//!
//! Responsibilities:
//! - Submit real Claw dialog turns with 5-point scoped memory prompt injection and Hob report instructions
//! - Prepare authorized ACP workspace runs (`acp:*`) validated against `session_policy`
//! - Observe `TextChunk`, `DialogTurnCompleted`, `DialogTurnFailed`, `DialogTurnCancelled` via `EventSubscriber`
//! - Enforce Hob's 1-retry report nudge for background worker runs that finish without calling `AssistantReport`
//! - Persist failure/completion notifications and trigger outbound delivery flush

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use anyhow::{anyhow, Result};
use openbitfun_agent_runtime::event_bus::{EventBusError, EventSubscriberResult};
use openbitfun_agent_workflows::assistant_bot::routing::WorkerReportOutcome;
use openbitfun_events::AgenticEvent;
use openbitfun_product_domains::assistant_bot::*;
use openbitfun_runtime_ports::{
    AgentDialogPrependedReminder, AgentDialogTurnPort, AgentDialogTurnRequest,
};
use serde::{Deserialize, Serialize};

use crate::agentic::coordination::{
    ConversationCoordinator, DialogQueuePriority, DialogScheduler, DialogSubmissionPolicy,
    DialogTriggerSource,
};
use crate::agentic::events::EventSubscriber;
use crate::agentic::session_policy::check_assistant_run_engine_mode;
use crate::agentic::SessionConfig;
use crate::service::workspace::WorkspaceService;

use super::AssistantBotService;

pub const ASSISTANT_BOT_TASK_ID_METADATA_KEY: &str = "assistant_bot_task_id";
pub const ASSISTANT_BOT_RUN_ID_METADATA_KEY: &str = "assistant_bot_run_id";
pub const ASSISTANT_BOT_GENERATION_METADATA_KEY: &str = "assistant_bot_ownership_generation";

/// Runtime handles attached once Desktop or CLI boots its AgenticSystem.
#[derive(Clone)]
pub struct AssistantBotRuntimeHandles {
    pub coordinator: Arc<ConversationCoordinator>,
    pub scheduler: Arc<DialogScheduler>,
    pub workspace_service: Arc<WorkspaceService>,
}

impl AssistantBotRuntimeHandles {
    pub fn new(
        coordinator: Arc<ConversationCoordinator>,
        scheduler: Arc<DialogScheduler>,
        workspace_service: Arc<WorkspaceService>,
    ) -> Self {
        Self {
            coordinator,
            scheduler,
            workspace_service,
        }
    }
}

/// Active turn-to-run mapping tracked in memory while a real LLM turn executes.
#[derive(Debug, Clone)]
pub struct ActiveTurnRunBinding {
    pub turn_id: String,
    pub run_id: String,
    pub task_id: String,
    pub session_id: String,
    pub workspace_id: Option<String>,
    pub workspace_path: String,
    pub assistant_id: String,
    pub reply_topic_id: String,
    pub require_explicit_report: bool,
    pub explicit_report_submitted: bool,
    pub accumulated_text: String,
}

/// Outcome of dispatching an `AssistantBot` run onto live execution infrastructure.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LiveRunDispatchOutcome {
    /// Submitted directly to the local host's `ConversationCoordinator` as a Claw turn.
    SubmittedClawTurn {
        session_id: String,
        turn_id: String,
        workspace_id: Option<String>,
    },
    /// Validated for ACP execution on an authorized ACP-capable workspace; host ACP client starts turn.
    AcpExecutionReady {
        session_id: String,
        agent_id: String,
        workspace_id: String,
        workspace_path: String,
        prompt: String,
    },
    /// Target lives on another online runtime host (Git Detached Dispatch or peer OBP run).
    RemoteDispatchReady {
        target_device_id: String,
        target_workspace_id: Option<String>,
        prompt: String,
    },
    /// Runtime handles are not attached (e.g. offline/unit context); run stays persisted in store.
    StoreOnlyNoRuntime,
}

/// Shared tracker of active dialog turns belonging to Assistant Bot runs.
#[derive(Default)]
pub struct ActiveRunTracker {
    by_turn: RwLock<HashMap<String, ActiveTurnRunBinding>>,
    turn_by_run: RwLock<HashMap<String, String>>,
}

impl ActiveRunTracker {
    pub fn register(&self, binding: ActiveTurnRunBinding) {
        let turn_id = binding.turn_id.clone();
        let run_id = binding.run_id.clone();
        self.by_turn
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .insert(turn_id.clone(), binding);
        self.turn_by_run
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .insert(run_id, turn_id);
    }

    pub fn append_text(&self, turn_id: &str, chunk: &str) {
        if let Some(binding) = self
            .by_turn
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .get_mut(turn_id)
        {
            binding.accumulated_text.push_str(chunk);
        }
    }

    pub fn mark_explicit_report_submitted(&self, run_id: &str) {
        let turn_id = self
            .turn_by_run
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .get(run_id)
            .cloned();
        if let Some(tid) = turn_id {
            if let Some(binding) = self
                .by_turn
                .write()
                .unwrap_or_else(|p| p.into_inner())
                .get_mut(&tid)
            {
                binding.explicit_report_submitted = true;
            }
        }
    }

    pub fn take_by_turn(&self, turn_id: &str) -> Option<ActiveTurnRunBinding> {
        let binding = self
            .by_turn
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .remove(turn_id)?;
        self.turn_by_run
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&binding.run_id);
        Some(binding)
    }

    pub fn get_by_turn(&self, turn_id: &str) -> Option<ActiveTurnRunBinding> {
        self.by_turn
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .get(turn_id)
            .cloned()
    }
}

/// Event subscriber bridging real `ConversationCoordinator` turn events back into `AssistantBotService`.
pub struct AssistantBotEventSubscriber {
    service: Arc<AssistantBotService>,
}

impl AssistantBotEventSubscriber {
    pub fn new(service: Arc<AssistantBotService>) -> Self {
        Self { service }
    }
}

#[async_trait::async_trait]
impl EventSubscriber for AssistantBotEventSubscriber {
    async fn on_event(&self, event: &AgenticEvent) -> EventSubscriberResult {
        match event {
            AgenticEvent::TextChunk { turn_id, text, .. } => {
                self.service.tracker().append_text(turn_id, text);
            }
            AgenticEvent::DialogTurnCompleted { turn_id, .. } => {
                if let Err(err) = self.service.handle_live_turn_completed(turn_id).await {
                    log::warn!(
                        "AssistantBotEventSubscriber failed to settle completed turn {}: {}",
                        turn_id,
                        err
                    );
                    return Err(EventBusError::subscriber(err.to_string()));
                }
            }
            AgenticEvent::DialogTurnFailed { turn_id, error, .. } => {
                if let Err(err) = self.service.handle_live_turn_failed(turn_id, error).await {
                    log::warn!(
                        "AssistantBotEventSubscriber failed to settle failed turn {}: {}",
                        turn_id,
                        err
                    );
                }
            }
            AgenticEvent::DialogTurnCancelled { turn_id, .. } => {
                if let Err(err) = self
                    .service
                    .handle_live_turn_failed(turn_id, "Turn cancelled")
                    .await
                {
                    log::warn!(
                        "AssistantBotEventSubscriber failed to settle cancelled turn {}: {}",
                        turn_id,
                        err
                    );
                }
            }
            _ => {}
        }
        Ok(())
    }
}

impl AssistantBotService {
    /// Build a prompt enriched with task constraints and 5-point scoped memory injection.
    pub fn build_run_prompt(
        &self,
        assistant_id: &str,
        topic: &TopicRecord,
        objective: &str,
        constraints: &[String],
    ) -> String {
        let local_device = self.local_device_id();
        let assistant = self.store().get_assistant(assistant_id);
        let ctx = MemoryAccessContext {
            requesting_assistant_id: assistant_id.to_string(),
            requesting_device_id: local_device,
            active_topic_id: Some(topic.id.clone()),
            is_group_topic: topic.kind == TopicKind::GroupChat,
            authorized_group_or_project_scopes: assistant
                .as_ref()
                .map(|a| a.memory_scope.authorized_group_scopes.clone())
                .unwrap_or_default(),
            assistant_reads_shared_preferences: assistant
                .as_ref()
                .map(|a| a.memory_scope.read_user_shared_preferences)
                .unwrap_or(true),
            allow_legacy_compat_read: topic.kind == TopicKind::PrimaryChat,
        };

        let memories =
            self.store()
                .list_accessible_memories(&ctx, MemoryCheckPoint::PromptInjection, None);

        let mut parts = Vec::new();
        if !memories.is_empty() {
            let mut block = String::from("[Scoped Memory Context]\n");
            for m in memories.iter().take(12) {
                block.push_str("- ");
                block.push_str(&m.content);
                block.push('\n');
            }
            parts.push(block);
        }
        parts.push(objective.to_string());
        if !constraints.is_empty() {
            let mut extra = String::from("[Supplemental Constraints]\n");
            for c in constraints {
                extra.push_str("- ");
                extra.push_str(c);
                extra.push('\n');
            }
            parts.push(extra);
        }
        parts.join("\n\n")
    }

    /// Dispatch a persisted `RunRecord` onto the real host runtime (Claw, ACP, or remote peer).
    pub async fn dispatch_run_live(
        &self,
        run: &RunRecord,
        task: &TaskRecord,
        require_explicit_report: bool,
    ) -> Result<LiveRunDispatchOutcome> {
        let topic = self
            .store()
            .get_topic(&task.reply_topic_id)
            .ok_or_else(|| anyhow!("reply topic '{}' not found", task.reply_topic_id))?;
        let prompt = self.build_run_prompt(
            &run.assistant_id,
            &topic,
            &task.objective,
            &task.constraints,
        );

        let local_device = self.local_device_id();
        if !run.target_device_id.is_empty()
            && run.target_device_id != "local"
            && run.target_device_id != local_device
        {
            return Ok(LiveRunDispatchOutcome::RemoteDispatchReady {
                target_device_id: run.target_device_id.clone(),
                target_workspace_id: run.target_workspace_id.clone(),
                prompt,
            });
        }

        let Some(handles) = self.runtime_handles() else {
            return Ok(LiveRunDispatchOutcome::StoreOnlyNoRuntime);
        };

        // Resolve local execution workspace path + id.
        let (workspace_id, workspace_path) = self
            .resolve_local_execution_workspace(&handles, run, &topic)
            .await?;

        match &run.engine {
            AssistantEngineKind::AcpAgent { agent_id, .. } => {
                let mode_id = format!("acp:{agent_id}");
                check_assistant_run_engine_mode(&mode_id, true, true).map_err(|e| anyhow!(e))?;
                let ws_id = workspace_id
                    .ok_or_else(|| anyhow!("ACP execution requires an authorized workspace id"))?;
                let session_id = match run.backing_session_id.clone() {
                    Some(existing) if !existing.trim().is_empty() => existing,
                    _ => format!(
                        "acp_run_{}",
                        &uuid::Uuid::new_v4().simple().to_string()[..12]
                    ),
                };
                Ok(LiveRunDispatchOutcome::AcpExecutionReady {
                    session_id,
                    agent_id: agent_id.clone(),
                    workspace_id: ws_id,
                    workspace_path,
                    prompt,
                })
            }
            AssistantEngineKind::BuiltInClaw => {
                let session_id = match run
                    .backing_session_id
                    .clone()
                    .or_else(|| topic.backing_session_id.clone())
                {
                    Some(existing)
                        if handles
                            .coordinator
                            .get_session_manager()
                            .get_session(&existing)
                            .is_some() =>
                    {
                        existing
                    }
                    _ => {
                        let created = handles
                            .coordinator
                            .create_session_with_workspace(
                                None,
                                format!("Assistant: {}", task.title),
                                "Claw".to_string(),
                                SessionConfig {
                                    workspace_path: Some(workspace_path.clone()),
                                    workspace_id: workspace_id.clone(),
                                    ..Default::default()
                                },
                                workspace_path.clone(),
                            )
                            .await
                            .map_err(|e| anyhow!("failed to create Claw execution session: {e}"))?;
                        // Bind back onto primary topic if it had no backing session yet.
                        if topic.kind == TopicKind::PrimaryChat
                            && topic.backing_session_id.is_none()
                        {
                            let _ = self.store().open_or_get_primary_chat(
                                &run.assistant_id,
                                Some(created.session_id.clone()),
                            );
                        }
                        created.session_id
                    }
                };

                let turn_id = format!(
                    "ab_turn_{}",
                    &uuid::Uuid::new_v4().simple().to_string()[..12]
                );
                self.tracker().register(ActiveTurnRunBinding {
                    turn_id: turn_id.clone(),
                    run_id: run.run_id.clone(),
                    task_id: task.id.clone(),
                    session_id: session_id.clone(),
                    workspace_id: workspace_id.clone(),
                    workspace_path: workspace_path.clone(),
                    assistant_id: run.assistant_id.clone(),
                    reply_topic_id: task.reply_topic_id.clone(),
                    require_explicit_report,
                    explicit_report_submitted: false,
                    accumulated_text: String::new(),
                });

                let mut metadata = serde_json::Map::new();
                metadata.insert(
                    ASSISTANT_BOT_TASK_ID_METADATA_KEY.to_string(),
                    serde_json::Value::String(task.id.clone()),
                );
                metadata.insert(
                    ASSISTANT_BOT_RUN_ID_METADATA_KEY.to_string(),
                    serde_json::Value::String(run.run_id.clone()),
                );
                metadata.insert(
                    ASSISTANT_BOT_GENERATION_METADATA_KEY.to_string(),
                    serde_json::json!(run.ownership_generation),
                );

                let reminder_text = if require_explicit_report {
                    format!(
                        "You are executing background Assistant Bot task '{}' (run_id='{}', generation={}). \
                         When you finish, call the `AssistantReport` tool with run_id='{}' and a concise summary (plus any authorized artifacts). \
                         To delegate work to another named assistant, call `AssistantHandoff`. \
                         To follow up later without occupying turns, call `AssistantCheckBack`.",
                        task.id, run.run_id, run.ownership_generation, run.run_id
                    )
                } else {
                    format!(
                        "You are responding in Assistant Bot topic '{}' for task '{}' (run_id='{}', generation={}). \
                         Reply directly and concisely to the user. Use `AssistantHandoff` only if delegating to another named assistant, \
                         or `AssistantCheckBack` if scheduling a later follow-up.",
                        task.reply_topic_id, task.id, run.run_id, run.ownership_generation
                    )
                };
                let reminder = AgentDialogPrependedReminder {
                    kind: "session_message_request".to_string(),
                    text: reminder_text,
                };

                handles
                    .scheduler
                    .submit_dialog_turn(AgentDialogTurnRequest {
                        session_id: session_id.clone(),
                        message: prompt.clone(),
                        output_schema: None,
                        original_message: Some(task.objective.clone()),
                        turn_id: Some(turn_id.clone()),
                        execution: Default::default(),
                        agent_type: "Claw".to_string(),
                        workspace_path: Some(workspace_path),
                        workspace_id: workspace_id.clone(),
                        remote_connection_id: None,
                        remote_ssh_host: None,
                        policy: DialogSubmissionPolicy::new(
                            DialogTriggerSource::DesktopUi,
                            DialogQueuePriority::Normal,
                        ),
                        reply_route: None,
                        prepended_reminders: vec![reminder],
                        attachments: Vec::new(),
                        metadata,
                    })
                    .await
                    .map_err(|e| anyhow!("{e}"))?;

                Ok(LiveRunDispatchOutcome::SubmittedClawTurn {
                    session_id,
                    turn_id,
                    workspace_id,
                })
            }
        }
    }

    async fn resolve_local_execution_workspace(
        &self,
        handles: &AssistantBotRuntimeHandles,
        run: &RunRecord,
        topic: &TopicRecord,
    ) -> Result<(Option<String>, String)> {
        let candidate_ws_id = run
            .target_workspace_id
            .clone()
            .or_else(|| topic.backing_workspace_id.clone());

        if let Some(ref ws_id) = candidate_ws_id {
            if let Some(ws) = handles.workspace_service.get_workspace(ws_id).await {
                return Ok((Some(ws.id), ws.root_path.to_string_lossy().to_string()));
            }
        }

        if let Some(primary) = handles
            .workspace_service
            .get_primary_assistant_workspace()
            .await
        {
            return Ok((
                Some(primary.id),
                primary.root_path.to_string_lossy().to_string(),
            ));
        }

        let created = handles
            .workspace_service
            .create_assistant_workspace(None)
            .await
            .map_err(|e| anyhow!("failed to provision default assistant workspace: {e}"))?;
        Ok((
            Some(created.id),
            created.root_path.to_string_lossy().to_string(),
        ))
    }

    /// Settle a completed Claw turn: honor explicit `AssistantReport`, apply Hob's 1-retry nudge
    /// if a background worker exited without reporting, or finalize interactive replies.
    pub(crate) async fn handle_live_turn_completed(&self, turn_id: &str) -> Result<()> {
        let Some(binding) = self.tracker().take_by_turn(turn_id) else {
            return Ok(());
        };
        if binding.explicit_report_submitted {
            return Ok(());
        }

        let summary =
            if !binding.require_explicit_report && !binding.accumulated_text.trim().is_empty() {
                Some(binding.accumulated_text.trim().to_string())
            } else {
                None
            };

        let result = self.submit_run_report(&binding.run_id, summary, Vec::new())?;

        match result.outcome {
            WorkerReportOutcome::NudgeForExplicitReport => {
                // Hob 1-retry nudge: ask the worker once to call `AssistantReport`.
                if let Some(handles) = self.runtime_handles() {
                    let nudge_turn_id = format!(
                        "ab_nudge_{}",
                        &uuid::Uuid::new_v4().simple().to_string()[..12]
                    );
                    self.tracker().register(ActiveTurnRunBinding {
                        turn_id: nudge_turn_id.clone(),
                        accumulated_text: String::new(),
                        ..binding.clone()
                    });
                    let _ = handles
                        .scheduler
                        .submit_dialog_turn(AgentDialogTurnRequest {
                            session_id: binding.session_id.clone(),
                            message: format!(
                                "You finished the previous turn without calling `AssistantReport`. \
                                 Please call `AssistantReport` now with run_id='{}' and a concise summary of what you completed or why you are blocked.",
                                binding.run_id
                            ),
                            output_schema: None,
                            original_message: None,
                            turn_id: Some(nudge_turn_id),
                            execution: Default::default(),
                            agent_type: "Claw".to_string(),
                            workspace_path: Some(binding.workspace_path),
                            workspace_id: binding.workspace_id,
                            remote_connection_id: None,
                            remote_ssh_host: None,
                            policy: DialogSubmissionPolicy::new(
                                DialogTriggerSource::ScheduledJob,
                                DialogQueuePriority::High,
                            ),
                            reply_route: None,
                            prepended_reminders: Vec::new(),
                            attachments: Vec::new(),
                            metadata: serde_json::Map::new(),
                        })
                        .await;
                }
            }
            WorkerReportOutcome::MarkStuckNoReport => {
                let _ = self.store().record_notification(
                    NotificationRecord {
                        assistant_id: binding.assistant_id,
                        task_id: Some(binding.task_id),
                        run_id: Some(binding.run_id),
                        topic_id: binding.reply_topic_id.clone(),
                        source_device_id: self.local_device_id(),
                        kind: NotificationKind::TaskFailure,
                        fact_fingerprint: format!("stuck:{}", turn_id),
                        title: "Worker stuck without report".to_string(),
                        summary: "Worker exited twice without submitting an explicit report."
                            .to_string(),
                        ..Default::default()
                    },
                    vec![DeliveryChannel::TopicStream {
                        topic_id: binding.reply_topic_id,
                    }],
                    false,
                    false,
                    50,
                );
                self.notify_background_loop();
            }
            WorkerReportOutcome::AcceptAndComplete => {
                let _ = self.store().record_notification(
                    NotificationRecord {
                        assistant_id: binding.assistant_id,
                        task_id: Some(binding.task_id),
                        run_id: Some(binding.run_id.clone()),
                        topic_id: binding.reply_topic_id.clone(),
                        source_device_id: self.local_device_id(),
                        kind: NotificationKind::TaskReport,
                        fact_fingerprint: format!("done:{}", binding.run_id),
                        title: "Task report ready".to_string(),
                        summary: result
                            .run
                            .result_summary
                            .unwrap_or_else(|| "Completed".to_string()),
                        ..Default::default()
                    },
                    vec![DeliveryChannel::TopicStream {
                        topic_id: binding.reply_topic_id,
                    }],
                    false,
                    false,
                    50,
                );
                self.notify_background_loop();
            }
            WorkerReportOutcome::RecordSupersededStaleGeneration => {}
        }
        Ok(())
    }

    pub(crate) async fn handle_live_turn_failed(&self, turn_id: &str, error: &str) -> Result<()> {
        let Some(binding) = self.tracker().take_by_turn(turn_id) else {
            return Ok(());
        };
        let now = chrono::Utc::now().timestamp_millis();
        self.store().write(|db| {
            if let Some(run) = db.runs.get_mut(&binding.run_id) {
                run.status = RunStatus::Failed;
                run.error_message = Some(error.to_string());
                run.finished_at_ms = Some(now);
            }
            if let Some(task) = db.tasks.get_mut(&binding.task_id) {
                task.status = TaskStatus::Failed {
                    reason: error.to_string(),
                };
                task.updated_at_ms = now;
            }
            Ok(())
        })?;
        let run_id = binding.run_id.clone();
        let _ = self.store().record_notification(
            NotificationRecord {
                assistant_id: binding.assistant_id,
                task_id: Some(binding.task_id),
                run_id: Some(run_id.clone()),
                topic_id: binding.reply_topic_id.clone(),
                source_device_id: self.local_device_id(),
                kind: NotificationKind::TaskFailure,
                fact_fingerprint: format!("fail:{turn_id}"),
                title: "Assistant run failed".to_string(),
                summary: error.to_string(),
                ..Default::default()
            },
            vec![DeliveryChannel::TopicStream {
                topic_id: binding.reply_topic_id,
            }],
            false,
            false,
            50,
        );
        self.notify_background_loop();
        self.emit_change("run_failed", Some(&run_id));
        Ok(())
    }
}
