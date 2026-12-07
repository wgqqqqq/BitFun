//! Assistant Bot 2.0.X persistent service layer.
//!
//! Owns crash-safe storage, staged legacy migration, primary-chat convergence,
//! task/handoff/run persistence, trigger occurrence deduplication, durable Inbox
//! read state, atomic approvals, write-ahead external action ledgers, five-point
//! scoped memory enforcement, demonstration learning, and desktop takeover leases.

pub mod approvals_and_memory;
pub mod contacts_and_topics;
pub mod demo_and_takeover;
pub mod migration;
pub mod store;
pub mod triggers_and_inbox;

pub use contacts_and_topics::{
    RunReportResult, SendMessageOutcome, SendTopicMessageInput, StartRunOutcome,
};
pub use migration::MigrationRunMode;
pub use store::{AssistantBotDatabase, AssistantBotStore, ASSISTANT_BOT_STORE_SCHEMA_VERSION};
pub use triggers_and_inbox::{AssistantInboxProjection, TriggerIngestResult};
