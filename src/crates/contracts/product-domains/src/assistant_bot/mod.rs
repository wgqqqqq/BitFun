//! Assistant Bot 2.0.X product-domain contracts.
//!
//! Contacts represent long-lived assistant identity; devices and workspaces represent execution
//! locations and resource scopes. Topic hosts own message/task authority; execution hosts own
//! run/approval authority.

pub mod approval;
pub mod conversation;
pub mod identity;
pub mod memory;
pub mod migration;
pub mod task;
pub mod triggers;
pub mod workflow;

pub use approval::*;
pub use conversation::*;
pub use identity::*;
pub use memory::*;
pub use migration::*;
pub use task::*;
pub use triggers::*;
pub use workflow::*;

/// Current assistant-bot protocol version advertised during 2.0.X capability negotiation.
pub const ASSISTANT_BOT_PROTOCOL_VERSION: u32 = 1;
