use openbitfun_product_domains::assistant_bot::*;

#[test]
fn capability_negotiation_degrades_cleanly_for_legacy_2_0_peers() {
    let full = AssistantCapabilitySet::current_full();
    let legacy = AssistantCapabilitySet::legacy_2_0_baseline();
    let negotiated = full.negotiate(&legacy);

    assert_eq!(negotiated.protocol_version, 0);
    assert!(!negotiated.group_topics_v1);
    assert!(!negotiated.primary_chat_v1);
    assert!(!negotiated.acp_assistant_runs_v1);

    let peer_2_0_x = AssistantCapabilitySet::current_full();
    let both_new = full.negotiate(&peer_2_0_x);
    assert_eq!(both_new.protocol_version, ASSISTANT_BOT_PROTOCOL_VERSION);
    assert!(both_new.group_topics_v1);
    assert!(both_new.primary_chat_v1);
    assert!(both_new.persistent_inbox_v1);
}

#[test]
fn tolerant_deserialization_handles_minimal_legacy_and_future_enum_variants() {
    // Legacy snake_case alias on LegacyAssistantKey
    let legacy_key: LegacyAssistantKey =
        serde_json::from_str(r#"{"kind":"named","assistant_id":"a1b2c3d4"}"#).unwrap();
    assert_eq!(
        legacy_key,
        LegacyAssistantKey::Named {
            assistant_id: "a1b2c3d4".to_string()
        }
    );

    // Unknown future variants deserialize tolerantly without dropping records
    let topic: TopicRecord = serde_json::from_str(
        r#"{"id":"t1","kind":"future_channel_v9","title":"T","writerHostDeviceId":"d1"}"#,
    )
    .unwrap();
    assert_eq!(topic.kind, TopicKind::Unknown);
    assert_eq!(topic.version, 1);

    let run: RunRecord = serde_json::from_str(
        r#"{"runId":"r1","taskId":"tk1","ownershipGeneration":1,"assistantId":"a1","targetDeviceId":"d1","status":"future_state"}"#,
    )
    .unwrap();
    assert_eq!(run.status, RunStatus::Unknown);
    assert_eq!(run.engine, AssistantEngineKind::BuiltInClaw);

    let approval: ApprovalRecord = serde_json::from_str(
        r#"{"approvalId":"ap1","taskId":"tk1","runId":"r1","assistantId":"a1","topicId":"t1","executionHostDeviceId":"d1","status":"future_approval"}"#,
    )
    .unwrap();
    assert_eq!(approval.status, ApprovalDecisionStatus::Unknown);
}

#[test]
fn artifact_ref_enforces_permission_scopes_and_revocation() {
    let mut artifact = ArtifactRef {
        artifact_id: "art_1".to_string(),
        source_device_id: "gpu-5090".to_string(),
        source_workspace_id: Some("ws_eval".to_string()),
        task_id: "task_1".to_string(),
        run_id: "run_1".to_string(),
        run_generation: 1,
        media_type: "text/markdown".to_string(),
        title: "eval-report.md".to_string(),
        size_bytes: 2048,
        sha256: "abc".to_string(),
        visibility: ArtifactVisibility::AuthorizedTopics,
        authorized_topic_ids: vec!["topic_primary_eval".to_string()],
        authorized_assistant_ids: vec!["asst_eval".to_string()],
        fetch_locator: "obp://artifact/gpu-5090/art_1".to_string(),
        revoked: false,
        created_at_ms: 1000,
    };

    assert!(artifact.is_accessible_by(Some("topic_primary_eval"), None));
    assert!(artifact.is_accessible_by(None, Some("asst_eval")));
    assert!(!artifact.is_accessible_by(Some("topic_other_group"), Some("asst_release")));

    // Revocation immediately prevents re-fetching
    artifact.revoked = true;
    assert!(!artifact.is_accessible_by(Some("topic_primary_eval"), Some("asst_eval")));
}
