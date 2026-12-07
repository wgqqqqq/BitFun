//! Atomic approval decision rules and write-ahead external action crash reconciliation.

/// Pure status representation for approval CAS evaluation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalStatusLite {
    Pending,
    Approved,
    Denied,
    Expired,
}

/// Outcome of attempting to transition an approval from Pending to Approved/Denied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalTransitionDecision {
    Accept,
    RejectAlreadyDecided(ApprovalStatusLite),
    RejectBindingMismatch,
}

/// Verify exact payload binding hash and enforce single-winner transition out of `Pending`.
pub fn evaluate_approval_transition(
    current_status: ApprovalStatusLite,
    expected_payload_sha256: &str,
    provided_payload_sha256: &str,
) -> ApprovalTransitionDecision {
    if expected_payload_sha256 != provided_payload_sha256 {
        return ApprovalTransitionDecision::RejectBindingMismatch;
    }
    if current_status != ApprovalStatusLite::Pending {
        return ApprovalTransitionDecision::RejectAlreadyDecided(current_status);
    }
    ApprovalTransitionDecision::Accept
}

/// Outcome of reconciling an external third-party write after a host crash or missing receipt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExternalActionReconciliation {
    /// Receipt lookup located the committed remote action; mark confirmed without resending.
    ConfirmFromReceipt { receipt_id: String },
    /// Remote service supports deterministic idempotency keys and receipt lookup confirmed absent -> safe retry.
    SafeRetryWithOriginalIdempotencyKey,
    /// Remote side may have accepted the write and cannot be verified -> halt auto-retry (`auto_retry_count == 0`).
    MarkNeedsManualVerificationNoAutoRetry,
}

/// Decide how to recover an in-flight external write after process crash / lost response.
pub fn reconcile_ambiguous_external_action(
    supports_receipt_lookup: bool,
    found_receipt_id: Option<String>,
    receipt_lookup_confirmed_not_received: bool,
    supports_remote_idempotency_key: bool,
) -> ExternalActionReconciliation {
    if supports_receipt_lookup {
        if let Some(receipt_id) = found_receipt_id.filter(|s| !s.trim().is_empty()) {
            return ExternalActionReconciliation::ConfirmFromReceipt { receipt_id };
        }
        if receipt_lookup_confirmed_not_received && supports_remote_idempotency_key {
            return ExternalActionReconciliation::SafeRetryWithOriginalIdempotencyKey;
        }
    }
    ExternalActionReconciliation::MarkNeedsManualVerificationNoAutoRetry
}
