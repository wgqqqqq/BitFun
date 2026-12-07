//! Unified host service for Assistant Bot 2.0.X orchestration.
//!
//! Shared across Desktop, Mobile (via OBP), CLI peer host, and IM bots so every surface
//! opens the exact same primary chat, task delegations, handoffs, triggers, approvals,
//! scoped memories, demo learning workflows, and desktop takeover state.

pub mod decision_router;
#[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
pub mod runtime_executor;
pub mod scheduler_loop;
#[cfg(test)]
mod tests;

use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, OnceLock,
};

use anyhow::Result;
use openbitfun_events::EventEmitter;
use openbitfun_product_domains::assistant_bot::*;
pub use openbitfun_services_integrations::assistant_bot::{
    AssistantBotStore, AssistantInboxProjection, MigrationRunMode, RunReportResult,
    SendMessageOutcome, SendTopicMessageInput, StartRunOutcome, TriggerIngestResult,
};
use tokio::sync::Notify;

pub use decision_router::infer_group_candidate_with_decision_model;
#[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
pub use runtime_executor::{
    ActiveRunTracker, ActiveTurnRunBinding, AssistantBotEventSubscriber,
    AssistantBotRuntimeHandles, LiveRunDispatchOutcome, ASSISTANT_BOT_GENERATION_METADATA_KEY,
    ASSISTANT_BOT_RUN_ID_METADATA_KEY, ASSISTANT_BOT_TASK_ID_METADATA_KEY,
};
pub use scheduler_loop::ASSISTANT_BOT_DELIVERY_EVENT;

/// Event emitted on the host event stream whenever assistant-bot state changes.
pub const ASSISTANT_BOT_CHANGED_EVENT: &str = "assistant_bot://changed";

static GLOBAL_ASSISTANT_BOT_SERVICE: OnceLock<Arc<AssistantBotService>> = OnceLock::new();

/// Host-owned Assistant Bot service wrapping the crash-safe `AssistantBotStore`
/// and bridging live Agent Runtime execution, decision routing, and background scheduling.
pub struct AssistantBotService {
    store: AssistantBotStore,
    emitter: OnceLock<Arc<dyn EventEmitter>>,
    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
    runtime_handles: OnceLock<AssistantBotRuntimeHandles>,
    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
    tracker: ActiveRunTracker,
    wakeup: Notify,
    loop_started: AtomicBool,
}

