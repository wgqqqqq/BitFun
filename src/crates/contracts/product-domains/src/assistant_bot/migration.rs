//! 2.0.X legacy data upgrade & migration contracts.
//!
//! Guarantees:
//! - Deterministic stable `AssistantId` per `(scope, source_device_id, legacy_key)`.
//! - Two machines' built-in assistants or colliding short 8-char IDs are preserved distinctly;
//!   identical display names never trigger automatic merging.
//! - Existing session IDs, transcripts, and workspace file roots stay directly openable.
//! - Running legacy cron jobs carry an ownership generation + occurrence high-water mark so
//!   scheduler handover never double-runs.
//! - Unattributed consolidated legacy memory stays in compat scope, never auto-distributed.
//! - Crash/power-loss mid-migration recovers cleanly via staged manifest & commit markers.

use serde::{Deserialize, Serialize};

use super::identity::{AssistantId, AssistantScope, LegacyAssistantKey};

/// Stage of an atomic upgrade migration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MigrationStage {
    NotStarted,
    Staged,
    Verified,
    Committed,
    RolledBack { reason: String },
}

impl Default for MigrationStage {
    fn default() -> Self {
        Self::NotStarted
    }
}

/// Snapshot of a legacy assistant workspace read from pre-2.0.X storage.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LegacyAssistantWorkspaceSnapshot {
    pub workspace_id: String,
    pub display_name: String,
    pub root_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy_assistant_id: Option<String>,
    pub is_primary_on_device: bool,
    #[serde(default)]
    pub existing_session_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub existing_primary_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub persona_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emoji: Option<String>,
}

/// Snapshot of a legacy cron job to preserve across upgrade.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LegacyCronJobSnapshot {
    pub job_id: String,
    pub name: String,
    pub cron_expr: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timezone: Option<String>,
    pub enabled: bool,
    pub target_device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_workspace_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_session_id: Option<String>,
    #[serde(default)]
    pub report_policy_json: String,
    /// True if a legacy worker is currently executing this job at upgrade time.
    #[serde(default)]
    pub currently_running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_scheduled_at_ms: Option<i64>,
}

/// Snapshot of a legacy memory item / consolidated document.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LegacyMemorySnapshot {
    pub record_id: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_workspace_id: Option<String>,
    pub is_consolidated_summary: bool,
}

/// Complete legacy input harvested from one device before running the upgrade planner.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LegacyDeviceMigrationInput {
    pub scope: AssistantScope,
    pub source_device_id: String,
    #[serde(default)]
    pub assistants: Vec<LegacyAssistantWorkspaceSnapshot>,
    #[serde(default)]
    pub cron_jobs: Vec<LegacyCronJobSnapshot>,
    #[serde(default)]
    pub memories: Vec<LegacyMemorySnapshot>,
    #[serde(default)]
    pub legacy_pending_approval_ids: Vec<String>,
}

/// Mapping from a legacy device assistant key to its new stable `AssistantId`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantMigrationMapping {
    pub scope_key: String,
    pub source_device_id: String,
    pub legacy_key: LegacyAssistantKey,
    pub legacy_workspace_id: String,
    pub legacy_root_path: String,
    pub stable_assistant_id: AssistantId,
    pub primary_topic_id: String,
    pub preserved_session_ids: Vec<String>,
}

/// Scheduler handover contract guaranteeing an upgraded cron job never double-runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulerHandoverRecord {
    pub legacy_job_id: String,
    pub trigger_id: String,
    pub owner_device_id: String,
    pub ownership_generation: u64,
    pub legacy_worker_in_flight: bool,
    /// Scheduled occurrences at or before this timestamp are owned by the pre-upgrade worker.
    pub occurrence_high_water_ms: i64,
}

/// Persisted journal & verification manifest for an atomic upgrade migration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MigrationManifest {
    pub manifest_version: u32,
    pub migration_id: String,
    pub stage: MigrationStage,
    pub scope_key: String,
    pub source_device_id: String,
    #[serde(default)]
    pub assistant_mappings: Vec<AssistantMigrationMapping>,
    #[serde(default)]
    pub scheduler_handovers: Vec<SchedulerHandoverRecord>,
    pub preserved_memory_count: usize,
    pub legacy_compat_unattributed_memory_count: usize,
    pub preserved_pending_approval_count: usize,
    pub verification_passed: bool,
    #[serde(default)]
    pub verification_errors: Vec<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}
