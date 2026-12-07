use std::sync::{Arc, Mutex};

use openbitfun_events::EventEmitter;
use openbitfun_product_domains::assistant_bot::*;
use openbitfun_services_integrations::assistant_bot::{SendTopicMessageInput, StartRunOutcome};

use super::decision_router::{
    infer_group_candidate_with_decision_model, parse_bounded_decision_reply,
};
use super::{AssistantBotService, ASSISTANT_BOT_DELIVERY_EVENT};

#[derive(Default)]
struct RecordingEmitter {
    events: Mutex<Vec<(String, serde_json::Value)>>,
}

impl RecordingEmitter {
    fn captured(&self) -> Vec<(String, serde_json::Value)> {
        self.events.lock().unwrap().clone()
    }
}

#[async_trait::async_trait]
impl EventEmitter for RecordingEmitter {
    async fn emit(&self, event_name: &str, payload: serde_json::Value) -> anyhow::Result<()> {
        self.events
            .lock()
            .unwrap()
            .push((event_name.to_string(), payload));
        Ok(())
    }
}

fn temp_service(tag: &str) -> (Arc<AssistantBotService>, tempfile::TempDir) {
    let dir = tempfile::Builder::new()
        .prefix(&format!("assistant_bot_core_{tag}_"))
        .tempdir()
        .expect("tempdir");
    let svc = Arc::new(
        AssistantBotService::open(dir.path().to_path_buf(), "mac_host")
            .expect("open AssistantBotService"),
    );
    (svc, dir)
}

fn seed_assistant(svc: &AssistantBotService, id: &str, name: &str, role: &str) -> AssistantProfile {
    let profile = AssistantProfile {
        id: id.to_string(),
        name: name.to_string(),
        role: role.to_string(),
        scope: AssistantScope::Account {
            account_id: "acct_1".to_string(),
        },
        writer_host_device_id: "mac_host".to_string(),
        authorized_devices: vec!["mac_host".to_string(), "gpu_5090".to_string()],
        ..Default::default()
    };
    let (created, _topic) = svc
        .store()
        .create_assistant(profile)
        .expect("create assistant");
    created
}

#[test]
fn decision_reply_parser_and_lexical_fallback_stay_strictly_bounded() {
    let (svc, _dir) = temp_service("decision");
    let muse = seed_assistant(&svc, "asst_muse", "Muse", "General Primary Assistant");
    let eval = seed_assistant(&svc, "asst_eval", "EvalBot", "GPU Benchmark Evaluator");
    let candidates = vec![muse.clone(), eval.clone()];

    assert_eq!(
        parse_bounded_decision_reply("asst_eval", &candidates),
        Some("asst_eval".to_string())
    );
    assert_eq!(
        parse_bounded_decision_reply("`asst_muse`.", &candidates),
        Some("asst_muse".to_string())
    );
    // Rejects unauthorized / invented IDs and NONE.
    assert_eq!(
        parse_bounded_decision_reply("asst_unauthorized", &candidates),
        None
    );
    assert_eq!(parse_bounded_decision_reply("NONE", &candidates), None);

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        let group = svc
            .store()
            .create_group_topic(
                "Research Squad",
                "mac_host",
                "asst_muse".to_string(),
                vec!["asst_muse".to_string(), "asst_eval".to_string()],
            )
            .unwrap();
        let chosen = infer_group_candidate_with_decision_model(
            &group,
            "Please run the GPU benchmark evaluator on model v2",
            &candidates,
        )
        .await;
        assert_eq!(chosen, Some("asst_eval".to_string()));

        // Ambiguous message returns None so route_topic_message falls back to room owner.
        let ambiguous =
            infer_group_candidate_with_decision_model(&group, "hello everyone", &candidates).await;
        assert_eq!(ambiguous, None);
    });
}

