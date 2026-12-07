//! Contacts, primary chat convergence, group routing, delegation, handoff, runs, and artifacts.

use anyhow::{anyhow, Result};
use openbitfun_agent_workflows::assistant_bot::engine_and_takeover::{
    resolve_run_engine, RunEngineChoice,
};
use openbitfun_agent_workflows::assistant_bot::identity_migration::{
    derive_primary_topic_id, sha256_hex,
};
use openbitfun_agent_workflows::assistant_bot::routing::{
    evaluate_worker_report, filter_handoff_artifacts, route_topic_message, RouteDecision,
    RouteRequest, WorkerReportOutcome,
};
use openbitfun_product_domains::assistant_bot::*;

use super::store::{now_ms, AssistantBotStore};

/// Result of sending a message into a topic.
#[derive(Debug, Clone)]
pub struct SendMessageOutcome {
    pub message: TopicMessage,
    pub deduplicated: bool,
    pub route_decision: RouteDecision,
    pub task: Option<TaskRecord>,
}

/// Result of attempting to start a run on a target device.
#[derive(Debug, Clone)]
pub enum StartRunOutcome {
    Started(RunRecord),
    WaitingForDevice {
        task: TaskRecord,
        device_id: String,
        reason: String,
    },
}

/// Result of submitting a worker's completion/report event.
#[derive(Debug, Clone)]
pub struct RunReportResult {
    pub outcome: WorkerReportOutcome,
    pub run: RunRecord,
    pub task: TaskRecord,
    pub reply_message: Option<TopicMessage>,
}

/// Request to send a message to a topic (primary, direct, group, or side topic).
#[derive(Debug, Clone)]
pub struct SendTopicMessageInput {
    pub topic_id: String,
    pub client_message_id: Option<String>,
    pub sender: TopicMessageSender,
    pub body: String,
    pub mentions: Vec<AssistantId>,
    pub intent: MessageTaskIntent,
    pub target_device_id: Option<String>,
    pub completion_criteria: Option<String>,
    /// Optional lightweight decision model suggestion for unmentioned group messages.
    pub decision_model_choice: Option<AssistantId>,
    /// Currently online assistant IDs (from fleet presence).
    pub online_assistant_ids: Vec<AssistantId>,
}

fn to_engine_choice(engine: &AssistantEngineKind) -> RunEngineChoice {
    match engine {
        AssistantEngineKind::BuiltInClaw => RunEngineChoice::BuiltInClaw,
        AssistantEngineKind::AcpAgent { agent_id, .. } => RunEngineChoice::AcpAgent {
            agent_id: agent_id.clone(),
        },
    }
}

impl AssistantBotStore {
    /// List all assistant contacts currently known by this store.
    pub fn list_assistants(&self) -> Vec<AssistantProfile> {
        self.read(|db| db.assistants.values().cloned().collect())
    }

    pub fn get_assistant(&self, assistant_id: &str) -> Option<AssistantProfile> {
        self.read(|db| db.assistants.get(assistant_id).cloned())
    }

    /// Resolve the default entry assistant for `device_id`:
    /// prefers explicit account default if set, otherwise preserves this device's own primary assistant.
    pub fn resolve_primary_assistant(&self, device_id: &str) -> Option<AssistantProfile> {
        self.read(|db| {
            if let Some(id) = db.device_primary_assistants.get(device_id) {
                if let Some(profile) = db.assistants.get(id) {
                    return Some(profile.clone());
                }
            }
            if let Some(id) = db.account_default_assistant_id.as_ref() {
                if let Some(profile) = db.assistants.get(id) {
                    return Some(profile.clone());
                }
            }
            db.assistants
                .values()
                .find(|a| a.is_primary_for_device && a.writer_host_device_id == device_id)
                .or_else(|| db.assistants.values().next())
                .cloned()
        })
    }

