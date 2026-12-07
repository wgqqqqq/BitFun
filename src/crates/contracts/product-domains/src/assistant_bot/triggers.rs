//! Triggers (Cron, Check-back, External events), deduplicated occurrences, durable notifications,
//! and per-channel outbound deliveries (IronClaw + Suparagent split).

use serde::{Deserialize, Serialize};

use super::identity::AssistantId;

/// Source of an external event trigger.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExternalEventSource {
    CiCheck {
        repo: String,
        #[serde(rename = "prNumber", default, skip_serializing_if = "Option::is_none")]
        pr_number: Option<u64>,
        #[serde(rename = "checkName", default, skip_serializing_if = "Option::is_none")]
        check_name: Option<String>,
    },
    Webhook {
        #[serde(rename = "sourceId")]
        source_id: String,
        #[serde(rename = "eventType")]
        event_type: String,
    },
    EvalBatch {
        #[serde(rename = "suiteId")]
        suite_id: String,
    },
}

/// Stop condition governing when a check-back or event watch ends automatically.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TriggerStopCondition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_occurrences: Option<u32>,
    #[serde(default)]
    pub stop_on_first_match: bool,
    #[serde(default)]
    pub only_notify_on_failure_or_delta: bool,
}

/// Semantic kind of trigger: Routine (new run history) vs Check-back (returns to origin topic) vs ExternalEvent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TriggerKind {
    /// Periodic routine (e.g. "every Monday brief") producing independent run history.
    Schedule {
        #[serde(rename = "cronExpr")]
        cron_expr: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timezone: Option<String>,
        #[serde(
            rename = "legacyCronJobId",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        legacy_cron_job_id: Option<String>,
    },
    /// Follow-up check-back ("check this build in an hour") returning to the original topic.
    CheckBack {
        #[serde(rename = "checkAtMs")]
        check_at_ms: i64,
        #[serde(
            rename = "linkedTaskId",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        linked_task_id: Option<String>,
    },
    /// Event-driven trigger (CI webhook / poll normalized onto the same occurrence key).
    ExternalEvent {
        source: ExternalEventSource,
        #[serde(
            rename = "notifyFilter",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        notify_filter: Option<String>,
    },
}

/// Lifecycle status of a registered trigger.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TriggerState {
    #[default]
    Active,
    Paused,
    Cancelled,
    Expired,
    Completed,
    #[serde(other)]
    Unknown,
}

/// Persistent trigger specification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerSpec {
    pub trigger_id: String,
    pub title: String,
    pub assistant_id: AssistantId,
    pub target_device_id: String,
    pub reply_topic_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routine_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routine_version: Option<u64>,
    pub kind: TriggerKind,
    #[serde(default)]
    pub stop_condition: TriggerStopCondition,
    #[serde(default)]
    pub state: TriggerState,
    /// Ownership generation used during scheduler handover to guarantee no double-run.
    #[serde(default = "default_trigger_generation")]
    pub ownership_generation: u64,
    #[serde(default)]
    pub occurrence_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_cursor: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

fn default_trigger_generation() -> u64 {
    1
}

/// Status of a single deduplicated trigger occurrence.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TriggerOccurrenceStatus {
    #[default]
    Accepted,
    DuplicateIgnored,
    SkippedOverlap,
    SkippedPausedOrCancelled,
    QuietNoChange,
    Dispatched,
    Completed,
    Failed,
    #[serde(other)]
    Unknown,
}

/// Deterministic identity for one trigger firing (e.g. webhook + poll + redelivery coalesce here).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TriggerOccurrence {
    /// Deterministic dedupe key:
    /// - cron: `cron:{routine_id}:{scheduled_at_ms}`
    /// - ci: `ci:{repo}:{check_name}:{attempt}:{state_version}`
    /// - manual rerun: `manual:{run_id}`
    pub occurrence_key: String,
    pub trigger_id: String,
    pub fact_fingerprint: String,
    #[serde(default)]
    pub status: TriggerOccurrenceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_run_id: Option<String>,
    pub created_at_ms: i64,
}

/// Notification urgency / category (decoupled from channel delivery).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotificationKind {
    #[default]
    TaskReport,
    TaskFailure,
    ApprovalRequired,
    UserQuestion,
    ProactiveReminder,
    QuietCompletion,
    #[serde(other)]
    Unknown,
}

impl NotificationKind {
    /// Urgent facts bypass quiet-hours / daily reminder caps.
    pub fn bypasses_quiet_gate(self) -> bool {
        matches!(
            self,
            Self::TaskFailure | Self::ApprovalRequired | Self::UserQuestion | Self::TaskReport
        )
    }
}

/// Durable cross-device read state persisted on the host (replaces in-memory-only read maps).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PersistentReadState {
    pub read: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_by_device_id: Option<String>,
    #[serde(default)]
    pub read_through_revision: u64,
}

/// Durable user-facing inbox/topic notification fact.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NotificationRecord {
    pub notification_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub occurrence_key: Option<String>,
    pub assistant_id: AssistantId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    pub topic_id: String,
    pub source_device_id: String,
    #[serde(default)]
    pub kind: NotificationKind,
    /// Fingerprint of the factual payload so repeated identical facts do not re-alert.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub fact_fingerprint: String,
    pub title: String,
    pub summary: String,
    #[serde(default)]
    pub read_state: PersistentReadState,
    pub revision: u64,
    pub created_at_ms: i64,
}

/// Channel through which a persisted notification is pushed.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeliveryChannel {
    TopicStream {
        #[serde(rename = "topicId")]
        topic_id: String,
    },
    DeviceInbox {
        #[serde(rename = "deviceId")]
        device_id: String,
    },
    ImBot {
        #[serde(rename = "botId")]
        bot_id: String,
        #[serde(rename = "chatId")]
        chat_id: String,
    },
}

/// Per-channel delivery state (retries notifications without re-running tasks).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryAttemptState {
    #[default]
    Pending,
    Delivered,
    Retrying,
    Failed,
    #[serde(other)]
    Unknown,
}

/// Outbound delivery cursor record for one notification on one channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboundDeliveryRecord {
    pub delivery_id: String,
    pub notification_id: String,
    pub channel: DeliveryChannel,
    #[serde(default)]
    pub state: DeliveryAttemptState,
    #[serde(default)]
    pub attempts: u32,
    #[serde(default)]
    pub cursor: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivered_at_ms: Option<i64>,
    pub updated_at_ms: i64,
}

/// Proactive automation suggestion state.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SuggestionState {
    #[default]
    Pending,
    Accepted,
    Dismissed,
    #[serde(other)]
    Unknown,
}

/// Proactive suggestion surfaced by an assistant; dismissing never creates a background task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProactiveSuggestion {
    pub suggestion_id: String,
    pub assistant_id: AssistantId,
    pub topic_id: String,
    pub title: String,
    pub rationale: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed_routine_id: Option<String>,
    #[serde(default)]
    pub state: SuggestionState,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}
