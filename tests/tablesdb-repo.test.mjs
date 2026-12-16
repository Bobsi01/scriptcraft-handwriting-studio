import test from 'node:test';
import assert from 'node:assert/strict';
import { createRepositories, ownerPermissions } from '../js/db/repositories.js';

function createMockTablesDB() {
  const state = {
    transactions: [],
    stagedOps: [],
    committedTx: [],
    rows: new Map()
  };

  const tdb = {
    async createTransaction({ ttl }) {
      const tx = { $id: `tx_${state.transactions.length + 1}`, ttl };
      state.transactions.push(tx);
      return tx;
    },
    async createOperations({ transactionId, operations }) {
      state.stagedOps.push({ transactionId, operations });
      for (const op of operations) {
        if (op.action === 'create') {
          state.rows.set(`${op.tableId}:${op.rowId}`, {
            $id: op.rowId,
            ...op.data,
            $permissions: op.permissions
          });
        }
      }
      return { $id: transactionId };
    },
    async updateTransaction({ transactionId, commit }) {
      if (commit) state.committedTx.push(transactionId);
      return { $id: transactionId, status: commit ? 'committed' : 'rolled_back' };
    },
    async listRows({ tableId }) {
      const rows = [];
      for (const [k, v] of state.rows.entries()) {
        if (k.startsWith(`${tableId}:`)) rows.push(v);
      }
      return { total: rows.length, rows };
    },
    async upsertRow({ tableId, rowId, data, permissions }) {
      const row = { $id: rowId, ...data, $permissions: permissions };
      state.rows.set(`${tableId}:${rowId}`, row);
      return row;
    },
    async createRow({ tableId, rowId, data, permissions }) {
      const row = { $id: rowId, ...data, $permissions: permissions };
      state.rows.set(`${tableId}:${rowId}`, row);
      return row;
    },
    async deleteRow({ tableId, rowId }) {
      state.rows.delete(`${tableId}:${rowId}`);
      return {};
    }
  };

  return { tdb, state };
}

test('ownerPermissions enforces strict owner-only permissions unless explicitly public', () => {
  const priv = ownerPermissions('user_abc', false);
  assert.deepEqual(priv, [
    'read("user:user_abc")',
    'update("user:user_abc")',
    'delete("user:user_abc")'
  ]);
  const pub = ownerPermissions('user_abc', true);
  assert.ok(pub.includes('read("any")'));
});

test('HandProfileRepo uses TablesDB transactions to atomically save profile and glyph rows', async () => {
  const { tdb, state } = createMockTablesDB();
  const { HandProfileRepo, DocumentRepo } = createRepositories({
    tdb,
    getStatus: () => ({ online: true, user: { $id: 'user_42' } })
  });

  const saveRes = await HandProfileRepo.saveImportedProfile({
    name: 'Daniel Gel Test',
    sourceType: 'calibration_cv',
    baseProfile: 'daniel',
    styleDna: { slantDeg: 2.5, cursiveJoin: 0.2 },
    glyphMap: {
      a: [{ w: 0.65, strokes: [[[0.1, -0.5, 1.0], [0.5, 0.0, 1.1]]], origin: 'extracted', confidence: 0.95 }],
      b: [{ w: 0.70, strokes: [[[0.1, -1.8, 1.0], [0.1, 0.0, 1.2]]], origin: 'extracted', confidence: 0.92 }]
    }
  });

  assert.equal(saveRes.synced, true);
  assert.equal(saveRes.glyphCount, 2);
  assert.equal(state.committedTx.length, 1, 'should commit a TablesDB transaction');

  // Verify strict row-level permissions on persisted profile
  const savedProfileRow = state.rows.get(`hand_profiles:${saveRes.profile.$id}`);
  assert.ok(savedProfileRow);
  assert.ok(savedProfileRow.$permissions.includes('read("user:user_42")'));
  assert.ok(!savedProfileRow.$permissions.includes('read("any")'));

  // Reload glyph map back from TablesDB
  const loadedMap = await HandProfileRepo.loadProfileGlyphMap(saveRes.profile.$id);
  assert.equal(loadedMap.a.length, 1);
  assert.equal(loadedMap.b[0].w, 0.7);

  // DocumentRepo upsert + list + delete
  const docRes = await DocumentRepo.saveDocument({
    title: 'Lab Essay',
    content: 'Hello realistic handwriting world',
    profileId: saveRes.profile.$id,
    seed: 9001,
    settings: { fontSize: 17.5 }
  });
  assert.equal(docRes.synced, true);
  assert.equal(docRes.doc.wordCount, 4);

  const docs = await DocumentRepo.listDocuments();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].title, 'Lab Essay');

  await DocumentRepo.deleteDocument(docRes.doc.$id);
  const afterDel = await DocumentRepo.listDocuments();
  assert.equal(afterDel.length, 0);
});

test('Repositories degrade gracefully when offline without throwing', async () => {
  const { tdb } = createMockTablesDB();
  const { HandProfileRepo, DocumentRepo } = createRepositories({
    tdb,
    getStatus: () => ({ online: false, user: null })
  });

  const prof = await HandProfileRepo.saveImportedProfile({
    name: 'Offline Hand',
    glyphMap: { a: [{ w: 0.6, strokes: [[[0, 0], [0.5, -0.5]]] }] }
  });
  assert.equal(prof.synced, false);
  assert.equal(prof.glyphCount, 1);

  const doc = await DocumentRepo.saveDocument({ title: 'Draft', content: 'Offline text' });
  assert.equal(doc.synced, false);
});
