//! Comprehensive Assistant Bot 2.0.X persistence, legacy migration, and 7-scenario E2E tests.

use openbitfun_agent_workflows::assistant_bot::approval_policy::ExternalActionReconciliation;
use openbitfun_agent_workflows::assistant_bot::engine_and_takeover::DesktopLeaseDecision;
use openbitfun_agent_workflows::assistant_bot::routing::{RouteDecision, WorkerReportOutcome};
use openbitfun_agent_workflows::assistant_bot::trigger_policy::{
    ci_occurrence_key, cron_occurrence_key, TriggerFiringDecision,
};
use openbitfun_product_domains::assistant_bot::*;
use openbitfun_services_integrations::assistant_bot::*;
use tempfile::tempdir;

fn make_legacy_device_input(
    device_id: &str,
    include_running_cron: bool,
) -> LegacyDeviceMigrationInput {
    LegacyDeviceMigrationInput {
        scope: AssistantScope::Account {
            account_id: "acct_prod".to_string(),
        },
        source_device_id: device_id.to_string(),
        assistants: vec![
            LegacyAssistantWorkspaceSnapshot {
                workspace_id: format!("ws_builtin_{device_id}"),
                display_name: "Personal Assistant".to_string(),
                root_path: format!("/Users/dev/{device_id}/assistant-home"),
                legacy_assistant_id: None, // BuiltIn
                is_primary_on_device: true,
                existing_session_ids: vec![format!("sess_hist_1_{device_id}")],
                existing_primary_session_id: Some(format!("sess_main_{device_id}")),
                persona_name: Some("OpenBitFun Assistant".to_string()),
                avatar: None,
                emoji: Some("🤖".to_string()),
            },
            LegacyAssistantWorkspaceSnapshot {
                workspace_id: format!("ws_named_{device_id}"),
                display_name: "Eval Bot".to_string(),
                root_path: format!("/Users/dev/{device_id}/assistant-a1b2c3d4"),
                // Deliberately identical 8-char legacy ID across two machines!
                legacy_assistant_id: Some("a1b2c3d4".to_string()),
                is_primary_on_device: false,
                existing_session_ids: vec![format!("sess_eval_old_{device_id}")],
                existing_primary_session_id: None,
                persona_name: Some("Eval Bot".to_string()),
                avatar: None,
                emoji: None,
            },
        ],
        cron_jobs: if include_running_cron {
            vec![LegacyCronJobSnapshot {
                job_id: "cron_morning_brief".to_string(),
                name: "Morning Brief".to_string(),
                cron_expr: "0 9 * * *".to_string(),
                timezone: Some("Asia/Shanghai".to_string()),
                enabled: true,
                target_device_id: device_id.to_string(),
                target_workspace_id: Some(format!("ws_builtin_{device_id}")),
                target_session_id: Some(format!("sess_main_{device_id}")),
                report_policy_json: r#"{"mode":"report"}"#.to_string(),
                currently_running: true,
                last_scheduled_at_ms: Some(1_700_000_000_000),
            }]
        } else {
            vec![]
        },
        memories: vec![
            LegacyMemorySnapshot {
                record_id: "m_attr".to_string(),
                content: "Attributed private session fact".to_string(),
                source_session_id: Some(format!("sess_hist_1_{device_id}")),
                source_workspace_id: Some(format!("ws_builtin_{device_id}")),
                is_consolidated_summary: false,
            },
            LegacyMemorySnapshot {
                record_id: "m_legacy_consolidated".to_string(),
                content: "Old merged memory without provenance".to_string(),
                source_session_id: None,
                source_workspace_id: None,
                is_consolidated_summary: true,
            },
        ],
        legacy_pending_approval_ids: vec!["legacy_appr_1".to_string()],
    }
}

