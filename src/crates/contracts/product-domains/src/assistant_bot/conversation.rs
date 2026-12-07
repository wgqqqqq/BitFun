//! Conversation topics, stable messages, offline pending delivery, and permission-scoped artifacts.

use serde::{Deserialize, Serialize};

use super::identity::AssistantId;

/// Conversation topic kind.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TopicKind {
    #[default]
    PrimaryChat,
    DirectChat,
    GroupChat,
    SideTopic,
    #[serde(other)]
    Unknown,
}

/// Persistent conversation/topic owned by `writer_host_device_id`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TopicRecord {
    pub id: String,
    pub kind: TopicKind,
    pub title: String,
    /// Host device authoritative for message ordering and task delegation in this topic.
    pub writer_host_device_id: String,
    /// Default/room owner assistant (for PrimaryChat/DirectChat this is the assistant; for GroupChat it is the room owner).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_assistant_id: Option<AssistantId>,
    /// Authorized member assistants (server-enforced membership for direct & group topics).
    #[serde(default)]
    pub member_assistant_ids: Vec<AssistantId>,
    /// Existing OpenBitFun session ID backing interactive context when bound.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backing_session_id: Option<String>,
    /// Workspace ID associated with `backing_session_id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backing_workspace_id: Option<String>,
    /// Optional parent topic when opened as a side topic for a long project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_topic_id: Option<String>,
    #[serde(default)]
    pub pinned_task_ids: Vec<String>,
    #[serde(default = "default_topic_version")]
    pub version: u64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

fn default_topic_version() -> u64 {
    1
}

/// Who sent a topic message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TopicMessageSender {
    User {
        #[serde(rename = "deviceId")]
        device_id: String,
    },
    Assistant {
        #[serde(rename = "assistantId")]
        assistant_id: AssistantId,
    },
    System,
}

impl Default for TopicMessageSender {
    fn default() -> Self {
        Self::System
    }
}

/// User intent when sending a message while work is already in progress.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MessageTaskIntent {
    /// Let host rules decide (short Q&A or new task).
    #[default]
    Auto,
    /// Explicitly supplement an existing task with additional constraints or inputs.
    SupplementTask {
        #[serde(rename = "taskId")]
        task_id: String,
    },
    /// Explicitly create a separate concurrent delegation.
    NewTask,
    /// Reply directly to an assistant question or side thread.
    SideReply {
        #[serde(rename = "replyToMessageId")]
        reply_to_message_id: String,
    },
}

/// Delivery state of a message (supports mobile offline pending queue -> confirmed by topic host).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MessageDeliveryState {
    /// Queued locally on a controller client while the topic host is unreachable.
    PendingDelivery,
    /// Accepted and persisted by the topic host.
    #[default]
    Confirmed,
    /// Delivered and acknowledged by downstream execution/recipients.
    Delivered,
    Failed {
        reason: String,
    },
}

/// Visibility boundary of a cross-device artifact reference.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArtifactVisibility {
    /// Visible only inside its producing private chat/assistant scope.
    #[default]
    PrivateToOwner,
    /// Explicitly authorized for specific topics or handoff targets.
    AuthorizedTopics,
    /// Authorized for the user's account devices.
    AccountScoped,
    #[serde(other)]
    Unknown,
}

/// Permission-scoped cross-device artifact reference (never leaks raw host local paths as links).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ArtifactRef {
    pub artifact_id: String,
    pub source_device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_workspace_id: Option<String>,
    pub task_id: String,
    pub run_id: String,
    pub run_generation: u64,
    pub media_type: String,
    pub title: String,
    pub size_bytes: u64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sha256: String,
    #[serde(default)]
    pub visibility: ArtifactVisibility,
    #[serde(default)]
    pub authorized_topic_ids: Vec<String>,
    #[serde(default)]
    pub authorized_assistant_ids: Vec<AssistantId>,
    /// Opaque host-resolved fetch token/locator consumed over OBP, never a raw OS path.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub fetch_locator: String,
    #[serde(default)]
    pub revoked: bool,
    pub created_at_ms: i64,
}

impl ArtifactRef {
    /// Returns true if `topic_id` or `assistant_id` is authorized to view/fetch this artifact.
    pub fn is_accessible_by(&self, topic_id: Option<&str>, assistant_id: Option<&str>) -> bool {
        if self.revoked {
            return false;
        }
        match self.visibility {
            ArtifactVisibility::AccountScoped => true,
            ArtifactVisibility::AuthorizedTopics => {
                topic_id.is_some_and(|tid| self.authorized_topic_ids.iter().any(|x| x == tid))
                    || assistant_id
                        .is_some_and(|aid| self.authorized_assistant_ids.iter().any(|x| x == aid))
            }
            ArtifactVisibility::PrivateToOwner => {
                assistant_id
                    .is_some_and(|aid| self.authorized_assistant_ids.iter().any(|x| x == aid))
                    && topic_id.map_or(true, |tid| {
                        self.authorized_topic_ids.is_empty()
                            || self.authorized_topic_ids.iter().any(|x| x == tid)
                    })
            }
            ArtifactVisibility::Unknown => false,
        }
    }
}

/// Durable message inside a topic.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TopicMessage {
    pub id: String,
    pub topic_id: String,
    /// Client-generated idempotency key so offline retries never duplicate messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_message_id: Option<String>,
    pub sender: TopicMessageSender,
    pub body: String,
    /// Explicit `@assistant_id` mentions parsed from the message.
    #[serde(default)]
    pub mentions: Vec<AssistantId>,
    #[serde(default)]
    pub intent: MessageTaskIntent,
    #[serde(default)]
    pub delivery_state: MessageDeliveryState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_run_id: Option<String>,
    #[serde(default)]
    pub artifact_refs: Vec<ArtifactRef>,
    pub created_at_ms: i64,
}
