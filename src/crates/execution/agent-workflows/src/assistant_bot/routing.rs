//! Deterministic group chat routing, task ownership fencing, and Hob-style worker report policy.

/// Reason a message was routed to a specific assistant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RouteReason {
    ExplicitMention,
    SupplementExistingTask,
    ExistingTopicOwner,
    DecisionModelSelection,
    FallbackRoomOwner,
}

/// Outcome of routing an incoming message in a direct or group topic.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RouteDecision {
    Assigned {
        assistant_id: String,
        reason: RouteReason,
    },
    /// Explicitly mentioned assistant is offline: queue for that assistant and allow user reassignment.
    /// Never silently substitute another assistant.
    OfflineQueued {
        assistant_id: String,
        allow_user_reassign: bool,
    },
    /// Mentioned assistant is not a member of this group topic (server-enforced membership).
    UnauthorizedMention { assistant_id: String },
    /// Ambiguous group message with no room owner fallback; ask user to pick.
    NeedUserConfirmation { candidates: Vec<String> },
}

/// Input to deterministic group/topic routing.
#[derive(Debug, Clone, Default)]
pub struct RouteRequest {
    pub explicit_mentions: Vec<String>,
    pub supplement_task_owner: Option<String>,
    pub active_topic_owner: Option<String>,
    pub room_owner: Option<String>,
    pub authorized_members: Vec<String>,
    pub online_assistants: Vec<String>,
    /// Candidate suggested by an optional lightweight decision model for unmentioned group messages.
    pub decision_model_choice: Option<String>,
}

/// Route a message deterministically:
/// 1. Explicit `@mention` wins (validated against group membership; if offline -> `OfflineQueued`, never silent swap).
/// 2. Explicit task supplement keeps that task's owner.
/// 3. Active topic owner (for non-group or bound thread) keeps ownership.
/// 4. Optional lightweight decision model choice (strictly bounded to authorized online members).
/// 5. Fallback to room owner (or ask user if none is available).
pub fn route_topic_message(req: &RouteRequest) -> RouteDecision {
    let is_member = |id: &str| {
        req.authorized_members.is_empty() || req.authorized_members.iter().any(|m| m == id)
    };
    let is_online = |id: &str| req.online_assistants.iter().any(|o| o == id);

    // 1. Explicit mention always takes top priority.
    if let Some(mentioned) = req.explicit_mentions.first() {
        if !is_member(mentioned) {
            return RouteDecision::UnauthorizedMention {
                assistant_id: mentioned.clone(),
            };
        }
        if is_online(mentioned) {
            return RouteDecision::Assigned {
                assistant_id: mentioned.clone(),
                reason: RouteReason::ExplicitMention,
            };
        }
        return RouteDecision::OfflineQueued {
            assistant_id: mentioned.clone(),
            allow_user_reassign: true,
        };
    }

    // 2. Supplementing an existing task keeps its active owner.
    if let Some(owner) = req.supplement_task_owner.as_ref() {
        if is_member(owner) {
            if is_online(owner) {
                return RouteDecision::Assigned {
                    assistant_id: owner.clone(),
                    reason: RouteReason::SupplementExistingTask,
                };
            }
            return RouteDecision::OfflineQueued {
                assistant_id: owner.clone(),
                allow_user_reassign: true,
            };
        }
    }

    // 3. Bound topic owner (direct chat / active sub-thread).
    if let Some(owner) = req.active_topic_owner.as_ref() {
        if is_member(owner) {
            if is_online(owner) {
                return RouteDecision::Assigned {
                    assistant_id: owner.clone(),
                    reason: RouteReason::ExistingTopicOwner,
                };
            }
            return RouteDecision::OfflineQueued {
                assistant_id: owner.clone(),
                allow_user_reassign: true,
            };
        }
    }

    // 4. Lightweight decision model pick (must be inside authorized online candidates).
    if let Some(pick) = req.decision_model_choice.as_ref() {
        if is_member(pick) && is_online(pick) {
            return RouteDecision::Assigned {
                assistant_id: pick.clone(),
                reason: RouteReason::DecisionModelSelection,
            };
        }
    }

    // 5. Fallback to room owner, or ask user.
    if let Some(room_owner) = req.room_owner.as_ref() {
        if is_member(room_owner) {
            if is_online(room_owner) {
                return RouteDecision::Assigned {
                    assistant_id: room_owner.clone(),
                    reason: RouteReason::FallbackRoomOwner,
                };
            }
            return RouteDecision::OfflineQueued {
                assistant_id: room_owner.clone(),
                allow_user_reassign: true,
            };
        }
    }

    let candidates = req
        .authorized_members
        .iter()
        .filter(|id| is_online(id))
        .cloned()
        .collect();
    RouteDecision::NeedUserConfirmation { candidates }
}

/// Hob-inspired task finish & ownership generation fencing outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerReportOutcome {
    /// Ownership matches and worker submitted an explicit report -> accept & complete.
    AcceptAndComplete,
    /// Worker finished without calling `report` -> prompt once to submit explicit report.
    NudgeForExplicitReport,
    /// Worker already nudged once and still gave no report -> mark run `Stuck`.
    MarkStuckNoReport,
    /// Worker belongs to a superseded ownership generation -> record for audit, do NOT steal ownership.
    RecordSupersededStaleGeneration,
}

/// Evaluate a worker's completion/report event against task generation and report policy.
pub fn evaluate_worker_report(
    active_task_generation: u64,
    worker_run_generation: u64,
    has_explicit_report: bool,
    already_prompted_once: bool,
) -> WorkerReportOutcome {
    if worker_run_generation < active_task_generation {
        return WorkerReportOutcome::RecordSupersededStaleGeneration;
    }
    if has_explicit_report {
        return WorkerReportOutcome::AcceptAndComplete;
    }
    if !already_prompted_once {
        return WorkerReportOutcome::NudgeForExplicitReport;
    }
    WorkerReportOutcome::MarkStuckNoReport
}

/// Filter artifacts for an inter-assistant handoff so only explicitly authorized artifact IDs cross the boundary.
pub fn filter_handoff_artifacts(
    candidate_artifact_ids: &[String],
    authorized_artifact_ids: &[String],
) -> Vec<String> {
    candidate_artifact_ids
        .iter()
        .filter(|id| authorized_artifact_ids.iter().any(|allowed| allowed == *id))
        .cloned()
        .collect()
}