#[test]
fn migration_two_machines_collisions_running_cron_and_power_loss_recovery() {
    let dir = tempdir().unwrap();
    let store = AssistantBotStore::open(dir.path(), "mac_studio").unwrap();

    // 1. Simulate power loss right after Staged manifest on Mac
    let mac_input = make_legacy_device_input("mac_studio", true);
    let staged = store
        .migrate_legacy_device(&mac_input, MigrationRunMode::StopAfterStageForCrashTest)
        .unwrap();
    assert_eq!(staged.stage, MigrationStage::Staged);
    assert_eq!(
        store.list_assistants().len(),
        0,
        "live store untouched before commit"
    );
    assert_eq!(store.list_unfinished_staged_manifests().unwrap().len(), 1);

    // 2. Simulate restart & crash after Verified before Commit
    let reopened = AssistantBotStore::open(dir.path(), "mac_studio").unwrap();
    let verified = reopened
        .migrate_legacy_device(&mac_input, MigrationRunMode::StopAfterVerifyForCrashTest)
        .unwrap();
    assert_eq!(verified.stage, MigrationStage::Verified);
    assert_eq!(reopened.list_assistants().len(), 0);

    // 3. Re-run after crash -> cleanly commits and clears staging manifest
    let committed_mac = reopened
        .migrate_legacy_device(&mac_input, MigrationRunMode::Complete)
        .unwrap();
    assert_eq!(committed_mac.stage, MigrationStage::Committed);
    assert_eq!(
        reopened.list_unfinished_staged_manifests().unwrap().len(),
        0
    );
    assert_eq!(reopened.list_assistants().len(), 2);

    // 4. Second machine with BuiltIn + colliding 8-char ID + identical display name ("Eval Bot")
    let gpu_input = make_legacy_device_input("gpu_5090", false);
    let committed_gpu = reopened
        .migrate_legacy_device(&gpu_input, MigrationRunMode::Complete)
        .unwrap();
    assert_eq!(committed_gpu.stage, MigrationStage::Committed);
    // All 4 assistants preserved distinctly — ZERO auto-merging by name or short ID!
    assert_eq!(reopened.list_assistants().len(), 4);

    // 5. Legacy sessions preserved & primary chat converges atomically for desktop + phone
    let mac_primary = reopened.resolve_primary_assistant("mac_studio").unwrap();
    let desktop_topic = reopened
        .open_or_get_primary_chat(&mac_primary.id, None)
        .unwrap();
    let phone_topic = reopened
        .open_or_get_primary_chat(&mac_primary.id, None)
        .unwrap();
    assert_eq!(desktop_topic.id, phone_topic.id);
    assert_eq!(
        desktop_topic.backing_session_id.as_deref(),
        Some("sess_main_mac_studio")
    );

    // 6. Running legacy cron job handover prevents double execution at high-water timestamp
    let trig = reopened
        .list_triggers()
        .into_iter()
        .find(|t| t.title == "Morning Brief")
        .unwrap();
    assert_eq!(trig.target_device_id, "mac_studio");
    assert_eq!(trig.ownership_generation, 2);

    let dup_at_high_water = reopened
        .ingest_trigger_occurrence(
            &trig.trigger_id,
            cron_occurrence_key("cron_morning_brief", 1_700_000_000_000),
            "fp1".to_string(),
            Some(1_700_000_000_000),
            Some(2),
            false,
            "Morning Brief".to_string(),
            "Brief".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(
        dup_at_high_water.decision,
        TriggerFiringDecision::IgnoreDuplicateOccurrence
    );

    // Next scheduled occurrence after high-water dispatches cleanly
    let next_occ = reopened
        .ingest_trigger_occurrence(
            &trig.trigger_id,
            cron_occurrence_key("cron_morning_brief", 1_700_086_400_000),
            "fp2".to_string(),
            Some(1_700_086_400_000),
            Some(2),
            false,
            "Morning Brief".to_string(),
            "Next day brief".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(next_occ.decision, TriggerFiringDecision::Dispatch);

    // 7. Invalid legacy input rolls back cleanly without corrupting live store
    let bad_input = LegacyDeviceMigrationInput {
        scope: AssistantScope::LocalProfile {
            profile_id: "offline".to_string(),
        },
        source_device_id: "bad_host".to_string(),
        assistants: vec![LegacyAssistantWorkspaceSnapshot {
            workspace_id: String::new(), // invalid!
            display_name: "Broken".to_string(),
            root_path: String::new(),
            ..Default::default()
        }],
        ..Default::default()
    };
    let rolled_back = reopened
        .migrate_legacy_device(&bad_input, MigrationRunMode::Complete)
        .unwrap();
    assert!(matches!(
        rolled_back.stage,
        MigrationStage::RolledBack { .. }
    ));
    assert_eq!(reopened.list_assistants().len(), 4);
}

#[test]
fn e2e_case_1_and_2_primary_chat_concurrent_delegation_group_handoff_and_5090_eval() {
    let dir = tempdir().unwrap();
    let store = AssistantBotStore::open(dir.path(), "mac_desktop").unwrap();

    // Register devices: Mac desktop + always-on 5090 workstation + duplicate-named Linux box
    store
        .register_device_capabilities(DeviceExecutionCapabilities {
            device_id: "gpu_5090".to_string(),
            device_name: "Workstation 5090".to_string(),
            online: true,
            is_always_on_host: true,
            has_graphical_session: false,
            has_browser: true,
            supports_isolated_browser_contexts: true,
            supports_virtual_desktop: false,
            available_workspace_ids: vec!["ws_eval_5090".to_string()],
            available_credential_refs: vec![],
            available_acp_agents: vec!["codex".to_string()],
            updated_at_ms: 0,
        })
        .unwrap();

    let (main_asst, primary_topic) = store
        .create_assistant(AssistantProfile {
            name: "Main Assistant".to_string(),
            writer_host_device_id: "mac_desktop".to_string(),
            is_primary_for_device: true,
            ..Default::default()
        })
        .unwrap();

    let (eval_asst, _) = store
        .create_assistant(AssistantProfile {
            name: "Eval Assistant".to_string(),
            role: "Model Evaluation".to_string(),
            writer_host_device_id: "mac_desktop".to_string(),
            authorized_devices: vec!["gpu_5090".to_string()],
            authorized_workspaces: vec![AssistantWorkspaceBinding {
                device_id: "gpu_5090".to_string(),
                workspace_id: "ws_eval_5090".to_string(),
                display_name: "eval-suite".to_string(),
                supports_acp: true,
                supports_git_dispatch: true,
                is_assistant_home: false,
            }],
            ..Default::default()
        })
        .unwrap();

    let (release_asst, _) = store
        .create_assistant(AssistantProfile {
            name: "Release Assistant".to_string(),
            role: "Release Engineering".to_string(),
            writer_host_device_id: "mac_desktop".to_string(),
            ..Default::default()
        })
        .unwrap();

    let online = vec![
        main_asst.id.clone(),
        eval_asst.id.clone(),
        release_asst.id.clone(),
    ];

    // Phone dispatches Task 1 (offline retry deduplicated by client_message_id)
    let send1 = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: primary_topic.id.clone(),
            client_message_id: Some("phone_msg_1".to_string()),
            sender: TopicMessageSender::User {
                device_id: "iphone_1".to_string(),
            },
            body: "Compare model v1 and v2 on 5090".to_string(),
            mentions: vec![],
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("gpu_5090".to_string()),
            completion_criteria: Some("Only notify on new Fail".to_string()),
            decision_model_choice: None,
            online_assistant_ids: online.clone(),
        })
        .unwrap();
    let task1 = send1.task.unwrap();

    // Duplicate retry of phone_msg_1 must not create a second task
    let send1_dup = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: primary_topic.id.clone(),
            client_message_id: Some("phone_msg_1".to_string()),
            sender: TopicMessageSender::User {
                device_id: "iphone_1".to_string(),
            },
            body: "Compare model v1 and v2 on 5090".to_string(),
            mentions: vec![],
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("gpu_5090".to_string()),
            completion_criteria: None,
            decision_model_choice: None,
            online_assistant_ids: online.clone(),
        })
        .unwrap();
    assert!(send1_dup.deduplicated);

    // Phone dispatches Task 2 concurrently, then supplements Task 1 with an extra constraint, then sends Message 3
    let send2 = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: primary_topic.id.clone(),
            client_message_id: Some("phone_msg_2".to_string()),
            sender: TopicMessageSender::User {
                device_id: "iphone_1".to_string(),
            },
            body: "Prepare changelog for 2.0.X".to_string(),
            mentions: vec![],
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("mac_desktop".to_string()),
            completion_criteria: None,
            decision_model_choice: None,
            online_assistant_ids: online.clone(),
        })
        .unwrap();
    let task2 = send2.task.unwrap();
    assert_ne!(task1.id, task2.id);

    let supp1 = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: primary_topic.id.clone(),
            client_message_id: Some("phone_msg_supp_1".to_string()),
            sender: TopicMessageSender::User {
                device_id: "iphone_1".to_string(),
            },
            body: "Include latency p99 table in the eval report".to_string(),
            mentions: vec![],
            intent: MessageTaskIntent::SupplementTask {
                task_id: task1.id.clone(),
            },
            target_device_id: None,
            completion_criteria: None,
            decision_model_choice: None,
            online_assistant_ids: online.clone(),
        })
        .unwrap();
    assert_eq!(supp1.task.unwrap().constraints.len(), 1);

    // Group chat handoff to Eval Assistant + Release Assistant; main chat stays responsive
    let group = store
        .create_group_topic(
            "Release War Room",
            "mac_desktop",
            main_asst.id.clone(),
            vec![
                main_asst.id.clone(),
                eval_asst.id.clone(),
                release_asst.id.clone(),
            ],
        )
        .unwrap();

    // Mentioning an offline specialist queues instead of silently swapping owner
    let offline_mention = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: group.id.clone(),
            client_message_id: None,
            sender: TopicMessageSender::User {
                device_id: "iphone_1".to_string(),
            },
            body: "@release cut RC1".to_string(),
            mentions: vec![release_asst.id.clone()],
            intent: MessageTaskIntent::NewTask,
            target_device_id: None,
            completion_criteria: None,
            decision_model_choice: None,
            online_assistant_ids: vec![main_asst.id.clone(), eval_asst.id.clone()], // release offline
        })
        .unwrap();
    assert!(matches!(
        offline_mention.route_decision,
        RouteDecision::OfflineQueued {
            allow_user_reassign: true,
            ..
        }
    ));

    // Hand off Task 1 to Eval Assistant -> run on gpu_5090 -> deliver permission-scoped report back to primary topic
    let handed = store
        .handoff_or_reassign_task(
            &task1.id,
            TaskActor::Assistant {
                assistant_id: main_asst.id.clone(),
            },
            eval_asst.id.clone(),
            "Run eval v1 vs v2 on gpu_5090".to_string(),
            vec![],
            true,
        )
        .unwrap();
    assert_eq!(handed.ownership_generation, 2);

    let StartRunOutcome::Started(run) = store
        .start_run(
            &task1.id,
            "gpu_5090".to_string(),
            Some("ws_eval_5090".to_string()),
            None,
            None,
            None,
            None,
        )
        .unwrap()
    else {
        panic!("expected run to start on online 5090");
    };
    assert_eq!(run.target_device_id, "gpu_5090");

    // First exit without report -> Hob nudge
    let nudge = store.submit_run_report(&run.run_id, None, vec![]).unwrap();
    assert_eq!(nudge.outcome, WorkerReportOutcome::NudgeForExplicitReport);

    // Explicit report with permission-scoped ArtifactRef
    let report_art = ArtifactRef {
        artifact_id: "art_eval_report_5090".to_string(),
        source_device_id: "gpu_5090".to_string(),
        source_workspace_id: Some("ws_eval_5090".to_string()),
        task_id: task1.id.clone(),
        run_id: run.run_id.clone(),
        run_generation: run.ownership_generation,
        media_type: "text/markdown".to_string(),
        title: "eval-fail-samples.md".to_string(),
        size_bytes: 4096,
        sha256: "deadbeef".to_string(),
        visibility: ArtifactVisibility::AuthorizedTopics,
        authorized_topic_ids: vec![primary_topic.id.clone()],
        authorized_assistant_ids: vec![eval_asst.id.clone(), main_asst.id.clone()],
        fetch_locator: "obp://artifact/gpu_5090/art_eval_report_5090".to_string(),
        revoked: false,
        created_at_ms: 1000,
    };
    let done = store
        .submit_run_report(
            &run.run_id,
            Some("2 new Fail samples found on 5090; report attached".to_string()),
            vec![report_art],
        )
        .unwrap();
    assert_eq!(done.outcome, WorkerReportOutcome::AcceptAndComplete);
    assert_eq!(done.reply_message.unwrap().topic_id, primary_topic.id);

    // Both desktop and phone in primary_topic can fetch the artifact; unauthorized group cannot
    assert!(store
        .fetch_artifact_for_caller("art_eval_report_5090", Some(&primary_topic.id), None)
        .is_ok());
    assert!(store
        .fetch_artifact_for_caller(
            "art_eval_report_5090",
            Some(&group.id),
            Some(&release_asst.id)
        )
        .is_err());

    // Offline notification delivery buffers and drains upon reconnect
    let (notif, _) = store
        .record_notification(
            NotificationRecord {
                assistant_id: eval_asst.id.clone(),
                task_id: Some(task1.id.clone()),
                run_id: Some(run.run_id.clone()),
                topic_id: primary_topic.id.clone(),
                source_device_id: "gpu_5090".to_string(),
                kind: NotificationKind::TaskReport,
                fact_fingerprint: "eval_5090_v1v2".to_string(),
                title: "5090 Eval Ready".to_string(),
                summary: "2 new Fail samples".to_string(),
                ..Default::default()
            },
            vec![DeliveryChannel::DeviceInbox {
                device_id: "iphone_1".to_string(),
            }],
            false,
            false,
            10,
        )
        .unwrap();
    let notif = notif.unwrap();
    let pending = store.pending_deliveries_by_notification();
    let deliv = &pending[&notif.notification_id][0];
    // Simulate failed push while phone offline, then successful flush after reconnect
    store
        .update_outbound_delivery(&deliv.delivery_id, false, Some("phone offline".to_string()))
        .unwrap();
    assert_eq!(store.pending_deliveries_by_notification().len(), 1);
    store
        .update_outbound_delivery(&deliv.delivery_id, true, None)
        .unwrap();
    assert_eq!(store.pending_deliveries_by_notification().len(), 0);
}

