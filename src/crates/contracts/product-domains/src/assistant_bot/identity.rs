//! Stable assistant contact identity, scope, engine selection, and capability contracts.

use serde::{Deserialize, Serialize};

/// Stable opaque assistant identifier (never derived from a local filesystem path).
pub type AssistantId = String;

/// Ownership scope of an assistant contact.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AssistantScope {
    /// Offline or local-only profile scope on a single host.
    LocalProfile {
        #[serde(rename = "profileId")]
        profile_id: String,
    },
    /// Account-scoped assistant that may link authorized devices.
    Account {
        #[serde(rename = "accountId")]
        account_id: String,
    },
}

impl Default for AssistantScope {
    fn default() -> Self {
        Self::LocalProfile {
            profile_id: "default".to_string(),
        }
    }
}

/// Execution engine selectable per assistant (default) and pinned per run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AssistantEngineKind {
    /// Built-in OpenBitFun Claw execution engine.
    #[default]
    BuiltInClaw,
    /// External ACP agent engine executed inside an authorized ACP-capable workspace.
    AcpAgent {
        #[serde(rename = "agentId")]
        agent_id: String,
        #[serde(rename = "profileId", default, skip_serializing_if = "Option::is_none")]
        profile_id: Option<String>,
    },
}

impl AssistantEngineKind {
    pub fn label(&self) -> String {
        match self {
            Self::BuiltInClaw => "claw".to_string(),
            Self::AcpAgent { agent_id, .. } => format!("acp:{agent_id}"),
        }
    }

    pub fn is_acp(&self) -> bool {
        matches!(self, Self::AcpAgent { .. })
    }
}

/// Legacy primary assistant key mirrored for upgrade compatibility without pulling service crates.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LegacyAssistantKey {
    BuiltIn,
    Named {
        #[serde(rename = "assistantId", alias = "assistant_id")]
        assistant_id: String,
    },
}

/// Provenance of an assistant migrated from pre-2.0.X workspace storage.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyAssistantOrigin {
    pub scope_key: String,
    pub source_device_id: String,
    pub legacy_key: LegacyAssistantKey,
    pub legacy_workspace_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub legacy_root_path: String,
}

/// Authorized workspace binding attached to an assistant.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantWorkspaceBinding {
    pub device_id: String,
    pub workspace_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub display_name: String,
    #[serde(default)]
    pub supports_acp: bool,
    #[serde(default)]
    pub supports_git_dispatch: bool,
    #[serde(default)]
    pub is_assistant_home: bool,
}

/// Memory scope configuration attached to an assistant contact.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantMemoryScope {
    /// Whether the assistant may read explicitly shared user preferences.
    pub read_user_shared_preferences: bool,
    /// Dedicated private memory namespace id for this assistant.
    pub private_namespace_id: String,
    /// Project or group memory scopes this assistant is explicitly authorized to read.
    #[serde(default)]
    pub authorized_group_scopes: Vec<String>,
}

/// Persistent assistant contact profile owned by its `writer_host_device_id`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantProfile {
    pub id: AssistantId,
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub role: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub persona_summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emoji: Option<String>,
    #[serde(default)]
    pub default_engine: AssistantEngineKind,
    #[serde(default)]
    pub allowed_engines: Vec<AssistantEngineKind>,
    /// Stable primary chat topic ID for this assistant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary_topic_id: Option<String>,
    /// Authoritative host device responsible for writes to this assistant's profile & primary chat.
    pub writer_host_device_id: String,
    /// Devices authorized to execute runs on behalf of this assistant.
    #[serde(default)]
    pub authorized_devices: Vec<String>,
    /// Workspaces bound to this assistant (home directory + authorized project workspaces).
    #[serde(default)]
    pub authorized_workspaces: Vec<AssistantWorkspaceBinding>,
    #[serde(default)]
    pub memory_scope: AssistantMemoryScope,
    #[serde(default)]
    pub scope: AssistantScope,
    /// Explicitly linked peer assistant IDs (never auto-merged by display name).
    #[serde(default)]
    pub linked_assistant_ids: Vec<AssistantId>,
    #[serde(default)]
    pub is_primary_for_device: bool,
    #[serde(default)]
    pub is_account_default: bool,
    /// Monotonic version for optimistic conflict detection on persona/permission edits.
    #[serde(default = "default_version")]
    pub version: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_legacy: Option<LegacyAssistantOrigin>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

fn default_version() -> u64 {
    1
}

/// Versioned edit request for an assistant profile (detects concurrent edit conflicts).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantProfileEdit {
    pub assistant_id: AssistantId,
    pub expected_version: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub persona_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_engine: Option<AssistantEngineKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_engines: Option<Vec<AssistantEngineKind>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authorized_devices: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authorized_workspaces: Option<Vec<AssistantWorkspaceBinding>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_scope: Option<AssistantMemoryScope>,
}

/// Returned when a profile edit's `expected_version` is stale so the caller preserves its unapplied draft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantProfileConflict {
    pub assistant_id: AssistantId,
    pub current_version: u64,
    pub expected_version: u64,
    pub current_profile: AssistantProfile,
    pub unapplied_edit: AssistantProfileEdit,
}

/// Capability advertisement for 2.0.X cross-version negotiation between hosts and clients.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantCapabilitySet {
    pub protocol_version: u32,
    pub primary_chat_v1: bool,
    pub group_topics_v1: bool,
    pub task_handoff_v1: bool,
    pub check_back_triggers_v1: bool,
    pub acp_assistant_runs_v1: bool,
    pub demo_learning_v1: bool,
    pub desktop_takeover_v1: bool,
    pub persistent_inbox_v1: bool,
}

impl AssistantCapabilitySet {
    /// Current 2.0.X full capability set.
    pub fn current_full() -> Self {
        Self {
            protocol_version: super::ASSISTANT_BOT_PROTOCOL_VERSION,
            primary_chat_v1: true,
            group_topics_v1: true,
            task_handoff_v1: true,
            check_back_triggers_v1: true,
            acp_assistant_runs_v1: true,
            demo_learning_v1: true,
            desktop_takeover_v1: true,
            persistent_inbox_v1: true,
        }
    }

    /// Legacy 2.0.0 peer capability baseline (no group topics or new bot commands).
    pub fn legacy_2_0_baseline() -> Self {
        Self {
            protocol_version: 0,
            ..Self::default()
        }
    }

    /// Intersect capabilities between two peers so newer features degrade cleanly on older hosts.
    pub fn negotiate(&self, peer: &Self) -> Self {
        Self {
            protocol_version: self.protocol_version.min(peer.protocol_version),
            primary_chat_v1: self.primary_chat_v1 && peer.primary_chat_v1,
            group_topics_v1: self.group_topics_v1 && peer.group_topics_v1,
            task_handoff_v1: self.task_handoff_v1 && peer.task_handoff_v1,
            check_back_triggers_v1: self.check_back_triggers_v1 && peer.check_back_triggers_v1,
            acp_assistant_runs_v1: self.acp_assistant_runs_v1 && peer.acp_assistant_runs_v1,
            demo_learning_v1: self.demo_learning_v1 && peer.demo_learning_v1,
            desktop_takeover_v1: self.desktop_takeover_v1 && peer.desktop_takeover_v1,
            persistent_inbox_v1: self.persistent_inbox_v1 && peer.persistent_inbox_v1,
        }
    }
}
