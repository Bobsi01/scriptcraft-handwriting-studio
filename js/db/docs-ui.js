/**
 * Saved Documents & Appwrite TablesDB Cloud Sync Modal Controller
 */

import {
  onCloudStatusChange,
  signInWithEmail,
  signOutToAnonymous,
  upgradeOrRegisterAccount
} from './appwrite-client.js';
import { DocumentRepo } from './repositories.js';

export function initDocsDrawer({ getCurrentDocPayload, onLoadDocument, showToast }) {
  const modal = document.getElementById('docsModal');
  if (!modal) return;

  const btnOpen = document.getElementById('btnOpenDocs');
  const btnClose = document.getElementById('btnCloseDocsModal');
  const statusDot = document.getElementById('cloudStatusDot');
  const accountSummary = document.getElementById('cloudAccountSummary');
  const inputDocTitle = document.getElementById('inputDocTitle');
  const btnSaveDocNow = document.getElementById('btnSaveDocNow');
  const docsList = document.getElementById('docsList');

  const authForm = document.getElementById('accountAuthForm');
  const inputAuthEmail = document.getElementById('inputAuthEmail');
  const inputAuthPassword = document.getElementById('inputAuthPassword');
  const btnAuthSignIn = document.getElementById('btnAuthSignIn');
  const btnAuthRegister = document.getElementById('btnAuthRegister');
  const signedInRow = document.getElementById('accountSignedInRow');
  const signedInEmailText = document.getElementById('signedInEmailText');
  const btnAuthSignOut = document.getElementById('btnAuthSignOut');

  let activeDocId = null;
  let isCloudOnline = false;

  onCloudStatusChange((status) => {
    isCloudOnline = !!status.online;
    if (statusDot) {
      statusDot.classList.toggle('online', !!status.online);
      statusDot.classList.toggle('offline', !status.online);
      statusDot.title = status.online
        ? `Connected to Appwrite TablesDB (${status.user?.email || 'Anonymous Session'})`
        : 'Offline Local Cache Mode';
    }
    if (!accountSummary) return;
    if (!status.ready) {
      accountSummary.textContent = 'Connecting to Appwrite TablesDB...';
    } else if (status.online) {
      const hasEmail = Boolean(status.user?.email);
      accountSummary.textContent = hasEmail
        ? `Synced via Appwrite TablesDB as ${status.user.email}`
        : `Connected via Anonymous TablesDB Session (${status.user.$id.slice(0, 8)}…) — link an email to sync across devices.`;
      authForm.classList.toggle('hidden', hasEmail);
      signedInRow.classList.toggle('hidden', !hasEmail);
      if (hasEmail) signedInEmailText.textContent = `Signed in as ${status.user.email}`;
    } else {
      accountSummary.textContent = `Offline Local Mode (IndexedDB cache active) — ${status.error || 'Appwrite unreachable'}`;
      authForm.classList.remove('hidden');
      signedInRow.classList.add('hidden');
    }
  });

  async function refreshDocsList() {
    const docs = await DocumentRepo.listDocuments();
    docsList.innerHTML = '';
    if (!docs.length) {
      docsList.innerHTML = isCloudOnline
        ? '<div class="empty-state">No saved documents yet. Click "Save Current" to store in Appwrite TablesDB + local offline cache.</div>'
        : '<div class="empty-state">No saved documents yet. Click "Save Current" to save to your browser\'s local offline cache.</div>';
      return;
    }

    for (const doc of docs) {
      const row = document.createElement('div');
      row.className = 'doc-item';

      const main = document.createElement('div');
      main.className = 'doc-item-main';
      const updated = doc.$updatedAt ? new Date(doc.$updatedAt).toLocaleString() : 'Local';
      main.innerHTML = `<strong>${escapeHtml(doc.title || 'Untitled Note')}</strong><span>${doc.wordCount || 0} words • ${updated}</span>`;

      const actions = document.createElement('div');
      actions.className = 'doc-item-actions';

      const btnLoad = document.createElement('button');
      btnLoad.type = 'button';
      btnLoad.className = 'btn btn-secondary';
      btnLoad.textContent = 'Open';
      btnLoad.addEventListener('click', () => {
        activeDocId = doc.$id;
        inputDocTitle.value = doc.title || 'Untitled Note';
        onLoadDocument?.(doc);
        modal.classList.add('hidden');
        showToast(`Loaded "${doc.title}"`);
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-ghost danger';
      btnDel.textContent = 'Delete';
      btnDel.addEventListener('click', async () => {
        await DocumentRepo.deleteDocument(doc.$id);
        if (activeDocId === doc.$id) activeDocId = null;
        await refreshDocsList();
        showToast('Deleted document');
      });

      actions.appendChild(btnLoad);
      actions.appendChild(btnDel);
      row.appendChild(main);
      row.appendChild(actions);
      docsList.appendChild(row);
    }
  }

  btnSaveDocNow.addEventListener('click', async () => {
    try {
      const payload = getCurrentDocPayload();
      const title = inputDocTitle.value.trim() || 'Untitled Note';
      const res = await DocumentRepo.saveDocument({
        id: activeDocId,
        title,
        content: payload.content,
        profileId: payload.profileId,
        seed: payload.seed,
        settings: payload.settings
      });
      activeDocId = res.doc.$id;
      await refreshDocsList();
      showToast(res.synced ? `Saved "${title}" to Appwrite TablesDB` : `Saved "${title}" to offline cache`);
    } catch (err) {
      showToast(`Save failed: ${err?.message || err}`);
    }
  });

  authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await signInWithEmail(inputAuthEmail.value.trim(), inputAuthPassword.value);
      await refreshDocsList();
      showToast('Signed in to Appwrite Cloud');
    } catch (err) {
      showToast(`Sign in failed: ${err?.message || err}`);
    }
  });

  btnAuthRegister.addEventListener('click', async () => {
    try {
      await upgradeOrRegisterAccount(inputAuthEmail.value.trim(), inputAuthPassword.value);
      await refreshDocsList();
      showToast('Account linked to Appwrite TablesDB');
    } catch (err) {
      showToast(`Registration failed: ${err?.message || err}`);
    }
  });

  btnAuthSignOut.addEventListener('click', async () => {
    await signOutToAnonymous();
    activeDocId = null;
    await refreshDocsList();
    showToast('Signed out (switched to local anonymous session)');
  });

  btnOpen?.addEventListener('click', async () => {
    modal.classList.remove('hidden');
    await refreshDocsList();
  });
  btnClose?.addEventListener('click', () => modal.classList.add('hidden'));
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
