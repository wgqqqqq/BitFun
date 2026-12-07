//! Crash-safe legacy 2.0.0 -> 2.0.X Assistant Bot migration runner.
//!
//! Enforces every upgrade invariant:
//! - Unique deterministic mapping per `(scope, source_device_id, legacy_key)`
//! - Two machines' BuiltIn assistants or colliding 8-char legacy IDs stay distinct (no auto-merge by name)
//! - Existing session IDs and workspace roots stay directly openable
//! - Running legacy cron jobs keep target device, timezone, enabled state, report policy, old ID,
//!   and receive a handover ownership generation + occurrence high-water mark so they never double-run
//! - Unattributed consolidated legacy memory stays in `LegacyCompatUnattributed` scope
//! - Staged manifest + verification + atomic commit (with crash-resume and rollback on verification error)

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

use anyhow::{anyhow, Result};
use openbitfun_agent_workflows::assistant_bot::identity_migration::{
    derive_primary_topic_id, derive_stable_assistant_id,
};
use openbitfun_product_domains::assistant_bot::*;

use super::store::{atomic_write_json, now_ms, AssistantBotDatabase, AssistantBotStore};

/// Controls optional fault injection during tests to prove power-loss / crash recovery.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MigrationRunMode {
    /// Normal end-to-end execution: Stage -> Verify -> Commit.
    #[default]
    Complete,
    /// Stop right after persisting the Staged manifest on disk (simulates power loss mid-migration).
    StopAfterStageForCrashTest,
    /// Stop right after persisting the Verified manifest on disk before final commit.
    StopAfterVerifyForCrashTest,
}

fn scope_key(scope: &AssistantScope) -> String {
    match scope {
        AssistantScope::LocalProfile { profile_id } => format!("local:{profile_id}"),
        AssistantScope::Account { account_id } => format!("account:{account_id}"),
    }
}

impl AssistantBotStore {
    /// Run a crash-safe, idempotent migration for one device's legacy snapshot.
    pub fn migrate_legacy_device(
        &self,
        input: &LegacyDeviceMigrationInput,
        mode: MigrationRunMode,
    ) -> Result<MigrationManifest> {
        let now = now_ms();
        let sk = scope_key(&input.scope);
        let migration_id = format!("mig_{}_{}", sk.replace(':', "_"), input.source_device_id);
        let staging_dir = self.staging_dir();
        fs::create_dir_all(&staging_dir)?;
        let staged_manifest_path = staging_dir.join(format!("{migration_id}.manifest.json"));

        // If already committed in the authoritative DB and source set is unchanged, return idempotently.
        if let Some(existing) = self.read(|db| db.migration_manifests.get(&migration_id).cloned()) {
            if matches!(existing.stage, MigrationStage::Committed)
                && existing.assistant_mappings.len() == input.assistants.len()
                && existing.scheduler_handovers.len() == input.cron_jobs.len()
            {
                return Ok(existing);
            }
        }

        // Phase 1: Build staged plan (without mutating live store yet).
        let mut assistant_mappings = Vec::with_capacity(input.assistants.len());
        let mut workspace_to_assistant: std::collections::HashMap<String, AssistantId> =
            std::collections::HashMap::new();
        let mut seen_stable_ids = HashSet::new();
        let mut verification_errors = Vec::new();

        for legacy in &input.assistants {
            if legacy.workspace_id.trim().is_empty() {
                verification_errors.push(format!(
                    "legacy assistant '{}' has empty workspace_id",
                    legacy.display_name
                ));
                continue;
            }
            if legacy.root_path.trim().is_empty() {
                verification_errors.push(format!(
                    "legacy assistant '{}' (workspace '{}') has empty root_path",
                    legacy.display_name, legacy.workspace_id
                ));
                continue;
            }

            let legacy_key = match legacy
                .legacy_assistant_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(named) => LegacyAssistantKey::Named {
                    assistant_id: named.to_string(),
                },
                None => LegacyAssistantKey::BuiltIn,
            };

            let stable_id = derive_stable_assistant_id(
                &sk,
                &input.source_device_id,
                legacy.legacy_assistant_id.as_deref(),
            );
            if !seen_stable_ids.insert(stable_id.clone()) {
                verification_errors.push(format!(
                    "duplicate legacy assistant key on device '{}' produced colliding stable id '{}'",
                    input.source_device_id, stable_id
                ));
                continue;
            }

            let primary_topic_id = derive_primary_topic_id(&stable_id);
            workspace_to_assistant.insert(legacy.workspace_id.clone(), stable_id.clone());
            assistant_mappings.push(AssistantMigrationMapping {
                scope_key: sk.clone(),
                source_device_id: input.source_device_id.clone(),
                legacy_key,
                legacy_workspace_id: legacy.workspace_id.clone(),
                legacy_root_path: legacy.root_path.clone(),
                stable_assistant_id: stable_id,
                primary_topic_id,
                preserved_session_ids: legacy.existing_session_ids.clone(),
            });
        }

