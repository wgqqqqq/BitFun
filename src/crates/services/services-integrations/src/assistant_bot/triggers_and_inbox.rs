//! Triggers (Cron, Check-back, External events), occurrence deduplication,
//! durable notifications, per-channel outbound deliveries, and persistent Inbox read state.

use anyhow::{anyhow, Result};
use openbitfun_agent_workflows::assistant_bot::identity_migration::{
    evaluate_scheduler_handover, SchedulerHandoverDecision,
};
use openbitfun_agent_workflows::assistant_bot::trigger_policy::{
    evaluate_proactive_reminder, evaluate_trigger_firing, ProactiveReminderDecision,
    TriggerFiringDecision, TriggerFiringInput,
};
use openbitfun_product_domains::assistant_bot::*;

use super::store::{now_ms, AssistantBotStore};

/// Result of ingesting a trigger event (cron tick, check-back timer, CI webhook, or poll).
#[derive(Debug, Clone)]
pub struct TriggerIngestResult {
    pub decision: TriggerFiringDecision,
    pub occurrence: TriggerOccurrence,
    pub notification: Option<NotificationRecord>,
}

/// Per-assistant / per-task durable Inbox projection.
#[derive(Debug, Clone, Default)]
pub struct AssistantInboxProjection {
    pub revision: u64,
    pub unread_count: usize,
    pub notifications: Vec<NotificationRecord>,
    pub pending_approvals: Vec<ApprovalRecord>,
}