    /// Create a new assistant contact and eagerly bind its unique primary chat topic.
    pub fn create_assistant(
        &self,
        mut profile: AssistantProfile,
    ) -> Result<(AssistantProfile, TopicRecord)> {
        let now = now_ms();
        if profile.id.trim().is_empty() {
            let material = format!(
                "asst:new:{}:{}:{}",
                profile.writer_host_device_id,
                profile.name,
                uuid::Uuid::new_v4()
            );
            profile.id = format!("asst_{}", &sha256_hex(material.as_bytes())[..24]);
        }
        let primary_topic_id = profile
            .primary_topic_id
            .clone()
            .unwrap_or_else(|| derive_primary_topic_id(&profile.id));
        profile.primary_topic_id = Some(primary_topic_id.clone());
        if profile.allowed_engines.is_empty() {
            profile.allowed_engines.push(profile.default_engine.clone());
        }
        if profile.memory_scope.private_namespace_id.is_empty() {
            profile.memory_scope.private_namespace_id = format!("mem_priv_{}", profile.id);
        }
        if profile.version == 0 {
            profile.version = 1;
        }
        if profile.created_at_ms == 0 {
            profile.created_at_ms = now;
        }
        profile.updated_at_ms = now;

        self.write(|db| {
            let topic = db
                .topics
                .entry(primary_topic_id.clone())
                .or_insert_with(|| TopicRecord {
                    id: primary_topic_id.clone(),
                    kind: TopicKind::PrimaryChat,
                    title: profile.name.clone(),
                    writer_host_device_id: profile.writer_host_device_id.clone(),
                    owner_assistant_id: Some(profile.id.clone()),
                    member_assistant_ids: vec![profile.id.clone()],
                    backing_session_id: None,
                    backing_workspace_id: profile
                        .authorized_workspaces
                        .iter()
                        .find(|w| w.is_assistant_home)
                        .map(|w| w.workspace_id.clone()),
                    parent_topic_id: None,
                    pinned_task_ids: Vec::new(),
                    version: 1,
                    created_at_ms: now,
                    updated_at_ms: now,
                })
                .clone();

            if profile.is_primary_for_device {
                db.device_primary_assistants
                    .insert(profile.writer_host_device_id.clone(), profile.id.clone());
            }
            if profile.is_account_default {
                db.account_default_assistant_id = Some(profile.id.clone());
            }
            db.assistants.insert(profile.id.clone(), profile.clone());
            Ok((profile, topic))
        })
    }

    /// Optimistically versioned assistant edit. Returns `Ok(Err(conflict))` when `expected_version`
    /// is stale so the caller can preserve the user's unapplied draft.
    pub fn edit_assistant_profile(
        &self,
        edit: AssistantProfileEdit,
    ) -> Result<std::result::Result<AssistantProfile, AssistantProfileConflict>> {
        self.write(|db| {
            let Some(current) = db.assistants.get_mut(&edit.assistant_id) else {
                return Err(anyhow!("assistant '{}' not found", edit.assistant_id));
            };
            if current.version != edit.expected_version {
                return Ok(Err(AssistantProfileConflict {
                    assistant_id: edit.assistant_id.clone(),
                    current_version: current.version,
                    expected_version: edit.expected_version,
                    current_profile: current.clone(),
                    unapplied_edit: edit,
                }));
            }
            if let Some(name) = edit.name {
                current.name = name;
            }
            if let Some(role) = edit.role {
                current.role = role;
            }
            if let Some(persona) = edit.persona_summary {
                current.persona_summary = persona;
            }
            if let Some(default_engine) = edit.default_engine {
                if !current.allowed_engines.contains(&default_engine) {
                    current.allowed_engines.push(default_engine.clone());
                }
                current.default_engine = default_engine;
            }
            if let Some(allowed) = edit.allowed_engines {
                current.allowed_engines = allowed;
            }
            if let Some(devices) = edit.authorized_devices {
                current.authorized_devices = devices;
            }
            if let Some(workspaces) = edit.authorized_workspaces {
                current.authorized_workspaces = workspaces;
            }
            if let Some(mem_scope) = edit.memory_scope {
                current.memory_scope = mem_scope;
            }
            current.version = current.version.saturating_add(1);
            current.updated_at_ms = now_ms();
            Ok(Ok(current.clone()))
        })
    }

    /// Explicitly link two assistants by user action (never done automatically by display name).
    pub fn link_assistants(&self, assistant_a: &str, assistant_b: &str) -> Result<()> {
        if assistant_a == assistant_b {
            return Ok(());
        }
        self.write(|db| {
            if !db.assistants.contains_key(assistant_a) || !db.assistants.contains_key(assistant_b)
            {
                return Err(anyhow!("cannot link unknown assistant id"));
            }
            if let Some(a) = db.assistants.get_mut(assistant_a) {
                if !a.linked_assistant_ids.iter().any(|id| id == assistant_b) {
                    a.linked_assistant_ids.push(assistant_b.to_string());
                    a.version += 1;
                    a.updated_at_ms = now_ms();
                }
            }
            if let Some(b) = db.assistants.get_mut(assistant_b) {
                if !b.linked_assistant_ids.iter().any(|id| id == assistant_a) {
                    b.linked_assistant_ids.push(assistant_a.to_string());
                    b.version += 1;
                    b.updated_at_ms = now_ms();
                }
            }
            Ok(())
        })
    }

    /// Explicitly set the account default assistant without deleting per-device primaries.
    pub fn set_account_default_assistant(&self, assistant_id: &str) -> Result<AssistantProfile> {
        self.write(|db| {
            if !db.assistants.contains_key(assistant_id) {
                return Err(anyhow!("assistant '{assistant_id}' not found"));
            }
            for profile in db.assistants.values_mut() {
                profile.is_account_default = profile.id == assistant_id;
            }
            db.account_default_assistant_id = Some(assistant_id.to_string());
            Ok(db.assistants[assistant_id].clone())
        })
    }

