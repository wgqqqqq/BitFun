//! Scoped memory contracts enforced at Write, Merge, Sync, Search, and Prompt Injection.

use serde::{Deserialize, Serialize};

use super::identity::AssistantId;

/// Visibility & ownership scope of a memory entry.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MemoryVisibilityScope {
    /// Explicitly shared user preferences readable by authorized assistants.
    UserSharedPreference,
    /// Private working memory owned by a single assistant (never leaked to other assistants or group chats).
    AssistantPrivate {
        #[serde(rename = "assistantId")]
        assistant_id: AssistantId,
    },
    /// Group chat or project workspace facts scoped to a single group/project ID.
    GroupOrProject {
        #[serde(rename = "scopeId")]
        scope_id: String,
    },
    /// Legacy unattributed consolidated memory retained for backwards compatibility only;
    /// never auto-distributed to new assistants or groups.
    LegacyCompatUnattributed {
        #[serde(rename = "ownerDeviceId")]
        owner_device_id: String,
    },
}

impl Default for MemoryVisibilityScope {
    fn default() -> Self {
        Self::UserSharedPreference
    }
}

/// The five enforcement points where memory visibility must be checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryCheckPoint {
    Write,
    Merge,
    Sync,
    Search,
    PromptInjection,
}

/// Persistent memory entry with explicit provenance, visibility, and revocation flags.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MemoryEntryRecord {
    pub memory_id: String,
    pub scope: MemoryVisibilityScope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_topic_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_assistant_id: Option<AssistantId>,
    pub content: String,
    /// Explicit assistant IDs granted read access when `scope` is `UserSharedPreference`.
    #[serde(default)]
    pub authorized_assistant_ids: Vec<AssistantId>,
    /// True after the user forgets or revokes this entry (immediately excluded from search/merge/prompt).
    #[serde(default)]
    pub forgotten: bool,
    /// True after sharing has been revoked by the user.
    #[serde(default)]
    pub sharing_revoked: bool,
    pub version: u64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// Caller context evaluated at each of the five memory check points.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MemoryAccessContext {
    pub requesting_assistant_id: AssistantId,
    pub requesting_device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_topic_id: Option<String>,
    pub is_group_topic: bool,
    #[serde(default)]
    pub authorized_group_or_project_scopes: Vec<String>,
    pub assistant_reads_shared_preferences: bool,
    pub allow_legacy_compat_read: bool,
}
