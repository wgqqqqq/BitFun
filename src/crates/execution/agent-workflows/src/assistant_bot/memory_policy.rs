//! Five-point memory scope & visibility enforcement (Write, Merge, Sync, Search, PromptInjection).

/// Pure scope classification matching `product_domains::assistant_bot::MemoryVisibilityScope`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MemoryScopeRule {
    UserSharedPreference,
    AssistantPrivate { assistant_id: String },
    GroupOrProject { scope_id: String },
    LegacyCompatUnattributed { owner_device_id: String },
}

/// Enforcement point.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemoryEnforcementPoint {
    Write,
    Merge,
    Sync,
    Search,
    PromptInjection,
}

/// Caller context for evaluating memory visibility.
#[derive(Debug, Clone)]
pub struct MemoryAccessQuery {
    pub requesting_assistant_id: String,
    pub requesting_device_id: String,
    pub is_group_topic: bool,
    pub active_group_or_project_scope_ids: Vec<String>,
    pub assistant_reads_shared_preferences: bool,
    pub allow_legacy_compat_read: bool,
}

/// Enforce visibility rules across all five checkpoints:
/// - Forgotten entries are never readable, mergeable, syncable, searchable, or injectable.
/// - `AssistantPrivate` is strictly restricted to its owning assistant outside group chats and is NEVER synced to other assistants.
/// - `UserSharedPreference` requires `assistant_reads_shared_preferences`, non-revoked sharing, and explicit authorization when listed.
/// - `GroupOrProject` is only accessible inside an authorized matching scope.
/// - `LegacyCompatUnattributed` is readable only on its owner device in legacy compat mode and NEVER auto-distributed to groups or other assistants.
pub fn check_memory_access(
    scope: &MemoryScopeRule,
    forgotten: bool,
    sharing_revoked: bool,
    authorized_assistant_ids: &[String],
    query: &MemoryAccessQuery,
    checkpoint: MemoryEnforcementPoint,
) -> bool {
    if forgotten {
        return false;
    }

    match scope {
        MemoryScopeRule::UserSharedPreference => {
            if sharing_revoked {
                return false;
            }
            if matches!(checkpoint, MemoryEnforcementPoint::Write) {
                return true;
            }
            if !query.assistant_reads_shared_preferences {
                return false;
            }
            authorized_assistant_ids.is_empty()
                || authorized_assistant_ids
                    .iter()
                    .any(|id| id == &query.requesting_assistant_id)
        }
        MemoryScopeRule::AssistantPrivate { assistant_id } => {
            if query.requesting_assistant_id != *assistant_id {
                return false;
            }
            // Never leak private chat memory into group topic search, merge, sync, or prompt injection.
            if query.is_group_topic
                && matches!(
                    checkpoint,
                    MemoryEnforcementPoint::Merge
                        | MemoryEnforcementPoint::Sync
                        | MemoryEnforcementPoint::Search
                        | MemoryEnforcementPoint::PromptInjection
                )
            {
                return false;
            }
            true
        }
        MemoryScopeRule::GroupOrProject { scope_id } => {
            if sharing_revoked {
                return false;
            }
            query
                .active_group_or_project_scope_ids
                .iter()
                .any(|s| s == scope_id)
        }
        MemoryScopeRule::LegacyCompatUnattributed { owner_device_id } => {
            // Never auto-distribute or sync legacy unattributed summaries to new groups/assistants.
            if query.is_group_topic
                || matches!(
                    checkpoint,
                    MemoryEnforcementPoint::Sync | MemoryEnforcementPoint::Merge
                )
            {
                return false;
            }
            query.allow_legacy_compat_read && query.requesting_device_id == *owner_device_id
        }
    }
}
