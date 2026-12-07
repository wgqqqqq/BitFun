//! Crash-safe persistent store for Assistant Bot 2.0.X state.
//!
//! Uses an advisory file lock (`fs2`) + temp-file fsync + atomic rename so a power loss
//! or process crash never leaves half-written state on disk.

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use anyhow::{anyhow, Context, Result};
use fs2::FileExt;
use openbitfun_product_domains::assistant_bot::*;
use serde::{Deserialize, Serialize};

pub const ASSISTANT_BOT_STORE_SCHEMA_VERSION: u32 = 1;

/// Complete durable database for a host's Assistant Bot state.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantBotDatabase {
    pub schema_version: u32,
    pub revision: u64,
    pub local_device_id: String,
    pub account_default_assistant_id: Option<AssistantId>,
    /// Per-device primary assistant selection preserved independently across devices.
    pub device_primary_assistants: BTreeMap<String, AssistantId>,
    pub assistants: BTreeMap<AssistantId, AssistantProfile>,
    pub topics: BTreeMap<String, TopicRecord>,
    /// Topic ID -> ordered messages.
    pub topic_messages: BTreeMap<String, Vec<TopicMessage>>,
    pub tasks: BTreeMap<String, TaskRecord>,
    pub runs: BTreeMap<String, RunRecord>,
    pub artifacts: BTreeMap<String, ArtifactRef>,
    pub triggers: BTreeMap<String, TriggerSpec>,
    /// Deterministic occurrence_key -> TriggerOccurrence (dedupe table).
    pub occurrences: BTreeMap<String, TriggerOccurrence>,
    pub notifications: BTreeMap<String, NotificationRecord>,
    pub outbound_deliveries: BTreeMap<String, OutboundDeliveryRecord>,
    pub suggestions: BTreeMap<String, ProactiveSuggestion>,
    pub approvals: BTreeMap<String, ApprovalRecord>,
    pub external_actions: BTreeMap<String, ExternalActionIntent>,
    pub memories: BTreeMap<String, MemoryEntryRecord>,
    pub demo_recordings: BTreeMap<String, DemoRecordingSession>,
    pub skill_drafts: BTreeMap<String, SkillDraft>,
    /// `(routine_id, version)` keyed as `"{routine_id}@v{version}"`.
    pub routine_versions: BTreeMap<String, VersionedRoutineDefinition>,
    pub device_capabilities: BTreeMap<String, DeviceExecutionCapabilities>,
    pub desktop_leases: BTreeMap<String, DesktopInputLease>,
    pub migration_manifests: BTreeMap<String, MigrationManifest>,
    /// Legacy source index `(scope_key, source_device_id, legacy_key_str) -> stable_assistant_id`.
    pub legacy_source_index: BTreeMap<String, AssistantId>,
    /// Scheduler handover records keyed by `legacy_job_id`.
    pub scheduler_handovers: BTreeMap<String, SchedulerHandoverRecord>,
}

impl Default for AssistantBotDatabase {
    fn default() -> Self {
        Self {
            schema_version: ASSISTANT_BOT_STORE_SCHEMA_VERSION,
            revision: 0,
            local_device_id: String::new(),
            account_default_assistant_id: None,
            device_primary_assistants: BTreeMap::new(),
            assistants: BTreeMap::new(),
            topics: BTreeMap::new(),
            topic_messages: BTreeMap::new(),
            tasks: BTreeMap::new(),
            runs: BTreeMap::new(),
            artifacts: BTreeMap::new(),
            triggers: BTreeMap::new(),
            occurrences: BTreeMap::new(),
            notifications: BTreeMap::new(),
            outbound_deliveries: BTreeMap::new(),
            suggestions: BTreeMap::new(),
            approvals: BTreeMap::new(),
            external_actions: BTreeMap::new(),
            memories: BTreeMap::new(),
            demo_recordings: BTreeMap::new(),
            skill_drafts: BTreeMap::new(),
            routine_versions: BTreeMap::new(),
            device_capabilities: BTreeMap::new(),
            desktop_leases: BTreeMap::new(),
            migration_manifests: BTreeMap::new(),
            legacy_source_index: BTreeMap::new(),
            scheduler_handovers: BTreeMap::new(),
        }
    }
}

impl AssistantBotDatabase {
    pub fn routine_version_key(routine_id: &str, version: u64) -> String {
        format!("{routine_id}@v{version}")
    }

    pub fn legacy_index_key(
        scope_key: &str,
        source_device_id: &str,
        legacy_key: &LegacyAssistantKey,
    ) -> String {
        let key_part = match legacy_key {
            LegacyAssistantKey::BuiltIn => "builtin".to_string(),
            LegacyAssistantKey::Named { assistant_id } => format!("named:{assistant_id}"),
        };
        format!("{scope_key}|{source_device_id}|{key_part}")
    }
}

/// Thread-safe, crash-safe file-backed store for Assistant Bot data.
#[derive(Clone)]
pub struct AssistantBotStore {
    root_dir: PathBuf,
    state_path: PathBuf,
    lock_path: PathBuf,
    inner: Arc<RwLock<AssistantBotDatabase>>,
}

