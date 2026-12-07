//! Delegated tasks, inter-assistant handoffs, and versioned execution runs.

use serde::{Deserialize, Serialize};

use super::conversation::ArtifactRef;
use super::identity::{AssistantEngineKind, AssistantId};

/// Actor who delegates or owns a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TaskActor {
    User {
        #[serde(rename = "deviceId")]
        device_id: String,
    },
    Assistant {
        #[serde(rename = "assistantId")]
        assistant_id: AssistantId,
    },
    Trigger {
        #[serde(rename = "triggerId")]
        trigger_id: String,
    },
}

impl Default for TaskActor {
    fn default() -> Self {
        Self::User {
            device_id: String::new(),
        }
    }
}

/// Lifecycle state of a business delegation (`Task`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TaskStatus {
    #[default]
    Queued,
    Running,
    WaitingExternalEvent {
        #[serde(default, skip_serializing_if = "String::is_empty")]
        description: String,
    },
    WaitingUser {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        approval_id: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        reason: String,
    },
    WaitingDevice {
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        reason: String,
    },
    Completed,
    Failed {
        #[serde(default, skip_serializing_if = "String::is_empty")]
        reason: String,
    },
    Cancelled,
}

impl TaskStatus {
    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Failed { .. } | Self::Cancelled
        )
    }
}

/// Status of an explicit inter-assistant handoff.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HandoffStatus {
    #[default]
    Requested,
    Accepted,
    OfflineQueued {
        #[serde(
            rename = "targetDeviceId",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        target_device_id: Option<String>,
    },
    Rejected {
        reason: String,
    },
    Reassigned,
    Completed,
}

/// Auditable record of handing work from one actor to a named assistant.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HandoffRecord {
    pub handoff_id: String,
    pub task_id: String,
    /// Ownership generation established by this handoff.
    pub generation: u64,
    pub from_actor: TaskActor,
    pub to_assistant_id: AssistantId,
    /// Explicit brief transferred to the recipient (never bulk-copies private chat history).
    pub brief: String,
    /// Only explicitly authorized artifact IDs are attached to the handoff.
    #[serde(default)]
    pub authorized_artifact_ids: Vec<String>,
    #[serde(default)]
    pub status: HandoffStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub receipt_message: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// Lifecycle state of a single concrete execution (`Run`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    #[default]
    Pending,
    Running,
    WaitingApproval,
    WaitingEvent,
    Reported,
    Stuck,
    Completed,
    Failed,
    Cancelled,
    /// Late report from an older ownership generation after task reassignment.
    Superseded,
    #[serde(other)]
    Unknown,
}

impl RunStatus {
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Failed | Self::Cancelled | Self::Superseded | Self::Stuck
        )
    }
}

/// Resumable checkpoint emitted by a run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunCheckpoint {
    pub seq: u64,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub created_at_ms: i64,
}

/// One execution attempt bound to an assistant, engine, device, and ownership generation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunRecord {
    pub run_id: String,
    pub task_id: String,
    /// Must match `TaskRecord.ownership_generation` to update active task state.
    pub ownership_generation: u64,
    pub assistant_id: AssistantId,
    /// Engine pinned when this run started; switching assistant default never mutates active runs.
    #[serde(default)]
    pub engine: AssistantEngineKind,
    pub target_device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_workspace_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backing_session_id: Option<String>,
    /// Detached Dispatch job ID when running a cross-device Git job.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backing_job_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routine_id: Option<String>,
    /// Version of the routine definition pinned at run start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routine_version: Option<u64>,
    #[serde(default)]
    pub status: RunStatus,
    /// True after the host nudged a finished worker once for a missing explicit `report`.
    #[serde(default)]
    pub report_prompted: bool,
    #[serde(default)]
    pub checkpoints: Vec<RunCheckpoint>,
    #[serde(default)]
    pub artifact_refs: Vec<ArtifactRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    pub started_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at_ms: Option<i64>,
}

/// Durable delegated task owned by the topic host.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskRecord {
    pub id: String,
    /// Set for parallel sub-delegations spawned from a parent task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_task_id: Option<String>,
    pub delegator: TaskActor,
    /// Single active owner assistant at any moment.
    pub owner_assistant_id: AssistantId,
    /// Authorized topic where summaries/reports must return.
    pub reply_topic_id: String,
    /// Message that initiated this delegation.
    pub origin_message_id: String,
    pub title: String,
    pub objective: String,
    /// Supplemental constraints added by the user while the task was running.
    #[serde(default)]
    pub constraints: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completion_criteria: Option<String>,
    #[serde(default)]
    pub status: TaskStatus,
    /// Monotonically incremented on every reassignment/handoff to fence stale workers.
    #[serde(default = "default_generation")]
    pub ownership_generation: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_run_id: Option<String>,
    #[serde(default)]
    pub handoff_history: Vec<HandoffRecord>,
    #[serde(default)]
    pub artifact_refs: Vec<ArtifactRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_device_id: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

fn default_generation() -> u64 {
    1
}