#[test]
fn artifact_payload_base64_roundtrip_and_revocation_guard() {
    let (svc, _dir) = temp_service("artifact");
    let muse = seed_assistant(&svc, "asst_muse", "Muse", "Primary");
    let topic = svc
        .store()
        .open_or_get_primary_chat(&muse.id, None)
        .unwrap();
    let msg = svc
        .store()
        .send_topic_message(SendTopicMessageInput {
            topic_id: topic.id.clone(),
            client_message_id: Some("cm_art_1".to_string()),
            sender: TopicMessageSender::User {
                device_id: "phone".to_string(),
            },
            body: "Generate report".to_string(),
            mentions: Vec::new(),
            decision_model_choice: None,
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("mac_host".to_string()),
            completion_criteria: None,
            online_assistant_ids: vec![muse.id.clone()],
        })
        .unwrap();
    let task = msg.task.unwrap();
    let StartRunOutcome::Started(run) = svc
        .start_run(
            &task.id,
            "mac_host".to_string(),
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap()
    else {
        panic!("expected started run");
    };

    svc.write_artifact_payload("art_eval_report.md", b"# Eval Report\nPass: 98%")
        .unwrap();
    let artifact = ArtifactRef {
        artifact_id: "art_eval_report.md".to_string(),
        source_device_id: "mac_host".to_string(),
        source_workspace_id: None,
        task_id: task.id.clone(),
        run_id: run.run_id.clone(),
        run_generation: run.ownership_generation,
        media_type: "text/markdown".to_string(),
        title: "Eval Report".to_string(),
        size_bytes: 23,
        sha256: String::new(),
        visibility: ArtifactVisibility::AuthorizedTopics,
        authorized_topic_ids: vec![topic.id.clone()],
        authorized_assistant_ids: vec![muse.id.clone()],
        fetch_locator: "obp://mac_host/artifacts/art_eval_report.md".to_string(),
        revoked: false,
        created_at_ms: chrono::Utc::now().timestamp_millis(),
    };
    svc.submit_run_report(
        &run.run_id,
        Some("Done".to_string()),
        vec![artifact.clone()],
    )
    .unwrap();

    let fetched = svc
        .store()
        .fetch_artifact_for_caller("art_eval_report.md", Some(&topic.id), Some(&muse.id))
        .unwrap();
    let encoded = svc.read_authorized_artifact_base64(&fetched).unwrap();
    assert_eq!(encoded, "IyBFdmFsIFJlcG9ydApQYXNzOiA5OCU=");

    // Revoking immediately blocks both metadata fetch and byte reads.
    let revoked = svc
        .store()
        .revoke_artifact_access("art_eval_report.md")
        .unwrap();
    assert!(svc.read_authorized_artifact_base64(&revoked).is_err());
    assert!(svc
        .store()
        .fetch_artifact_for_caller("art_eval_report.md", Some(&topic.id), Some(&muse.id))
        .is_err());
}

#[test]
fn scheduler_check_backs_ci_watch_dedup_and_outbound_delivery_flush() {
    let (svc, _dir) = temp_service("scheduler");
    let emitter = Arc::new(RecordingEmitter::default());
    svc.attach_emitter(emitter.clone());
    let muse = seed_assistant(&svc, "asst_muse", "Muse", "Primary");
    let topic = svc
        .store()
        .open_or_get_primary_chat(&muse.id, None)
        .unwrap();

    let now = chrono::Utc::now().timestamp_millis();
    // 1. Due check-back trigger.
    svc.store()
        .register_trigger(TriggerSpec {
            trigger_id: "trig_cb_1".to_string(),
            title: "Check 5090 eval".to_string(),
            assistant_id: muse.id.clone(),
            target_device_id: "mac_host".to_string(),
            reply_topic_id: topic.id.clone(),
            routine_id: None,
            routine_version: None,
            kind: TriggerKind::CheckBack {
                check_at_ms: now - 1_000,
                linked_task_id: None,
            },
            stop_condition: TriggerStopCondition::default(),
            state: TriggerState::Active,
            ownership_generation: 1,
            occurrence_count: 0,
            last_cursor: None,
            created_at_ms: now - 5_000,
            updated_at_ms: now - 5_000,
        })
        .unwrap();

    // 2. CI watch trigger with only_notify_on_failure_or_delta = true.
    svc.store()
        .register_trigger(TriggerSpec {
            trigger_id: "trig_ci_1".to_string(),
            title: "CI Watch PR #42".to_string(),
            assistant_id: muse.id.clone(),
            target_device_id: "mac_host".to_string(),
            reply_topic_id: topic.id.clone(),
            routine_id: None,
            routine_version: None,
            kind: TriggerKind::ExternalEvent {
                source: ExternalEventSource::CiCheck {
                    repo: "openBitFun/OpenBitFun".to_string(),
                    pr_number: Some(42),
                    check_name: Some("linux-tests".to_string()),
                },
                notify_filter: None,
            },
            stop_condition: TriggerStopCondition {
                only_notify_on_failure_or_delta: true,
                ..Default::default()
            },
            state: TriggerState::Active,
            ownership_generation: 1,
            occurrence_count: 0,
            last_cursor: None,
            created_at_ms: now,
            updated_at_ms: now,
        })
        .unwrap();

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        let fired = svc.tick_due_check_backs().await;
        assert_eq!(fired, 1);
        // Second tick must NOT double-fire (trigger completed/deduped).
        assert_eq!(svc.tick_due_check_backs().await, 0);

        // Green CI stays quiet when only_notify_on_failure_or_delta is enabled.
        let green = svc.ingest_ci_check_event(
            "openBitFun/OpenBitFun",
            Some(42),
            "linux-tests",
            1,
            "green",
            false,
            "All checks passed".to_string(),
        );
        assert_eq!(green.len(), 1);
        assert!(green[0].notification.is_none());

        // Failing CI notifies once and deduplicates identical attempt/state replay.
        let fail_first = svc.ingest_ci_check_event(
            "openBitFun/OpenBitFun",
            Some(42),
            "linux-tests",
            2,
            "failed",
            true,
            "Unit tests failed on Linux".to_string(),
        );
        assert_eq!(fail_first.len(), 1);
        assert!(fail_first[0].notification.is_some());

        let fail_dup = svc.ingest_ci_check_event(
            "openBitFun/OpenBitFun",
            Some(42),
            "linux-tests",
            2,
            "failed",
            true,
            "Unit tests failed on Linux".to_string(),
        );
        assert_eq!(fail_dup.len(), 1);
        assert!(fail_dup[0].notification.is_none());

        // Flush pending outbound deliveries onto the attached EventEmitter.
        let delivered = svc.flush_pending_outbound_deliveries().await;
        assert!(delivered >= 2);
        let events = emitter.captured();
        assert!(events
            .iter()
            .any(|(name, _)| name == ASSISTANT_BOT_DELIVERY_EVENT));
    });
}

