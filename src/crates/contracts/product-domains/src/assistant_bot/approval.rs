//! Cross-device atomic approval records and write-ahead external action ledgers.

use serde::{Deserialize, Serialize};

use super::identity::AssistantId;

/// Cryptographic binding of an approval to the exact action, target, and canonical payload.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ApprovalActionBinding {
    pub action_kind: String,
    pub target: String,
    /// SHA-256 hex digest of the canonical payload; prevents approving a mutated action.
    pub canonical_payload_sha256: String,
}

/// Approval decision state on the authoritative execution host.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecisionStatus {
    #[default]
    Pending,
    Approved,
    Denied,
    Expired,
    #[serde(other)]
    Unknown,
}

/// Persistent approval request owned by `execution_host_device_id`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ApprovalRecord {
    pub approval_id: String,
    pub task_id: String,
    pub run_id: String,
    pub assistant_id: AssistantId,
    pub topic_id: String,
    /// Authoritative host executing the run; mobile can answer directly when online even if topic host is offline.
    pub execution_host_device_id: String,
    pub title: String,
    pub summary: String,
    pub binding: ApprovalActionBinding,
    #[serde(default)]
    pub status: ApprovalDecisionStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by_device_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at_ms: Option<i64>,
    /// True once the decision has been backfilled into the topic host's chat timeline.
    #[serde(default)]
    pub synced_to_topic_host: bool,
    pub revision: u64,
    pub created_at_ms: i64,
}

/// Result of attempting to apply an approval decision (single-winner CAS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ApprovalDecisionOutcome {
    Accepted {
        record: ApprovalRecord,
    },
    AlreadyDecided {
        existing_status: ApprovalDecisionStatus,
        decided_by_device_id: Option<String>,
        decided_at_ms: Option<i64>,
    },
    BindingMismatch {
        expected_sha256: String,
        provided_sha256: String,
    },
}

/// Write-ahead state for third-party side-effecting calls.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExternalActionState {
    /// Intent persisted before sending any network request.
    #[default]
    Prepared,
    /// Request sent; awaiting receipt.
    Dispatched,
    /// Confirmed via direct response or receipt verification.
    Confirmed {
        #[serde(rename = "receiptId")]
        receipt_id: String,
    },
    /// Remote service may have accepted the write, no receipt was received, and verification is unavailable.
    /// Automatic retries are strictly forbidden in this state (`auto_retry_count == 0`).
    NeedsVerification {
        reason: String,
    },
    Failed {
        reason: String,
    },
}

/// Durable write-ahead ledger entry for an external write action.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExternalActionIntent {
    pub intent_id: String,
    pub task_id: String,
    pub run_id: String,
    /// Stable idempotency key sent to supporting services; reused across safe checks.
    pub idempotency_key: String,
    pub target_service: String,
    pub action_summary: String,
    pub payload_sha256: String,
    pub supports_remote_idempotency_key: bool,
    pub supports_receipt_lookup: bool,
    #[serde(default)]
    pub state: ExternalActionState,
    /// Number of automatic resends performed after ambiguous crash/disconnect (must stay 0 when unverifiable).
    #[serde(default)]
    pub auto_retry_count: u32,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}
