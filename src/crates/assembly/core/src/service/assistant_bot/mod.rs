//! Unified host service for Assistant Bot 2.0.X orchestration.
//!
//! Shared across Desktop, Mobile (via OBP), CLI peer host, and IM bots so every surface
//! opens the exact same primary chat, task delegations, handoffs, triggers, approvals,
//! scoped memories, demo learning workflows, and desktop takeover state.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use anyhow::Result;
use openbitfun_events::EventEmitter;
use openbitfun_product_domains::assistant_bot::*;
pub use openbitfun_services_integrations::assistant_bot::{
    AssistantBotStore, AssistantInboxProjection, MigrationRunMode, RunReportResult,
    SendMessageOutcome, SendTopicMessageInput, StartRunOutcome, TriggerIngestResult,
};

/// Event emitted on the host event stream whenever assistant-bot state changes.
pub const ASSISTANT_BOT_CHANGED_EVENT: &str = "assistant_bot://changed";

static GLOBAL_ASSISTANT_BOT_SERVICE: OnceLock<Arc<AssistantBotService>> = OnceLock::new();

/// Host-owned Assistant Bot service wrapping the crash-safe `AssistantBotStore`.
pub struct AssistantBotService {
    store: AssistantBotStore,
    emitter: OnceLock<Arc<dyn EventEmitter>>,
}

impl AssistantBotService {
    /// Open or initialize the service store under `root_dir` for `local_device_id`.
    pub fn open(root_dir: PathBuf, local_device_id: impl Into<String>) -> Result<Self> {
        let store = AssistantBotStore::open(root_dir, local_device_id)?;
        Ok(Self {
            store,
            emitter: OnceLock::new(),
        })
    }

    /// Open using the default `PathManager` user data directory.
    pub fn open_default(local_device_id: impl Into<String>) -> Result<Self> {
        let dir = crate::infrastructure::get_path_manager_arc()
            .user_data_dir()
            .join("assistant_bot");
        Self::open(dir, local_device_id)
    }

    /// Attach a host-agnostic `EventEmitter` so frontends receive live change notifications.
    pub fn attach_emitter(&self, emitter: Arc<dyn EventEmitter>) {
        let _ = self.emitter.set(emitter);
    }

    pub fn store(&self) -> &AssistantBotStore {
        &self.store
    }

    /// Advertised 2.0.X capability set for cross-version negotiation.
    pub fn capabilities(&self) -> AssistantCapabilitySet {
        AssistantCapabilitySet::current_full()
    }

