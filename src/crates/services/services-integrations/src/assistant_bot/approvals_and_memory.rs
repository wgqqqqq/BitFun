//! Atomic execution-host approvals, write-ahead external action ledgers, and 5-point scoped memory.

use anyhow::{anyhow, Result};
use openbitfun_agent_workflows::assistant_bot::approval_policy::{
    evaluate_approval_transition, reconcile_ambiguous_external_action, ApprovalStatusLite,
    ApprovalTransitionDecision, ExternalActionReconciliation,
};
use openbitfun_agent_workflows::assistant_bot::memory_policy::{
    check_memory_access, MemoryAccessQuery, MemoryEnforcementPoint, MemoryScopeRule,
};
use openbitfun_product_domains::assistant_bot::*;

use super::store::{now_ms, AssistantBotStore};

fn to_status_lite(status: ApprovalDecisionStatus) -> ApprovalStatusLite {
    match status {
        ApprovalDecisionStatus::Pending => ApprovalStatusLite::Pending,
        ApprovalDecisionStatus::Approved => ApprovalStatusLite::Approved,
        ApprovalDecisionStatus::Denied => ApprovalStatusLite::Denied,
        ApprovalDecisionStatus::Expired | ApprovalDecisionStatus::Unknown => {
            ApprovalStatusLite::Expired
        }
    }
}

fn to_scope_rule(scope: &MemoryVisibilityScope) -> MemoryScopeRule {
    match scope {
        MemoryVisibilityScope::UserSharedPreference => MemoryScopeRule::UserSharedPreference,
        MemoryVisibilityScope::AssistantPrivate { assistant_id } => {
            MemoryScopeRule::AssistantPrivate {
                assistant_id: assistant_id.clone(),
            }
        }
        MemoryVisibilityScope::GroupOrProject { scope_id } => MemoryScopeRule::GroupOrProject {
            scope_id: scope_id.clone(),
        },
        MemoryVisibilityScope::LegacyCompatUnattributed { owner_device_id } => {
            MemoryScopeRule::LegacyCompatUnattributed {
                owner_device_id: owner_device_id.clone(),
            }
        }
    }
}

fn to_enforcement_point(cp: MemoryCheckPoint) -> MemoryEnforcementPoint {
    match cp {
        MemoryCheckPoint::Write => MemoryEnforcementPoint::Write,
        MemoryCheckPoint::Merge => MemoryEnforcementPoint::Merge,
        MemoryCheckPoint::Sync => MemoryEnforcementPoint::Sync,
        MemoryCheckPoint::Search => MemoryEnforcementPoint::Search,
        MemoryCheckPoint::PromptInjection => MemoryEnforcementPoint::PromptInjection,
    }
}

fn to_access_query(ctx: &MemoryAccessContext) -> MemoryAccessQuery {
    MemoryAccessQuery {
        requesting_assistant_id: ctx.requesting_assistant_id.clone(),
        requesting_device_id: ctx.requesting_device_id.clone(),
        is_group_topic: ctx.is_group_topic,
        active_group_or_project_scope_ids: ctx.authorized_group_or_project_scopes.clone(),
        assistant_reads_shared_preferences: ctx.assistant_reads_shared_preferences,
        allow_legacy_compat_read: ctx.allow_legacy_compat_read,
    }
}

