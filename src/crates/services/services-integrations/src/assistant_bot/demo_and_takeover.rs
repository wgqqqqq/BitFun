//! Demonstration learning (recordings -> editable Skill drafts -> versioned routines)
//! and execution host capability registry + physical desktop input takeover.

use anyhow::{anyhow, Result};
use openbitfun_agent_workflows::assistant_bot::engine_and_takeover::{
    evaluate_desktop_lease_acquire, is_automated_desktop_input_permitted, sanitize_demo_login_step,
    DesktopLeaseDecision,
};
use openbitfun_product_domains::assistant_bot::*;

use super::store::{now_ms, AssistantBotDatabase, AssistantBotStore};

impl AssistantBotStore {
    // ── Demonstration learning & versioned routines ─────────────────────────

    pub fn start_demo_recording(
        &self,
        device_id: impl Into<String>,
        title: impl Into<String>,
        allowed_scopes: Vec<String>,
    ) -> Result<DemoRecordingSession> {
        let now = now_ms();
        let rec = DemoRecordingSession {
            recording_id: format!("rec_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]),
            device_id: device_id.into(),
            title: title.into(),
            allowed_scopes,
            status: DemoRecordingStatus::Recording,
            steps: Vec::new(),
            started_at_ms: now,
            stopped_at_ms: None,
        };
        self.write(|db| {
            db.demo_recordings
                .insert(rec.recording_id.clone(), rec.clone());
            Ok(rec)
        })
    }

    /// Record a step inside an active demonstration session:
    /// - Enforces `allowed_scopes` when configured.
    /// - Rejects raw secrets on login steps (requires vault `credential_ref_id`).
    pub fn record_demo_step(
        &self,
        recording_id: &str,
        mut step: DemoStep,
        contains_raw_secret: bool,
    ) -> Result<DemoRecordingSession> {
        if step.kind == DemoStepKind::CredentialLogin || contains_raw_secret {
            let clean_ref =
                sanitize_demo_login_step(step.credential_ref_id.as_deref(), contains_raw_secret)
                    .map_err(|e| anyhow!(e))?;
            step.credential_ref_id = Some(clean_ref);
        }

        let now = now_ms();
        self.write(|db| {
            let rec = db
                .demo_recordings
                .get_mut(recording_id)
                .ok_or_else(|| anyhow!("demo recording '{recording_id}' not found"))?;
            if rec.status != DemoRecordingStatus::Recording {
                return Err(anyhow!("demo recording '{recording_id}' is not active"));
            }
            if !rec.allowed_scopes.is_empty()
                && !rec
                    .allowed_scopes
                    .iter()
                    .any(|s| s == &step.target_app_or_origin)
            {
                return Err(anyhow!(
                    "step target '{}' is outside recording allowed scopes",
                    step.target_app_or_origin
                ));
            }
            if step.step_id.is_empty() {
                step.step_id = format!("step_{}", rec.steps.len() + 1);
            }
            step.order = (rec.steps.len() as u32) + 1;
            step.recorded_at_ms = now;
            rec.steps.push(step);
            Ok(rec.clone())
        })
    }

    pub fn stop_demo_recording(&self, recording_id: &str) -> Result<DemoRecordingSession> {
        let now = now_ms();
        self.write(|db| {
            let rec = db
                .demo_recordings
                .get_mut(recording_id)
                .ok_or_else(|| anyhow!("demo recording '{recording_id}' not found"))?;
            rec.status = DemoRecordingStatus::Stopped;
            rec.stopped_at_ms = Some(now);
            Ok(rec.clone())
        })
    }

    /// Delete an erroneous step during review before synthesizing a Skill draft.
    pub fn delete_demo_step(
        &self,
        recording_id: &str,
        step_id: &str,
    ) -> Result<DemoRecordingSession> {
        self.write(|db| {
            let rec = db
                .demo_recordings
                .get_mut(recording_id)
                .ok_or_else(|| anyhow!("demo recording '{recording_id}' not found"))?;
            let step = rec
                .steps
                .iter_mut()
                .find(|s| s.step_id == step_id)
                .ok_or_else(|| anyhow!("step '{step_id}' not found"))?;
            step.deleted_by_user = true;
            Ok(rec.clone())
        })
    }

    /// Synthesize a parameterized editable `SkillDraft` from a stopped demonstration recording.
    pub fn synthesize_skill_draft_from_recording(
        &self,
        recording_id: &str,
        parameters: Vec<SkillDraftParameter>,
    ) -> Result<SkillDraft> {
        let now = now_ms();
        self.write(|db| {
            let rec = db
                .demo_recordings
                .get_mut(recording_id)
                .ok_or_else(|| anyhow!("demo recording '{recording_id}' not found"))?;

            let mut steps = Vec::new();
            let mut order = 1u32;
            for raw in rec.steps.iter().filter(|s| !s.deleted_by_user) {
                steps.push(SkillDraftStep {
                    step_id: raw.step_id.clone(),
                    order,
                    kind: raw.kind,
                    title: raw.description.clone(),
                    instruction: raw
                        .command_or_selector
                        .clone()
                        .unwrap_or_else(|| raw.description.clone()),
                    credential_ref_id: raw.credential_ref_id.clone(),
                    requires_approval: raw.is_external_write,
                    is_external_write: raw.is_external_write,
                    condition: None,
                    on_failure: raw.failure_branch.clone(),
                });
                order += 1;
            }
            rec.status = DemoRecordingStatus::ConvertedToDraft;

            let draft = SkillDraft {
                draft_id: format!("draft_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]),
                title: rec.title.clone(),
                source_recording_id: Some(rec.recording_id.clone()),
                source_run_id: None,
                parameters,
                steps,
                // Demonstration approval never auto-grants persistent execution permissions.
                persistent_grant_approved: false,
                dry_run_passed: false,
                created_at_ms: now,
                updated_at_ms: now,
            };
            db.skill_drafts
                .insert(draft.draft_id.clone(), draft.clone());
            Ok(draft)
        })
    }

    /// Record dry-run verification and explicit persistent permission grant on a draft.
    pub fn update_skill_draft(
        &self,
        draft_id: &str,
        steps: Option<Vec<SkillDraftStep>>,
        dry_run_passed: Option<bool>,
        persistent_grant_approved: Option<bool>,
    ) -> Result<SkillDraft> {
        let now = now_ms();
        self.write(|db| {
            let draft = db
                .skill_drafts
                .get_mut(draft_id)
                .ok_or_else(|| anyhow!("skill draft '{draft_id}' not found"))?;
            if let Some(new_steps) = steps {
                draft.steps = new_steps;
            }
            if let Some(passed) = dry_run_passed {
                draft.dry_run_passed = passed;
            }
            if let Some(grant) = persistent_grant_approved {
                draft.persistent_grant_approved = grant;
            }
            draft.updated_at_ms = now;
            Ok(draft.clone())
        })
    }

    /// Publish an immutable `VersionedRoutineDefinition` from a verified `SkillDraft`.
    /// Publishing an update to an existing `routine_id` mints `version + 1` so in-flight runs
    /// continue using their pinned start version.
    pub fn publish_routine_version(
        &self,
        draft_id: &str,
        routine_id: Option<String>,
        assistant_id: AssistantId,
        reply_topic_id: String,
        granted_permissions: Vec<String>,
        trigger: Option<TriggerSpec>,
    ) -> Result<VersionedRoutineDefinition> {
        let now = now_ms();
        self.write(|db| {
            let draft = db
                .skill_drafts
                .get(draft_id)
                .ok_or_else(|| anyhow!("skill draft '{draft_id}' not found"))?
                .clone();
            if !draft.dry_run_passed {
                return Err(anyhow!(
                    "skill draft '{draft_id}' must pass dry-run preview before enabling"
                ));
            }
            if !draft.persistent_grant_approved {
                return Err(anyhow!(
                    "skill draft '{draft_id}' requires explicit persistent permission grant"
                ));
            }

            let rid = routine_id.unwrap_or_else(|| {
                format!("rout_{}", &uuid::Uuid::new_v4().simple().to_string()[..16])
            });
            let next_version = db
                .routine_versions
                .values()
                .filter(|r| r.routine_id == rid)
                .map(|r| r.version)
                .max()
                .unwrap_or(0)
                + 1;

            let trigger_with_ver = trigger.map(|mut t| {
                t.routine_id = Some(rid.clone());
                t.routine_version = Some(next_version);
                db.triggers.insert(t.trigger_id.clone(), t.clone());
                t
            });

            let def = VersionedRoutineDefinition {
                routine_id: rid.clone(),
                version: next_version,
                title: draft.title,
                assistant_id,
                reply_topic_id,
                parameters: draft.parameters,
                steps: draft.steps,
                granted_permissions,
                trigger: trigger_with_ver,
                paused: false,
                revoked: false,
                created_at_ms: now,
            };
            let key = AssistantBotDatabase::routine_version_key(&rid, next_version);
            db.routine_versions.insert(key, def.clone());
            Ok(def)
        })
    }

    pub fn get_routine_version(
        &self,
        routine_id: &str,
        version: u64,
    ) -> Option<VersionedRoutineDefinition> {
        let key = AssistantBotDatabase::routine_version_key(routine_id, version);
        self.read(|db| db.routine_versions.get(&key).cloned())
    }

    // ── Execution host capabilities & physical desktop takeover ─────────────

    pub fn register_device_capabilities(
        &self,
        mut caps: DeviceExecutionCapabilities,
    ) -> Result<DeviceExecutionCapabilities> {
        caps.updated_at_ms = now_ms();
        self.write(|db| {
            db.device_capabilities
                .insert(caps.device_id.clone(), caps.clone());
            Ok(caps)
        })
    }

    pub fn list_device_capabilities(&self) -> Vec<DeviceExecutionCapabilities> {
        self.read(|db| db.device_capabilities.values().cloned().collect())
    }

    /// Acquire physical desktop keyboard/mouse control on `device_id`.
    /// Isolated workspaces / browser contexts are allowed concurrently without contending.
    pub fn acquire_desktop_input_lease(
        &self,
        device_id: &str,
        run_id: &str,
        uses_shared_physical_desktop: bool,
    ) -> Result<(DesktopLeaseDecision, DesktopInputLease)> {
        let now = now_ms();
        self.write(|db| {
            let lease = db
                .desktop_leases
                .entry(device_id.to_string())
                .or_insert_with(|| DesktopInputLease {
                    device_id: device_id.to_string(),
                    holder_run_id: None,
                    lease_generation: 0,
                    human_takeover_active: false,
                    takeover_reason: None,
                    updated_at_ms: now,
                });

            let decision = evaluate_desktop_lease_acquire(
                lease.holder_run_id.as_deref(),
                lease.lease_generation,
                lease.human_takeover_active,
                run_id,
                uses_shared_physical_desktop,
            );
            if let DesktopLeaseDecision::Granted { new_generation } = decision {
                lease.holder_run_id = Some(run_id.to_string());
                lease.lease_generation = new_generation;
                lease.updated_at_ms = now;
            }
            Ok((decision, lease.clone()))
        })
    }

    /// Trigger immediate human takeover on `device_id`: revokes automated input immediately.
    pub fn trigger_human_desktop_takeover(
        &self,
        device_id: &str,
        reason: impl Into<String>,
    ) -> Result<DesktopInputLease> {
        let now = now_ms();
        self.write(|db| {
            let lease = db
                .desktop_leases
                .entry(device_id.to_string())
                .or_insert_with(|| DesktopInputLease {
                    device_id: device_id.to_string(),
                    holder_run_id: None,
                    lease_generation: 0,
                    human_takeover_active: false,
                    takeover_reason: None,
                    updated_at_ms: now,
                });
            lease.holder_run_id = None;
            lease.human_takeover_active = true;
            lease.lease_generation = lease.lease_generation.saturating_add(1);
            lease.takeover_reason = Some(reason.into());
            lease.updated_at_ms = now;
            Ok(lease.clone())
        })
    }

    /// Check whether an automated input event from `run_id` at `lease_generation` is still allowed.
    pub fn is_desktop_input_permitted(
        &self,
        device_id: &str,
        run_id: &str,
        lease_generation: u64,
    ) -> bool {
        self.read(|db| {
            let Some(lease) = db.desktop_leases.get(device_id) else {
                return false;
            };
            is_automated_desktop_input_permitted(
                lease.holder_run_id.as_deref(),
                lease.lease_generation,
                lease.human_takeover_active,
                run_id,
                lease_generation,
            )
        })
    }

    /// Explicitly hand desktop control back from human to automation (requires subsequent lease acquisition).
    pub fn clear_human_desktop_takeover(&self, device_id: &str) -> Result<DesktopInputLease> {
        let now = now_ms();
        self.write(|db| {
            let lease = db
                .desktop_leases
                .entry(device_id.to_string())
                .or_insert_with(|| DesktopInputLease {
                    device_id: device_id.to_string(),
                    holder_run_id: None,
                    lease_generation: 0,
                    human_takeover_active: false,
                    takeover_reason: None,
                    updated_at_ms: now,
                });
            lease.human_takeover_active = false;
            lease.takeover_reason = None;
            lease.updated_at_ms = now;
            Ok(lease.clone())
        })
    }
}
