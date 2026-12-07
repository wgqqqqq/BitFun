//! CLI Peer Host handlers for Assistant Bot 2.0.X commands.
//!
//! Shares the exact same `AssistantBotService` and wire schema as the Desktop host,
//! enabling headless always-on CLI workstations (e.g. 5090 eval host) to serve mobile
//! and desktop clients symmetrically.

use openbitfun_core::service::assistant_bot::{
    get_global_assistant_bot_service, SendTopicMessageInput, StartRunOutcome,
};
use openbitfun_product_domains::assistant_bot::*;
use serde_json::{json, Value};

use crate::peer_host::state::PeerHostState;

fn req(args: &Value) -> Value {
    args.get("request").cloned().unwrap_or(Value::Null)
}

pub(super) async fn dispatch(
    command: &str,
    state: &PeerHostState,
    args: &Value,
) -> Result<Value, String> {
    let svc = get_global_assistant_bot_service()
        .ok_or_else(|| "Assistant Bot service is not initialized".to_string())?;
    let local_device = svc.store().read(|db| {
        if db.local_device_id.is_empty() {
            "cli-host".to_string()
        } else {
            db.local_device_id.clone()
        }
    });
    let r = req(args);

    match command {
        "assistant_bot_bootstrap" => {
            let device_id = r
                .get("deviceId")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
                .unwrap_or(local_device);
            let scope = match r
                .get("accountId")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
            {
                Some(account_id) => AssistantScope::Account {
                    account_id: account_id.to_string(),
                },
                None => AssistantScope::LocalProfile {
                    profile_id: r
                        .get("profileId")
                        .and_then(Value::as_str)
                        .unwrap_or("default")
                        .to_string(),
                },
            };
            let _ = svc
                .bootstrap_from_workspace_service(
                    &state.workspace_service,
                    scope,
                    device_id.clone(),
                )
                .await;
            let store = svc.store();
            let primary = store.resolve_primary_assistant(&device_id);
            Ok(json!({
                "capabilities": svc.capabilities(),
                "assistants": store.list_assistants(),
                "topics": store.list_topics(),
                "tasks": store.list_tasks(),
                "triggers": store.list_triggers(),
                "deviceCapabilities": store.list_device_capabilities(),
                "primaryAssistantId": primary.map(|p| p.id),
                "revision": store.revision(),
            }))
        }
        "assistant_bot_open_primary_chat" => {
            let device_id = r
                .get("deviceId")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
                .unwrap_or(local_device);
            let assistant_id = r.get("assistantId").and_then(Value::as_str);
            let backing = r
                .get("preferredBackingSessionId")
                .and_then(Value::as_str)
                .map(str::to_string);
            let (assistant, topic) = svc
                .resolve_and_open_primary_chat(&device_id, assistant_id, backing)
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
        "assistant_bot_create_assistant" => {
            let profile: AssistantProfile =
                serde_json::from_value(r.get("profile").cloned().ok_or("profile is required")?)
                    .map_err(|e| e.to_string())?;
            let (assistant, primary_topic) = svc
                .store()
                .create_assistant(profile)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "assistant": assistant,
                "primaryTopic": primary_topic,
                "revision": svc.store().revision(),
            }))
        }
        "assistant_bot_edit_assistant" => {
            let edit: AssistantProfileEdit =
                serde_json::from_value(r.get("edit").cloned().ok_or("edit is required")?)
                    .map_err(|e| e.to_string())?;
            match svc
                .store()
                .edit_assistant_profile(edit)
                .map_err(|e| e.to_string())?
            {
                Ok(assistant) => Ok(json!({ "ok": true, "assistant": assistant })),
                Err(conflict) => Ok(json!({ "ok": false, "conflict": conflict })),
            }
        }
        "assistant_bot_set_default_engine" => {
            let assistant_id = r
                .get("assistantId")
                .and_then(Value::as_str)
                .ok_or("assistantId is required")?;
            let engine: AssistantEngineKind =
                serde_json::from_value(r.get("engine").cloned().ok_or("engine is required")?)
                    .map_err(|e| e.to_string())?;
            let assistant = svc
                .store()
                .set_assistant_default_engine(assistant_id, engine)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "assistant": assistant }))
        }
        "assistant_bot_create_group_topic" => {
            let title = r
                .get("title")
                .and_then(Value::as_str)
                .ok_or("title is required")?;
            let owner = r
                .get("ownerAssistantId")
                .and_then(Value::as_str)
                .ok_or("ownerAssistantId is required")?
                .to_string();
            let writer = r
                .get("writerHostDeviceId")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or(local_device);
            let members: Vec<String> = r
                .get("memberAssistantIds")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            let topic = svc
                .store()
                .create_group_topic(title, writer, owner, members)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "topic": topic }))
        }
        "assistant_bot_get_topic_view" => {
            let topic_id = r
                .get("topicId")
                .and_then(Value::as_str)
                .ok_or("topicId is required")?;
            let topic = svc
                .store()
                .get_topic(topic_id)
                .ok_or_else(|| format!("topic '{topic_id}' not found"))?;
            let messages = svc.store().get_topic_messages(topic_id);
            let tasks = svc.store().list_tasks_for_topic(topic_id);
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
        "assistant_bot_send_message" => {
            let topic_id = r
                .get("topicId")
                .and_then(Value::as_str)
                .ok_or("topicId is required")?
                .to_string();
            let body = r
                .get("body")
                .and_then(Value::as_str)
                .ok_or("body is required")?
                .to_string();
            let sender: TopicMessageSender = r
                .get("sender")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or(TopicMessageSender::User {
                    device_id: local_device,
                });
            let mentions: Vec<String> = r
                .get("mentions")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            let intent: MessageTaskIntent = r
                .get("intent")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            let online: Vec<String> = r
                .get("onlineAssistantIds")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_else(|| {
                    svc.store()
                        .list_assistants()
                        .into_iter()
                        .map(|a| a.id)
                        .collect()
                });
            let execute_now = r.get("executeNow").and_then(Value::as_bool).unwrap_or(true);
            let target_dev = r
                .get("targetDeviceId")
                .and_then(Value::as_str)
                .map(str::to_string);
            let outcome = svc
                .send_topic_message_with_routing(SendTopicMessageInput {
                    topic_id,
                    client_message_id: r
                        .get("clientMessageId")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    sender,
                    body,
                    mentions,
                    intent,
                    target_device_id: target_dev.clone(),
                    completion_criteria: r
                        .get("completionCriteria")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    decision_model_choice: r
                        .get("decisionModelChoice")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    online_assistant_ids: online,
                })
                .await
                .map_err(|e| e.to_string())?;
            let mut live_dispatch = Value::Null;
            if execute_now && !outcome.deduplicated {
                if let Some(ref task) = outcome.task {
                    let run_dev = target_dev
                        .or_else(|| task.target_device_id.clone())
                        .unwrap_or_else(|| svc.local_device_id());
                    if let Ok(StartRunOutcome::Started(run)) =
                        svc.start_run(&task.id, run_dev, None, None, None, None, None)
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
        "assistant_bot_handoff_task" => {
            let task_id = r
                .get("taskId")
                .and_then(Value::as_str)
                .ok_or("taskId is required")?;
            let from_actor: TaskActor =
                serde_json::from_value(r.get("fromActor").cloned().ok_or("fromActor is required")?)
                    .map_err(|e| e.to_string())?;
            let to_assistant_id = r
                .get("toAssistantId")
                .and_then(Value::as_str)
                .ok_or("toAssistantId is required")?
                .to_string();
            let brief = r
                .get("brief")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let auth_artifacts: Vec<String> = r
                .get("authorizedArtifactIds")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            let online = r
                .get("targetOnline")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let task = svc
                .store()
                .handoff_or_reassign_task(
                    task_id,
                    from_actor,
                    to_assistant_id,
                    brief,
                    auth_artifacts,
                    online,
                )
                .map_err(|e| e.to_string())?;
            Ok(json!({ "task": task }))
        }
        "assistant_bot_start_run" => {
            let task_id = r
                .get("taskId")
                .and_then(Value::as_str)
                .ok_or("taskId is required")?;
            let target_device_id = r
                .get("targetDeviceId")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or(local_device);
            let target_workspace_id = r
                .get("targetWorkspaceId")
                .and_then(Value::as_str)
                .map(str::to_string);
            let requested_engine: Option<AssistantEngineKind> = r
                .get("requestedEngine")
                .cloned()
                .filter(|v| !v.is_null())
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?;
            let routine_ref = r
                .get("routineId")
                .and_then(Value::as_str)
                .map(str::to_string)
                .zip(r.get("routineVersion").and_then(Value::as_u64));
            match svc
                .start_run(
                    task_id,
                    target_device_id,
                    target_workspace_id,
                    requested_engine,
                    r.get("backingSessionId")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    r.get("backingJobId")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    routine_ref,
                )
                .map_err(|e| e.to_string())?
            {
                StartRunOutcome::Started(run) => {
                    let execute_now = r.get("executeNow").and_then(Value::as_bool).unwrap_or(true);
                    let require_explicit = r
                        .get("requireExplicitReport")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let mut live_dispatch = Value::Null;
                    if execute_now {
                        if let Some(task) = svc.store().get_task(task_id) {
                            if let Ok(dispatched) =
                                svc.dispatch_run_live(&run, &task, require_explicit).await
                            {
                                live_dispatch =
                                    serde_json::to_value(dispatched).unwrap_or(Value::Null);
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
        "assistant_bot_submit_run_report" => {
            let run_id = r
                .get("runId")
                .and_then(Value::as_str)
                .ok_or("runId is required")?;
            let summary = r
                .get("explicitReportSummary")
                .and_then(Value::as_str)
                .map(str::to_string);
            let artifacts: Vec<ArtifactRef> = r
                .get("artifacts")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            let res = svc
                .submit_run_report(run_id, summary, artifacts)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "outcome": format!("{:?}", res.outcome),
                "run": res.run,
                "task": res.task,
                "replyMessage": res.reply_message,
            }))
        }
        "assistant_bot_artifact" => {
            let action = r.get("action").and_then(Value::as_str).unwrap_or("fetch");
            let id = r
                .get("artifactId")
                .and_then(Value::as_str)
                .ok_or("artifactId is required")?;
            match action {
                "fetch" => {
                    let art = svc
                        .store()
                        .fetch_artifact_for_caller(
                            id,
                            r.get("topicId").and_then(Value::as_str),
                            r.get("assistantId").and_then(Value::as_str),
                        )
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "artifact": art }))
                }
                "read_bytes" => {
                    let art = svc
                        .store()
                        .fetch_artifact_for_caller(
                            id,
                            r.get("topicId").and_then(Value::as_str),
                            r.get("assistantId").and_then(Value::as_str),
                        )
                        .map_err(|e| e.to_string())?;
                    let content_base64 = svc
                        .read_authorized_artifact_base64(&art)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({
                        "artifact": art,
                        "contentBase64": content_base64,
                    }))
                }
                "revoke" => {
                    let art = svc
                        .store()
                        .revoke_artifact_access(id)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "artifact": art }))
                }
                other => Err(format!("unknown artifact action '{other}'")),
            }
        }
        "assistant_bot_manage_trigger" => {
            let action = r.get("action").and_then(Value::as_str).unwrap_or("list");
            match action {
                "list" => Ok(json!({ "triggers": svc.store().list_triggers() })),
                "register" => {
                    let spec: TriggerSpec = serde_json::from_value(
                        r.get("trigger").cloned().ok_or("trigger is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .register_trigger(spec)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "trigger": saved }))
                }
                "set_state" => {
                    let id = r
                        .get("triggerId")
                        .and_then(Value::as_str)
                        .ok_or("triggerId is required")?;
                    let st: TriggerState =
                        serde_json::from_value(r.get("state").cloned().ok_or("state is required")?)
                            .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .set_trigger_state(id, st)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "trigger": saved }))
                }
                "ingest" => {
                    let id = r
                        .get("triggerId")
                        .and_then(Value::as_str)
                        .ok_or("triggerId is required")?;
                    let key = r
                        .get("occurrenceKey")
                        .and_then(Value::as_str)
                        .ok_or("occurrenceKey is required")?
                        .to_string();
                    let channels: Vec<DeliveryChannel> = r
                        .get("channels")
                        .cloned()
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or_default();
                    let res = svc
                        .ingest_trigger_occurrence(
                            id,
                            key,
                            r.get("factFingerprint")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_string(),
                            r.get("scheduledAtMs").and_then(Value::as_i64),
                            r.get("callerGeneration").and_then(Value::as_u64),
                            r.get("isFailureOrDelta")
                                .and_then(Value::as_bool)
                                .unwrap_or(false),
                            r.get("reportTitle")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_string(),
                            r.get("reportSummary")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_string(),
                            channels,
                        )
                        .map_err(|e| e.to_string())?;
                    Ok(json!({
                        "decision": format!("{:?}", res.decision),
                        "occurrence": res.occurrence,
                        "notification": res.notification,
                    }))
                }
                "ingest_ci" => {
                    let repo = r
                        .get("repo")
                        .and_then(Value::as_str)
                        .ok_or("repo is required for ingest_ci")?;
                    let check_name = r
                        .get("checkName")
                        .and_then(Value::as_str)
                        .ok_or("checkName is required for ingest_ci")?;
                    let results = svc.ingest_ci_check_event(
                        repo,
                        r.get("prNumber").and_then(Value::as_u64),
                        check_name,
                        r.get("attempt").and_then(Value::as_u64).unwrap_or(1),
                        r.get("stateVersion")
                            .and_then(Value::as_str)
                            .unwrap_or("v1"),
                        r.get("isFailureOrDelta")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                        r.get("reportSummary")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    );
                    Ok(json!({
                        "matchedCount": results.len(),
                        "decisions": results.iter().map(|res| format!("{:?}", res.decision)).collect::<Vec<_>>(),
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
        "assistant_bot_inbox" => {
            let action = r.get("action").and_then(Value::as_str).unwrap_or("project");
            match action {
                "" | "project" => {
                    let proj = svc.project_inbox(
                        r.get("assistantId").and_then(Value::as_str),
                        r.get("taskId").and_then(Value::as_str),
                    );
                    Ok(json!({
                        "revision": proj.revision,
                        "unreadCount": proj.unread_count,
                        "notifications": proj.notifications,
                        "pendingApprovals": proj.pending_approvals,
                    }))
                }
                "mark_read" => {
                    let device = r
                        .get("deviceId")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or(local_device);
                    let rev = r
                        .get("throughRevision")
                        .and_then(Value::as_u64)
                        .unwrap_or_else(|| svc.store().revision());
                    let marked = svc
                        .store()
                        .mark_notifications_read(
                            &device,
                            rev,
                            r.get("assistantId").and_then(Value::as_str),
                        )
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "marked": marked, "revision": svc.store().revision() }))
                }
                "respond_suggestion" => {
                    let id = r
                        .get("suggestionId")
                        .and_then(Value::as_str)
                        .ok_or("suggestionId is required")?;
                    let accept = r.get("accept").and_then(Value::as_bool).unwrap_or(false);
                    let sugg = svc
                        .store()
                        .respond_to_suggestion(id, accept)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "suggestion": sugg }))
                }
                other => Err(format!("unknown inbox action '{other}'")),
            }
        }
        "assistant_bot_approval" => {
            let action = r.get("action").and_then(Value::as_str).unwrap_or("decide");
            match action {
                "create" => {
                    let rec: ApprovalRecord = serde_json::from_value(
                        r.get("approval").cloned().ok_or("approval is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .create_approval(rec)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "approval": saved }))
                }
                "decide" => {
                    let id = r
                        .get("approvalId")
                        .and_then(Value::as_str)
                        .ok_or("approvalId is required")?;
                    let sha = r
                        .get("providedPayloadSha256")
                        .and_then(Value::as_str)
                        .ok_or("providedPayloadSha256 is required")?;
                    let device = r
                        .get("decidingDeviceId")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or(local_device);
                    let outcome = svc
                        .decide_approval(
                            id,
                            r.get("approve").and_then(Value::as_bool).unwrap_or(false),
                            sha,
                            &device,
                            r.get("note").and_then(Value::as_str).map(str::to_string),
                            r.get("topicHostOnline")
                                .and_then(Value::as_bool)
                                .unwrap_or(true),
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
                    let intent: ExternalActionIntent = serde_json::from_value(
                        r.get("externalIntent")
                            .cloned()
                            .ok_or("externalIntent is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .prepare_external_action(intent)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "intent": saved }))
                }
                "reconcile_external" => {
                    let id = r
                        .get("intentId")
                        .and_then(Value::as_str)
                        .ok_or("intentId is required")?;
                    let (intent, outcome) = svc
                        .store()
                        .reconcile_external_action_after_crash(
                            id,
                            r.get("receiptLookupResult")
                                .and_then(Value::as_str)
                                .map(str::to_string),
                            r.get("receiptConfirmedAbsent")
                                .and_then(Value::as_bool)
                                .unwrap_or(false),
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
        "assistant_bot_manage_memory" => {
            let action = r.get("action").and_then(Value::as_str).unwrap_or("query");
            match action {
                "write" => {
                    let entry: MemoryEntryRecord =
                        serde_json::from_value(r.get("entry").cloned().ok_or("entry is required")?)
                            .map_err(|e| e.to_string())?;
                    let ctx: MemoryAccessContext = serde_json::from_value(
                        r.get("context").cloned().ok_or("context is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .write_memory(entry, &ctx)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "entry": saved }))
                }
                "query" => {
                    let ctx: MemoryAccessContext = serde_json::from_value(
                        r.get("context").cloned().ok_or("context is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let cp: MemoryCheckPoint = r
                        .get("checkpoint")
                        .cloned()
                        .filter(|v| !v.is_null())
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or(MemoryCheckPoint::Search);
                    let entries = svc.store().list_accessible_memories(
                        &ctx,
                        cp,
                        r.get("textFilter").and_then(Value::as_str),
                    );
                    Ok(json!({ "entries": entries }))
                }
                "forget" => {
                    let id = r
                        .get("memoryId")
                        .and_then(Value::as_str)
                        .ok_or("memoryId is required")?;
                    let entry = svc.store().forget_memory(id).map_err(|e| e.to_string())?;
                    Ok(json!({ "entry": entry }))
                }
                "revoke_sharing" => {
                    let id = r
                        .get("memoryId")
                        .and_then(Value::as_str)
                        .ok_or("memoryId is required")?;
                    let entry = svc
                        .store()
                        .revoke_memory_sharing(id)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "entry": entry }))
                }
                other => Err(format!("unknown memory action '{other}'")),
            }
        }
        "assistant_bot_demo_routine" => {
            let action = r
                .get("action")
                .and_then(Value::as_str)
                .ok_or("action is required")?;
            match action {
                "start_recording" => {
                    let device = r
                        .get("deviceId")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or(local_device);
                    let title = r
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("Demonstration");
                    let scopes: Vec<String> = r
                        .get("allowedScopes")
                        .cloned()
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or_default();
                    let rec = svc
                        .store()
                        .start_demo_recording(device, title, scopes)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "recording": rec }))
                }
                "record_step" => {
                    let id = r
                        .get("recordingId")
                        .and_then(Value::as_str)
                        .ok_or("recordingId is required")?;
                    let step: DemoStep =
                        serde_json::from_value(r.get("step").cloned().ok_or("step is required")?)
                            .map_err(|e| e.to_string())?;
                    let raw = r
                        .get("containsRawSecret")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let rec = svc
                        .store()
                        .record_demo_step(id, step, raw)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "recording": rec }))
                }
                "stop_recording" => {
                    let id = r
                        .get("recordingId")
                        .and_then(Value::as_str)
                        .ok_or("recordingId is required")?;
                    let rec = svc
                        .store()
                        .stop_demo_recording(id)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "recording": rec }))
                }
                "delete_step" => {
                    let id = r
                        .get("recordingId")
                        .and_then(Value::as_str)
                        .ok_or("recordingId is required")?;
                    let step_id = r
                        .get("stepId")
                        .and_then(Value::as_str)
                        .ok_or("stepId is required")?;
                    let rec = svc
                        .store()
                        .delete_demo_step(id, step_id)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "recording": rec }))
                }
                "synthesize_draft" => {
                    let id = r
                        .get("recordingId")
                        .and_then(Value::as_str)
                        .ok_or("recordingId is required")?;
                    let params: Vec<SkillDraftParameter> = r
                        .get("parameters")
                        .cloned()
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or_default();
                    let draft = svc
                        .store()
                        .synthesize_skill_draft_from_recording(id, params)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "draft": draft }))
                }
                "update_draft" => {
                    let id = r
                        .get("draftId")
                        .and_then(Value::as_str)
                        .ok_or("draftId is required")?;
                    let steps: Option<Vec<SkillDraftStep>> = r
                        .get("steps")
                        .cloned()
                        .filter(|v| !v.is_null())
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?;
                    let draft = svc
                        .store()
                        .update_skill_draft(
                            id,
                            steps,
                            r.get("dryRunPassed").and_then(Value::as_bool),
                            r.get("persistentGrantApproved").and_then(Value::as_bool),
                        )
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "draft": draft }))
                }
                "publish_routine" => {
                    let draft_id = r
                        .get("draftId")
                        .and_then(Value::as_str)
                        .ok_or("draftId is required")?;
                    let assistant_id = r
                        .get("assistantId")
                        .and_then(Value::as_str)
                        .ok_or("assistantId is required")?
                        .to_string();
                    let reply_topic_id = r
                        .get("replyTopicId")
                        .and_then(Value::as_str)
                        .ok_or("replyTopicId is required")?
                        .to_string();
                    let perms: Vec<String> = r
                        .get("grantedPermissions")
                        .cloned()
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or_default();
                    let trigger: Option<TriggerSpec> = r
                        .get("trigger")
                        .cloned()
                        .filter(|v| !v.is_null())
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?;
                    let routine = svc
                        .store()
                        .publish_routine_version(
                            draft_id,
                            r.get("routineId")
                                .and_then(Value::as_str)
                                .map(str::to_string),
                            assistant_id,
                            reply_topic_id,
                            perms,
                            trigger,
                        )
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "routine": routine }))
                }
                "get_routine" => {
                    let rid = r
                        .get("routineId")
                        .and_then(Value::as_str)
                        .ok_or("routineId is required")?;
                    let routine = match r.get("routineVersion").and_then(Value::as_u64) {
                        Some(v) => svc.store().get_routine_version(rid, v),
                        None => svc.store().latest_routine_version(rid),
                    };
                    Ok(json!({ "routine": routine }))
                }
                other => Err(format!("unknown demo/routine action '{other}'")),
            }
        }
        "assistant_bot_desktop_takeover" => {
            let action = r
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("list_devices");
            let device_id = r
                .get("deviceId")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or(local_device);
            match action {
                "register_device" => {
                    let caps: DeviceExecutionCapabilities = serde_json::from_value(
                        r.get("capabilities")
                            .cloned()
                            .ok_or("capabilities is required")?,
                    )
                    .map_err(|e| e.to_string())?;
                    let saved = svc
                        .store()
                        .register_device_capabilities(caps)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "capabilities": saved }))
                }
                "list_devices" => Ok(json!({ "devices": svc.store().list_device_capabilities() })),
                "acquire_lease" => {
                    let run_id = r
                        .get("runId")
                        .and_then(Value::as_str)
                        .ok_or("runId is required")?;
                    let shared = r
                        .get("usesSharedPhysicalDesktop")
                        .and_then(Value::as_bool)
                        .unwrap_or(true);
                    let (decision, lease) = svc
                        .store()
                        .acquire_desktop_input_lease(&device_id, run_id, shared)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({
                        "decision": format!("{decision:?}"),
                        "lease": lease,
                    }))
                }
                "trigger_takeover" => {
                    let reason = r
                        .get("reason")
                        .and_then(Value::as_str)
                        .unwrap_or("User took over desktop input");
                    let _ =
                        openbitfun_computer_use::control_session::trigger_human_takeover(reason);
                    let lease = svc
                        .store()
                        .trigger_human_desktop_takeover(&device_id, reason)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "lease": lease }))
                }
                "clear_takeover" => {
                    let _ = openbitfun_computer_use::control_session::clear_human_takeover();
                    let lease = svc
                        .store()
                        .clear_human_desktop_takeover(&device_id)
                        .map_err(|e| e.to_string())?;
                    Ok(json!({ "lease": lease }))
                }
                "check_permitted" => {
                    let run_id = r
                        .get("runId")
                        .and_then(Value::as_str)
                        .ok_or("runId is required")?;
                    let gen = r
                        .get("leaseGeneration")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let permitted =
                        !openbitfun_computer_use::control_session::is_human_takeover_active()
                            && svc
                                .store()
                                .is_desktop_input_permitted(&device_id, run_id, gen);
                    Ok(json!({ "permitted": permitted }))
                }
                other => Err(format!("unknown desktop takeover action '{other}'")),
            }
        }
        other => Err(format!("unhandled assistant_bot command '{other}'")),
    }
}