impl AssistantBotStore {
    /// Create a pending approval owned by `execution_host_device_id`.
    pub fn create_approval(&self, mut record: ApprovalRecord) -> Result<ApprovalRecord> {
        let now = now_ms();
        if record.approval_id.trim().is_empty() {
            record.approval_id =
                format!("appr_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
        }
        record.status = ApprovalDecisionStatus::Pending;
        record.decided_by_device_id = None;
        record.decided_at_ms = None;
        record.synced_to_topic_host = false;
        if record.created_at_ms == 0 {
            record.created_at_ms = now;
        }
        self.write(|db| {
            record.revision = db.revision.saturating_add(1);
            db.approvals
                .insert(record.approval_id.clone(), record.clone());
            if let Some(task) = db.tasks.get_mut(&record.task_id) {
                task.status = TaskStatus::WaitingUser {
                    approval_id: Some(record.approval_id.clone()),
                    reason: record.title.clone(),
                };
                task.updated_at_ms = now;
            }
            if let Some(run) = db.runs.get_mut(&record.run_id) {
                run.status = RunStatus::WaitingApproval;
            }
            Ok(record)
        })
    }

    /// Atomic single-winner approval decision on the authoritative execution host.
    /// Concurrent mobile + desktop submissions produce strictly ONE `Accepted` and one `AlreadyDecided`.
    pub fn decide_approval(
        &self,
        approval_id: &str,
        approve: bool,
        provided_payload_sha256: &str,
        deciding_device_id: &str,
        note: Option<String>,
        topic_host_online: bool,
    ) -> Result<ApprovalDecisionOutcome> {
        let now = now_ms();
        self.write(|db| {
            let rec = db
                .approvals
                .get_mut(approval_id)
                .ok_or_else(|| anyhow!("approval '{approval_id}' not found"))?;

            match evaluate_approval_transition(
                to_status_lite(rec.status),
                &rec.binding.canonical_payload_sha256,
                provided_payload_sha256,
            ) {
                ApprovalTransitionDecision::RejectBindingMismatch => {
                    return Ok(ApprovalDecisionOutcome::BindingMismatch {
                        expected_sha256: rec.binding.canonical_payload_sha256.clone(),
                        provided_sha256: provided_payload_sha256.to_string(),
                    });
                }
                ApprovalTransitionDecision::RejectAlreadyDecided(_) => {
                    return Ok(ApprovalDecisionOutcome::AlreadyDecided {
                        existing_status: rec.status,
                        decided_by_device_id: rec.decided_by_device_id.clone(),
                        decided_at_ms: rec.decided_at_ms,
                    });
                }
                ApprovalTransitionDecision::Accept => {}
            }

            rec.status = if approve {
                ApprovalDecisionStatus::Approved
            } else {
                ApprovalDecisionStatus::Denied
            };
            rec.decided_by_device_id = Some(deciding_device_id.to_string());
            rec.decision_note = note;
            rec.decided_at_ms = Some(now);
            rec.synced_to_topic_host = topic_host_online;
            rec.revision = db.revision.saturating_add(1);
            let updated = rec.clone();

            if topic_host_online {
                if let Some(task) = db.tasks.get_mut(&updated.task_id) {
                    task.status = if approve {
                        TaskStatus::Running
                    } else {
                        TaskStatus::Cancelled
                    };
                    task.updated_at_ms = now;
                }
                if let Some(run) = db.runs.get_mut(&updated.run_id) {
                    run.status = if approve {
                        RunStatus::Running
                    } else {
                        RunStatus::Cancelled
                    };
                }
            }

            Ok(ApprovalDecisionOutcome::Accepted { record: updated })
        })
    }

    /// Backfill approval decisions that were made directly against an online execution host
    /// while the topic host was offline.
    pub fn backfill_pending_approval_decisions_to_topic_host(&self) -> Result<Vec<ApprovalRecord>> {
        let now = now_ms();
        self.write(|db| {
            let mut backfilled = Vec::new();
            let ids: Vec<String> = db
                .approvals
                .values()
                .filter(|a| a.status != ApprovalDecisionStatus::Pending && !a.synced_to_topic_host)
                .map(|a| a.approval_id.clone())
                .collect();

            for id in ids {
                if let Some(rec) = db.approvals.get_mut(&id) {
                    rec.synced_to_topic_host = true;
                    let clone = rec.clone();
                    if let Some(task) = db.tasks.get_mut(&clone.task_id) {
                        task.status = if clone.status == ApprovalDecisionStatus::Approved {
                            TaskStatus::Running
                        } else {
                            TaskStatus::Cancelled
                        };
                        task.updated_at_ms = now;
                    }
                    let msg = TopicMessage {
                        id: format!("msg_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]),
                        topic_id: clone.topic_id.clone(),
                        client_message_id: Some(format!("approval_backfill_{}", clone.approval_id)),
                        sender: TopicMessageSender::System,
                        body: format!(
                            "Approval '{}' {:?} on device '{}'",
                            clone.title,
                            clone.status,
                            clone.decided_by_device_id.as_deref().unwrap_or("unknown")
                        ),
                        mentions: Vec::new(),
                        intent: MessageTaskIntent::Auto,
                        delivery_state: MessageDeliveryState::Confirmed,
                        linked_task_id: Some(clone.task_id.clone()),
                        linked_run_id: Some(clone.run_id.clone()),
                        artifact_refs: Vec::new(),
                        created_at_ms: now,
                    };
                    db.topic_messages
                        .entry(clone.topic_id.clone())
                        .or_default()
                        .push(msg);
                    backfilled.push(clone);
                }
            }
            Ok(backfilled)
        })
    }

    /// Write-ahead record before dispatching a third-party side-effecting write request.
    pub fn prepare_external_action(
        &self,
        mut intent: ExternalActionIntent,
    ) -> Result<ExternalActionIntent> {
        let now = now_ms();
        if intent.intent_id.is_empty() {
            intent.intent_id = format!("ext_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
        }
        if intent.idempotency_key.is_empty() {
            intent.idempotency_key = format!("idem_{}", intent.intent_id);
        }
        intent.state = ExternalActionState::Prepared;
        intent.auto_retry_count = 0;
        intent.created_at_ms = now;
        intent.updated_at_ms = now;
        self.write(|db| {
            db.external_actions
                .insert(intent.intent_id.clone(), intent.clone());
            Ok(intent)
        })
    }

    pub fn mark_external_action_dispatched(&self, intent_id: &str) -> Result<ExternalActionIntent> {
        self.write(|db| {
            let intent = db
                .external_actions
                .get_mut(intent_id)
                .ok_or_else(|| anyhow!("external action '{intent_id}' not found"))?;
            intent.state = ExternalActionState::Dispatched;
            intent.updated_at_ms = now_ms();
            Ok(intent.clone())
        })
    }

    /// Reconcile a dispatched external write after process crash / missing receipt.
    /// Never auto-resends when remote receipt is unavailable (`auto_retry_count == 0`).
    pub fn reconcile_external_action_after_crash(
        &self,
        intent_id: &str,
        receipt_lookup_result: Option<String>,
        receipt_confirmed_absent: bool,
    ) -> Result<(ExternalActionIntent, ExternalActionReconciliation)> {
        let now = now_ms();
        self.write(|db| {
            let intent = db
                .external_actions
                .get_mut(intent_id)
                .ok_or_else(|| anyhow!("external action '{intent_id}' not found"))?;

            let rec = reconcile_ambiguous_external_action(
                intent.supports_receipt_lookup,
                receipt_lookup_result,
                receipt_confirmed_absent,
                intent.supports_remote_idempotency_key,
            );

            match &rec {
                ExternalActionReconciliation::ConfirmFromReceipt { receipt_id } => {
                    intent.state = ExternalActionState::Confirmed {
                        receipt_id: receipt_id.clone(),
                    };
                }
                ExternalActionReconciliation::SafeRetryWithOriginalIdempotencyKey => {
                    intent.state = ExternalActionState::Prepared;
                    // Caller may now safely retry using `intent.idempotency_key`.
                }
                ExternalActionReconciliation::MarkNeedsManualVerificationNoAutoRetry => {
                    intent.state = ExternalActionState::NeedsVerification {
                        reason: "External service may have processed the request without returning a receipt; manual verification required before retrying".to_string(),
                    };
                    // Explicitly keep `auto_retry_count == 0`.
                }
            }
            intent.updated_at_ms = now;
            Ok((intent.clone(), rec))
        })
    }

    // ── Five-point scoped memory enforcement ────────────────────────────────

    /// Checkpoint 1 (Write): Persist a scoped memory entry after checking write permission.
    pub fn write_memory(
        &self,
        mut entry: MemoryEntryRecord,
        ctx: &MemoryAccessContext,
    ) -> Result<MemoryEntryRecord> {
        let rule = to_scope_rule(&entry.scope);
        let query = to_access_query(ctx);
        if !check_memory_access(
            &rule,
            entry.forgotten,
            entry.sharing_revoked,
            &entry.authorized_assistant_ids,
            &query,
            MemoryEnforcementPoint::Write,
        ) {
            return Err(anyhow!("memory write denied by visibility scope policy"));
        }
        let now = now_ms();
        if entry.memory_id.is_empty() {
            entry.memory_id = format!("mem_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
        }
        if entry.version == 0 {
            entry.version = 1;
        }
        if entry.created_at_ms == 0 {
            entry.created_at_ms = now;
        }
        entry.updated_at_ms = now;
        self.write(|db| {
            db.memories.insert(entry.memory_id.clone(), entry.clone());
            Ok(entry)
        })
    }

    /// Checkpoints 2–5 (Merge, Sync, Search, PromptInjection): Return only entries authorized at `checkpoint`.
    pub fn list_accessible_memories(
        &self,
        ctx: &MemoryAccessContext,
        checkpoint: MemoryCheckPoint,
        text_filter: Option<&str>,
    ) -> Vec<MemoryEntryRecord> {
        let query = to_access_query(ctx);
        let cp = to_enforcement_point(checkpoint);
        let needle = text_filter.map(|s| s.to_ascii_lowercase());
        self.read(|db| {
            db.memories
                .values()
                .filter(|entry| {
                    let rule = to_scope_rule(&entry.scope);
                    if !check_memory_access(
                        &rule,
                        entry.forgotten,
                        entry.sharing_revoked,
                        &entry.authorized_assistant_ids,
                        &query,
                        cp,
                    ) {
                        return false;
                    }
                    if let Some(ref q) = needle {
                        entry.content.to_ascii_lowercase().contains(q)
                    } else {
                        true
                    }
                })
                .cloned()
                .collect()
        })
    }

    /// User forgets a memory entry; immediately invisible across Search, Merge, Sync, and PromptInjection.
    pub fn forget_memory(&self, memory_id: &str) -> Result<MemoryEntryRecord> {
        self.write(|db| {
            let entry = db
                .memories
                .get_mut(memory_id)
                .ok_or_else(|| anyhow!("memory '{memory_id}' not found"))?;
            entry.forgotten = true;
            entry.version += 1;
            entry.updated_at_ms = now_ms();
            Ok(entry.clone())
        })
    }

    /// User revokes sharing of a shared preference or group memory entry.
    pub fn revoke_memory_sharing(&self, memory_id: &str) -> Result<MemoryEntryRecord> {
        self.write(|db| {
            let entry = db
                .memories
                .get_mut(memory_id)
                .ok_or_else(|| anyhow!("memory '{memory_id}' not found"))?;
            entry.sharing_revoked = true;
            entry.version += 1;
            entry.updated_at_ms = now_ms();
            Ok(entry.clone())
        })
    }
}
