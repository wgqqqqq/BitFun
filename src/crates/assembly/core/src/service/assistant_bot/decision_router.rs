//! Lightweight decision-model router for unmentioned group chat messages.
//!
//! Strictly bounded to `authorized_members ∩ online_assistants`. When the decision model
//! is unconfigured, disabled, unavailable, or returns an ambiguous/unauthorized answer,
//! returns `None` so `route_topic_message` deterministically falls back to the room owner.

use openbitfun_product_domains::assistant_bot::{AssistantId, AssistantProfile, TopicRecord};

/// Infer which online member assistant in a group topic best fits an unmentioned message.
pub async fn infer_group_candidate_with_decision_model(
    topic: &TopicRecord,
    message_body: &str,
    candidates: &[AssistantProfile],
) -> Option<AssistantId> {
    if candidates.is_empty() {
        return None;
    }

    // Attempt lightweight LLM decision model when credentials and AI adapter runtime are enabled.
    #[cfg(all(feature = "decision-model-credentials", feature = "ai-adapter-runtime"))]
    {
        if let Some(pick) = call_configured_decision_model(topic, message_body, candidates).await {
            if candidates.iter().any(|c| c.id == pick) {
                return Some(pick);
            }
        }
    }
    #[cfg(not(all(feature = "decision-model-credentials", feature = "ai-adapter-runtime")))]
    let _ = topic;

    // Deterministic lexical fallback over candidate name/role keywords when no decision model
    // is configured, keeping candidate selection strictly bounded and auditable.
    let lower = message_body.to_ascii_lowercase();
    let mut best: Option<(&AssistantProfile, usize)> = None;
    let mut tie = false;

    for candidate in candidates {
        let mut score = 0usize;
        for token in candidate
            .name
            .split_whitespace()
            .chain(candidate.role.split_whitespace())
        {
            let t = token.trim().to_ascii_lowercase();
            if t.len() >= 3 && lower.contains(&t) {
                score += 1;
            }
        }
        if score == 0 {
            continue;
        }
        match best {
            None => {
                best = Some((candidate, score));
                tie = false;
            }
            Some((_, best_score)) if score > best_score => {
                best = Some((candidate, score));
                tie = false;
            }
            Some((_, best_score)) if score == best_score => {
                tie = true;
            }
            _ => {}
        }
    }

    if tie {
        return None;
    }
    best.map(|(profile, _)| profile.id.clone())
}

/// Strictly parse and validate a decision-model raw text reply against the authorized candidate list.
pub(crate) fn parse_bounded_decision_reply(
    raw_reply: &str,
    candidates: &[AssistantProfile],
) -> Option<AssistantId> {
    let trimmed = raw_reply.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("NONE") {
        return None;
    }
    let cleaned = trimmed
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-');
    candidates
        .iter()
        .find(|c| c.id == cleaned)
        .map(|c| c.id.clone())
}

#[cfg(all(feature = "decision-model-credentials", feature = "ai-adapter-runtime"))]
async fn call_configured_decision_model(
    topic: &TopicRecord,
    message_body: &str,
    candidates: &[AssistantProfile],
) -> Option<AssistantId> {
    let config = crate::service::decision_model::get_config().await.ok()?;
    let endpoint = config.endpoint.trim().to_string();
    let model = config.model_name.trim().to_string();
    if endpoint.is_empty() || model.is_empty() {
        return None;
    }
    let api_key = crate::service::decision_model::get_api_key()
        .await
        .ok()
        .flatten()?;
    if api_key.trim().is_empty() {
        return None;
    }

    let candidate_lines: Vec<String> = candidates
        .iter()
        .map(|c| format!("- id={} | name={} | role={}", c.id, c.name, c.role))
        .collect();
    let prompt = format!(
        "Group topic: {}\nMessage: {}\nCandidates:\n{}\nReply ONLY with the exact `id` of the single best candidate, or NONE if unclear.",
        topic.title,
        message_body,
        candidate_lines.join("\n")
    );

    let request_url = if endpoint.ends_with("/chat/completions") {
        endpoint.clone()
    } else {
        format!("{}/chat/completions", endpoint.trim_end_matches('/'))
    };

    let ai_config = openbitfun_core_types::AIConfig {
        name: "assistant-bot-decision-router".to_string(),
        base_url: endpoint,
        request_url,
        api_key,
        model,
        format: "openai".to_string(),
        context_window: 4096,
        max_tokens: Some(32),
        max_images_per_request: None,
        temperature: Some(0.0),
        top_p: None,
        inline_think_in_text: false,
        custom_headers: None,
        custom_headers_mode: None,
        skip_ssl_verify: false,
        custom_request_body: None,
        custom_request_body_mode: None,
        responses: None,
    };

    let client = openbitfun_ai_adapters::AIClient::new(ai_config);
    let messages = vec![
        openbitfun_core_types::Message::system(
            "You route group chat messages to one authorized assistant ID. Output ONLY the exact candidate ID or NONE."
                .to_string(),
        ),
        openbitfun_core_types::Message::user(prompt),
    ];

    let response = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        client.send_message(messages, None),
    )
    .await
    .ok()?
    .ok()?;

    parse_bounded_decision_reply(&response.text, candidates)
}
