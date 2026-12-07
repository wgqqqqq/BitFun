//! Desktop backend commands for Assistant Bot 2.0.X.
//!
//! All state and rules live in `openbitfun_core::service::assistant_bot::AssistantBotService`;
//! this module exposes typed `snake_case` commands taking one structured `request` so desktop,
//! mobile, browser, and peer hosts consume the exact same host contract.

use crate::api::app_state::AppState;
use crate::host::State;
use openbitfun_core::service::assistant_bot::{
    get_global_assistant_bot_service, AssistantBotService, SendTopicMessageInput, StartRunOutcome,
};
use openbitfun_product_domains::assistant_bot::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

fn service() -> Result<Arc<AssistantBotService>, String> {
    get_global_assistant_bot_service()
        .ok_or_else(|| "Assistant Bot service is not initialized".to_string())
}

fn local_device_id(svc: &AssistantBotService) -> String {
    svc.store().read(|db| {
        if db.local_device_id.is_empty() {
            "local".to_string()
        } else {
            db.local_device_id.clone()
        }
    })
}

// ── Requests ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantBotBootstrapRequest {
    pub device_id: Option<String>,
    pub account_id: Option<String>,
    pub profile_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantBotOpenPrimaryChatRequest {
    pub assistant_id: Option<String>,
    pub device_id: Option<String>,
    pub preferred_backing_session_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotCreateAssistantRequest {
    pub profile: AssistantProfile,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotEditAssistantRequest {
    pub edit: AssistantProfileEdit,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotSetDefaultEngineRequest {
    pub assistant_id: String,
    pub engine: AssistantEngineKind,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotCreateGroupTopicRequest {
    pub title: String,
    pub writer_host_device_id: Option<String>,
    pub owner_assistant_id: AssistantId,
    #[serde(default)]
    pub member_assistant_ids: Vec<AssistantId>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotGetTopicViewRequest {
    pub topic_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotSendMessageRequest {
    pub topic_id: String,
    pub client_message_id: Option<String>,
    pub sender: TopicMessageSender,
    pub body: String,
    #[serde(default)]
    pub mentions: Vec<AssistantId>,
    #[serde(default)]
    pub intent: MessageTaskIntent,
    pub target_device_id: Option<String>,
    pub completion_criteria: Option<String>,
    pub decision_model_choice: Option<AssistantId>,
    #[serde(default)]
    pub online_assistant_ids: Vec<AssistantId>,
    /// When true (default), immediately start a run and dispatch it onto the live host runtime.
    #[serde(default = "default_true")]
    pub execute_now: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotHandoffTaskRequest {
    pub task_id: String,
    pub from_actor: TaskActor,
    pub to_assistant_id: AssistantId,
    pub brief: String,
    #[serde(default)]
    pub authorized_artifact_ids: Vec<String>,
    #[serde(default = "default_true")]
    pub target_online: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotStartRunRequest {
    pub task_id: String,
    pub target_device_id: String,
    pub target_workspace_id: Option<String>,
    pub requested_engine: Option<AssistantEngineKind>,
    pub backing_session_id: Option<String>,
    pub backing_job_id: Option<String>,
    pub routine_id: Option<String>,
    pub routine_version: Option<u64>,
    #[serde(default = "default_true")]
    pub execute_now: bool,
    #[serde(default)]
    pub require_explicit_report: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotSubmitRunReportRequest {
    pub run_id: String,
    pub explicit_report_summary: Option<String>,
    #[serde(default)]
    pub artifacts: Vec<ArtifactRef>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotArtifactRequest {
    pub action: String, // "fetch" | "read_bytes" | "revoke"
    pub artifact_id: String,
    pub topic_id: Option<String>,
    pub assistant_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotTriggerRequest {
    pub action: String, // "list" | "register" | "set_state" | "ingest" | "ingest_ci" | "tick_due"
    pub trigger: Option<TriggerSpec>,
    pub trigger_id: Option<String>,
    pub state: Option<TriggerState>,
    pub occurrence_key: Option<String>,
    pub fact_fingerprint: Option<String>,
    pub scheduled_at_ms: Option<i64>,
    pub caller_generation: Option<u64>,
    #[serde(default)]
    pub is_failure_or_delta: bool,
    pub report_title: Option<String>,
    pub report_summary: Option<String>,
    #[serde(default)]
    pub channels: Vec<DeliveryChannel>,
    pub repo: Option<String>,
    pub pr_number: Option<u64>,
    pub check_name: Option<String>,
    pub attempt: Option<u64>,
    pub state_version: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantBotInboxRequest {
    pub action: String, // "project" | "mark_read" | "respond_suggestion"
    pub assistant_id: Option<String>,
    pub task_id: Option<String>,
    pub device_id: Option<String>,
    pub through_revision: Option<u64>,
    pub suggestion_id: Option<String>,
    pub accept: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotApprovalRequest {
    pub action: String, // "create" | "decide" | "backfill" | "prepare_external" | "reconcile_external"
    pub approval: Option<ApprovalRecord>,
    pub approval_id: Option<String>,
    pub approve: Option<bool>,
    pub provided_payload_sha256: Option<String>,
    pub deciding_device_id: Option<String>,
    pub note: Option<String>,
    #[serde(default = "default_true")]
    pub topic_host_online: bool,
    pub external_intent: Option<ExternalActionIntent>,
    pub intent_id: Option<String>,
    pub receipt_lookup_result: Option<String>,
    #[serde(default)]
    pub receipt_confirmed_absent: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotMemoryRequest {
    pub action: String, // "write" | "query" | "forget" | "revoke_sharing"
    pub entry: Option<MemoryEntryRecord>,
    pub context: Option<MemoryAccessContext>,
    pub checkpoint: Option<MemoryCheckPoint>,
    pub text_filter: Option<String>,
    pub memory_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotDemoRoutineRequest {
    pub action: String, // "start_recording" | "record_step" | "stop_recording" | "delete_step" | "synthesize_draft" | "update_draft" | "publish_routine" | "get_routine"
    pub device_id: Option<String>,
    pub title: Option<String>,
    #[serde(default)]
    pub allowed_scopes: Vec<String>,
    pub recording_id: Option<String>,
    pub step: Option<DemoStep>,
    #[serde(default)]
    pub contains_raw_secret: bool,
    pub step_id: Option<String>,
    #[serde(default)]
    pub parameters: Vec<SkillDraftParameter>,
    pub draft_id: Option<String>,
    pub steps: Option<Vec<SkillDraftStep>>,
    pub dry_run_passed: Option<bool>,
    pub persistent_grant_approved: Option<bool>,
    pub routine_id: Option<String>,
    pub routine_version: Option<u64>,
    pub assistant_id: Option<AssistantId>,
    pub reply_topic_id: Option<String>,
    #[serde(default)]
    pub granted_permissions: Vec<String>,
    pub trigger: Option<TriggerSpec>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotDesktopTakeoverRequest {
    pub action: String, // "register_device" | "list_devices" | "acquire_lease" | "trigger_takeover" | "clear_takeover" | "check_permitted"
    pub capabilities: Option<DeviceExecutionCapabilities>,
    pub device_id: Option<String>,
    pub run_id: Option<String>,
    #[serde(default = "default_true")]
    pub uses_shared_physical_desktop: bool,
    pub lease_generation: Option<u64>,
    pub reason: Option<String>,
}

// ── Shared response structs ──────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantBotBootstrapResponse {
    pub capabilities: AssistantCapabilitySet,
    pub assistants: Vec<AssistantProfile>,
    pub topics: Vec<TopicRecord>,
    pub tasks: Vec<TaskRecord>,
    pub triggers: Vec<TriggerSpec>,
    pub device_capabilities: Vec<DeviceExecutionCapabilities>,
    pub primary_assistant_id: Option<AssistantId>,
    pub revision: u64,
}

// ── Backend Commands ─────────────────────────────────────────────────────────

// @backend-command
pub async fn assistant_bot_bootstrap(
    state: State<'_, AppState>,
    request: AssistantBotBootstrapRequest,
) -> Result<AssistantBotBootstrapResponse, String> {
    let svc = service()?;
    let device_id = request
        .device_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| local_device_id(&svc));
    let scope = match request.account_id.filter(|s| !s.trim().is_empty()) {
        Some(account_id) => AssistantScope::Account { account_id },
        None => AssistantScope::LocalProfile {
            profile_id: request
                .profile_id
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "default".to_string()),
        },
    };
    let _ = svc
        .bootstrap_from_workspace_service(&state.workspace_service, scope, device_id.clone())
        .await;

    let store = svc.store();
    let primary = store.resolve_primary_assistant(&device_id);
    Ok(AssistantBotBootstrapResponse {
        capabilities: svc.capabilities(),
        assistants: store.list_assistants(),
        topics: store.list_topics(),
        tasks: store.list_tasks(),
        triggers: store.list_triggers(),
        device_capabilities: store.list_device_capabilities(),
        primary_assistant_id: primary.map(|p| p.id),
        revision: store.revision(),
    })
}

// @backend-command
pub async fn assistant_bot_open_primary_chat(
    _state: State<'_, AppState>,
    request: AssistantBotOpenPrimaryChatRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let device_id = request
        .device_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| local_device_id(&svc));
    let (assistant, topic) = svc
        .resolve_and_open_primary_chat(
            &device_id,
            request.assistant_id.as_deref(),
            request.preferred_backing_session_id,
        )
        .map_err(|e| e.to_string())?;
    let messages = svc.store().get_topic_messages(&topic.id);
    let tasks = svc.store().list_tasks_for_topic(&topic.id);
    Ok(json!({
        "assistant": assistant,
        "topic": topic,
        "messages": messages,
        "tasks": tasks,
        "revision": svc.store().revision(),
    }))
}

// @backend-command
pub async fn assistant_bot_create_assistant(
    _state: State<'_, AppState>,
    request: AssistantBotCreateAssistantRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let (assistant, primary_topic) = svc
        .store()
        .create_assistant(request.profile)
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "assistant": assistant,
        "primaryTopic": primary_topic,
        "revision": svc.store().revision(),
    }))
}

// @backend-command
pub async fn assistant_bot_edit_assistant(
    _state: State<'_, AppState>,
    request: AssistantBotEditAssistantRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match svc
        .store()
        .edit_assistant_profile(request.edit)
        .map_err(|e| e.to_string())?
    {
        Ok(assistant) => Ok(json!({ "ok": true, "assistant": assistant })),
        Err(conflict) => Ok(json!({ "ok": false, "conflict": conflict })),
    }
}

// @backend-command
pub async fn assistant_bot_set_default_engine(
    _state: State<'_, AppState>,
    request: AssistantBotSetDefaultEngineRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let assistant = svc
        .store()
        .set_assistant_default_engine(&request.assistant_id, request.engine)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "assistant": assistant }))
}

// @backend-command
pub async fn assistant_bot_create_group_topic(
    _state: State<'_, AppState>,
    request: AssistantBotCreateGroupTopicRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let writer = request
        .writer_host_device_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| local_device_id(&svc));
    let topic = svc
        .store()
        .create_group_topic(
            request.title,
            writer,
            request.owner_assistant_id,
            request.member_assistant_ids,
        )
        .map_err(|e| e.to_string())?;
    Ok(json!({ "topic": topic }))
}

// @backend-command
pub async fn assistant_bot_get_topic_view(
    _state: State<'_, AppState>,
    request: AssistantBotGetTopicViewRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let topic = svc
        .store()
        .get_topic(&request.topic_id)
        .ok_or_else(|| format!("topic '{}' not found", request.topic_id))?;
    let messages = svc.store().get_topic_messages(&request.topic_id);
    let tasks = svc.store().list_tasks_for_topic(&request.topic_id);
    let runs: Vec<RunRecord> = tasks
        .iter()
        .flat_map(|t| svc.store().list_runs_for_task(&t.id))
        .collect();
    Ok(json!({
        "topic": topic,
        "messages": messages,
        "tasks": tasks,
        "runs": runs,
        "revision": svc.store().revision(),
    }))
}

// @backend-command
pub async fn assistant_bot_send_message(
    _state: State<'_, AppState>,
    request: AssistantBotSendMessageRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let online = if request.online_assistant_ids.is_empty() {
        svc.store()
            .list_assistants()
            .into_iter()
            .map(|a| a.id)
            .collect()
    } else {
        request.online_assistant_ids
    };
    let outcome = svc
        .send_topic_message_with_routing(SendTopicMessageInput {
            topic_id: request.topic_id,
            client_message_id: request.client_message_id,
            sender: request.sender,
            body: request.body,
            mentions: request.mentions,
            intent: request.intent,
            target_device_id: request.target_device_id.clone(),
            completion_criteria: request.completion_criteria,
            decision_model_choice: request.decision_model_choice,
            online_assistant_ids: online,
        })
        .await
        .map_err(|e| e.to_string())?;

    let mut live_dispatch = Value::Null;
    if request.execute_now && !outcome.deduplicated {
        if let Some(ref task) = outcome.task {
            let target_device = request
                .target_device_id
                .or_else(|| task.target_device_id.clone())
                .unwrap_or_else(|| local_device_id(&svc));
            if let Ok(StartRunOutcome::Started(run)) =
                svc.start_run(&task.id, target_device, None, None, None, None, None)
            {
                if let Ok(dispatched) = svc.dispatch_run_live(&run, task, false).await {
                    live_dispatch = serde_json::to_value(dispatched).unwrap_or(Value::Null);
                }
            }
        }
    }

    Ok(json!({
        "message": outcome.message,
        "deduplicated": outcome.deduplicated,
        "routeDecision": format!("{:?}", outcome.route_decision),
        "task": outcome.task,
        "liveDispatch": live_dispatch,
        "revision": svc.store().revision(),
    }))
}

// @backend-command
pub async fn assistant_bot_handoff_task(
    _state: State<'_, AppState>,
    request: AssistantBotHandoffTaskRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let task = svc
        .store()
        .handoff_or_reassign_task(
            &request.task_id,
            request.from_actor,
            request.to_assistant_id,
            request.brief,
            request.authorized_artifact_ids,
            request.target_online,
        )
        .map_err(|e| e.to_string())?;
    Ok(json!({ "task": task }))
}

// @backend-command
pub async fn assistant_bot_start_run(
    state: State<'_, AppState>,
    app_handle: crate::host::HostHandle,
    request: AssistantBotStartRunRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let routine_ref = request.routine_id.zip(request.routine_version);
    match svc
        .start_run(
            &request.task_id,
            request.target_device_id,
            request.target_workspace_id,
            request.requested_engine,
            request.backing_session_id,
            request.backing_job_id,
            routine_ref,
        )
        .map_err(|e| e.to_string())?
    {
        StartRunOutcome::Started(run) => {
            let mut live_dispatch = Value::Null;
            if request.execute_now {
                if let Some(task) = svc.store().get_task(&request.task_id) {
                    match svc
                        .dispatch_run_live(&run, &task, request.require_explicit_report)
                        .await
                    {
                        Ok(
                            ref dispatched @ openbitfun_core::service::assistant_bot::LiveRunDispatchOutcome::AcpExecutionReady {
                                ref session_id,
                                ref agent_id,
                                ref workspace_id,
                                ref workspace_path,
                                ref prompt,
                            },
                        ) => {
                            let mut payload =
                                serde_json::to_value(dispatched).unwrap_or(Value::Null);
                            if state.acp_client_service.is_some() {
                                let turn_id = format!(
                                    "ab_acp_{}",
                                    &uuid::Uuid::new_v4().simple().to_string()[..12]
                                );
                                let acp_req = crate::api::acp_client_api::StartAcpDialogTurnRequest {
                                    session_id: session_id.clone(),
                                    client_id: agent_id.clone(),
                                    user_input: prompt.clone(),
                                    original_user_input: Some(task.objective.clone()),
                                    image_contexts: None,
                                    user_message_metadata: Some(json!({
                                        "assistant_bot_task_id": task.id,
                                        "assistant_bot_run_id": run.run_id,
                                        "assistant_bot_ownership_generation": run.ownership_generation,
                                    })),
                                    turn_id: turn_id.clone(),
                                    workspace_id: Some(workspace_id.clone()),
                                    workspace_path: Some(workspace_path.clone()),
                                    remote_connection_id: None,
                                    remote_ssh_host: None,
                                    timeout_seconds: None,
                                };
                                match crate::api::acp_client_api::dispatch_acp_dialog_turn(
                                    state.inner(),
                                    app_handle,
                                    acp_req,
                                )
                                .await
                                {
                                    Ok(()) => {
                                        if let Some(obj) = payload.as_object_mut() {
                                            obj.insert(
                                                "acpDispatched".to_string(),
                                                Value::Bool(true),
                                            );
                                            obj.insert(
                                                "turnId".to_string(),
                                                Value::String(turn_id),
                                            );
                                        }
                                    }
                                    Err(err) => {
                                        if let Some(obj) = payload.as_object_mut() {
                                            obj.insert(
                                                "acpDispatched".to_string(),
                                                Value::Bool(false),
                                            );
                                            obj.insert(
                                                "acpDispatchError".to_string(),
                                                Value::String(err),
                                            );
                                        }
                                    }
                                }
                            }
                            live_dispatch = payload;
                        }
                        Ok(dispatched) => {
                            live_dispatch =
                                serde_json::to_value(dispatched).unwrap_or(Value::Null);
                        }
                        Err(err) => {
                            live_dispatch = json!({
                                "kind": "dispatch_error",
                                "error": err.to_string(),
                            });
                        }
                    }
                }
            }
            Ok(json!({
                "outcome": "started",
                "run": run,
                "liveDispatch": live_dispatch,
            }))
        }
        StartRunOutcome::WaitingForDevice {
            task,
            device_id,
            reason,
        } => Ok(json!({
            "outcome": "waiting_for_device",
            "task": task,
            "deviceId": device_id,
            "reason": reason,
        })),
    }
}

// @backend-command
pub async fn assistant_bot_submit_run_report(
    _state: State<'_, AppState>,
    request: AssistantBotSubmitRunReportRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let res = svc
        .submit_run_report(
            &request.run_id,
            request.explicit_report_summary,
            request.artifacts,
        )
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "outcome": format!("{:?}", res.outcome),
        "run": res.run,
        "task": res.task,
        "replyMessage": res.reply_message,
    }))
}

// @backend-command
pub async fn assistant_bot_artifact(
    _state: State<'_, AppState>,
    request: AssistantBotArtifactRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "fetch" => {
            let artifact = svc
                .store()
                .fetch_artifact_for_caller(
                    &request.artifact_id,
                    request.topic_id.as_deref(),
                    request.assistant_id.as_deref(),
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "artifact": artifact }))
        }
        "read_bytes" => {
            let artifact = svc
                .store()
                .fetch_artifact_for_caller(
                    &request.artifact_id,
                    request.topic_id.as_deref(),
                    request.assistant_id.as_deref(),
                )
                .map_err(|e| e.to_string())?;
            let content_base64 = svc
                .read_authorized_artifact_base64(&artifact)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "artifact": artifact,
                "contentBase64": content_base64,
            }))
        }
        "revoke" => {
            let artifact = svc
                .store()
                .revoke_artifact_access(&request.artifact_id)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "artifact": artifact }))
        }
        other => Err(format!("unknown artifact action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_manage_trigger(
    _state: State<'_, AppState>,
    request: AssistantBotTriggerRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "list" => Ok(json!({ "triggers": svc.store().list_triggers() })),
        "register" => {
            let spec = request
                .trigger
                .ok_or_else(|| "trigger spec is required".to_string())?;
            let saved = svc
                .store()
                .register_trigger(spec)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "trigger": saved }))
        }
        "set_state" => {
            let id = request
                .trigger_id
                .ok_or_else(|| "triggerId is required".to_string())?;
            let st = request
                .state
                .ok_or_else(|| "state is required".to_string())?;
            let saved = svc
                .store()
                .set_trigger_state(&id, st)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "trigger": saved }))
        }
        "ingest" => {
            let id = request
                .trigger_id
                .ok_or_else(|| "triggerId is required".to_string())?;
            let key = request
                .occurrence_key
                .ok_or_else(|| "occurrenceKey is required".to_string())?;
            let res = svc
                .ingest_trigger_occurrence(
                    &id,
                    key,
                    request.fact_fingerprint.unwrap_or_default(),
                    request.scheduled_at_ms,
                    request.caller_generation,
                    request.is_failure_or_delta,
                    request.report_title.unwrap_or_default(),
                    request.report_summary.unwrap_or_default(),
                    request.channels,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "decision": format!("{:?}", res.decision),
                "occurrence": res.occurrence,
                "notification": res.notification,
            }))
        }
        "ingest_ci" => {
            let repo = request
                .repo
                .ok_or_else(|| "repo is required for ingest_ci".to_string())?;
            let check_name = request
                .check_name
                .ok_or_else(|| "checkName is required for ingest_ci".to_string())?;
            let results = svc.ingest_ci_check_event(
                &repo,
                request.pr_number,
                &check_name,
                request.attempt.unwrap_or(1),
                request.state_version.as_deref().unwrap_or("v1"),
                request.is_failure_or_delta,
                request.report_summary.unwrap_or_default(),
            );
            Ok(json!({
                "matchedCount": results.len(),
                "decisions": results.iter().map(|r| format!("{:?}", r.decision)).collect::<Vec<_>>(),
            }))
        }
        "tick_due" => {
            let fired = svc.tick_due_check_backs().await;
            let delivered = svc.flush_pending_outbound_deliveries().await;
            Ok(json!({ "firedCheckBacks": fired, "flushedDeliveries": delivered }))
        }
        other => Err(format!("unknown trigger action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_inbox(
    _state: State<'_, AppState>,
    request: AssistantBotInboxRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "" | "project" => {
            let proj =
                svc.project_inbox(request.assistant_id.as_deref(), request.task_id.as_deref());
            Ok(json!({
                "revision": proj.revision,
                "unreadCount": proj.unread_count,
                "notifications": proj.notifications,
                "pendingApprovals": proj.pending_approvals,
            }))
        }
        "mark_read" => {
            let device = request.device_id.unwrap_or_else(|| local_device_id(&svc));
            let rev = request
                .through_revision
                .unwrap_or_else(|| svc.store().revision());
            let marked = svc
                .store()
                .mark_notifications_read(&device, rev, request.assistant_id.as_deref())
                .map_err(|e| e.to_string())?;
            Ok(json!({ "marked": marked, "revision": svc.store().revision() }))
        }
        "respond_suggestion" => {
            let id = request
                .suggestion_id
                .ok_or_else(|| "suggestionId is required".to_string())?;
            let sugg = svc
                .store()
                .respond_to_suggestion(&id, request.accept.unwrap_or(false))
                .map_err(|e| e.to_string())?;
            Ok(json!({ "suggestion": sugg }))
        }
        other => Err(format!("unknown inbox action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_approval(
    _state: State<'_, AppState>,
    request: AssistantBotApprovalRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "create" => {
            let rec = request
                .approval
                .ok_or_else(|| "approval record is required".to_string())?;
            let saved = svc
                .store()
                .create_approval(rec)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "approval": saved }))
        }
        "decide" => {
            let id = request
                .approval_id
                .ok_or_else(|| "approvalId is required".to_string())?;
            let sha = request
                .provided_payload_sha256
                .ok_or_else(|| "providedPayloadSha256 is required".to_string())?;
            let device = request
                .deciding_device_id
                .unwrap_or_else(|| local_device_id(&svc));
            let outcome = svc
                .decide_approval(
                    &id,
                    request.approve.unwrap_or(false),
                    &sha,
                    &device,
                    request.note,
                    request.topic_host_online,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "outcome": outcome }))
        }
        "backfill" => {
            let backfilled = svc
                .store()
                .backfill_pending_approval_decisions_to_topic_host()
                .map_err(|e| e.to_string())?;
            Ok(json!({ "backfilled": backfilled }))
        }
        "prepare_external" => {
            let intent = request
                .external_intent
                .ok_or_else(|| "externalIntent is required".to_string())?;
            let saved = svc
                .store()
                .prepare_external_action(intent)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "intent": saved }))
        }
        "reconcile_external" => {
            let id = request
                .intent_id
                .ok_or_else(|| "intentId is required".to_string())?;
            let (intent, outcome) = svc
                .store()
                .reconcile_external_action_after_crash(
                    &id,
                    request.receipt_lookup_result,
                    request.receipt_confirmed_absent,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "intent": intent,
                "reconciliation": format!("{outcome:?}"),
            }))
        }
        other => Err(format!("unknown approval action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_manage_memory(
    _state: State<'_, AppState>,
    request: AssistantBotMemoryRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "write" => {
            let entry = request
                .entry
                .ok_or_else(|| "entry is required".to_string())?;
            let ctx = request
                .context
                .ok_or_else(|| "context is required".to_string())?;
            let saved = svc
                .store()
                .write_memory(entry, &ctx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "entry": saved }))
        }
        "query" => {
            let ctx = request
                .context
                .ok_or_else(|| "context is required".to_string())?;
            let cp = request.checkpoint.unwrap_or(MemoryCheckPoint::Search);
            let entries =
                svc.store()
                    .list_accessible_memories(&ctx, cp, request.text_filter.as_deref());
            Ok(json!({ "entries": entries }))
        }
        "forget" => {
            let id = request
                .memory_id
                .ok_or_else(|| "memoryId is required".to_string())?;
            let entry = svc.store().forget_memory(&id).map_err(|e| e.to_string())?;
            Ok(json!({ "entry": entry }))
        }
        "revoke_sharing" => {
            let id = request
                .memory_id
                .ok_or_else(|| "memoryId is required".to_string())?;
            let entry = svc
                .store()
                .revoke_memory_sharing(&id)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "entry": entry }))
        }
        other => Err(format!("unknown memory action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_demo_routine(
    _state: State<'_, AppState>,
    request: AssistantBotDemoRoutineRequest,
) -> Result<Value, String> {
    let svc = service()?;
    match request.action.as_str() {
        "start_recording" => {
            let device = request.device_id.unwrap_or_else(|| local_device_id(&svc));
            let rec = svc
                .store()
                .start_demo_recording(
                    device,
                    request.title.unwrap_or_else(|| "Demonstration".to_string()),
                    request.allowed_scopes,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "recording": rec }))
        }
        "record_step" => {
            let id = request
                .recording_id
                .ok_or_else(|| "recordingId is required".to_string())?;
            let step = request.step.ok_or_else(|| "step is required".to_string())?;
            let rec = svc
                .store()
                .record_demo_step(&id, step, request.contains_raw_secret)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "recording": rec }))
        }
        "stop_recording" => {
            let id = request
                .recording_id
                .ok_or_else(|| "recordingId is required".to_string())?;
            let rec = svc
                .store()
                .stop_demo_recording(&id)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "recording": rec }))
        }
        "delete_step" => {
            let id = request
                .recording_id
                .ok_or_else(|| "recordingId is required".to_string())?;
            let step_id = request
                .step_id
                .ok_or_else(|| "stepId is required".to_string())?;
            let rec = svc
                .store()
                .delete_demo_step(&id, &step_id)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "recording": rec }))
        }
        "synthesize_draft" => {
            let id = request
                .recording_id
                .ok_or_else(|| "recordingId is required".to_string())?;
            let draft = svc
                .store()
                .synthesize_skill_draft_from_recording(&id, request.parameters)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "draft": draft }))
        }
        "update_draft" => {
            let id = request
                .draft_id
                .ok_or_else(|| "draftId is required".to_string())?;
            let draft = svc
                .store()
                .update_skill_draft(
                    &id,
                    request.steps,
                    request.dry_run_passed,
                    request.persistent_grant_approved,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "draft": draft }))
        }
        "publish_routine" => {
            let draft_id = request
                .draft_id
                .ok_or_else(|| "draftId is required".to_string())?;
            let assistant_id = request
                .assistant_id
                .ok_or_else(|| "assistantId is required".to_string())?;
            let reply_topic_id = request
                .reply_topic_id
                .ok_or_else(|| "replyTopicId is required".to_string())?;
            let routine = svc
                .store()
                .publish_routine_version(
                    &draft_id,
                    request.routine_id,
                    assistant_id,
                    reply_topic_id,
                    request.granted_permissions,
                    request.trigger,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "routine": routine }))
        }
        "get_routine" => {
            let rid = request
                .routine_id
                .ok_or_else(|| "routineId is required".to_string())?;
            let routine = match request.routine_version {
                Some(v) => svc.store().get_routine_version(&rid, v),
                None => svc.store().latest_routine_version(&rid),
            };
            Ok(json!({ "routine": routine }))
        }
        other => Err(format!("unknown demo/routine action '{other}'")),
    }
}

