//! Deterministic trigger occurrence deduplication, check-back stop rules, and proactive reminder gates.

/// Deterministic occurrence key for a scheduled routine firing.
pub fn cron_occurrence_key(routine_id: &str, scheduled_at_ms: i64) -> String {
    format!("cron:{}:{}", routine_id.trim(), scheduled_at_ms)
}

/// Deterministic occurrence key coalescing CI webhook, polling, and redeliveries into one report.
pub fn ci_occurrence_key(
    repo: &str,
    check_name: &str,
    attempt: u64,
    state_version: &str,
) -> String {
    format!(
        "ci:{}:{}:{}:{}",
        repo.trim().to_ascii_lowercase(),
        check_name.trim(),
        attempt,
        state_version.trim()
    )
}

/// Deterministic occurrence key for a one-shot check-back on a topic.
pub fn check_back_occurrence_key(trigger_id: &str, check_at_ms: i64) -> String {
    format!("checkback:{}:{}", trigger_id.trim(), check_at_ms)
}

/// Manual rerun always mints a distinct occurrence key bound to the new run ID.
pub fn manual_rerun_occurrence_key(run_id: &str) -> String {
    format!("manual:{}", run_id.trim())
}

/// Outcome of evaluating a candidate trigger firing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TriggerFiringDecision {
    Dispatch,
    IgnoreDuplicateOccurrence,
    SkipPausedOrCancelled,
    SkipExpiredOrReachedLimit,
    SkipOverlapInFlight,
    QuietNoActionableChange,
}

/// Input parameters for evaluating whether a trigger firing should dispatch.
#[derive(Debug, Clone, Copy)]
pub struct TriggerFiringInput {
    pub is_active: bool,
    pub now_ms: i64,
    pub expires_at_ms: Option<i64>,
    pub occurrence_count: u32,
    pub max_occurrences: Option<u32>,
    pub occurrence_already_seen: bool,
    pub overlap_run_in_flight: bool,
    pub only_notify_on_failure_or_delta: bool,
    pub is_failure_or_delta: bool,
}

/// Evaluate trigger firing deterministically (paused/cancelled -> expired -> duplicate -> overlap -> quiet).
pub fn evaluate_trigger_firing(input: TriggerFiringInput) -> TriggerFiringDecision {
    if !input.is_active {
        return TriggerFiringDecision::SkipPausedOrCancelled;
    }
    if let Some(exp) = input.expires_at_ms {
        if input.now_ms > exp {
            return TriggerFiringDecision::SkipExpiredOrReachedLimit;
        }
    }
    if let Some(max) = input.max_occurrences {
        if input.occurrence_count >= max {
            return TriggerFiringDecision::SkipExpiredOrReachedLimit;
        }
    }
    if input.occurrence_already_seen {
        return TriggerFiringDecision::IgnoreDuplicateOccurrence;
    }
    if input.overlap_run_in_flight {
        return TriggerFiringDecision::SkipOverlapInFlight;
    }
    if input.only_notify_on_failure_or_delta && !input.is_failure_or_delta {
        return TriggerFiringDecision::QuietNoActionableChange;
    }
    TriggerFiringDecision::Dispatch
}

/// Decision for whether a proactive reminder should wake the user/assistant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProactiveReminderDecision {
    DeliverNow,
    SuppressQuietHours,
    SuppressUserBusy,
    SuppressDailyQuotaReached,
    SuppressUnchangedFactFingerprint,
}

/// Evaluate Hob-inspired proactive reminder gating.
/// Urgent notifications (failures, pending approvals, user-requested reports) always bypass quiet gates.
pub fn evaluate_proactive_reminder(
    bypasses_quiet_gate: bool,
    in_quiet_hours: bool,
    user_is_busy: bool,
    reminders_sent_today: u32,
    daily_limit: u32,
    fact_fingerprint_changed: bool,
) -> ProactiveReminderDecision {
    if !fact_fingerprint_changed && !bypasses_quiet_gate {
        return ProactiveReminderDecision::SuppressUnchangedFactFingerprint;
    }
    if bypasses_quiet_gate {
        return ProactiveReminderDecision::DeliverNow;
    }
    if in_quiet_hours {
        return ProactiveReminderDecision::SuppressQuietHours;
    }
    if user_is_busy {
        return ProactiveReminderDecision::SuppressUserBusy;
    }
    if reminders_sent_today >= daily_limit {
        return ProactiveReminderDecision::SuppressDailyQuotaReached;
    }
    ProactiveReminderDecision::DeliverNow
}
