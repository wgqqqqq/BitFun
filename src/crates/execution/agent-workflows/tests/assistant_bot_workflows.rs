use openbitfun_agent_workflows::assistant_bot::approval_policy::*;
use openbitfun_agent_workflows::assistant_bot::engine_and_takeover::*;
use openbitfun_agent_workflows::assistant_bot::identity_migration::*;
use openbitfun_agent_workflows::assistant_bot::memory_policy::*;
use openbitfun_agent_workflows::assistant_bot::routing::*;
use openbitfun_agent_workflows::assistant_bot::trigger_policy::*;

#[test]
fn migration_separates_two_machines_builtin_and_short_id_collisions() {
    let mac_builtin = derive_stable_assistant_id("acct_1", "dev_mac", None);
    let gpu_builtin = derive_stable_assistant_id("acct_1", "dev_5090", None);
    assert_ne!(
        mac_builtin, gpu_builtin,
        "two machines' built-in assistants must receive distinct stable IDs"
    );

    // Same 8-char legacy assistant_id on two devices must never collide
    let mac_short = derive_stable_assistant_id("acct_1", "dev_mac", Some("a1b2c3d4"));
    let gpu_short = derive_stable_assistant_id("acct_1", "dev_5090", Some("a1b2c3d4"));
    assert_ne!(mac_short, gpu_short);

    // Deterministic re-run produces identical IDs (idempotent across crash/retry)
    assert_eq!(
        mac_builtin,
        derive_stable_assistant_id("acct_1", "dev_mac", None)
    );
    assert_eq!(
        derive_primary_topic_id(&mac_builtin),
        derive_primary_topic_id(&mac_builtin)
    );

    // Identical display names must never auto-merge
    assert!(!should_auto_merge_assistants("Eval Bot", "Eval Bot", false));
    assert!(should_auto_merge_assistants("Eval Bot", "Eval Bot", true));
}

#[test]
fn scheduler_handover_prevents_double_execution_during_upgrade() {
    assert_eq!(
        evaluate_scheduler_handover(1_000, 1_000, true, 2, 2),
        SchedulerHandoverDecision::SkipOwnedByLegacyWorker
    );
    assert_eq!(
        evaluate_scheduler_handover(2_000, 1_000, true, 1, 2),
        SchedulerHandoverDecision::RejectStaleGeneration
    );
    assert_eq!(
        evaluate_scheduler_handover(2_000, 1_000, true, 2, 2),
        SchedulerHandoverDecision::DispatchNewOccurrence
    );
}

#[test]
fn group_routing_respects_mentions_offline_queuing_and_membership() {
    // Explicit mention of offline member queues rather than silently switching owner
    let offline_req = RouteRequest {
        explicit_mentions: vec!["asst_eval".to_string()],
        room_owner: Some("asst_main".to_string()),
        authorized_members: vec!["asst_main".to_string(), "asst_eval".to_string()],
        online_assistants: vec!["asst_main".to_string()],
        ..Default::default()
    };
    assert_eq!(
        route_topic_message(&offline_req),
        RouteDecision::OfflineQueued {
            assistant_id: "asst_eval".to_string(),
            allow_user_reassign: true,
        }
    );

    // Unauthorized mention rejected by server-side membership rule
    let unauth_req = RouteRequest {
        explicit_mentions: vec!["asst_outsider".to_string()],
        authorized_members: vec!["asst_main".to_string()],
        online_assistants: vec!["asst_main".to_string(), "asst_outsider".to_string()],
        ..Default::default()
    };
    assert_eq!(
        route_topic_message(&unauth_req),
        RouteDecision::UnauthorizedMention {
            assistant_id: "asst_outsider".to_string()
        }
    );

    // Unmentioned group message falls back to room owner when decision model picks unauthorized candidate
    let fallback_req = RouteRequest {
        room_owner: Some("asst_main".to_string()),
        authorized_members: vec!["asst_main".to_string(), "asst_release".to_string()],
        online_assistants: vec!["asst_main".to_string(), "asst_release".to_string()],
        decision_model_choice: Some("asst_outsider".to_string()),
        ..Default::default()
    };
    assert_eq!(
        route_topic_message(&fallback_req),
        RouteDecision::Assigned {
            assistant_id: "asst_main".to_string(),
            reason: RouteReason::FallbackRoomOwner,
        }
    );
}

#[test]
fn hob_report_policy_and_stale_generation_fencing() {
    // Late worker from older generation never steals ownership
    assert_eq!(
        evaluate_worker_report(3, 2, true, false),
        WorkerReportOutcome::RecordSupersededStaleGeneration
    );
    // Missing report nudges once, then marks stuck
    assert_eq!(
        evaluate_worker_report(3, 3, false, false),
        WorkerReportOutcome::NudgeForExplicitReport
    );
    assert_eq!(
        evaluate_worker_report(3, 3, false, true),
        WorkerReportOutcome::MarkStuckNoReport
    );
    assert_eq!(
        evaluate_worker_report(3, 3, true, false),
        WorkerReportOutcome::AcceptAndComplete
    );
}