impl AssistantBotStore {
    /// Open or initialize the Assistant Bot store under `root_dir` for `local_device_id`.
    pub fn open(root_dir: impl AsRef<Path>, local_device_id: impl Into<String>) -> Result<Self> {
        let root_dir = root_dir.as_ref().to_path_buf();
        fs::create_dir_all(&root_dir).with_context(|| {
            format!(
                "failed to create assistant bot store directory '{}'",
                root_dir.display()
            )
        })?;

        let state_path = root_dir.join("assistant_bot_state.json");
        let lock_path = root_dir.join("assistant_bot_state.lock");
        let local_device_id = local_device_id.into();

        let mut db = if state_path.exists() {
            let raw = fs::read_to_string(&state_path).with_context(|| {
                format!(
                    "failed to read assistant bot state '{}'",
                    state_path.display()
                )
            })?;
            serde_json::from_str::<AssistantBotDatabase>(&raw).with_context(|| {
                format!(
                    "failed to parse assistant bot state '{}'",
                    state_path.display()
                )
            })?
        } else {
            AssistantBotDatabase::default()
        };

        if db.local_device_id.is_empty() && !local_device_id.is_empty() {
            db.local_device_id = local_device_id;
        }

        Ok(Self {
            root_dir,
            state_path,
            lock_path,
            inner: Arc::new(RwLock::new(db)),
        })
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn state_path(&self) -> &Path {
        &self.state_path
    }

    pub fn staging_dir(&self) -> PathBuf {
        self.root_dir.join("migration_staging")
    }

    /// Execute a read-only closure over a consistent in-memory snapshot.
    pub fn read<T>(&self, f: impl FnOnce(&AssistantBotDatabase) -> T) -> T {
        let guard = self.inner.read().unwrap_or_else(|p| p.into_inner());
        f(&guard)
    }

    /// Execute an atomic read-modify-write transaction persisted via lock + fsync + atomic rename.
    pub fn write<T>(&self, f: impl FnOnce(&mut AssistantBotDatabase) -> Result<T>) -> Result<T> {
        let lock_file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&self.lock_path)
            .with_context(|| format!("failed to open lock file '{}'", self.lock_path.display()))?;
        lock_file
            .lock_exclusive()
            .with_context(|| "failed to acquire assistant bot store lock")?;

        let mut guard = self.inner.write().unwrap_or_else(|p| p.into_inner());
        let mut working = guard.clone();
        let outcome = f(&mut working)?;
        working.revision = working.revision.saturating_add(1);
        atomic_write_json(&self.state_path, &working)?;
        *guard = working;

        let _ = lock_file.unlock();
        Ok(outcome)
    }

    /// Reload state from disk (used in crash/restart recovery tests and multi-process sync).
    pub fn reload_from_disk(&self) -> Result<()> {
        let lock_file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&self.lock_path)?;
        lock_file.lock_shared()?;
        if self.state_path.exists() {
            let raw = fs::read_to_string(&self.state_path)?;
            let parsed: AssistantBotDatabase = serde_json::from_str(&raw)?;
            let mut guard = self.inner.write().unwrap_or_else(|p| p.into_inner());
            *guard = parsed;
        }
        let _ = lock_file.unlock();
        Ok(())
    }

    /// Snapshot of currently persisted revision.
    pub fn revision(&self) -> u64 {
        self.read(|db| db.revision)
    }

    /// Export a read-only copy of the database for diagnostics or backup.
    pub fn snapshot(&self) -> AssistantBotDatabase {
        self.read(Clone::clone)
    }

    /// Look up the latest routine version number for `routine_id`.
    pub fn latest_routine_version(&self, routine_id: &str) -> Option<VersionedRoutineDefinition> {
        self.read(|db| {
            db.routine_versions
                .values()
                .filter(|r| r.routine_id == routine_id)
                .max_by_key(|r| r.version)
                .cloned()
        })
    }

    /// List all pending outbound deliveries grouped by notification ID.
    pub fn pending_deliveries_by_notification(
        &self,
    ) -> HashMap<String, Vec<OutboundDeliveryRecord>> {
        self.read(|db| {
            let mut map: HashMap<String, Vec<OutboundDeliveryRecord>> = HashMap::new();
            for delivery in db.outbound_deliveries.values() {
                if matches!(
                    delivery.state,
                    DeliveryAttemptState::Pending | DeliveryAttemptState::Retrying
                ) {
                    map.entry(delivery.notification_id.clone())
                        .or_default()
                        .push(delivery.clone());
                }
            }
            map
        })
    }
}

/// Write JSON atomically via sibling temp file + `sync_all` + `rename`.
pub(crate) fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("state"),
        uuid::Uuid::new_v4().simple()
    );
    let tmp_path = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(tmp_name);

    let payload = serde_json::to_vec_pretty(value)
        .map_err(|e| anyhow!("failed to serialize assistant bot JSON: {e}"))?;
    {
        let mut f = File::create(&tmp_path)
            .with_context(|| format!("failed to create temp file '{}'", tmp_path.display()))?;
        f.write_all(&payload)?;
        f.sync_all()?;
    }
    fs::rename(&tmp_path, path).with_context(|| {
        format!(
            "failed to atomically replace '{}' from '{}'",
            path.display(),
            tmp_path.display()
        )
    })?;
    Ok(())
}

pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
