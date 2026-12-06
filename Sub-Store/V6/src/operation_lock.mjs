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
    return () => {
      if (storage.read(key)?.owner === owner) storage.write({ owner: null, mode: "idle", expiresAt: 0 }, key);
    };
  }

  async function run(mode, task) {
    if (typeof task !== "function") throw new Error("OPERATION_LOCK_TASK_REQUIRED");
    const release = acquire(mode);
    try { return await task(); }
    finally { release(); }
  }

  return { acquire, run };
}
