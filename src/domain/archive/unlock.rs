//! In-memory unlock grants for encrypted archives: cookie-scoped sessions,
//! password zeroization, TTL and session-count bounds. No cache or HTTP state.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use zeroize::Zeroizing;

use crate::core::util::{lock_recover, sha256_hex};

/// How long an in-memory unlock grant survives without use. Refreshing/entering
/// again always asks for the password; this only bounds abandoned tabs.
const UNLOCK_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_UNLOCK_SESSIONS: usize = 32;
const PASSWORD_FINGERPRINT_DOMAIN: &str = "mirador-archive-password\0";

/// Cookie-scoped, in-memory unlock grants for encrypted archives. Passwords
/// live only in this process memory (zeroized when a session is dropped),
/// keyed by the canonical archive path. Nothing here is written to the
/// profile, settings, URL or access log.
#[derive(Clone, Default)]
pub struct ArchiveUnlocks {
    sessions: Arc<Mutex<HashMap<String, Arc<UnlockSession>>>>,
}

pub struct UnlockSession {
    /// Grants are scoped by root name so the same physical archive mounted
    /// under two roots does not inherit an unlock from the other root.
    grants: Mutex<HashMap<(String, PathBuf), Zeroizing<String>>>,
    unlock_pass: AtomicBool,
    last_used: Mutex<Instant>,
}

impl Default for UnlockSession {
    fn default() -> Self {
        Self {
            grants: Mutex::new(HashMap::new()),
            unlock_pass: AtomicBool::new(false),
            last_used: Mutex::new(Instant::now()),
        }
    }
}

impl ArchiveUnlocks {
    pub fn new() -> Self {
        Self::default()
    }

    /// Look up a live session; expired sessions are dropped on the way.
    pub fn open(&self, id: &str) -> Option<Arc<UnlockSession>> {
        let mut sessions = lock_recover(&self.sessions);
        prune_unlocks(&mut sessions);
        let session = sessions.get(id)?.clone();
        session.touch();
        Some(session)
    }

    /// Store `password` for `archive` under an existing session or a fresh
    /// one. Returns the (possibly new) session id for the cookie.
    pub fn grant(&self, id: Option<&str>, archive: &Path, password: &str) -> String {
        self.grant_scoped(id, "", archive, password)
    }

    /// Root-scoped variant of [`Self::grant`].
    pub fn grant_scoped(
        &self,
        id: Option<&str>,
        scope: &str,
        archive: &Path,
        password: &str,
    ) -> String {
        let mut sessions = lock_recover(&self.sessions);
        prune_unlocks(&mut sessions);
        let (session_id, session) = match id.and_then(|id| sessions.get(id).cloned()) {
            Some(session) => (id.unwrap_or_default().to_string(), session),
            None => {
                let new_id = crate::core::util::random_hex(32);
                let session = Arc::new(UnlockSession::default());
                sessions.insert(new_id.clone(), session.clone());
                (new_id, session)
            }
        };
        session.grant_scoped(scope, archive, password);
        while sessions.len() > MAX_UNLOCK_SESSIONS {
            let victim = sessions
                .iter()
                .filter(|(candidate, _)| **candidate != session_id)
                .min_by_key(|(_, session)| session.last_used())
                .map(|(candidate, _)| candidate.clone());
            let Some(victim) = victim else { break };
            sessions.remove(&victim);
        }
        session_id
    }

    pub fn revoke(&self, id: &str) {
        lock_recover(&self.sessions).remove(id);
    }
}

impl UnlockSession {
    /// Password for one archive layer, if this session unlocked it.
    pub fn password_for(&self, archive: &Path) -> Option<Zeroizing<String>> {
        self.password_for_scoped("", archive)
    }

    /// Root-scoped variant of [`Self::password_for`].
    pub fn password_for_scoped(&self, scope: &str, archive: &Path) -> Option<Zeroizing<String>> {
        lock_recover(&self.grants)
            .get(&(scope.to_string(), archive.to_path_buf()))
            .cloned()
    }

    fn grant_scoped(&self, scope: &str, archive: &Path, password: &str) {
        lock_recover(&self.grants).insert(
            (scope.to_string(), archive.to_path_buf()),
            Zeroizing::new(password.to_string()),
        );
        self.touch();
    }

    fn touch(&self) {
        *lock_recover(&self.last_used) = Instant::now();
    }

    fn last_used(&self) -> Instant {
        *lock_recover(&self.last_used)
    }

    /// One-shot allowance for the document request that follows a successful
    /// unlock. Reloads are detected by the browser's `Cache-Control: max-age=0`
    /// and direct entries by the missing in-archive Referer; the request right
    /// after an unlock (and its native form 303) must pass once regardless.
    pub fn take_unlock_pass(&self) -> bool {
        self.unlock_pass.swap(false, Ordering::SeqCst)
    }

    pub fn set_unlock_pass(&self) {
        self.unlock_pass.store(true, Ordering::SeqCst);
    }

    pub fn has_grants(&self) -> bool {
        !lock_recover(&self.grants).is_empty()
    }
}

fn prune_unlocks(sessions: &mut HashMap<String, Arc<UnlockSession>>) {
    let now = Instant::now();
    sessions.retain(|_, session| now.duration_since(session.last_used()) < UNLOCK_TTL);
}

pub(crate) fn password_fingerprint(password: &str) -> String {
    sha256_hex(&format!("{PASSWORD_FINGERPRINT_DOMAIN}{password}"))
}