    /// Switch an assistant's default engine. Active runs keep their pinned engine; only future runs use the new default.
    pub fn set_assistant_default_engine(
        &self,
        assistant_id: &str,
        engine: AssistantEngineKind,
    ) -> Result<AssistantProfile> {
        self.write(|db| {
            let Some(profile) = db.assistants.get_mut(assistant_id) else {
                return Err(anyhow!("assistant '{assistant_id}' not found"));
            };
            if !profile.allowed_engines.contains(&engine) {
                profile.allowed_engines.push(engine.clone());
            }
            profile.default_engine = engine;
            profile.version += 1;
            profile.updated_at_ms = now_ms();
            Ok(profile.clone())
        })
    }

    /// Atomically obtain or create the unique Primary Chat topic for `assistant_id`.
    ///
    /// Concurrent clients (e.g. desktop + mobile opening the same assistant simultaneously)
    /// ALWAYS converge onto the exact same `TopicRecord`.
    pub fn open_or_get_primary_chat(
        &self,
        assistant_id: &str,
        preferred_backing_session_id: Option<String>,
    ) -> Result<TopicRecord> {
        self.write(|db| {
            let Some(profile) = db.assistants.get_mut(assistant_id) else {
                return Err(anyhow!("assistant '{assistant_id}' not found"));
            };
            let topic_id = profile
                .primary_topic_id
                .clone()
                .unwrap_or_else(|| derive_primary_topic_id(assistant_id));
            profile.primary_topic_id = Some(topic_id.clone());

            let now = now_ms();
            let home_ws = profile
                .authorized_workspaces
                .iter()
                .find(|w| w.is_assistant_home)
                .map(|w| w.workspace_id.clone());

            let topic = db
                .topics
                .entry(topic_id.clone())
                .or_insert_with(|| TopicRecord {
                    id: topic_id.clone(),
                    kind: TopicKind::PrimaryChat,
                    title: profile.name.clone(),
                    writer_host_device_id: profile.writer_host_device_id.clone(),
                    owner_assistant_id: Some(profile.id.clone()),
                    member_assistant_ids: vec![profile.id.clone()],
                    backing_session_id: preferred_backing_session_id.clone(),
                    backing_workspace_id: home_ws,
                    parent_topic_id: None,
                    pinned_task_ids: Vec::new(),
                    version: 1,
                    created_at_ms: now,
                    updated_at_ms: now,
                });
            if topic.backing_session_id.is_none() && preferred_backing_session_id.is_some() {
                topic.backing_session_id = preferred_backing_session_id;
                topic.version += 1;
                topic.updated_at_ms = now;
            }
            Ok(topic.clone())
        })
    }

    /// Create a group chat topic with server-enforced membership and designated room owner.
    pub fn create_group_topic(
        &self,
        title: impl Into<String>,
        writer_host_device_id: impl Into<String>,
        owner_assistant_id: AssistantId,
        mut member_assistant_ids: Vec<AssistantId>,
    ) -> Result<TopicRecord> {
        if !member_assistant_ids
            .iter()
            .any(|id| id == &owner_assistant_id)
        {
            member_assistant_ids.insert(0, owner_assistant_id.clone());
        }
        let now = now_ms();
        let topic_id = format!(
            "topic_group_{}",
            &uuid::Uuid::new_v4().simple().to_string()[..16]
        );
        let record = TopicRecord {
            id: topic_id.clone(),
            kind: TopicKind::GroupChat,
            title: title.into(),
            writer_host_device_id: writer_host_device_id.into(),
            owner_assistant_id: Some(owner_assistant_id),
            member_assistant_ids,
            backing_session_id: None,
            backing_workspace_id: None,
            parent_topic_id: None,
            pinned_task_ids: Vec::new(),
            version: 1,
            created_at_ms: now,
            updated_at_ms: now,
        };
        self.write(|db| {
            db.topics.insert(topic_id, record.clone());
            Ok(record)
        })
    }

