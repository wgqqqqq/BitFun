//! Background scheduler loop for Assistant Bot 2.0.X:
//! - Fires due `TriggerKind::CheckBack` triggers back into their origin topics without busy-polling
//! - Flushes pending `OutboundDeliveryRecord`s to connected event streams / IM channels on reconnect
//! - Supports direct external event / CI webhook ingestion with occurrence deduplication

#[cfg(feature = "agent-runtime")]
use std::sync::Arc;
#[cfg(feature = "agent-runtime")]
use std::time::Duration;

use openbitfun_agent_workflows::assistant_bot::trigger_policy::{
    check_back_occurrence_key, ci_occurrence_key, TriggerFiringDecision,
};
use openbitfun_product_domains::assistant_bot::*;
use openbitfun_services_integrations::assistant_bot::TriggerIngestResult;

use super::AssistantBotService;

/// Event name emitted when an outbound notification delivery is pushed to clients.
pub const ASSISTANT_BOT_DELIVERY_EVENT: &str = "assistant_bot://delivery";

impl AssistantBotService {
    /// Start the single event-driven background loop for check-backs and outbound delivery flush.
    #[cfg(feature = "agent-runtime")]
    pub fn start_background_loop(self: &Arc<Self>) {
        if self.background_loop_started() {
            return;
        }
        let svc = Arc::clone(self);
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                loop {
                    let sleep_for = svc.compute_next_wakeup_delay();
                    tokio::select! {
                        _ = svc.wakeup_notified() => {}
                        _ = tokio::time::sleep(sleep_for) => {}
                    }
                    svc.tick_due_check_backs().await;
                    svc.flush_pending_outbound_deliveries().await;
                }
            });
        }
    }

    #[cfg(feature = "agent-runtime")]
    fn compute_next_wakeup_delay(&self) -> Duration {
        let now = chrono::Utc::now().timestamp_millis();
        let next_due_ms = self.store().read(|db| {
            db.triggers
                .values()
                .filter(|t| t.state == TriggerState::Active)
                .filter_map(|t| match t.kind {
                    TriggerKind::CheckBack { check_at_ms, .. } => Some(check_at_ms),
                    _ => None,
                })
                .min()
        });
        let has_pending_deliveries = !self.store().pending_deliveries_by_notification().is_empty();
        if has_pending_deliveries {
            return Duration::from_secs(5);
        }
        match next_due_ms {
            Some(ts) if ts <= now => Duration::from_millis(50),
            Some(ts) => Duration::from_millis((ts - now).clamp(100, 30_000) as u64),
            None => Duration::from_secs(30),
        }
    }

    /// Execute one pass over due `CheckBack` triggers, firing them back into their original topic.
    pub async fn tick_due_check_backs(&self) -> usize {
        let now = chrono::Utc::now().timestamp_millis();
        let due: Vec<(TriggerSpec, i64)> = self.store().read(|db| {
            db.triggers
                .values()
                .filter(|t| t.state == TriggerState::Active)
                .filter_map(|t| match t.kind {
                    TriggerKind::CheckBack { check_at_ms, .. } if check_at_ms <= now => {
                        Some((t.clone(), check_at_ms))
                    }
                    _ => None,
                })
                .collect()
        });

        let mut fired = 0usize;
        for (trig, check_at_ms) in due {
            let occ_key = check_back_occurrence_key(&trig.trigger_id, check_at_ms);
            let res = self.ingest_trigger_occurrence(
                &trig.trigger_id,
                occ_key,
                format!("checkback:{}:{check_at_ms}", trig.trigger_id),
                Some(check_at_ms),
                Some(trig.ownership_generation),
                true,
                format!("Check-back: {}", trig.title),
                format!("Scheduled check-back triggered for '{}'", trig.title),
                vec![DeliveryChannel::TopicStream {
                    topic_id: trig.reply_topic_id.clone(),
                }],
            );
            if let Ok(r) = res {
                if r.decision == TriggerFiringDecision::Dispatch {
                    fired += 1;
                    // If a live runtime is attached and a linked task exists, resume a run in the origin topic.
                    #[cfg(all(feature = "agent-runtime", feature = "workspace-runtime"))]
                    if let TriggerKind::CheckBack {
                        linked_task_id: Some(ref task_id),
                        ..
                    } = trig.kind
                    {
                        if let Ok(openbitfun_services_integrations::assistant_bot::StartRunOutcome::Started(run)) =
                            self.start_run(
                                task_id,
                                trig.target_device_id.clone(),
                                None,
                                None,
                                None,
                                None,
                                trig.routine_id.clone().zip(trig.routine_version),
                            )
                        {
                            if let Some(task) = self.store().get_task(task_id) {
                                let _ = self.dispatch_run_live(&run, &task, true).await;
                            }
                        }
                    }
                }
            }
        }
        fired
    }

    /// Ingest a normalized CI check webhook or poll event across matching `ExternalEvent` triggers.
    pub fn ingest_ci_check_event(
        &self,
        repo: &str,
        pr_number: Option<u64>,
        check_name: &str,
        attempt: u64,
        state_version: &str,
        is_failure_or_delta: bool,
        summary: String,
    ) -> Vec<TriggerIngestResult> {
        let matching: Vec<TriggerSpec> = self.store().read(|db| {
            db.triggers
                .values()
                .filter(|t| match &t.kind {
                    TriggerKind::ExternalEvent {
                        source:
                            ExternalEventSource::CiCheck {
                                repo: r,
                                pr_number: pr,
                                check_name: cn,
                            },
                        ..
                    } => {
                        r.eq_ignore_ascii_case(repo)
                            && pr.map_or(true, |p| Some(p) == pr_number)
                            && cn
                                .as_deref()
                                .map_or(true, |c| c.eq_ignore_ascii_case(check_name))
                    }
                    _ => false,
                })
                .cloned()
                .collect()
        });

        let occ_key = ci_occurrence_key(repo, check_name, attempt, state_version);
        let mut results = Vec::new();
        for trig in matching {
            if let Ok(res) = self.ingest_trigger_occurrence(
                &trig.trigger_id,
                occ_key.clone(),
                format!("ci:{repo}:{check_name}:{attempt}:{state_version}"),
                None,
                None,
                is_failure_or_delta,
                format!("CI {check_name} ({state_version})"),
                summary.clone(),
                vec![DeliveryChannel::TopicStream {
                    topic_id: trig.reply_topic_id.clone(),
                }],
            ) {
                results.push(res);
            }
        }
        self.notify_background_loop();
        results
    }

    /// Drain pending `OutboundDeliveryRecord`s over the attached `EventEmitter` (and IM channels).
    pub async fn flush_pending_outbound_deliveries(&self) -> usize {
        let Some(emitter) = self.emitter_arc() else {
            return 0;
        };
        let pending_map = self.store().pending_deliveries_by_notification();
        let mut delivered_count = 0usize;

        for (notif_id, deliveries) in pending_map {
            let notif = self
                .store()
                .read(|db| db.notifications.get(&notif_id).cloned());
            let Some(notif) = notif else {
                continue;
            };
            for deliv in deliveries {
                let payload = serde_json::json!({
                    "deliveryId": deliv.delivery_id,
                    "notification": notif,
                    "channel": deliv.channel,
                    "cursor": deliv.cursor,
                });
                match emitter.emit(ASSISTANT_BOT_DELIVERY_EVENT, payload).await {
                    Ok(()) => {
                        if self
                            .store()
                            .update_outbound_delivery(&deliv.delivery_id, true, None)
                            .is_ok()
                        {
                            delivered_count += 1;
                        }
                    }
                    Err(err) => {
                        let _ = self.store().update_outbound_delivery(
                            &deliv.delivery_id,
                            false,
                            Some(err.to_string()),
                        );
                    }
                }
            }
        }
        delivered_count
    }
}