    fn emit_change(&self, kind: &str, id: Option<&str>) {
        if let Some(emitter) = self.emitter.get() {
            let payload = serde_json::json!({
                "kind": kind,
                "id": id,
                "revision": self.store.revision(),
            });
            let emitter = Arc::clone(emitter);
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                handle.spawn(async move {
                    let _ = emitter.emit(ASSISTANT_BOT_CHANGED_EVENT, payload).await;
                });
            }
        }
    }

    /// Harvest legacy `WorkspaceKind::Assistant` workspaces (and legacy cron jobs when enabled)
    /// and execute crash-safe, idempotent migration on startup.
    #[cfg(feature = "workspace-runtime")]
    pub async fn bootstrap_from_workspace_service(
        &self,
        ws_service: &crate::service::workspace::WorkspaceService,
        scope: AssistantScope,
        source_device_id: impl Into<String>,
    ) -> Result<MigrationManifest> {
        let source_device_id = source_device_id.into();
        let primary_ws_id = ws_service
            .get_primary_assistant_workspace()
            .await
            .map(|w| w.id);

        let workspaces = ws_service.get_assistant_workspaces().await;
        let mut assistants = Vec::with_capacity(workspaces.len());
        for ws in workspaces {
            assistants.push(LegacyAssistantWorkspaceSnapshot {
                workspace_id: ws.id.clone(),
                display_name: ws.name.clone(),
                root_path: ws.root_path.to_string_lossy().to_string(),
                legacy_assistant_id: ws.assistant_id.clone(),
                is_primary_on_device: primary_ws_id.as_deref() == Some(ws.id.as_str()),
                existing_session_ids: Vec::new(),
                existing_primary_session_id: None,
                persona_name: ws.identity.as_ref().and_then(|i| i.name.clone()),
                avatar: ws.identity.as_ref().and_then(|i| i.avatar.clone()),
                emoji: ws.identity.as_ref().and_then(|i| i.emoji.clone()),
            });
        }

        let mut cron_jobs = Vec::new();
        #[cfg(all(feature = "agent-runtime", feature = "scheduled-jobs"))]
        if let Some(cron_svc) = crate::service::cron::get_global_cron_service() {
            for job in cron_svc.list_jobs().await {
                let (cron_expr, timezone) = match &job.schedule {
                    crate::service::cron::CronSchedule::Cron { expr, tz } => {
                        (expr.clone(), tz.clone())
                    }
                    crate::service::cron::CronSchedule::Every { every_ms, .. } => {
                        (format!("every:{every_ms}ms"), None)
                    }
                    crate::service::cron::CronSchedule::At { at } => (format!("at:{at}"), None),
                };
                cron_jobs.push(LegacyCronJobSnapshot {
                    job_id: job.id.clone(),
                    name: job.name.clone(),
                    cron_expr,
                    timezone,
                    enabled: job.enabled,
                    target_device_id: source_device_id.clone(),
                    target_workspace_id: job.workspace().workspace_id.clone(),
                    target_session_id: job.session_id().map(str::to_string),
                    report_policy_json: serde_json::to_string(&job.report_policy)
                        .unwrap_or_default(),
                    currently_running: job.state.last_run_started_at_ms.is_some_and(|started| {
                        job.state
                            .last_run_finished_at_ms
                            .is_none_or(|finished| finished < started)
                    }),
                    last_scheduled_at_ms: job
                        .state
                        .last_trigger_at_ms
                        .or(job.state.last_run_started_at_ms),
                });
            }
        }

        let input = LegacyDeviceMigrationInput {
            scope,
            source_device_id,
            assistants,
            cron_jobs,
            memories: Vec::new(),
            legacy_pending_approval_ids: Vec::new(),
        };

        let manifest = self
            .store
            .migrate_legacy_device(&input, MigrationRunMode::Complete)?;
        self.emit_change("migration", Some(&manifest.migration_id));
        Ok(manifest)
    }

    /// Unified primary-chat resolver shared by Desktop, Mobile, CLI, and IM bots.
    pub fn resolve_and_open_primary_chat(
        &self,
        device_id: &str,
        assistant_id: Option<&str>,
        preferred_backing_session_id: Option<String>,
    ) -> Result<(AssistantProfile, TopicRecord)> {
        let profile = match assistant_id {
            Some(id) if !id.trim().is_empty() => self
                .store
                .get_assistant(id)
                .ok_or_else(|| anyhow::anyhow!("assistant '{id}' not found"))?,
            _ => self
                .store
                .resolve_primary_assistant(device_id)
                .ok_or_else(|| {
                    anyhow::anyhow!("no assistant available for device '{device_id}'")
                })?,
        };
        let topic = self
            .store
            .open_or_get_primary_chat(&profile.id, preferred_backing_session_id)?;
        self.emit_change("primary_chat", Some(&topic.id));
        Ok((profile, topic))
    }

    pub fn send_topic_message(&self, input: SendTopicMessageInput) -> Result<SendMessageOutcome> {
        let outcome = self.store.send_topic_message(input)?;
        self.emit_change("message", Some(&outcome.message.id));
        Ok(outcome)
    }

    pub fn start_run(
        &self,
        task_id: &str,
        target_device_id: String,
        target_workspace_id: Option<String>,
        requested_engine: Option<AssistantEngineKind>,
        backing_session_id: Option<String>,
        backing_job_id: Option<String>,
        routine_ref: Option<(String, u64)>,
    ) -> Result<StartRunOutcome> {
        let res = self.store.start_run(
            task_id,
            target_device_id,
            target_workspace_id,
            requested_engine,
            backing_session_id,
            backing_job_id,
            routine_ref,
        )?;
        self.emit_change("run", Some(task_id));
        Ok(res)
    }

    pub fn submit_run_report(
        &self,
        run_id: &str,
        explicit_report_summary: Option<String>,
        artifacts: Vec<ArtifactRef>,
    ) -> Result<RunReportResult> {
        let res = self
            .store
            .submit_run_report(run_id, explicit_report_summary, artifacts)?;
        self.emit_change("run_report", Some(run_id));
        Ok(res)
    }

    pub fn ingest_trigger_occurrence(
        &self,
        trigger_id: &str,
        occurrence_key: String,
        fact_fingerprint: String,
        scheduled_at_ms: Option<i64>,
        caller_generation: Option<u64>,
        is_failure_or_delta: bool,
        report_title: String,
        report_summary: String,
        channels: Vec<DeliveryChannel>,
    ) -> Result<TriggerIngestResult> {
        let res = self.store.ingest_trigger_occurrence(
            trigger_id,
            occurrence_key,
            fact_fingerprint,
            scheduled_at_ms,
            caller_generation,
            is_failure_or_delta,
            report_title,
            report_summary,
            channels,
        )?;
        self.emit_change("trigger_occurrence", Some(trigger_id));
        Ok(res)
    }

    pub fn decide_approval(
        &self,
        approval_id: &str,
        approve: bool,
        provided_payload_sha256: &str,
        deciding_device_id: &str,
        note: Option<String>,
        topic_host_online: bool,
    ) -> Result<ApprovalDecisionOutcome> {
        let res = self.store.decide_approval(
            approval_id,
            approve,
            provided_payload_sha256,
            deciding_device_id,
            note,
            topic_host_online,
        )?;
        self.emit_change("approval", Some(approval_id));
        Ok(res)
    }

    pub fn project_inbox(
        &self,
        assistant_id: Option<&str>,
        task_id: Option<&str>,
    ) -> AssistantInboxProjection {
        self.store.project_inbox(assistant_id, task_id)
    }
}

/// Initialize the process-wide `AssistantBotService` if not already set.
pub fn initialize_global_assistant_bot_service(
    local_device_id: impl Into<String>,
) -> Result<Arc<AssistantBotService>> {
    if let Some(existing) = GLOBAL_ASSISTANT_BOT_SERVICE.get() {
        return Ok(Arc::clone(existing));
    }
    let service = Arc::new(AssistantBotService::open_default(local_device_id)?);
    let _ = GLOBAL_ASSISTANT_BOT_SERVICE.set(Arc::clone(&service));
    Ok(GLOBAL_ASSISTANT_BOT_SERVICE
        .get()
        .cloned()
        .unwrap_or(service))
}

/// Get the process-wide `AssistantBotService`, lazily initializing with default path if needed.
pub fn get_global_assistant_bot_service() -> Option<Arc<AssistantBotService>> {
    if let Some(existing) = GLOBAL_ASSISTANT_BOT_SERVICE.get() {
        return Some(Arc::clone(existing));
    }
    initialize_global_assistant_bot_service("local").ok()
}

/// Replace/set the global service (primarily for startup wiring with explicit device id).
pub fn set_global_assistant_bot_service(service: Arc<AssistantBotService>) {
    let _ = GLOBAL_ASSISTANT_BOT_SERVICE.set(service);
}