    /// Create a dedicated side topic for a long-running project linked back to a parent topic.
    pub fn create_side_topic(
        &self,
        parent_topic_id: &str,
        title: impl Into<String>,
        owner_assistant_id: AssistantId,
    ) -> Result<TopicRecord> {
        let now = now_ms();
        self.write(|db| {
            let parent = db
                .topics
                .get(parent_topic_id)
                .ok_or_else(|| anyhow!("parent topic '{parent_topic_id}' not found"))?
                .clone();
            let topic_id = format!(
                "topic_side_{}",
                &uuid::Uuid::new_v4().simple().to_string()[..16]
            );
            let record = TopicRecord {
                id: topic_id.clone(),
                kind: TopicKind::SideTopic,
                title: title.into(),
                writer_host_device_id: parent.writer_host_device_id,
                owner_assistant_id: Some(owner_assistant_id.clone()),
                member_assistant_ids: vec![owner_assistant_id],
                backing_session_id: None,
                backing_workspace_id: parent.backing_workspace_id,
                parent_topic_id: Some(parent_topic_id.to_string()),
                pinned_task_ids: Vec::new(),
                version: 1,
                created_at_ms: now,
                updated_at_ms: now,
            };
            db.topics.insert(topic_id, record.clone());
            Ok(record)
        })
    }

    pub fn list_topics(&self) -> Vec<TopicRecord> {
        self.read(|db| db.topics.values().cloned().collect())
    }

    pub fn get_topic(&self, topic_id: &str) -> Option<TopicRecord> {
        self.read(|db| db.topics.get(topic_id).cloned())
    }

    pub fn get_topic_messages(&self, topic_id: &str) -> Vec<TopicMessage> {
        self.read(|db| db.topic_messages.get(topic_id).cloned().unwrap_or_default())
    }