// @backend-command
pub async fn assistant_bot_desktop_takeover(
    _state: State<'_, AppState>,
    request: AssistantBotDesktopTakeoverRequest,
) -> Result<Value, String> {
    let svc = service()?;
    let device_id = request
        .device_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| local_device_id(&svc));
    match request.action.as_str() {
        "register_device" => {
            let caps = request
                .capabilities
                .ok_or_else(|| "capabilities is required".to_string())?;
            let saved = svc
                .store()
                .register_device_capabilities(caps)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "capabilities": saved }))
        }
        "list_devices" => Ok(json!({ "devices": svc.store().list_device_capabilities() })),
        "acquire_lease" => {
            let run_id = request
                .run_id
                .ok_or_else(|| "runId is required".to_string())?;
            let (decision, lease) = svc
                .store()
                .acquire_desktop_input_lease(
                    &device_id,
                    &run_id,
                    request.uses_shared_physical_desktop,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "decision": format!("{decision:?}"),
                "lease": lease,
            }))
        }
        "trigger_takeover" => {
            let reason = request
                .reason
                .unwrap_or_else(|| "User took over desktop input".to_string());
            let _ = openbitfun_computer_use::control_session::trigger_human_takeover(&reason);
            let lease = svc
                .store()
                .trigger_human_desktop_takeover(&device_id, reason)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "lease": lease,
                "nativeTakeoverActive": openbitfun_computer_use::control_session::is_human_takeover_active(),
            }))
        }
        "clear_takeover" => {
            let _ = openbitfun_computer_use::control_session::clear_human_takeover();
            let lease = svc
                .store()
                .clear_human_desktop_takeover(&device_id)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "lease": lease,
                "nativeTakeoverActive": openbitfun_computer_use::control_session::is_human_takeover_active(),
            }))
        }
        "check_permitted" => {
            let run_id = request
                .run_id
                .ok_or_else(|| "runId is required".to_string())?;
            let gen = request.lease_generation.unwrap_or(0);
            let permitted = !openbitfun_computer_use::control_session::is_human_takeover_active()
                && svc
                    .store()
                    .is_desktop_input_permitted(&device_id, &run_id, gen);
            Ok(json!({ "permitted": permitted }))
        }
        other => Err(format!("unknown desktop takeover action '{other}'")),
    }
}
