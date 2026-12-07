//! Per-run engine resolution (BuiltInClaw / ACP), demo credential sanitization,
//! routine version pinning, and physical desktop input takeover mutex.

/// Pure engine descriptor for policy evaluation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunEngineChoice {
    BuiltInClaw,
    AcpAgent { agent_id: String },
}

/// Resolve the engine pinned to a new run:
/// - Switching an assistant's default engine affects only new runs (caller passes active run's pinned engine untouched).
/// - Selecting an ACP engine requires the assistant to allow it AND the target execution workspace to support ACP.
pub fn resolve_run_engine(
    requested_override: Option<&RunEngineChoice>,
    assistant_default: &RunEngineChoice,
    allowed_engines: &[RunEngineChoice],
    target_workspace_supports_acp: bool,
) -> Result<RunEngineChoice, String> {
    let chosen = requested_override.unwrap_or(assistant_default).clone();
    if !allowed_engines.is_empty() && !allowed_engines.contains(&chosen) {
        return Err(format!(
            "engine '{chosen:?}' is not allowed for this assistant"
        ));
    }
    if matches!(chosen, RunEngineChoice::AcpAgent { .. }) && !target_workspace_supports_acp {
        return Err("ACP execution requires an authorized workspace that supports ACP".to_string());
    }
    Ok(chosen)
}

/// Outcome of requesting physical desktop keyboard/mouse control.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesktopLeaseDecision {
    /// Granted physical desktop lease with a new monotonic generation.
    Granted { new_generation: u64 },
    /// Isolated workspace or isolated browser context may run concurrently without taking the desktop mutex.
    ConcurrentIsolatedAllowed,
    /// Another worker currently owns physical desktop input.
    BusyHeldByOtherRun { holder_run_id: String },
    /// Local human user took over the desktop; automated input is halted until re-acquired explicitly.
    BlockedByHumanTakeover,
}

/// Enforce single-operator mutual exclusion on physical desktop input and immediate human takeover halt.
pub fn evaluate_desktop_lease_acquire(
    current_holder_run_id: Option<&str>,
    current_generation: u64,
    human_takeover_active: bool,
    requesting_run_id: &str,
    uses_shared_physical_desktop: bool,
) -> DesktopLeaseDecision {
    if !uses_shared_physical_desktop {
        return DesktopLeaseDecision::ConcurrentIsolatedAllowed;
    }
    if human_takeover_active {
        return DesktopLeaseDecision::BlockedByHumanTakeover;
    }
    match current_holder_run_id {
        None => DesktopLeaseDecision::Granted {
            new_generation: current_generation + 1,
        },
        Some(holder) if holder == requesting_run_id => DesktopLeaseDecision::Granted {
            new_generation: current_generation,
        },
        Some(holder) => DesktopLeaseDecision::BusyHeldByOtherRun {
            holder_run_id: holder.to_string(),
        },
    }
}

/// Verify whether an automated input event from `run_id` at `lease_generation` is still permitted.
/// Immediately returns `false` the instant a human takeover occurs or the lease is revoked.
pub fn is_automated_desktop_input_permitted(
    current_holder_run_id: Option<&str>,
    current_generation: u64,
    human_takeover_active: bool,
    run_id: &str,
    run_lease_generation: u64,
) -> bool {
    !human_takeover_active
        && current_holder_run_id == Some(run_id)
        && current_generation == run_lease_generation
}

/// Sanitize a recorded login/auth step during demonstration learning:
/// plaintext secrets are forbidden; only a vault `credential_ref_id` may be retained.
pub fn sanitize_demo_login_step(
    credential_ref_id: Option<&str>,
    contains_raw_secret: bool,
) -> Result<String, String> {
    if contains_raw_secret {
        return Err("raw credentials must never be stored in demonstration recordings".to_string());
    }
    match credential_ref_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => Ok(id.to_string()),
        None => Err("login steps must reference a vault credential_ref_id".to_string()),
    }
}