    /// Send a message into a topic, deduplicating by `client_message_id`, enforcing membership,
    /// routing deterministically, and creating or supplementing a `TaskRecord`.
    pub fn send_topic_message(&self, input: SendTopicMessageInput) -> Result<SendMessageOutcome> {
        let now = now_ms();
        self.write(|db| {
            let topic = db
                .topics
                .get(&input.topic_id)
                .ok_or_else(|| anyhow!("topic '{}' not found", input.topic_id))?
                .clone();

            // Idempotency for offline mobile retries
            if let Some(cid) = input.client_message_id.as_deref().filter(|s| !s.is_empty()) {
                if let Some(existing_msg) = db
                    .topic_messages
                    .get(&input.topic_id)
                    .and_then(|msgs| msgs.iter().find(|m| m.client_message_id.as_deref() == Some(cid)))
                    .cloned()
                {
                    let existing_task = existing_msg
                        .linked_task_id
                        .as_ref()
                        .and_then(|tid| db.tasks.get(tid).cloned());
                    let fallback_owner = existing_task
                        .as_ref()
                        .map(|t| t.owner_assistant_id.clone())
                        .or_else(|| topic.owner_assistant_id.clone())
                        .unwrap_or_default();
                    return Ok(SendMessageOutcome {
                        message: existing_msg,
                        deduplicated: true,
                        route_decision: RouteDecision::Assigned {
                            assistant_id: fallback_owner,
                            reason: openbitfun_agent_workflows::assistant_bot::routing::RouteReason::ExistingTopicOwner,
                        },
                        task: existing_task,
                    });
                }
            }

            let supplement_owner = match &input.intent {
                MessageTaskIntent::SupplementTask { task_id } => {
                    db.tasks.get(task_id).map(|t| t.owner_assistant_id.clone())
                }
                _ => None,
            };

            let route_req = RouteRequest {
                explicit_mentions: input.mentions.clone(),
                supplement_task_owner: supplement_owner,
                active_topic_owner: if topic.kind == TopicKind::GroupChat {
                    None
                } else {
                    topic.owner_assistant_id.clone()
                },
                room_owner: topic.owner_assistant_id.clone(),
                authorized_members: topic.member_assistant_ids.clone(),
                online_assistants: input.online_assistant_ids.clone(),
                decision_model_choice: input.decision_model_choice.clone(),
            };
            let route_decision = route_topic_message(&route_req);

            if let RouteDecision::UnauthorizedMention { ref assistant_id } = route_decision {
                return Err(anyhow!(
                    "assistant '{assistant_id}' is not an authorized member of topic '{}'",
                    input.topic_id
                ));
            }

            let msg_id = format!("msg_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
            let delegator = match &input.sender {
                TopicMessageSender::User { device_id } => TaskActor::User {
                    device_id: device_id.clone(),
                },
                TopicMessageSender::Assistant { assistant_id } => TaskActor::Assistant {
                    assistant_id: assistant_id.clone(),
                },
                TopicMessageSender::System => TaskActor::User {
                    device_id: db.local_device_id.clone(),
                },
            };

            let mut resulting_task: Option<TaskRecord> = None;

            match &input.intent {
                MessageTaskIntent::SupplementTask { task_id } => {
                    let task = db
                        .tasks
                        .get_mut(task_id)
                        .ok_or_else(|| anyhow!("task '{task_id}' not found for supplement"))?;
                    task.constraints.push(input.body.clone());
                    task.updated_at_ms = now;
                    resulting_task = Some(task.clone());
                }
                MessageTaskIntent::NewTask | MessageTaskIntent::Auto => {
                    let assigned_target = match &route_decision {
                        RouteDecision::Assigned { assistant_id, .. } => Some((assistant_id.clone(), false)),
                        RouteDecision::OfflineQueued { assistant_id, .. } => Some((assistant_id.clone(), true)),
                        _ => None,
                    };
                    if let Some((owner_assistant_id, is_offline_queued)) = assigned_target {
                        let task_id = format!("task_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
                        let mut handoff_history = Vec::new();
                        let status = if is_offline_queued {
                            handoff_history.push(HandoffRecord {
                                handoff_id: format!("hoff_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
                                task_id: task_id.clone(),
                                generation: 1,
                                from_actor: delegator.clone(),
                                to_assistant_id: owner_assistant_id.clone(),
                                brief: input.body.clone(),
                                authorized_artifact_ids: Vec::new(),
                                status: HandoffStatus::OfflineQueued {
                                    target_device_id: input.target_device_id.clone(),
                                },
                                receipt_message: Some("Target assistant is offline; queued or available for reassignment".to_string()),
                                created_at_ms: now,
                                updated_at_ms: now,
                            });
                            TaskStatus::Queued
                        } else {
                            TaskStatus::Queued
                        };
                        let title = input.body.chars().take(72).collect::<String>();
                        let task = TaskRecord {
                            id: task_id.clone(),
                            parent_task_id: None,
                            delegator,
                            owner_assistant_id,
                            reply_topic_id: input.topic_id.clone(),
                            origin_message_id: msg_id.clone(),
                            title,
                            objective: input.body.clone(),
                            constraints: Vec::new(),
                            completion_criteria: input.completion_criteria.clone(),
                            status,
                            ownership_generation: 1,
                            active_run_id: None,
                            handoff_history,
                            artifact_refs: Vec::new(),
                            summary: None,
                            target_device_id: input.target_device_id.clone(),
                            created_at_ms: now,
                            updated_at_ms: now,
                        };
                        db.tasks.insert(task_id.clone(), task.clone());
                        if let Some(t) = db.topics.get_mut(&input.topic_id) {
                            t.pinned_task_ids.push(task_id);
                            t.updated_at_ms = now;
                        }
                        resulting_task = Some(task);
                    }
                }
                MessageTaskIntent::SideReply { .. } => {}
            }

            let message = TopicMessage {
                id: msg_id,
                topic_id: input.topic_id.clone(),
                client_message_id: input.client_message_id,
                sender: input.sender,
                body: input.body,
                mentions: input.mentions,
                intent: input.intent,
                delivery_state: MessageDeliveryState::Confirmed,
                linked_task_id: resulting_task.as_ref().map(|t| t.id.clone()),
                linked_run_id: None,
                artifact_refs: Vec::new(),
                created_at_ms: now,
            };
            db.topic_messages
                .entry(input.topic_id)
                .or_default()
                .push(message.clone());

            Ok(SendMessageOutcome {
                message,
                deduplicated: false,
                route_decision,
                task: resulting_task,
            })
        })
    }

    /// Spawn a parallel child subtask linked to `parent_task_id` with its own single owner.
    pub fn spawn_subtask(
        &self,
        parent_task_id: &str,
        from_assistant_id: AssistantId,
        to_assistant_id: AssistantId,
        brief: String,
        authorized_artifact_ids: Vec<String>,
        target_device_id: Option<String>,
    ) -> Result<TaskRecord> {
        let now = now_ms();
        self.write(|db| {
            let parent = db
                .tasks
                .get(parent_task_id)
                .ok_or_else(|| anyhow!("parent task '{parent_task_id}' not found"))?
                .clone();

            let candidate_ids: Vec<String> = parent
                .artifact_refs
                .iter()
                .map(|a| a.artifact_id.clone())
                .collect();
            let filtered_artifacts =
                filter_handoff_artifacts(&candidate_ids, &authorized_artifact_ids);

            let child_id = format!("task_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
            let handoff = HandoffRecord {
                handoff_id: format!("hoff_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
                task_id: child_id.clone(),
                generation: 1,
                from_actor: TaskActor::Assistant {
                    assistant_id: from_assistant_id.clone(),
                },
                to_assistant_id: to_assistant_id.clone(),
                brief: brief.clone(),
                authorized_artifact_ids: filtered_artifacts.clone(),
                status: HandoffStatus::Accepted,
                receipt_message: Some("Subtask accepted".to_string()),
                created_at_ms: now,
                updated_at_ms: now,
            };

            let child_artifacts: Vec<ArtifactRef> = parent
                .artifact_refs
                .iter()
                .filter(|a| filtered_artifacts.contains(&a.artifact_id))
                .cloned()
                .collect();

            let child = TaskRecord {
                id: child_id.clone(),
                parent_task_id: Some(parent_task_id.to_string()),
                delegator: TaskActor::Assistant {
                    assistant_id: from_assistant_id,
                },
                owner_assistant_id: to_assistant_id,
                reply_topic_id: parent.reply_topic_id.clone(),
                origin_message_id: parent.origin_message_id.clone(),
                title: brief.chars().take(72).collect(),
                objective: brief,
                constraints: Vec::new(),
                completion_criteria: parent.completion_criteria,
                status: TaskStatus::Queued,
                ownership_generation: 1,
                active_run_id: None,
                handoff_history: vec![handoff],
                artifact_refs: child_artifacts,
                summary: None,
                target_device_id,
                created_at_ms: now,
                updated_at_ms: now,
            };

            db.tasks.insert(child_id, child.clone());
            Ok(child)
        })
    }

    /// Explicitly hand off or reassign an existing task to another assistant.
    /// Increments `ownership_generation` so late reports from previous workers cannot steal ownership.
    pub fn handoff_or_reassign_task(
        &self,
        task_id: &str,
        from_actor: TaskActor,
        to_assistant_id: AssistantId,
        brief: String,
        authorized_artifact_ids: Vec<String>,
        target_online: bool,
    ) -> Result<TaskRecord> {
        let now = now_ms();
        self.write(|db| {
            let task = db
                .tasks
                .get_mut(task_id)
                .ok_or_else(|| anyhow!("task '{task_id}' not found"))?;

            // Validate group membership when task belongs to a group topic.
            if let Some(topic) = db.topics.get(&task.reply_topic_id) {
                if topic.kind == TopicKind::GroupChat
                    && !topic
                        .member_assistant_ids
                        .iter()
                        .any(|m| m == &to_assistant_id)
                {
                    return Err(anyhow!(
                        "assistant '{to_assistant_id}' is not a member of topic '{}'",
                        topic.id
                    ));
                }
            }

            let candidate_ids: Vec<String> = task
                .artifact_refs
                .iter()
                .map(|a| a.artifact_id.clone())
                .collect();
            let filtered_artifacts =
                filter_handoff_artifacts(&candidate_ids, &authorized_artifact_ids);

            // Grant recipient access to explicitly authorized handoff artifacts only.
            for art_id in &filtered_artifacts {
                if let Some(art) = db.artifacts.get_mut(art_id) {
                    if !art
                        .authorized_assistant_ids
                        .iter()
                        .any(|id| id == &to_assistant_id)
                    {
                        art.authorized_assistant_ids.push(to_assistant_id.clone());
                    }
                }
            }

            task.ownership_generation = task.ownership_generation.saturating_add(1);
            task.owner_assistant_id = to_assistant_id.clone();
            task.active_run_id = None;
            task.status = TaskStatus::Queued;
            task.handoff_history.push(HandoffRecord {
                handoff_id: format!("hoff_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
                task_id: task.id.clone(),
                generation: task.ownership_generation,
                from_actor,
                to_assistant_id,
                brief,
                authorized_artifact_ids: filtered_artifacts,
                status: if target_online {
                    HandoffStatus::Accepted
                } else {
                    HandoffStatus::OfflineQueued {
                        target_device_id: task.target_device_id.clone(),
                    }
                },
                receipt_message: Some(if target_online {
                    "Handoff accepted".to_string()
                } else {
                    "Handoff queued while target assistant is offline".to_string()
                }),
                created_at_ms: now,
                updated_at_ms: now,
            });
            task.updated_at_ms = now;
            Ok(task.clone())
        })
    }

    /// Start an execution `RunRecord` for `task_id`:
    /// - Resolves and pins the engine (`BuiltInClaw` vs `AcpAgent`) for this run.
    /// - Validates target device online availability; if offline, marks task `WaitingDevice`.
    /// - Pins `routine_version` if invoked from a versioned routine.
    pub fn start_run(
        &self,
        task_id: &str,
        target_device_id: String,
        target_workspace_id: Option<String>,
        requested_engine: Option<AssistantEngineKind>,
        backing_session_id: Option<String>,
        backing_job_id: Option<String>,
        routine_ref: Option<(String, u64)>,
    ) -> Result<StartRunOutcome> {
        let now = now_ms();
        self.write(|db| {
            let task = db
                .tasks
                .get(task_id)
                .ok_or_else(|| anyhow!("task '{task_id}' not found"))?
                .clone();

            let assistant = db
                .assistants
                .get(&task.owner_assistant_id)
                .ok_or_else(|| anyhow!("owner assistant '{}' not found", task.owner_assistant_id))?
                .clone();

            // Check if target device is known offline; if so, durably park task as WaitingDevice.
            if let Some(caps) = db.device_capabilities.get(&target_device_id) {
                if !caps.online {
                    let reason = format!("Waiting for device '{}'", caps.device_name);
                    let updated_task = if let Some(t) = db.tasks.get_mut(task_id) {
                        t.status = TaskStatus::WaitingDevice {
                            device_id: target_device_id.clone(),
                            reason: reason.clone(),
                        };
                        t.target_device_id = Some(target_device_id.clone());
                        t.updated_at_ms = now;
                        t.clone()
                    } else {
                        task
                    };
                    return Ok(StartRunOutcome::WaitingForDevice {
                        task: updated_task,
                        device_id: target_device_id,
                        reason,
                    });
                }
            }

            // Validate ACP workspace support when ACP engine is chosen.
            let workspace_supports_acp = target_workspace_id.as_deref().is_some_and(|ws_id| {
                assistant.authorized_workspaces.iter().any(|w| {
                    w.device_id == target_device_id && w.workspace_id == ws_id && w.supports_acp
                })
            });

            let allowed_choices: Vec<RunEngineChoice> = assistant
                .allowed_engines
                .iter()
                .map(to_engine_choice)
                .collect();
            let req_choice = requested_engine.as_ref().map(to_engine_choice);
            let default_choice = to_engine_choice(&assistant.default_engine);
            let resolved_choice = resolve_run_engine(
                req_choice.as_ref(),
                &default_choice,
                &allowed_choices,
                workspace_supports_acp,
            )
            .map_err(|e| anyhow!(e))?;

            let pinned_engine = match resolved_choice {
                RunEngineChoice::BuiltInClaw => AssistantEngineKind::BuiltInClaw,
                RunEngineChoice::AcpAgent { agent_id } => {
                    let profile_id = requested_engine
                        .as_ref()
                        .or(Some(&assistant.default_engine))
                        .and_then(|e| match e {
                            AssistantEngineKind::AcpAgent { profile_id, .. } => profile_id.clone(),
                            _ => None,
                        });
                    AssistantEngineKind::AcpAgent {
                        agent_id,
                        profile_id,
                    }
                }
            };

            let run_id = format!("run_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
            let run = RunRecord {
                run_id: run_id.clone(),
                task_id: task.id.clone(),
                ownership_generation: task.ownership_generation,
                assistant_id: task.owner_assistant_id.clone(),
                engine: pinned_engine,
                target_device_id: target_device_id.clone(),
                target_workspace_id,
                backing_session_id,
                backing_job_id,
                routine_id: routine_ref.as_ref().map(|(id, _)| id.clone()),
                routine_version: routine_ref.as_ref().map(|(_, v)| *v),
                status: RunStatus::Running,
                report_prompted: false,
                checkpoints: Vec::new(),
                artifact_refs: Vec::new(),
                result_summary: None,
                error_message: None,
                started_at_ms: now,
                finished_at_ms: None,
            };

            db.runs.insert(run_id.clone(), run.clone());
            if let Some(t) = db.tasks.get_mut(task_id) {
                t.active_run_id = Some(run_id);
                t.target_device_id = Some(target_device_id);
                t.status = TaskStatus::Running;
                t.updated_at_ms = now;
            }
            Ok(StartRunOutcome::Started(run))
        })
    }

    /// Submit a worker's completion/report event.
    /// Applies Hob's explicit-report policy + ownership generation fencing so stale workers
    /// never steal ownership and results return ONLY to the authorized `reply_topic_id`.
    pub fn submit_run_report(
        &self,
        run_id: &str,
        explicit_report_summary: Option<String>,
        artifacts: Vec<ArtifactRef>,
    ) -> Result<RunReportResult> {
        let now = now_ms();
        self.write(|db| {
            let run_snapshot = db
                .runs
                .get(run_id)
                .ok_or_else(|| anyhow!("run '{run_id}' not found"))?
                .clone();
            let task_snapshot = db
                .tasks
                .get(&run_snapshot.task_id)
                .ok_or_else(|| anyhow!("task '{}' not found", run_snapshot.task_id))?
                .clone();

            let has_explicit = explicit_report_summary
                .as_deref()
                .map(str::trim)
                .is_some_and(|s| !s.is_empty());

            let outcome = evaluate_worker_report(
                task_snapshot.ownership_generation,
                run_snapshot.ownership_generation,
                has_explicit,
                run_snapshot.report_prompted,
            );

            // Persist any produced artifacts with permission scopes.
            for art in &artifacts {
                db.artifacts.insert(art.artifact_id.clone(), art.clone());
            }

            let mut reply_message = None;

            match outcome {
                WorkerReportOutcome::RecordSupersededStaleGeneration => {
                    let run = db.runs.get_mut(run_id).unwrap();
                    run.status = RunStatus::Superseded;
                    run.result_summary = explicit_report_summary;
                    run.artifact_refs.extend(artifacts);
                    run.finished_at_ms = Some(now);
                    // Task ownership & active summary stay untouched!
                }
                WorkerReportOutcome::NudgeForExplicitReport => {
                    let run = db.runs.get_mut(run_id).unwrap();
                    run.report_prompted = true;
                }
                WorkerReportOutcome::MarkStuckNoReport => {
                    let run = db.runs.get_mut(run_id).unwrap();
                    run.status = RunStatus::Stuck;
                    run.error_message =
                        Some("Worker exited without submitting an explicit report".to_string());
                    run.finished_at_ms = Some(now);
                    let task = db.tasks.get_mut(&run_snapshot.task_id).unwrap();
                    task.status = TaskStatus::Failed {
                        reason: "Worker stuck without explicit report".to_string(),
                    };
                    task.updated_at_ms = now;
                }
                WorkerReportOutcome::AcceptAndComplete => {
                    let summary = explicit_report_summary.unwrap_or_default();
                    let run = db.runs.get_mut(run_id).unwrap();
                    run.status = RunStatus::Completed;
                    run.result_summary = Some(summary.clone());
                    run.artifact_refs.extend(artifacts.clone());
                    run.finished_at_ms = Some(now);

                    let task = db.tasks.get_mut(&run_snapshot.task_id).unwrap();
                    task.status = TaskStatus::Completed;
                    task.summary = Some(summary.clone());
                    task.artifact_refs.extend(artifacts.clone());
                    task.updated_at_ms = now;

                    // Post report ONLY into the authorized `reply_topic_id`.
                    let authorized_for_topic: Vec<ArtifactRef> = artifacts
                        .into_iter()
                        .filter(|a| {
                            a.is_accessible_by(
                                Some(&task.reply_topic_id),
                                Some(&task.owner_assistant_id),
                            )
                        })
                        .collect();

                    let msg = TopicMessage {
                        id: format!("msg_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]),
                        topic_id: task.reply_topic_id.clone(),
                        client_message_id: None,
                        sender: TopicMessageSender::Assistant {
                            assistant_id: run_snapshot.assistant_id.clone(),
                        },
                        body: summary,
                        mentions: Vec::new(),
                        intent: MessageTaskIntent::Auto,
                        delivery_state: MessageDeliveryState::Delivered,
                        linked_task_id: Some(task.id.clone()),
                        linked_run_id: Some(run_id.to_string()),
                        artifact_refs: authorized_for_topic,
                        created_at_ms: now,
                    };
                    db.topic_messages
                        .entry(task.reply_topic_id.clone())
                        .or_default()
                        .push(msg.clone());
                    reply_message = Some(msg);
                }
            }

            Ok(RunReportResult {
                outcome,
                run: db.runs[run_id].clone(),
                task: db.tasks[&run_snapshot.task_id].clone(),
                reply_message,
            })
        })
    }

    pub fn get_task(&self, task_id: &str) -> Option<TaskRecord> {
        self.read(|db| db.tasks.get(task_id).cloned())
    }

    pub fn list_tasks(&self) -> Vec<TaskRecord> {
        self.read(|db| db.tasks.values().cloned().collect())
    }

    pub fn list_tasks_for_topic(&self, topic_id: &str) -> Vec<TaskRecord> {
        self.read(|db| {
            db.tasks
                .values()
                .filter(|t| t.reply_topic_id == topic_id)
                .cloned()
                .collect()
        })
    }

    pub fn get_run(&self, run_id: &str) -> Option<RunRecord> {
        self.read(|db| db.runs.get(run_id).cloned())
    }

    pub fn list_runs_for_task(&self, task_id: &str) -> Vec<RunRecord> {
        self.read(|db| {
            db.runs
                .values()
                .filter(|r| r.task_id == task_id)
                .cloned()
                .collect()
        })
    }

    /// Fetch an artifact reference only if the caller's topic or assistant is authorized and not revoked.
    pub fn fetch_artifact_for_caller(
        &self,
        artifact_id: &str,
        topic_id: Option<&str>,
        assistant_id: Option<&str>,
    ) -> Result<ArtifactRef> {
        self.read(|db| {
            let art = db
                .artifacts
                .get(artifact_id)
                .ok_or_else(|| anyhow!("artifact '{artifact_id}' not found"))?;
            if !art.is_accessible_by(topic_id, assistant_id) {
                return Err(anyhow!(
                    "caller is not authorized to access artifact '{artifact_id}'"
                ));
            }
            Ok(art.clone())
        })
    }

    /// Revoke access to an artifact immediately across all topics and assistants.
    pub fn revoke_artifact_access(&self, artifact_id: &str) -> Result<ArtifactRef> {
        self.write(|db| {
            let art = db
                .artifacts
                .get_mut(artifact_id)
                .ok_or_else(|| anyhow!("artifact '{artifact_id}' not found"))?;
            art.revoked = true;
            Ok(art.clone())
        })
    }
}