#[test]
fn e2e_case_3_4_5_6_7_triggers_demo_approvals_memory_acp_and_desktop_takeover() {
    let dir = tempdir().unwrap();
    let store = AssistantBotStore::open(dir.path(), "mac_desktop").unwrap();

    let (eval_asst, eval_topic) = store
        .create_assistant(AssistantProfile {
            name: "Eval Bot".to_string(),
            writer_host_device_id: "mac_desktop".to_string(),
            default_engine: AssistantEngineKind::BuiltInClaw,
            allowed_engines: vec![
                AssistantEngineKind::BuiltInClaw,
                AssistantEngineKind::AcpAgent {
                    agent_id: "codex".to_string(),
                    profile_id: None,
                },
            ],
            authorized_workspaces: vec![AssistantWorkspaceBinding {
                device_id: "mac_desktop".to_string(),
                workspace_id: "ws_acp".to_string(),
                display_name: "ACP Repo".to_string(),
                supports_acp: true,
                supports_git_dispatch: true,
                is_assistant_home: false,
            }],
            ..Default::default()
        })
        .unwrap();
    let (other_asst, _) = store
        .create_assistant(AssistantProfile {
            name: "Other Bot".to_string(),
            writer_host_device_id: "mac_desktop".to_string(),
            ..Default::default()
        })
        .unwrap();

    // ── Case 3: Proactive CI watch dedupe, quiet-on-pass, pause stops new checks, persistent read state
    let ci_trig = store
        .register_trigger(TriggerSpec {
            trigger_id: "trig_pr_42".to_string(),
            title: "Watch PR #42 CI".to_string(),
            assistant_id: eval_asst.id.clone(),
            target_device_id: "mac_desktop".to_string(),
            reply_topic_id: eval_topic.id.clone(),
            routine_id: None,
            routine_version: None,
            kind: TriggerKind::ExternalEvent {
                source: ExternalEventSource::CiCheck {
                    repo: "openBitFun/OpenBitFun".to_string(),
                    pr_number: Some(42),
                    check_name: Some("rust-tests".to_string()),
                },
                notify_filter: Some("failure".to_string()),
            },
            stop_condition: TriggerStopCondition {
                only_notify_on_failure_or_delta: true,
                ..Default::default()
            },
            state: TriggerState::Active,
            ownership_generation: 1,
            occurrence_count: 0,
            last_cursor: None,
            created_at_ms: 0,
            updated_at_ms: 0,
        })
        .unwrap();

    // Passing check stays quiet
    let quiet = store
        .ingest_trigger_occurrence(
            &ci_trig.trigger_id,
            ci_occurrence_key("openBitFun/OpenBitFun", "rust-tests", 1, "passed"),
            "pass_1".to_string(),
            None,
            None,
            false,
            "CI Passed".to_string(),
            "All green".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(
        quiet.decision,
        TriggerFiringDecision::QuietNoActionableChange
    );
    assert!(quiet.notification.is_none());

    // Failure webhook + poll + redelivery coalesce into ONE report
    let key_fail_1 = ci_occurrence_key("openBitFun/OpenBitFun", "rust-tests", 1, "failed");
    let first_fail = store
        .ingest_trigger_occurrence(
            &ci_trig.trigger_id,
            key_fail_1.clone(),
            "fail_1".to_string(),
            None,
            None,
            true,
            "CI Failed".to_string(),
            "Attempt 1 failed".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(first_fail.decision, TriggerFiringDecision::Dispatch);

    let poll_dup = store
        .ingest_trigger_occurrence(
            &ci_trig.trigger_id,
            key_fail_1,
            "fail_1".to_string(),
            None,
            None,
            true,
            "CI Failed".to_string(),
            "Attempt 1 failed".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(
        poll_dup.decision,
        TriggerFiringDecision::IgnoreDuplicateOccurrence
    );

    // Pause trigger -> new failure attempt does not fire
    store
        .set_trigger_state(&ci_trig.trigger_id, TriggerState::Paused)
        .unwrap();
    let after_pause = store
        .ingest_trigger_occurrence(
            &ci_trig.trigger_id,
            ci_occurrence_key("openBitFun/OpenBitFun", "rust-tests", 2, "failed"),
            "fail_2".to_string(),
            None,
            None,
            true,
            "CI Failed".to_string(),
            "Attempt 2 failed".to_string(),
            vec![],
        )
        .unwrap();
    assert_eq!(
        after_pause.decision,
        TriggerFiringDecision::SkipPausedOrCancelled
    );

    // Persistent Inbox read state survives store restart!
    let inbox_before = store.project_inbox(Some(&eval_asst.id), None);
    assert_eq!(inbox_before.unread_count, 1);
    store
        .mark_notifications_read("iphone_1", inbox_before.revision, Some(&eval_asst.id))
        .unwrap();
    let restarted = AssistantBotStore::open(dir.path(), "mac_desktop").unwrap();
    assert_eq!(
        restarted
            .project_inbox(Some(&eval_asst.id), None)
            .unread_count,
        0
    );

    // Dismissing a proactive suggestion never creates a task
    let tasks_before = store.list_tasks().len();
    let sugg = store
        .create_proactive_suggestion(ProactiveSuggestion {
            assistant_id: eval_asst.id.clone(),
            topic_id: eval_topic.id.clone(),
            title: "Auto-check nightly build".to_string(),
            rationale: "You checked this 3 times".to_string(),
            ..Default::default()
        })
        .unwrap();
    let dismissed = store
        .respond_to_suggestion(&sugg.suggestion_id, false)
        .unwrap();
    assert_eq!(dismissed.state, SuggestionState::Dismissed);
    assert_eq!(store.list_tasks().len(), tasks_before);

    // ── Case 4: Demonstration learning -> delete bad step -> dry-run -> v1 -> edit to v2 while v1 run stays pinned
    let rec = store
        .start_demo_recording(
            "mac_desktop",
            "Organize Eval Report",
            vec!["browser://eval.internal".to_string()],
        )
        .unwrap();
    // Raw secret rejected
    assert!(store
        .record_demo_step(
            &rec.recording_id,
            DemoStep {
                kind: DemoStepKind::CredentialLogin,
                target_app_or_origin: "browser://eval.internal".to_string(),
                description: "Sign in".to_string(),
                credential_ref_id: Some("vault_eval_cred".to_string()),
                ..Default::default()
            },
            true
        )
        .is_err());
    // Vault credential_ref_id accepted
    store
        .record_demo_step(
            &rec.recording_id,
            DemoStep {
                step_id: "s1".to_string(),
                kind: DemoStepKind::CredentialLogin,
                target_app_or_origin: "browser://eval.internal".to_string(),
                description: "Sign in via vault".to_string(),
                credential_ref_id: Some("vault_eval_cred".to_string()),
                ..Default::default()
            },
            false,
        )
        .unwrap();
    store
        .record_demo_step(
            &rec.recording_id,
            DemoStep {
                step_id: "s_wrong".to_string(),
                kind: DemoStepKind::BrowserInteraction,
                target_app_or_origin: "browser://eval.internal".to_string(),
                description: "Accidental misclick".to_string(),
                ..Default::default()
            },
            false,
        )
        .unwrap();
    store
        .record_demo_step(
            &rec.recording_id,
            DemoStep {
                step_id: "s2".to_string(),
                kind: DemoStepKind::ReportGeneration,
                target_app_or_origin: "browser://eval.internal".to_string(),
                description: "Export markdown diff".to_string(),
                ..Default::default()
            },
            false,
        )
        .unwrap();
    store.stop_demo_recording(&rec.recording_id).unwrap();
    store
        .delete_demo_step(&rec.recording_id, "s_wrong")
        .unwrap();

    let draft = store
        .synthesize_skill_draft_from_recording(
            &rec.recording_id,
            vec![SkillDraftParameter {
                name: "model_pair".to_string(),
                description: "Models to compare".to_string(),
                default_value: None,
                required: true,
            }],
        )
        .unwrap();
    assert_eq!(draft.steps.len(), 2);
    // Cannot publish before dry-run & explicit persistent grant
    assert!(store
        .publish_routine_version(
            &draft.draft_id,
            None,
            eval_asst.id.clone(),
            eval_topic.id.clone(),
            vec!["eval:read".to_string()],
            None,
        )
        .is_err());

    store
        .update_skill_draft(&draft.draft_id, None, Some(true), Some(true))
        .unwrap();
    let v1 = store
        .publish_routine_version(
            &draft.draft_id,
            None,
            eval_asst.id.clone(),
            eval_topic.id.clone(),
            vec!["eval:read".to_string()],
            None,
        )
        .unwrap();
    assert_eq!(v1.version, 1);

    // Start a run pinned to routine v1 & Claw engine, then publish v2 & switch engine to ACP
    let t_eval = store
        .send_topic_message(SendTopicMessageInput {
            topic_id: eval_topic.id.clone(),
            client_message_id: None,
            sender: TopicMessageSender::User {
                device_id: "mac_desktop".to_string(),
            },
            body: "Run routine".to_string(),
            mentions: vec![],
            intent: MessageTaskIntent::NewTask,
            target_device_id: Some("mac_desktop".to_string()),
            completion_criteria: None,
            decision_model_choice: None,
            online_assistant_ids: vec![eval_asst.id.clone()],
        })
        .unwrap()
        .task
        .unwrap();
    let StartRunOutcome::Started(run_v1) = store
        .start_run(
            &t_eval.id,
            "mac_desktop".to_string(),
            Some("ws_acp".to_string()),
            None,
            None,
            None,
            Some((v1.routine_id.clone(), v1.version)),
        )
        .unwrap()
    else {
        panic!("expected run_v1 to start");
    };
    assert_eq!(run_v1.engine, AssistantEngineKind::BuiltInClaw);
    assert_eq!(run_v1.routine_version, Some(1));

    // Edit to v2 + switch assistant default engine to ACP: in-flight run stays v1 + Claw, next run uses ACP + v2
    let v2 = store
        .publish_routine_version(
            &draft.draft_id,
            Some(v1.routine_id.clone()),
            eval_asst.id.clone(),
            eval_topic.id.clone(),
            vec!["eval:read".to_string()],
            None,
        )
        .unwrap();
    assert_eq!(v2.version, 2);
    store
        .set_assistant_default_engine(
            &eval_asst.id,
            AssistantEngineKind::AcpAgent {
                agent_id: "codex".to_string(),
                profile_id: None,
            },
        )
        .unwrap();
    let StartRunOutcome::Started(run_v2) = store
        .start_run(
            &t_eval.id,
            "mac_desktop".to_string(),
            Some("ws_acp".to_string()),
            None,
            None,
            None,
            Some((v2.routine_id.clone(), v2.version)),
        )
        .unwrap()
    else {
        panic!("expected run_v2 to start");
    };
    assert!(run_v2.engine.is_acp());
    assert_eq!(run_v2.routine_version, Some(2));
    assert_eq!(
        store.get_run(&run_v1.run_id).unwrap().engine,
        AssistantEngineKind::BuiltInClaw
    );
    assert_eq!(
        store.get_run(&run_v1.run_id).unwrap().routine_version,
        Some(1)
    );

    // ── Case 5: Approval race + offline topic host backfill + ambiguous external write crash recovery
    let appr = store
        .create_approval(ApprovalRecord {
            task_id: t_eval.id.clone(),
            run_id: run_v2.run_id.clone(),
            assistant_id: eval_asst.id.clone(),
            topic_id: eval_topic.id.clone(),
            execution_host_device_id: "gpu_5090".to_string(),
            title: "Publish release draft".to_string(),
            summary: "POST /releases".to_string(),
            binding: ApprovalActionBinding {
                action_kind: "http_post".to_string(),
                target: "github/releases".to_string(),
                canonical_payload_sha256: "sha_exact_123".to_string(),
            },
            ..Default::default()
        })
        .unwrap();

    // Phone approves directly on online execution host while topic host is offline
    let win = store
        .decide_approval(
            &appr.approval_id,
            true,
            "sha_exact_123",
            "iphone_1",
            None,
            false,
        )
        .unwrap();
    assert!(matches!(win, ApprovalDecisionOutcome::Accepted { .. }));
    // Desktop racing on same approval sees AlreadyDecided
    let lose = store
        .decide_approval(
            &appr.approval_id,
            true,
            "sha_exact_123",
            "mac_desktop",
            None,
            true,
        )
        .unwrap();
    assert!(matches!(
        lose,
        ApprovalDecisionOutcome::AlreadyDecided { .. }
    ));
    // Topic host comes back online -> decision backfilled into topic chat
    let backfilled = store
        .backfill_pending_approval_decisions_to_topic_host()
        .unwrap();
    assert_eq!(backfilled.len(), 1);

    // Ambiguous external write after crash without verifiable receipt -> NeedsVerification, auto_retry_count == 0
    let ext = store
        .prepare_external_action(ExternalActionIntent {
            task_id: t_eval.id.clone(),
            run_id: run_v2.run_id.clone(),
            target_service: "slack_webhook".to_string(),
            action_summary: "Post release notice".to_string(),
            payload_sha256: "p1".to_string(),
            supports_remote_idempotency_key: false,
            supports_receipt_lookup: false,
            ..Default::default()
        })
        .unwrap();
    store
        .mark_external_action_dispatched(&ext.intent_id)
        .unwrap();
    let (reconciled_intent, rec_outcome) = store
        .reconcile_external_action_after_crash(&ext.intent_id, None, false)
        .unwrap();
    assert_eq!(
        rec_outcome,
        ExternalActionReconciliation::MarkNeedsManualVerificationNoAutoRetry
    );
    assert_eq!(reconciled_intent.auto_retry_count, 0);
    assert!(matches!(
        reconciled_intent.state,
        ExternalActionState::NeedsVerification { .. }
    ));

    // ── Case 6: Five-point scoped memory + forget/revoke
    let eval_private_ctx = MemoryAccessContext {
        requesting_assistant_id: eval_asst.id.clone(),
        requesting_device_id: "mac_desktop".to_string(),
        active_topic_id: Some(eval_topic.id.clone()),
        is_group_topic: false,
        authorized_group_or_project_scopes: vec![],
        assistant_reads_shared_preferences: true,
        allow_legacy_compat_read: false,
    };
    let shared_mem = store
        .write_memory(
            MemoryEntryRecord {
                scope: MemoryVisibilityScope::UserSharedPreference,
                content: "Prefer concise bullet summaries".to_string(),
                authorized_assistant_ids: vec![eval_asst.id.clone(), other_asst.id.clone()],
                ..Default::default()
            },
            &eval_private_ctx,
        )
        .unwrap();
    let priv_mem = store
        .write_memory(
            MemoryEntryRecord {
                scope: MemoryVisibilityScope::AssistantPrivate {
                    assistant_id: eval_asst.id.clone(),
                },
                content: "Secret eval baseline note".to_string(),
                ..Default::default()
            },
            &eval_private_ctx,
        )
        .unwrap();

    let other_ctx = MemoryAccessContext {
        requesting_assistant_id: other_asst.id.clone(),
        requesting_device_id: "mac_desktop".to_string(),
        active_topic_id: None,
        is_group_topic: false,
        authorized_group_or_project_scopes: vec![],
        assistant_reads_shared_preferences: true,
        allow_legacy_compat_read: false,
    };
    let other_hits =
        store.list_accessible_memories(&other_ctx, MemoryCheckPoint::PromptInjection, None);
    assert_eq!(other_hits.len(), 1);
    assert_eq!(other_hits[0].memory_id, shared_mem.memory_id);

    // Revoking shared memory immediately hides it
    store.revoke_memory_sharing(&shared_mem.memory_id).unwrap();
    assert!(store
        .list_accessible_memories(&other_ctx, MemoryCheckPoint::Search, None)
        .is_empty());
    // Forgetting private memory immediately hides it even from owner
    store.forget_memory(&priv_mem.memory_id).unwrap();
    assert!(store
        .list_accessible_memories(&eval_private_ctx, MemoryCheckPoint::PromptInjection, None)
        .is_empty());

    // ── Case 7: Offline Mac honest WaitingDevice + physical desktop mutex & immediate human takeover
    store
        .register_device_capabilities(DeviceExecutionCapabilities {
            device_id: "mac_offline".to_string(),
            device_name: "Offline MacBook".to_string(),
            online: false,
            ..Default::default()
        })
        .unwrap();
    let offline_outcome = store
        .start_run(
            &t_eval.id,
            "mac_offline".to_string(),
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
    assert!(matches!(
        offline_outcome,
        StartRunOutcome::WaitingForDevice { .. }
    ));
    assert!(matches!(
        store.get_task(&t_eval.id).unwrap().status,
        TaskStatus::WaitingDevice { .. }
    ));

    let (dec1, lease1) = store
        .acquire_desktop_input_lease("mac_desktop", &run_v1.run_id, true)
        .unwrap();
    assert!(matches!(dec1, DesktopLeaseDecision::Granted { .. }));
    assert!(store.is_desktop_input_permitted(
        "mac_desktop",
        &run_v1.run_id,
        lease1.lease_generation
    ));

    // Second worker cannot steal shared physical desktop; isolated workspace is allowed concurrently
    let (dec2, _) = store
        .acquire_desktop_input_lease("mac_desktop", &run_v2.run_id, true)
        .unwrap();
    assert!(matches!(
        dec2,
        DesktopLeaseDecision::BusyHeldByOtherRun { .. }
    ));
    let (dec_iso, _) = store
        .acquire_desktop_input_lease("mac_desktop", &run_v2.run_id, false)
        .unwrap();
    assert_eq!(dec_iso, DesktopLeaseDecision::ConcurrentIsolatedAllowed);

    // Human takeover halts automated input immediately; recovery requires clearing takeover & reacquiring
    store
        .trigger_human_desktop_takeover("mac_desktop", "User moved mouse")
        .unwrap();
    assert!(!store.is_desktop_input_permitted(
        "mac_desktop",
        &run_v1.run_id,
        lease1.lease_generation
    ));
    let (blocked, _) = store
        .acquire_desktop_input_lease("mac_desktop", &run_v1.run_id, true)
        .unwrap();
    assert_eq!(blocked, DesktopLeaseDecision::BlockedByHumanTakeover);
    store.clear_human_desktop_takeover("mac_desktop").unwrap();
    let (reacquired, lease2) = store
        .acquire_desktop_input_lease("mac_desktop", &run_v1.run_id, true)
        .unwrap();
    assert!(matches!(reacquired, DesktopLeaseDecision::Granted { .. }));
    assert!(lease2.lease_generation > lease1.lease_generation);
}
