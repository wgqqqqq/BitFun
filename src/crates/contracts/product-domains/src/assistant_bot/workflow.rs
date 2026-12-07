//! Demonstration learning (recordings -> parameterized skill drafts -> versioned routines)
//! and execution host capability / physical desktop input takeover contracts.

use serde::{Deserialize, Serialize};

use super::identity::AssistantId;
use super::triggers::TriggerSpec;

/// Kind of recorded user action during demonstration learning.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DemoStepKind {
    #[default]
    UiAction,
    BrowserNavigation,
    BrowserInteraction,
    CommandExecution,
    FileTransform,
    /// Login/auth step: stores only `credential_ref_id`, never plaintext secrets.
    CredentialLogin,
    ExternalWrite,
    ReportGeneration,
    #[serde(other)]
    Unknown,
}

/// One recorded action inside a user-initiated demonstration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DemoStep {
    pub step_id: String,
    pub order: u32,
    pub kind: DemoStepKind,
    pub target_app_or_origin: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command_or_selector: Option<String>,
    /// Reference to a vault credential entry; plaintext secrets are never stored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref_id: Option<String>,
    #[serde(default)]
    pub is_external_write: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure_branch: Option<String>,
    #[serde(default)]
    pub deleted_by_user: bool,
    pub recorded_at_ms: i64,
}

/// Lifecycle state of an explicit demonstration recording session.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DemoRecordingStatus {
    #[default]
    Recording,
    Stopped,
    ConvertedToDraft,
    Discarded,
    #[serde(other)]
    Unknown,
}

/// User-controlled demonstration session scoped to chosen apps or browser origins.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DemoRecordingSession {
    pub recording_id: String,
    pub device_id: String,
    pub title: String,
    /// Explicitly allowed apps or browser origins captured during this recording.
    #[serde(default)]
    pub allowed_scopes: Vec<String>,
    #[serde(default)]
    pub status: DemoRecordingStatus,
    #[serde(default)]
    pub steps: Vec<DemoStep>,
    pub started_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_at_ms: Option<i64>,
}

/// Parameter slot extracted into a reusable skill draft.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SkillDraftParameter {
    pub name: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<String>,
    pub required: bool,
}

/// Editable step inside a generated Skill draft / Routine version.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SkillDraftStep {
    pub step_id: String,
    pub order: u32,
    pub kind: DemoStepKind,
    pub title: String,
    pub instruction: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref_id: Option<String>,
    #[serde(default)]
    pub requires_approval: bool,
    #[serde(default)]
    pub is_external_write: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_failure: Option<String>,
}

/// Parameterized skill draft synthesized from a demonstration or successful historical run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SkillDraft {
    pub draft_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_recording_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_run_id: Option<String>,
    #[serde(default)]
    pub parameters: Vec<SkillDraftParameter>,
    #[serde(default)]
    pub steps: Vec<SkillDraftStep>,
    /// Confirmation during demo applies once; ongoing routine execution requires explicit grant.
    #[serde(default)]
    pub persistent_grant_approved: bool,
    #[serde(default)]
    pub dry_run_passed: bool,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// Immutable versioned routine definition; edits mint a new version so running jobs stay pinned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionedRoutineDefinition {
    pub routine_id: String,
    pub version: u64,
    pub title: String,
    pub assistant_id: AssistantId,
    pub reply_topic_id: String,
    #[serde(default)]
    pub parameters: Vec<SkillDraftParameter>,
    #[serde(default)]
    pub steps: Vec<SkillDraftStep>,
    #[serde(default)]
    pub granted_permissions: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<TriggerSpec>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub revoked: bool,
    pub created_at_ms: i64,
}

/// Execution host capability declaration reported by each runtime device.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DeviceExecutionCapabilities {
    pub device_id: String,
    pub device_name: String,
    pub online: bool,
    pub is_always_on_host: bool,
    pub has_graphical_session: bool,
    pub has_browser: bool,
    pub supports_isolated_browser_contexts: bool,
    pub supports_virtual_desktop: bool,
    #[serde(default)]
    pub available_workspace_ids: Vec<String>,
    #[serde(default)]
    pub available_credential_refs: Vec<String>,
    #[serde(default)]
    pub available_acp_agents: Vec<String>,
    pub updated_at_ms: i64,
}

/// Physical desktop keyboard/mouse mutual-exclusion lease and human takeover state.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopInputLease {
    pub device_id: String,
    /// Active run holding physical desktop keyboard/mouse control, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holder_run_id: Option<String>,
    /// Monotonic lease generation; incremented on every acquisition and revoked on human takeover.
    pub lease_generation: u64,
    /// True when the local human user took over desktop input (halts automated input immediately).
    pub human_takeover_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub takeover_reason: Option<String>,
    pub updated_at_ms: i64,
}
