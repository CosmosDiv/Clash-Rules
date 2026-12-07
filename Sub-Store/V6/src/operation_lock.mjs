export function createOperationLock(storage, { key, leaseMs, now, token } = {}) {
  if (!storage || typeof storage.read !== "function" || typeof storage.write !== "function"
      || typeof key !== "string" || !key || !Number.isFinite(leaseMs) || leaseMs <= 0
      || typeof now !== "function" || typeof token !== "function") {
    throw new Error("OPERATION_LOCK_DEPENDENCIES_REQUIRED");
  }

  function acquire(mode) {
    const current = storage.read(key);
    if (current && Number(current.expiresAt) > now()) throw new Error("NATIVE_OPERATION_IN_PROGRESS");
    const owner = token();
    const lock = { owner, mode, startedAt: now(), expiresAt: now() + leaseMs };
    storage.write(lock, key);
    if (storage.read(key)?.owner !== owner) throw new Error("NATIVE_OPERATION_LOCK_LOST");
    let invalid = false;
    const assertOwned = () => {
      if (invalid) throw new Error("NATIVE_OPERATION_LOCK_LOST");
      try {
        const current = storage.read(key);
        const expiresAt = Number(current?.expiresAt);
        if (current?.owner !== owner || !Number.isFinite(expiresAt) || expiresAt <= now()) throw new Error("NATIVE_OPERATION_LOCK_LOST");
      } catch {
        invalid = true;
        throw new Error("NATIVE_OPERATION_LOCK_LOST");
      }
      return true;
    };
    const release = () => {
      try {
        if (storage.read(key)?.owner === owner) storage.write({ owner: null, mode: "idle", expiresAt: 0 }, key);
      } catch {
        invalid = true;
      }
    };
    release.renew = () => {
      if (invalid) return false;
      try {
        const current = storage.read(key);
        const expiresAt = Number(current?.expiresAt);
        if (current?.owner !== owner || !Number.isFinite(expiresAt) || expiresAt <= now()) {
          invalid = true;
          return false;
        }
        storage.write({ ...current, expiresAt: now() + leaseMs }, key);
        const renewed = storage.read(key);
        const renewedUntil = Number(renewed?.expiresAt);
        if (renewed?.owner !== owner || !Number.isFinite(renewedUntil) || renewedUntil <= now()) {
          invalid = true;
          return false;
        }
        return true;
      } catch {
        invalid = true;
        return false;
      }
    };
    release.assertOwned = assertOwned;
    return release;
  }

  async function run(mode, task) {
    if (typeof task !== "function") throw new Error("OPERATION_LOCK_TASK_REQUIRED");
    const release = acquire(mode);
    let invalid = false;
    const heartbeat = setInterval(() => {
      if (!release.renew()) invalid = true;
    }, Math.max(10, Math.floor(leaseMs / 3)));
    const guard = {
      assertOwned() {
        if (invalid) throw new Error("NATIVE_OPERATION_LOCK_LOST");
        try { return release.assertOwned(); }
        catch { invalid = true; throw new Error("NATIVE_OPERATION_LOCK_LOST"); }
      },
    };
    try {
      guard.assertOwned();
      const result = await task(guard);
      guard.assertOwned();
      return result;
    }
    finally { clearInterval(heartbeat); release(); }
  }

  return { acquire, run };
}
