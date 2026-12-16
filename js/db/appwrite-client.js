/**
 * Appwrite v30 Client & TablesDB Service Bootstrap
 *
 * Uses the modern Appwrite TablesDB API (tables/rows/columns) with seamless
 * Anonymous Session onboarding, optional Email/Password account linking,
 * and automatic offline degradation when Appwrite is unreachable.
 */

import { Account, Client, Functions, ID, Permission, Query, Role, Storage, TablesDB } from 'appwrite';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

export const APPWRITE_CONFIG = {
  // Cloud sync is opt-in via VITE_APPWRITE_CLOUD_SYNC=true so local testing runs with zero 401/404 noise
  cloudEnabled: String(env.VITE_APPWRITE_CLOUD_SYNC || '').toLowerCase() === 'true',
  endpoint: env.VITE_APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1',
  projectId: env.VITE_APPWRITE_PROJECT_ID || '6ad595cf003524d6e617',
  databaseId: env.VITE_APPWRITE_DATABASE_ID || 'scriptcraft_db',
  samplesBucketId: env.VITE_APPWRITE_SAMPLES_BUCKET_ID || 'handwriting_samples',
  aiFunctionId: env.VITE_APPWRITE_AI_FUNCTION_ID || 'ai-handwriting-proxy',
  tables: {
    handProfiles: 'hand_profiles',
    profileGlyphs: 'profile_glyphs',
    documents: 'documents',
    stylePresets: 'style_presets',
    importJobs: 'import_jobs'
  }
};

export const client = new Client()
  .setEndpoint(APPWRITE_CONFIG.endpoint)
  .setProject(APPWRITE_CONFIG.projectId);

export const account = new Account(client);
export const tablesDB = new TablesDB(client);
export const storage = new Storage(client);
export const functions = new Functions(client);

export { ID, Permission, Query, Role };

let sessionState = {
  ready: false,
  online: false,
  user: null,
  error: null
};

const listeners = new Set();

export function onCloudStatusChange(cb) {
  listeners.add(cb);
  cb({ ...sessionState });
  return () => listeners.delete(cb);
}

function emitStatus() {
  const snap = { ...sessionState };
  for (const cb of listeners) {
    try {
      cb(snap);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getCloudStatus() {
  return { ...sessionState };
}

/**
 * Ensures an authenticated Appwrite session exists (reuses existing cookie session
 * or silently creates an Anonymous Session so row-level permissions work immediately).
 * Gracefully degrades to offline mode if network/CORS/project setup is unavailable.
 */
export async function initAppwriteSession({ forceConnect = false } = {}) {
  if (!APPWRITE_CONFIG.projectId) {
    sessionState = { ready: true, online: false, user: null, error: 'No project ID configured' };
    emitStatus();
    return sessionState;
  }

  if (!APPWRITE_CONFIG.cloudEnabled && !forceConnect) {
    sessionState = {
      ready: true,
      online: false,
      user: null,
      error: 'Local IndexedDB Mode (run "appwrite push tables" & set VITE_APPWRITE_CLOUD_SYNC=true for Cloud Sync)'
    };
    emitStatus();
    return sessionState;
  }

  try {
    let user = null;
    try {
      user = await account.get();
    } catch {
      await account.createAnonymousSession();
      user = await account.get();
    }

    // Probe TablesDB once so we never report "Connected" when tables aren't provisioned yet
    await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.handProfiles,
      queries: [Query.limit(1)]
    });

    sessionState = { ready: true, online: true, user, error: null };
  } catch (err) {
    sessionState = {
      ready: true,
      online: false,
      user: null,
      error: err?.code === 404
        ? 'TablesDB not provisioned yet (run "appwrite push tables") — using Local IndexedDB Cache'
        : (err?.message || 'Offline mode (Appwrite unreachable)')
    };
  }
  emitStatus();
  return sessionState;
}

export async function signInWithEmail(email, password) {
  try {
    await account.deleteSession({ sessionId: 'current' });
  } catch {
    // ignore if no active session
  }
  await account.createEmailPasswordSession({ email, password });
  const user = await account.get();
  sessionState = { ready: true, online: true, user, error: null };
  emitStatus();
  return user;
}

export async function upgradeOrRegisterAccount(email, password, name = '') {
  if (sessionState.user && !sessionState.user.email) {
    // Upgrade existing anonymous user seamlessly without losing any TablesDB rows!
    await account.updateEmail({ email, password });
    if (name) await account.updateName({ name });
    const user = await account.get();
    sessionState = { ready: true, online: true, user, error: null };
    emitStatus();
    return user;
  }
  await account.create({ userId: ID.unique(), email, password, name: name || undefined });
  return signInWithEmail(email, password);
}

export async function signOutToAnonymous() {
  try {
    await account.deleteSession({ sessionId: 'current' });
  } catch {
    // ignore
  }
  return initAppwriteSession();
}
