// Clear the server-backed identity snapshot only. Workspace choices and
// local learning history must survive logout so signing out does not erase work.
const identityCachePrefix = "learnflow_learner";

export const logoutSignalKey = "learnflow:logout";

export function clearIdentityCaches(): void {
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (!key || (key !== identityCachePrefix && !key.startsWith(`${identityCachePrefix}:`))) continue;
      try { storage.removeItem(key); } catch { /* Storage must not prevent UI teardown. */ }
    }
  } catch { /* Storage can be blocked by browser policy. */ }
}

export function broadcastLogout(startedAt: number): void {
  try {
    window.localStorage.setItem(logoutSignalKey, JSON.stringify({
      // This is a notification nonce, not a credential; support plain HTTP too.
      id: `${Date.now()}:${Math.random().toString(36).slice(2)}`,
      startedAt,
    }));
  } catch { /* The current tab must still sign out when storage is unavailable. */ }
}

export function logoutSignalTime(event: StorageEvent): number | null {
  if (event.key !== logoutSignalKey || !event.newValue) return null;
  try {
    if (event.storageArea && event.storageArea !== window.localStorage) return null;
    const signal = JSON.parse(event.newValue) as { id?: unknown; startedAt?: unknown };
    return typeof signal.id === "string" && typeof signal.startedAt === "number"
      && Number.isFinite(signal.startedAt) ? signal.startedAt : null;
  } catch {
    return null;
  }
}