#[test]
fn live_demo_capture_hook_records_sanitized_steps_and_blocks_raw_secrets() {
    let (svc, _dir) = temp_service("demo_capture");
    let rec = svc
        .store()
        .start_demo_recording(
            "mac_host",
            "Weekly Report",
            vec!["https://internal.example".to_string()],
        )
        .unwrap();

    // Raw secret in demo step is strictly rejected (must use credential_ref_id instead).
    let raw_secret_err = svc.capture_active_demo_step(
        DemoStepKind::CredentialLogin,
        "https://internal.example",
        "Enter password",
        None,
        None,
        true,
    );
    assert!(raw_secret_err.is_err());

    // Vault credential reference succeeds.
    let captured = svc
        .capture_active_demo_step(
            DemoStepKind::CredentialLogin,
            "https://internal.example",
            "Sign in with vault credential",
            Some("#login-form".to_string()),
            Some("vault:internal_report_token".to_string()),
            false,
        )
        .unwrap()
        .expect("active recording should capture step");
    assert_eq!(captured.steps.len(), 1);
    assert_eq!(
        captured.steps[0].credential_ref_id.as_deref(),
        Some("vault:internal_report_token")
    );

    svc.store().stop_demo_recording(&rec.recording_id).unwrap();
    let after_stop = svc
        .capture_active_demo_step(
            DemoStepKind::UiAction,
            "https://internal.example",
            "Ignored after stop",
            None,
            None,
            false,
        )
        .unwrap();
    assert!(after_stop.is_none());
}