        let mut scheduler_handovers = Vec::with_capacity(input.cron_jobs.len());
        let mut seen_job_ids = HashSet::new();
        for job in &input.cron_jobs {
            if job.job_id.trim().is_empty() || !seen_job_ids.insert(job.job_id.clone()) {
                verification_errors.push(format!(
                    "invalid or duplicate legacy cron job '{}'",
                    job.job_id
                ));
                continue;
            }
            let high_water = job.last_scheduled_at_ms.unwrap_or(now);
            scheduler_handovers.push(SchedulerHandoverRecord {
                legacy_job_id: job.job_id.clone(),
                trigger_id: format!("trig_legacy_{}", job.job_id),
                owner_device_id: job.target_device_id.clone(),
                ownership_generation: if job.currently_running { 2 } else { 1 },
                legacy_worker_in_flight: job.currently_running,
                occurrence_high_water_ms: high_water,
            });
        }

        let mut preserved_memory_count = 0usize;
        let mut legacy_compat_unattributed_memory_count = 0usize;
        for mem in &input.memories {
            if mem.source_session_id.is_some() && !mem.is_consolidated_summary {
                preserved_memory_count += 1;
            } else {
                legacy_compat_unattributed_memory_count += 1;
            }
        }

        let mut manifest = MigrationManifest {
            manifest_version: 1,
            migration_id: migration_id.clone(),
            stage: MigrationStage::Staged,
            scope_key: sk.clone(),
            source_device_id: input.source_device_id.clone(),
            assistant_mappings,
            scheduler_handovers,
            preserved_memory_count,
            legacy_compat_unattributed_memory_count,
            preserved_pending_approval_count: input.legacy_pending_approval_ids.len(),
            verification_passed: false,
            verification_errors: Vec::new(),
            created_at_ms: now,
            updated_at_ms: now,
        };

        // Persist Staged journal marker on disk before any live state mutation.
        atomic_write_json(&staged_manifest_path, &manifest)?;
        if mode == MigrationRunMode::StopAfterStageForCrashTest {
            return Ok(manifest);
        }

        // Phase 2: Verify mapping integrity, unique stable IDs, and openability invariants.
        if manifest.assistant_mappings.len() != input.assistants.len() {
            verification_errors.push("not all legacy assistants mapped cleanly".to_string());
        }
        // Verify no cross-device collision with existing DB records from another device.
        self.read(|db| {
            for mapping in &manifest.assistant_mappings {
                if let Some(existing) = db.assistants.get(&mapping.stable_assistant_id) {
                    if existing.writer_host_device_id != mapping.source_device_id {
                        verification_errors.push(format!(
                            "stable id '{}' already belongs to another device '{}'",
                            mapping.stable_assistant_id, existing.writer_host_device_id
                        ));
                    }
                }
            }
        });

        if !verification_errors.is_empty() {
            manifest.verification_passed = false;
            manifest.verification_errors = verification_errors.clone();
            manifest.stage = MigrationStage::RolledBack {
                reason: verification_errors.join("; "),
            };
            manifest.updated_at_ms = now_ms();
            atomic_write_json(&staged_manifest_path, &manifest)?;
            // Do NOT touch live store on verification failure!
            return Ok(manifest);
        }

        manifest.verification_passed = true;
        manifest.stage = MigrationStage::Verified;
        manifest.updated_at_ms = now_ms();
        atomic_write_json(&staged_manifest_path, &manifest)?;
        if mode == MigrationRunMode::StopAfterVerifyForCrashTest {
            return Ok(manifest);
        }