impl AssistantBotService {
    /// Open or initialize the service store under `root_dir` for `local_device_id`.
    pub fn open(root_dir: PathBuf, local_device_id: impl Into<String>) -> Result<Self> {
        let store = AssistantBotStore::open(root_dir, local_device_id)?;
        Ok(Self {
            store,
            emitter: OnceLock::new(),
            #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
            runtime_handles: OnceLock::new(),
            #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
            tracker: ActiveRunTracker::default(),
            wakeup: Notify::new(),
            loop_started: AtomicBool::new(false),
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

    pub(crate) fn emitter_arc(&self) -> Option<Arc<dyn EventEmitter>> {
        self.emitter.get().cloned()
    }

    /// Attach live runtime handles (Coordinator + DialogScheduler + WorkspaceService).
    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
    pub fn attach_runtime(&self, handles: AssistantBotRuntimeHandles) {
        let _ = self.runtime_handles.set(handles);
    }

    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
    pub fn runtime_handles(&self) -> Option<&AssistantBotRuntimeHandles> {
        self.runtime_handles.get()
    }

    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
    pub fn tracker(&self) -> &ActiveRunTracker {
        &self.tracker
    }

    pub(crate) fn notify_background_loop(&self) {
        self.wakeup.notify_one();
    }

    pub(crate) fn background_loop_started(&self) -> bool {
        self.loop_started.swap(true, Ordering::SeqCst)
    }

    pub(crate) async fn wakeup_notified(&self) {
        self.wakeup.notified().await;
    }

    pub fn local_device_id(&self) -> String {
        self.store.read(|db| {
            if db.local_device_id.is_empty() {
                "local".to_string()
            } else {
                db.local_device_id.clone()
            }
        })
    }

    pub fn store(&self) -> &AssistantBotStore {
        &self.store
    }

    /// Advertised 2.0.X capability set for cross-version negotiation.
    pub fn capabilities(&self) -> AssistantCapabilitySet {
        AssistantCapabilitySet::current_full()
    }

    pub(crate) fn emit_change(&self, kind: &str, id: Option<&str>) {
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

    /// Send a topic message; for unmentioned group chat messages without an explicit
    /// `decision_model_choice`, invokes `infer_group_candidate_with_decision_model` bounded
    /// to authorized online members before persisting & routing.
    pub async fn send_topic_message_with_routing(
        &self,
        mut input: SendTopicMessageInput,
    ) -> Result<SendMessageOutcome> {
        if input.mentions.is_empty() && input.decision_model_choice.is_none() {
            if let Some(topic) = self.store.get_topic(&input.topic_id) {
                if topic.kind == TopicKind::GroupChat {
                    let candidates: Vec<AssistantProfile> = topic
                        .member_assistant_ids
                        .iter()
                        .filter(|id| input.online_assistant_ids.iter().any(|o| o == *id))
                        .filter_map(|id| self.store.get_assistant(id))
                        .collect();
                    input.decision_model_choice =
                        infer_group_candidate_with_decision_model(&topic, &input.body, &candidates)
                            .await;
                }
            }
        }
        self.send_topic_message(input)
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
        #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
        if explicit_report_summary
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
        {
            self.tracker.mark_explicit_report_submitted(run_id);
        }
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
        self.notify_background_loop();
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

    /// Read bytes of an already permission-checked `ArtifactRef` from the host's artifact storage
    /// (`<store_root>/artifacts/<sanitized_artifact_id>`), capped at 4 MiB and base64-encoded for OBP.
    pub fn read_authorized_artifact_base64(&self, artifact: &ArtifactRef) -> Result<String> {
        const MAX_ARTIFACT_BYTES: usize = 4 * 1024 * 1024;
        if artifact.revoked {
            return Err(anyhow::anyhow!(
                "artifact '{}' has been revoked",
                artifact.artifact_id
            ));
        }
        let safe_id: String = artifact
            .artifact_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
            .collect();
        if safe_id.is_empty() || safe_id.contains("..") {
            return Err(anyhow::anyhow!("invalid artifact id"));
        }
        let path = self.store.root_dir().join("artifacts").join(&safe_id);
        let bytes = std::fs::read(&path).map_err(|e| {
            anyhow::anyhow!(
                "artifact payload '{}' is not available on this host ({}): {}",
                artifact.artifact_id,
                artifact.source_device_id,
                e
            )
        })?;
        if bytes.len() > MAX_ARTIFACT_BYTES {
            return Err(anyhow::anyhow!(
                "artifact '{}' exceeds 4 MiB inline transfer limit",
                artifact.artifact_id
            ));
        }
        Ok(encode_base64_standard(&bytes))
    }

    /// Persist artifact bytes into `<store_root>/artifacts/<safe_id>` so mobile/desktop can fetch them over OBP.
    pub fn write_artifact_payload(&self, artifact_id: &str, bytes: &[u8]) -> Result<PathBuf> {
        let safe_id: String = artifact_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
            .collect();
        if safe_id.is_empty() || safe_id.contains("..") {
            return Err(anyhow::anyhow!("invalid artifact id"));
        }
        let dir = self.store.root_dir().join("artifacts");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(safe_id);
        std::fs::write(&path, bytes)?;
        Ok(path)
    }

    /// Capture a live browser or desktop interaction into any currently active
    /// `DemoRecordingSession` on this host, rejecting raw plaintext secrets.
    pub fn capture_active_demo_step(
        &self,
        kind: DemoStepKind,
        target_app_or_origin: impl Into<String>,
        description: impl Into<String>,
        command_or_selector: Option<String>,
        credential_ref_id: Option<String>,
        contains_raw_secret: bool,
    ) -> Result<Option<DemoRecordingSession>> {
        let active = self.store.read(|db| {
            db.demo_recordings
                .values()
                .find(|r| r.status == DemoRecordingStatus::Recording)
                .map(|r| (r.recording_id.clone(), r.steps.len() as u32 + 1))
        });
        let Some((recording_id, next_order)) = active else {
            return Ok(None);
        };
        let step = DemoStep {
            step_id: format!("step_{}", &uuid::Uuid::new_v4().simple().to_string()[..10]),
            order: next_order,
            kind,
            target_app_or_origin: target_app_or_origin.into(),
            description: description.into(),
            command_or_selector,
            credential_ref_id,
            is_external_write: matches!(kind, DemoStepKind::ExternalWrite),
            failure_branch: None,
            deleted_by_user: false,
            recorded_at_ms: chrono::Utc::now().timestamp_millis(),
        };
        let updated = self
            .store
            .record_demo_step(&recording_id, step, contains_raw_secret)?;
        self.emit_change("demo_step_captured", Some(&recording_id));
        Ok(Some(updated))
    }
}

fn encode_base64_standard(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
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