#[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
#[test]
fn event_subscriber_enforces_hob_retry_nudge_then_marks_stuck() {
    use super::runtime_executor::{ActiveTurnRunBinding, AssistantBotEventSubscriber};
    use crate::agentic::events::EventSubscriber;
    use openbitfun_events::AgenticEvent;

    let (svc, _dir) = temp_service("subscriber");
    let muse = seed_assistant(&svc, "asst_muse", "Muse", "Primary");
    let topic = svc
        .store()
        .open_or_get_primary_chat(&muse.id, None)
        .unwrap();
    let msg = svc
        .store()
        .send_topic_message(SendTopicMessageInput {
            topic_id: topic.id.clone(),
            client_message_id: Some("cm_sub_1".to_string()),
            sender: TopicMessageSender::User {
                device_id: "phone".to_string(),
            },
            body: "Background eval task".to_string(),
            mentions: Vec::new(),
            decision_model_choice: None,
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("mac_host".to_string()),
            completion_criteria: None,
            online_assistant_ids: vec![muse.id.clone()],
        })
        .unwrap();
    let task = msg.task.unwrap();
    let StartRunOutcome::Started(run) = svc
        .start_run(
            &task.id,
            "mac_host".to_string(),
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap()
    else {
        panic!("expected started run");
    };

    let subscriber = AssistantBotEventSubscriber::new(Arc::clone(&svc));
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        // 1. Register active background worker turn requiring explicit `AssistantReport`.
        svc.tracker().register(ActiveTurnRunBinding {
            turn_id: "turn_1".to_string(),
            run_id: run.run_id.clone(),
            task_id: task.id.clone(),
            session_id: "sess_1".to_string(),
            workspace_id: None,
            workspace_path: "/tmp".to_string(),
            assistant_id: muse.id.clone(),
            reply_topic_id: topic.id.clone(),
            require_explicit_report: true,
            explicit_report_submitted: false,
            accumulated_text: String::new(),
        });

        subscriber
            .on_event(&AgenticEvent::TextChunk {
                session_id: "sess_1".to_string(),
                turn_id: "turn_1".to_string(),
                round_id: "r1".to_string(),
                attempt_id: None,
                attempt_index: None,
                text: "Finished checking logs".to_string(),
            })
            .await
            .unwrap();

        // First completion without calling `AssistantReport` triggers Hob's 1-retry nudge (report_prompted=true).
        subscriber
            .on_event(&AgenticEvent::DialogTurnCompleted {
                session_id: "sess_1".to_string(),
                turn_id: "turn_1".to_string(),
                total_rounds: 1,
                total_tools: 0,
                duration_ms: 100,
                partial_recovery_reason: None,
                success: Some(true),
                finish_reason: Some("stop".to_string()),
                has_final_response: Some(true),
                background_delivery: None,
            })
            .await
            .unwrap();
        let after_first = svc.store().get_run(&run.run_id).unwrap();
        assert!(after_first.report_prompted);
        assert_eq!(after_first.status, RunStatus::Running);

        // Second completion still without explicit report transitions run to Stuck.
        svc.tracker().register(ActiveTurnRunBinding {
            turn_id: "turn_2".to_string(),
            run_id: run.run_id.clone(),
            task_id: task.id.clone(),
            session_id: "sess_1".to_string(),
            workspace_id: None,
            workspace_path: "/tmp".to_string(),
            assistant_id: muse.id.clone(),
            reply_topic_id: topic.id.clone(),
            require_explicit_report: true,
            explicit_report_submitted: false,
            accumulated_text: String::new(),
        });
        subscriber
            .on_event(&AgenticEvent::DialogTurnCompleted {
                session_id: "sess_1".to_string(),
                turn_id: "turn_2".to_string(),
                total_rounds: 1,
                total_tools: 0,
                duration_ms: 100,
                partial_recovery_reason: None,
                success: Some(true),
                finish_reason: Some("stop".to_string()),
                has_final_response: Some(true),
                background_delivery: None,
            })
            .await
            .unwrap();
        let after_second = svc.store().get_run(&run.run_id).unwrap();
        assert_eq!(after_second.status, RunStatus::Stuck);
        let stuck_task = svc.store().get_task(&task.id).unwrap();
        assert!(matches!(stuck_task.status, TaskStatus::Failed { .. }));
    });
}

#[cfg(feature = "agent-runtime")]
#[test]
fn assistant_bot_tools_expose_expected_names_schemas_and_deferred_exposure() {
    use crate::agentic::tools::framework::{Tool, ToolExposure};
    use crate::agentic::tools::implementations::assistant_bot_tools::{
        AssistantCheckBackTool, AssistantHandoffTool, AssistantReportTool,
        ASSISTANT_CHECK_BACK_TOOL_NAME, ASSISTANT_HANDOFF_TOOL_NAME, ASSISTANT_REPORT_TOOL_NAME,
    };

    let handoff = AssistantHandoffTool::new();
    let report = AssistantReportTool::new();
    let check_back = AssistantCheckBackTool::new();

    assert_eq!(handoff.name(), ASSISTANT_HANDOFF_TOOL_NAME);
    assert_eq!(report.name(), ASSISTANT_REPORT_TOOL_NAME);
    assert_eq!(check_back.name(), ASSISTANT_CHECK_BACK_TOOL_NAME);

    assert_eq!(handoff.default_exposure(), ToolExposure::Deferred);
    assert_eq!(report.default_exposure(), ToolExposure::Deferred);
    assert_eq!(check_back.default_exposure(), ToolExposure::Deferred);

    assert!(handoff.input_schema()["required"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "to_assistant_id"));
    assert!(report.input_schema()["required"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "run_id"));
    assert!(check_back.input_schema()["required"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "kind"));
}