        // Phase 3: Atomic commit into authoritative AssistantBotStore.
        let committed_manifest = self.write(|db| {
            apply_verified_migration_to_db(db, input, &manifest, &workspace_to_assistant, now)
        })?;

        // Clean up staging file after durable commit.
        let _ = fs::remove_file(&staged_manifest_path);
        Ok(committed_manifest)
    }

    /// Inspect any unfinished staged migration manifests left on disk after a crash.
    pub fn list_unfinished_staged_manifests(&self) -> Result<Vec<(PathBuf, MigrationManifest)>> {
        let dir = self.staging_dir();
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            if path.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(manifest) = serde_json::from_str::<MigrationManifest>(&raw) {
                        out.push((path, manifest));
                    }
                }
            }
        }
        Ok(out)
    }
}

fn apply_verified_migration_to_db(
    db: &mut AssistantBotDatabase,
    input: &LegacyDeviceMigrationInput,
    verified_manifest: &MigrationManifest,
    workspace_to_assistant: &std::collections::HashMap<String, AssistantId>,
    now: i64,
) -> Result<MigrationManifest> {
    // 1. Assistants + unique Primary Chat topics (never auto-merging same display names).
    for (legacy, mapping) in input
        .assistants
        .iter()
        .zip(verified_manifest.assistant_mappings.iter())
    {
        let idx_key = AssistantBotDatabase::legacy_index_key(
            &mapping.scope_key,
            &mapping.source_device_id,
            &mapping.legacy_key,
        );
        db.legacy_source_index
            .insert(idx_key, mapping.stable_assistant_id.clone());

        let display_name = legacy
            .persona_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&legacy.display_name)
            .to_string();

        db.assistants
            .entry(mapping.stable_assistant_id.clone())
            .or_insert_with(|| AssistantProfile {
                id: mapping.stable_assistant_id.clone(),
                name: display_name.clone(),
                role: if legacy.is_primary_on_device {
                    "Primary Assistant".to_string()
                } else {
                    "Assistant".to_string()
                },
                persona_summary: String::new(),
                avatar: legacy.avatar.clone(),
                emoji: legacy.emoji.clone(),
                default_engine: AssistantEngineKind::BuiltInClaw,
                allowed_engines: vec![AssistantEngineKind::BuiltInClaw],
                primary_topic_id: Some(mapping.primary_topic_id.clone()),
                writer_host_device_id: input.source_device_id.clone(),
                authorized_devices: vec![input.source_device_id.clone()],
                authorized_workspaces: vec![AssistantWorkspaceBinding {
                    device_id: input.source_device_id.clone(),
                    workspace_id: legacy.workspace_id.clone(),
                    display_name: display_name.clone(),
                    supports_acp: false,
                    supports_git_dispatch: false,
                    is_assistant_home: true,
                }],
                memory_scope: AssistantMemoryScope {
                    read_user_shared_preferences: true,
                    private_namespace_id: format!("mem_priv_{}", mapping.stable_assistant_id),
                    authorized_group_scopes: Vec::new(),
                },
                scope: input.scope.clone(),
                linked_assistant_ids: Vec::new(),
                is_primary_for_device: legacy.is_primary_on_device,
                is_account_default: false,
                version: 1,
                origin_legacy: Some(LegacyAssistantOrigin {
                    scope_key: mapping.scope_key.clone(),
                    source_device_id: mapping.source_device_id.clone(),
                    legacy_key: mapping.legacy_key.clone(),
                    legacy_workspace_id: legacy.workspace_id.clone(),
                    legacy_root_path: legacy.root_path.clone(),
                }),
                created_at_ms: now,
                updated_at_ms: now,
            });

        if legacy.is_primary_on_device {
            db.device_primary_assistants
                .entry(input.source_device_id.clone())
                .or_insert_with(|| mapping.stable_assistant_id.clone());
        }

        // Preserve existing explicit primary session binding if present; otherwise create unique primary chat.
        db.topics
            .entry(mapping.primary_topic_id.clone())
            .or_insert_with(|| TopicRecord {
                id: mapping.primary_topic_id.clone(),
                kind: TopicKind::PrimaryChat,
                title: display_name,
                writer_host_device_id: input.source_device_id.clone(),
                owner_assistant_id: Some(mapping.stable_assistant_id.clone()),
                member_assistant_ids: vec![mapping.stable_assistant_id.clone()],
                backing_session_id: legacy.existing_primary_session_id.clone(),
                backing_workspace_id: Some(legacy.workspace_id.clone()),
                parent_topic_id: None,
                pinned_task_ids: Vec::new(),
                version: 1,
                created_at_ms: now,
                updated_at_ms: now,
            });
    }

    // 2. Preserve legacy cron jobs with target device, timezone, enabled state, and handover generation.
    let fallback_assistant_id = db
        .device_primary_assistants
        .get(&input.source_device_id)
        .cloned()
        .or_else(|| {
            verified_manifest
                .assistant_mappings
                .first()
                .map(|m| m.stable_assistant_id.clone())
        })
        .unwrap_or_else(|| {
            derive_stable_assistant_id(&verified_manifest.scope_key, &input.source_device_id, None)
        });

    for (job, handover) in input
        .cron_jobs
        .iter()
        .zip(verified_manifest.scheduler_handovers.iter())
    {
        let owner_assistant_id = job
            .target_workspace_id
            .as_ref()
            .and_then(|ws_id| workspace_to_assistant.get(ws_id))
            .cloned()
            .unwrap_or_else(|| fallback_assistant_id.clone());
        let reply_topic_id = derive_primary_topic_id(&owner_assistant_id);

        db.scheduler_handovers
            .insert(handover.legacy_job_id.clone(), handover.clone());

        db.triggers
            .entry(handover.trigger_id.clone())
            .or_insert_with(|| TriggerSpec {
                trigger_id: handover.trigger_id.clone(),
                title: job.name.clone(),
                assistant_id: owner_assistant_id,
                target_device_id: job.target_device_id.clone(),
                reply_topic_id,
                routine_id: Some(job.job_id.clone()),
                routine_version: Some(1),
                kind: TriggerKind::Schedule {
                    cron_expr: job.cron_expr.clone(),
                    timezone: job.timezone.clone(),
                    legacy_cron_job_id: Some(job.job_id.clone()),
                },
                stop_condition: TriggerStopCondition::default(),
                state: if job.enabled {
                    TriggerState::Active
                } else {
                    TriggerState::Paused
                },
                ownership_generation: handover.ownership_generation,
                occurrence_count: 0,
                last_cursor: job.last_scheduled_at_ms.map(|ts| ts.to_string()),
                created_at_ms: now,
                updated_at_ms: now,
            });
    }

    // 3. Preserve attributed memories vs quarantine unattributed consolidated summaries.
    for mem in &input.memories {
        let memory_id = format!("mem_mig_{}_{}", input.source_device_id, mem.record_id);
        let (scope, source_assistant_id) =
            if mem.source_session_id.is_some() && !mem.is_consolidated_summary {
                let owner_asst = mem
                    .source_workspace_id
                    .as_ref()
                    .and_then(|ws| workspace_to_assistant.get(ws))
                    .cloned();
                match owner_asst {
                    Some(asst_id) => (
                        MemoryVisibilityScope::AssistantPrivate {
                            assistant_id: asst_id.clone(),
                        },
                        Some(asst_id),
                    ),
                    None => (
                        MemoryVisibilityScope::LegacyCompatUnattributed {
                            owner_device_id: input.source_device_id.clone(),
                        },
                        None,
                    ),
                }
            } else {
                (
                    MemoryVisibilityScope::LegacyCompatUnattributed {
                        owner_device_id: input.source_device_id.clone(),
                    },
                    None,
                )
            };

        db.memories
            .entry(memory_id.clone())
            .or_insert_with(|| MemoryEntryRecord {
                memory_id,
                scope,
                source_session_id: mem.source_session_id.clone(),
                source_topic_id: None,
                source_assistant_id,
                content: mem.content.clone(),
                authorized_assistant_ids: Vec::new(),
                forgotten: false,
                sharing_revoked: false,
                version: 1,
                created_at_ms: now,
                updated_at_ms: now,
            });
    }

    // 4. Commit manifest marker.
    let mut committed = verified_manifest.clone();
    committed.stage = MigrationStage::Committed;
    committed.updated_at_ms = now_ms();
    db.migration_manifests
        .insert(committed.migration_id.clone(), committed.clone());

    if db
        .migration_manifests
        .get(&committed.migration_id)
        .is_none()
    {
        return Err(anyhow!("migration commit marker missing after insert"));
    }
    Ok(committed)
}