impl AssistantBotStore {
    /// Register a new trigger (`Schedule`, `CheckBack`, or `ExternalEvent`).
    pub fn register_trigger(&self, mut spec: TriggerSpec) -> Result<TriggerSpec> {
        let now = now_ms();
        if spec.trigger_id.trim().is_empty() {
            spec.trigger_id = format!("trig_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
        }
        if spec.ownership_generation == 0 {
            spec.ownership_generation = 1;
        }
        if spec.created_at_ms == 0 {
            spec.created_at_ms = now;
        }
        spec.updated_at_ms = now;
        self.write(|db| {
            db.triggers.insert(spec.trigger_id.clone(), spec.clone());
            Ok(spec)
        })
    }

    pub fn set_trigger_state(&self, trigger_id: &str, state: TriggerState) -> Result<TriggerSpec> {
        self.write(|db| {
            let trig = db
                .triggers
                .get_mut(trigger_id)
                .ok_or_else(|| anyhow!("trigger '{trigger_id}' not found"))?;
            trig.state = state;
            trig.updated_at_ms = now_ms();
            Ok(trig.clone())
        })
    }

    pub fn list_triggers(&self) -> Vec<TriggerSpec> {
        self.read(|db| db.triggers.values().cloned().collect())
    }

    /// Evaluate and ingest a candidate trigger occurrence with deterministic deduplication
    /// and scheduler handover fencing.
    pub fn ingest_trigger_occurrence(
        &self,
        trigger_id: &str,
        occurrence_key: String,
        fact_fingerprint: String,
        scheduled_at_ms: Option<i64>,
        caller_generation: Option<u64>,
        is_failure_or_delta: bool,
        report_title: String,
        report_summary: String,
        channels: Vec<DeliveryChannel>,
    ) -> Result<TriggerIngestResult> {
        let now = now_ms();
        self.write(|db| {
            let trig = db
                .triggers
                .get(trigger_id)
                .ok_or_else(|| anyhow!("trigger '{trigger_id}' not found"))?
                .clone();

            // Check scheduler handover fence for upgraded legacy cron jobs.
            if let TriggerKind::Schedule {
                legacy_cron_job_id: Some(ref legacy_id),
                ..
            } = trig.kind
            {
                if let Some(handover) = db.scheduler_handovers.get(legacy_id) {
                    let sched = scheduled_at_ms.unwrap_or(now);
                    let gen = caller_generation.unwrap_or(trig.ownership_generation);
                    match evaluate_scheduler_handover(
                        sched,
                        handover.occurrence_high_water_ms,
                        handover.legacy_worker_in_flight,
                        gen,
                        handover.ownership_generation,
                    ) {
                        SchedulerHandoverDecision::SkipOwnedByLegacyWorker
                        | SchedulerHandoverDecision::RejectStaleGeneration => {
                            let occ = TriggerOccurrence {
                                occurrence_key,
                                trigger_id: trigger_id.to_string(),
                                fact_fingerprint,
                                status: TriggerOccurrenceStatus::DuplicateIgnored,
                                linked_task_id: None,
                                linked_run_id: None,
                                created_at_ms: now,
                            };
                            return Ok(TriggerIngestResult {
                                decision: TriggerFiringDecision::IgnoreDuplicateOccurrence,
                                occurrence: occ,
                                notification: None,
                            });
                        }
                        SchedulerHandoverDecision::DispatchNewOccurrence => {}
                    }
                }
            }

            let already_seen = db.occurrences.contains_key(&occurrence_key);
            let decision = evaluate_trigger_firing(TriggerFiringInput {
                is_active: trig.state == TriggerState::Active,
                now_ms: now,
                expires_at_ms: trig.stop_condition.expires_at_ms,
                occurrence_count: trig.occurrence_count,
                max_occurrences: trig.stop_condition.max_occurrences,
                occurrence_already_seen: already_seen,
                overlap_run_in_flight: false,
                only_notify_on_failure_or_delta: trig
                    .stop_condition
                    .only_notify_on_failure_or_delta,
                is_failure_or_delta,
            });

            if decision != TriggerFiringDecision::Dispatch {
                let status = match decision {
                    TriggerFiringDecision::IgnoreDuplicateOccurrence => {
                        TriggerOccurrenceStatus::DuplicateIgnored
                    }
                    TriggerFiringDecision::SkipPausedOrCancelled => {
                        TriggerOccurrenceStatus::SkippedPausedOrCancelled
                    }
                    TriggerFiringDecision::SkipOverlapInFlight => {
                        TriggerOccurrenceStatus::SkippedOverlap
                    }
                    TriggerFiringDecision::QuietNoActionableChange => {
                        TriggerOccurrenceStatus::QuietNoChange
                    }
                    TriggerFiringDecision::SkipExpiredOrReachedLimit => {
                        if let Some(t) = db.triggers.get_mut(trigger_id) {
                            t.state = TriggerState::Expired;
                            t.updated_at_ms = now;
                        }
                        TriggerOccurrenceStatus::SkippedPausedOrCancelled
                    }
                    TriggerFiringDecision::Dispatch => unreachable!(),
                };
                let occ =
                    db.occurrences
                        .get(&occurrence_key)
                        .cloned()
                        .unwrap_or(TriggerOccurrence {
                            occurrence_key,
                            trigger_id: trigger_id.to_string(),
                            fact_fingerprint,
                            status,
                            linked_task_id: None,
                            linked_run_id: None,
                            created_at_ms: now,
                        });
                return Ok(TriggerIngestResult {
                    decision,
                    occurrence: occ,
                    notification: None,
                });
            }

            // Record deduplicated occurrence + notification + per-channel deliveries.
            let occ = TriggerOccurrence {
                occurrence_key: occurrence_key.clone(),
                trigger_id: trigger_id.to_string(),
                fact_fingerprint: fact_fingerprint.clone(),
                status: TriggerOccurrenceStatus::Dispatched,
                linked_task_id: match &trig.kind {
                    TriggerKind::CheckBack { linked_task_id, .. } => linked_task_id.clone(),
                    _ => None,
                },
                linked_run_id: None,
                created_at_ms: now,
            };
            db.occurrences.insert(occurrence_key.clone(), occ.clone());

            if let Some(t) = db.triggers.get_mut(trigger_id) {
                t.occurrence_count = t.occurrence_count.saturating_add(1);
                t.last_cursor = Some(occurrence_key.clone());
                if t.stop_condition.stop_on_first_match
                    || matches!(t.kind, TriggerKind::CheckBack { .. })
                {
                    t.state = TriggerState::Completed;
                }
                t.updated_at_ms = now;
            }

            let notif_id = format!("notif_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
            let notif = NotificationRecord {
                notification_id: notif_id.clone(),
                occurrence_key: Some(occurrence_key),
                assistant_id: trig.assistant_id.clone(),
                task_id: occ.linked_task_id.clone(),
                run_id: None,
                topic_id: trig.reply_topic_id.clone(),
                source_device_id: trig.target_device_id.clone(),
                kind: if is_failure_or_delta {
                    NotificationKind::TaskFailure
                } else {
                    NotificationKind::TaskReport
                },
                fact_fingerprint,
                title: report_title,
                summary: report_summary.clone(),
                read_state: PersistentReadState::default(),
                revision: db.revision.saturating_add(1),
                created_at_ms: now,
            };
            db.notifications.insert(notif_id.clone(), notif.clone());

            // Enqueue independent outbound deliveries (offline targets stay Pending until reconnected).
            for channel in channels {
                let deliv_id =
                    format!("deliv_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
                db.outbound_deliveries.insert(
                    deliv_id.clone(),
                    OutboundDeliveryRecord {
                        delivery_id: deliv_id,
                        notification_id: notif_id.clone(),
                        channel,
                        state: DeliveryAttemptState::Pending,
                        attempts: 0,
                        cursor: db.revision.saturating_add(1),
                        last_error: None,
                        delivered_at_ms: None,
                        updated_at_ms: now,
                    },
                );
            }

            // Also append report message to the authorized reply topic (especially CheckBack returning to origin topic).
            let msg = TopicMessage {
                id: format!("msg_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]),
                topic_id: trig.reply_topic_id.clone(),
                client_message_id: None,
                sender: TopicMessageSender::Assistant {
                    assistant_id: trig.assistant_id,
                },
                body: report_summary,
                mentions: Vec::new(),
                intent: MessageTaskIntent::Auto,
                delivery_state: MessageDeliveryState::Confirmed,
                linked_task_id: occ.linked_task_id.clone(),
                linked_run_id: None,
                artifact_refs: Vec::new(),
                created_at_ms: now,
            };
            db.topic_messages
                .entry(trig.reply_topic_id)
                .or_default()
                .push(msg);

            Ok(TriggerIngestResult {
                decision,
                occurrence: occ,
                notification: Some(notif),
            })
        })
    }

    /// Record a notification directly (e.g. task completed while controller offline) and enqueue channel deliveries.
    pub fn record_notification(
        &self,
        mut notif: NotificationRecord,
        channels: Vec<DeliveryChannel>,
        in_quiet_hours: bool,
        user_busy: bool,
        daily_limit: u32,
    ) -> Result<(Option<NotificationRecord>, ProactiveReminderDecision)> {
        let now = now_ms();
        self.write(|db| {
            let prev_same_fp = db.notifications.values().any(|n| {
                n.assistant_id == notif.assistant_id
                    && !notif.fact_fingerprint.is_empty()
                    && n.fact_fingerprint == notif.fact_fingerprint
            });
            let today_count = db
                .notifications
                .values()
                .filter(|n| {
                    n.kind == NotificationKind::ProactiveReminder
                        && now.saturating_sub(n.created_at_ms) < 86_400_000
                })
                .count() as u32;

            let gate = evaluate_proactive_reminder(
                notif.kind.bypasses_quiet_gate(),
                in_quiet_hours,
                user_busy,
                today_count,
                daily_limit,
                !prev_same_fp,
            );
            if gate != ProactiveReminderDecision::DeliverNow {
                return Ok((None, gate));
            }

            if notif.notification_id.is_empty() {
                notif.notification_id =
                    format!("notif_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
            }
            notif.revision = db.revision.saturating_add(1);
            if notif.created_at_ms == 0 {
                notif.created_at_ms = now;
            }
            db.notifications
                .insert(notif.notification_id.clone(), notif.clone());

            for channel in channels {
                let deliv_id =
                    format!("deliv_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
                db.outbound_deliveries.insert(
                    deliv_id.clone(),
                    OutboundDeliveryRecord {
                        delivery_id: deliv_id,
                        notification_id: notif.notification_id.clone(),
                        channel,
                        state: DeliveryAttemptState::Pending,
                        attempts: 0,
                        cursor: notif.revision,
                        last_error: None,
                        delivered_at_ms: None,
                        updated_at_ms: now,
                    },
                );
            }
            Ok((Some(notif), gate))
        })
    }

    /// Update a channel's outbound delivery attempt state (supports offline buffering -> reconnect flush).
    pub fn update_outbound_delivery(
        &self,
        delivery_id: &str,
        delivered: bool,
        error: Option<String>,
    ) -> Result<OutboundDeliveryRecord> {
        let now = now_ms();
        self.write(|db| {
            let rec = db
                .outbound_deliveries
                .get_mut(delivery_id)
                .ok_or_else(|| anyhow!("delivery '{delivery_id}' not found"))?;
            rec.attempts = rec.attempts.saturating_add(1);
            rec.updated_at_ms = now;
            if delivered {
                rec.state = DeliveryAttemptState::Delivered;
                rec.delivered_at_ms = Some(now);
                rec.last_error = None;
            } else {
                rec.state = DeliveryAttemptState::Retrying;
                rec.last_error = error;
            }
            Ok(rec.clone())
        })
    }

    /// Persist cross-device read state through `through_revision` (survives process restart!).
    pub fn mark_notifications_read(
        &self,
        device_id: &str,
        through_revision: u64,
        assistant_filter: Option<&str>,
    ) -> Result<u32> {
        let now = now_ms();
        self.write(|db| {
            let mut marked = 0u32;
            for notif in db.notifications.values_mut() {
                if let Some(asst) = assistant_filter {
                    if notif.assistant_id != asst {
                        continue;
                    }
                }
                if notif.revision <= through_revision && !notif.read_state.read {
                    notif.read_state = PersistentReadState {
                        read: true,
                        read_at_ms: Some(now),
                        read_by_device_id: Some(device_id.to_string()),
                        read_through_revision: through_revision,
                    };
                    marked += 1;
                }
            }
            Ok(marked)
        })
    }

    /// Project the durable Inbox view filtered optionally by assistant or task.
    pub fn project_inbox(
        &self,
        assistant_id: Option<&str>,
        task_id: Option<&str>,
    ) -> AssistantInboxProjection {
        self.read(|db| {
            let notifications: Vec<NotificationRecord> = db
                .notifications
                .values()
                .filter(|n| {
                    assistant_id.map_or(true, |a| n.assistant_id == a)
                        && task_id.map_or(true, |t| n.task_id.as_deref() == Some(t))
                })
                .cloned()
                .collect();
            let pending_approvals: Vec<ApprovalRecord> = db
                .approvals
                .values()
                .filter(|a| {
                    a.status == ApprovalDecisionStatus::Pending
                        && assistant_id.map_or(true, |aid| a.assistant_id == aid)
                        && task_id.map_or(true, |tid| a.task_id == tid)
                })
                .cloned()
                .collect();
            let unread_count = notifications.iter().filter(|n| !n.read_state.read).count()
                + pending_approvals.len();

            AssistantInboxProjection {
                revision: db.revision,
                unread_count,
                notifications,
                pending_approvals,
            }
        })
    }

    /// Surface a proactive suggestion; dismissing it strictly marks `Dismissed` without creating a task.
    pub fn create_proactive_suggestion(
        &self,
        mut suggestion: ProactiveSuggestion,
    ) -> Result<ProactiveSuggestion> {
        let now = now_ms();
        if suggestion.suggestion_id.is_empty() {
            suggestion.suggestion_id =
                format!("sugg_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
        }
        suggestion.state = SuggestionState::Pending;
        suggestion.created_at_ms = now;
        suggestion.updated_at_ms = now;
        self.write(|db| {
            db.suggestions
                .insert(suggestion.suggestion_id.clone(), suggestion.clone());
            Ok(suggestion)
        })
    }

    pub fn respond_to_suggestion(
        &self,
        suggestion_id: &str,
        accept: bool,
    ) -> Result<ProactiveSuggestion> {
        let now = now_ms();
        self.write(|db| {
            let s = db
                .suggestions
                .get_mut(suggestion_id)
                .ok_or_else(|| anyhow!("suggestion '{suggestion_id}' not found"))?;
            s.state = if accept {
                SuggestionState::Accepted
            } else {
                SuggestionState::Dismissed
            };
            s.updated_at_ms = now;
            Ok(s.clone())
        })
    }
}