#[test]
fn ci_dedupe_and_trigger_pause_cancel_behavior() {
    let webhook_key = ci_occurrence_key("OpenBitFun/OpenBitFun", "cargo-test", 2, "failed:v1");
    let poll_key = ci_occurrence_key("openbitfun/openbitfun", "cargo-test", 2, "failed:v1");
    assert_eq!(webhook_key, poll_key);

    // New attempt gets a fresh key
    let attempt3 = ci_occurrence_key("openbitfun/openbitfun", "cargo-test", 3, "failed:v1");
    assert_ne!(webhook_key, attempt3);

    // Paused/cancelled triggers never dispatch
    assert_eq!(
        evaluate_trigger_firing(TriggerFiringInput {
            is_active: false,
            now_ms: 1000,
            expires_at_ms: None,
            occurrence_count: 0,
            max_occurrences: None,
            occurrence_already_seen: false,
            overlap_run_in_flight: false,
            only_notify_on_failure_or_delta: true,
            is_failure_or_delta: true,
        }),
        TriggerFiringDecision::SkipPausedOrCancelled
    );

    // No failure / no delta stays quiet
    assert_eq!(
        evaluate_trigger_firing(TriggerFiringInput {
            is_active: true,
            now_ms: 1000,
            expires_at_ms: None,
            occurrence_count: 0,
            max_occurrences: None,
            occurrence_already_seen: false,
            overlap_run_in_flight: false,
            only_notify_on_failure_or_delta: true,
            is_failure_or_delta: false,
        }),
        TriggerFiringDecision::QuietNoActionableChange
    );
}

#[test]
fn approval_race_and_ambiguous_external_write_reconciliation() {
    assert_eq!(
        evaluate_approval_transition(ApprovalStatusLite::Pending, "sha1", "sha1"),
        ApprovalTransitionDecision::Accept
    );
    assert_eq!(
        evaluate_approval_transition(ApprovalStatusLite::Approved, "sha1", "sha1"),
        ApprovalTransitionDecision::RejectAlreadyDecided(ApprovalStatusLite::Approved)
    );
    assert_eq!(
        evaluate_approval_transition(ApprovalStatusLite::Pending, "sha1", "sha2"),
        ApprovalTransitionDecision::RejectBindingMismatch
    );

    // Receipt lookup confirms already executed without resending
    assert_eq!(
        reconcile_ambiguous_external_action(true, Some("rcpt_99".to_string()), false, false),
        ExternalActionReconciliation::ConfirmFromReceipt {
            receipt_id: "rcpt_99".to_string()
        }
    );
    // Unverifiable external write forbids automatic resend
    assert_eq!(
        reconcile_ambiguous_external_action(false, None, false, false),
        ExternalActionReconciliation::MarkNeedsManualVerificationNoAutoRetry
    );
}

#[test]
fn memory_five_point_isolation_blocks_private_leaks_and_revocations() {
    let private_eval = MemoryScopeRule::AssistantPrivate {
        assistant_id: "asst_eval".to_string(),
    };
    let other_assistant_query = MemoryAccessQuery {
        requesting_assistant_id: "asst_release".to_string(),
        requesting_device_id: "dev_mac".to_string(),
        is_group_topic: false,
        active_group_or_project_scope_ids: vec![],
        assistant_reads_shared_preferences: true,
        allow_legacy_compat_read: false,
    };
    let group_query_by_owner = MemoryAccessQuery {
        requesting_assistant_id: "asst_eval".to_string(),
        requesting_device_id: "dev_mac".to_string(),
        is_group_topic: true,
        active_group_or_project_scope_ids: vec!["group_1".to_string()],
        assistant_reads_shared_preferences: true,
        allow_legacy_compat_read: false,
    };

    for cp in [
        MemoryEnforcementPoint::Merge,
        MemoryEnforcementPoint::Sync,
        MemoryEnforcementPoint::Search,
        MemoryEnforcementPoint::PromptInjection,
    ] {
        assert!(!check_memory_access(
            &private_eval,
            false,
            false,
            &[],
            &other_assistant_query,
            cp,
        ));
        assert!(!check_memory_access(
            &private_eval,
            false,
            false,
            &[],
            &group_query_by_owner,
            cp,
        ));
    }

    // Legacy unattributed summary never leaks into group or sync
    let legacy_scope = MemoryScopeRule::LegacyCompatUnattributed {
        owner_device_id: "dev_mac".to_string(),
    };
    assert!(!check_memory_access(
        &legacy_scope,
        false,
        false,
        &[],
        &group_query_by_owner,
        MemoryEnforcementPoint::Search,
    ));
}

#[test]
fn acp_engine_resolution_and_desktop_takeover_mutex() {
    let acp = RunEngineChoice::AcpAgent {
        agent_id: "codex".to_string(),
    };
    assert!(resolve_run_engine(Some(&acp), &RunEngineChoice::BuiltInClaw, &[], false).is_err());
    assert_eq!(
        resolve_run_engine(Some(&acp), &RunEngineChoice::BuiltInClaw, &[], true).unwrap(),
        acp
    );

    // Parallel isolated workspaces allowed; shared physical desktop is single-operator
    assert_eq!(
        evaluate_desktop_lease_acquire(Some("run_a"), 1, false, "run_b", false),
        DesktopLeaseDecision::ConcurrentIsolatedAllowed
    );
    assert_eq!(
        evaluate_desktop_lease_acquire(Some("run_a"), 1, false, "run_b", true),
        DesktopLeaseDecision::BusyHeldByOtherRun {
            holder_run_id: "run_a".to_string()
        }
    );
    // Human takeover immediately stops automated input
    assert!(!is_automated_desktop_input_permitted(
        Some("run_a"),
        1,
        true,
        "run_a",
        1
    ));
    assert_eq!(
        evaluate_desktop_lease_acquire(None, 1, true, "run_a", true),
        DesktopLeaseDecision::BlockedByHumanTakeover
    );
}
