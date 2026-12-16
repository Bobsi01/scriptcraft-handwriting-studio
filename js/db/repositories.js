/**
 * ScriptCraft Appwrite TablesDB Repositories (v30 SDK)
 *
 * Uses strict row-level permissions (owner read/update/delete), TablesDB atomic
 * transactions for multi-glyph imports, and an offline-first IndexedDB mirror.
 */

import {
  APPWRITE_CONFIG,
  getCloudStatus,
  ID,
  Permission,
  Query,
  Role,
  tablesDB
} from './appwrite-client.js';
import { cacheDelete, cacheGetAll, cachePut, cachePutMany } from './local-cache.js';

export function ownerPermissions(userId, isPublic = false) {
  if (!userId) return [];
  const perms = [
    Permission.read(Role.user(userId)),
    Permission.update(Role.user(userId)),
    Permission.delete(Role.user(userId))
  ];
  if (isPublic) perms.push(Permission.read(Role.any()));
  return perms;
}

function safeParse(json, fallback) {
  if (!json) return fallback;
  if (typeof json === 'object') return json;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

function slugify(name) {
  const base = (name || 'custom-hand')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 44);
  return `${base || 'hand'}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Factory allowing dependency injection of `tdb` and `getStatus` for clean unit testing!
 */
export function createRepositories({
  tdb = tablesDB,
  getStatus = getCloudStatus,
  config = APPWRITE_CONFIG
} = {}) {
  const dbId = config.databaseId;
  const T = config.tables;

  const isCloudReady = () => {
    const s = getStatus();
    return Boolean(s && s.online && s.user && s.user.$id);
  };

  const currentUserId = () => getStatus()?.user?.$id || 'local-offline-user';

  // ================= HAND PROFILES & VECTOR GLYPHS =================
  const HandProfileRepo = {
    async listProfiles() {
      const cached = await cacheGetAll('hand_profiles');
      if (!isCloudReady()) return cached;

      try {
        const res = await tdb.listRows({
          databaseId: dbId,
          tableId: T.handProfiles,
          queries: [Query.equal('ownerId', currentUserId()), Query.orderDesc('$updatedAt'), Query.limit(50)]
        });
        const rows = (res.rows || []).map((r) => ({
          ...r,
          styleDna: safeParse(r.styleDnaJson, {})
        }));
        await cachePutMany('hand_profiles', rows);
        return rows;
      } catch {
        return cached;
      }
    },

    async loadProfileGlyphMap(profileId) {
      const allCached = await cacheGetAll('profile_glyphs');
      const localGlyphs = allCached.filter((g) => g.profileId === profileId);

      const assembleMap = (rows) => {
        const map = {};
        const sorted = [...rows].sort((a, b) => (a.variantIndex || 0) - (b.variantIndex || 0));
        for (const r of sorted) {
          const ch = r.charCode;
          if (!ch) continue;
          const strokes = safeParse(r.strokesJson, []);
          const anchors = safeParse(r.anchorsJson, null);
          if (!map[ch]) map[ch] = [];
          map[ch].push({
            w: Number(r.advanceWidth) || 0.62,
            strokes,
            anchors,
            origin: r.origin || 'extracted',
            confidence: r.confidence ?? 1.0,
            $id: r.$id
          });
        }
        return map;
      };

      if (!isCloudReady()) return assembleMap(localGlyphs);

      try {
        const rows = [];
        let cursor = null;
        for (let page = 0; page < 4; page++) {
          const queries = [
            Query.equal('profileId', profileId),
            Query.limit(150)
          ];
          if (cursor) queries.push(Query.cursorAfter(cursor));
          const res = await tdb.listRows({
            databaseId: dbId,
            tableId: T.profileGlyphs,
            queries,
            ttl: 30
          });
          const batch = res.rows || [];
          rows.push(...batch);
          if (batch.length < 150) break;
          cursor = batch[batch.length - 1].$id;
        }
        await cachePutMany('profile_glyphs', rows);
        return assembleMap(rows);
      } catch {
        return assembleMap(localGlyphs);
      }
    },

    /**
     * Atomically creates a Hand Profile and persists all its vector glyph variants
     * using Appwrite TablesDB Transactions (with automatic local IndexedDB fallback).
     */
    async saveImportedProfile({
      name,
      sourceType = 'photo_ai',
      baseProfile = 'daniel',
      styleDna = {},
      glyphMap = {},
      sampleFileId = null,
      isPublic = false
    }) {
      const ownerId = currentUserId();
      const profileId = ID.unique();
      const slug = slugify(name);
      const perms = ownerPermissions(ownerId, isPublic);

      const glyphRows = [];
      for (const [charCode, variants] of Object.entries(glyphMap)) {
        if (!Array.isArray(variants)) continue;
        variants.forEach((v, variantIndex) => {
          if (!v || !Array.isArray(v.strokes) || v.strokes.length === 0) return;
          glyphRows.push({
            $id: ID.unique(),
            profileId,
            ownerId,
            charCode: String(charCode).slice(0, 8),
            variantIndex,
            advanceWidth: Math.max(0.08, Math.min(3.8, Number(v.w) || 0.62)),
            strokesJson: JSON.stringify(v.strokes),
            anchorsJson: v.anchors ? JSON.stringify(v.anchors) : null,
            contextPosition: v.contextPosition || 'any',
            origin: v.origin || 'extracted',
            confidence: Math.max(0, Math.min(1, Number(v.confidence ?? 1.0)))
          });
        });
      }

      const profileRow = {
        $id: profileId,
        ownerId,
        name: String(name || 'My Handwriting').slice(0, 100),
        slug,
        sourceType,
        baseProfile,
        styleDnaJson: JSON.stringify(styleDna || {}),
        styleDna,
        glyphCount: glyphRows.length,
        sampleFileId: sampleFileId || null,
        isPublic: !!isPublic,
        version: 1,
        $updatedAt: new Date().toISOString()
      };

      // Persist immediately to local IndexedDB mirror so UI updates instantaneously
      await cachePut('hand_profiles', profileRow);
      await cachePutMany('profile_glyphs', glyphRows);

      if (!isCloudReady()) {
        return { profile: profileRow, synced: false, glyphCount: glyphRows.length };
      }

      try {
        // Use TablesDB Transaction for atomic profile + glyph creation
        const tx = await tdb.createTransaction({ ttl: 120 });
        const profilePayload = {
          ownerId: profileRow.ownerId,
          name: profileRow.name,
          slug: profileRow.slug,
          sourceType: profileRow.sourceType,
          baseProfile: profileRow.baseProfile,
          styleDnaJson: profileRow.styleDnaJson,
          glyphCount: profileRow.glyphCount,
          sampleFileId: profileRow.sampleFileId,
          isPublic: profileRow.isPublic,
          version: profileRow.version
        };

        const operations = [
          {
            action: 'create',
            databaseId: dbId,
            tableId: T.handProfiles,
            rowId: profileId,
            data: profilePayload,
            permissions: perms
          }
        ];

        for (const g of glyphRows) {
          operations.push({
            action: 'create',
            databaseId: dbId,
            tableId: T.profileGlyphs,
            rowId: g.$id,
            data: {
              profileId: g.profileId,
              ownerId: g.ownerId,
              charCode: g.charCode,
              variantIndex: g.variantIndex,
              advanceWidth: g.advanceWidth,
              strokesJson: g.strokesJson,
              anchorsJson: g.anchorsJson,
              contextPosition: g.contextPosition,
              origin: g.origin,
              confidence: g.confidence
            },
            permissions: perms
          });
        }

        // Stage operations in safe chunks of 80 rows per call
        for (let i = 0; i < operations.length; i += 80) {
          await tdb.createOperations({
            transactionId: tx.$id,
            operations: operations.slice(i, i + 80)
          });
        }

        await tdb.updateTransaction({ transactionId: tx.$id, commit: true });
        return { profile: profileRow, synced: true, glyphCount: glyphRows.length };
      } catch (err) {
        // Fallback: non-transactional sequential upsert if server doesn't enable transactions yet
        try {
          await tdb.createRow({
            databaseId: dbId,
            tableId: T.handProfiles,
            rowId: profileId,
            data: {
              ownerId: profileRow.ownerId,
              name: profileRow.name,
              slug: profileRow.slug,
              sourceType: profileRow.sourceType,
              baseProfile: profileRow.baseProfile,
              styleDnaJson: profileRow.styleDnaJson,
              glyphCount: profileRow.glyphCount,
              sampleFileId: profileRow.sampleFileId,
              isPublic: profileRow.isPublic,
              version: profileRow.version
            },
            permissions: perms
          });
          for (const g of glyphRows) {
            await tdb.createRow({
              databaseId: dbId,
              tableId: T.profileGlyphs,
              rowId: g.$id,
              data: {
                profileId: g.profileId,
                ownerId: g.ownerId,
                charCode: g.charCode,
                variantIndex: g.variantIndex,
                advanceWidth: g.advanceWidth,
                strokesJson: g.strokesJson,
                anchorsJson: g.anchorsJson,
                contextPosition: g.contextPosition,
                origin: g.origin,
                confidence: g.confidence
              },
              permissions: perms
            });
          }
          return { profile: profileRow, synced: true, glyphCount: glyphRows.length };
        } catch (fallbackErr) {
          return {
            profile: profileRow,
            synced: false,
            glyphCount: glyphRows.length,
            error: fallbackErr?.message || err?.message
          };
        }
      }
    },

    async upsertGlyphVariant(profileId, charCode, variantIndex, glyph) {
      const ownerId = currentUserId();
      const rowId = `${profileId.slice(0, 20)}_${charCode.codePointAt(0).toString(16)}_${variantIndex}`;
      const row = {
        $id: rowId,
        profileId,
        ownerId,
        charCode,
        variantIndex,
        advanceWidth: Math.max(0.08, Math.min(3.8, Number(glyph.w) || 0.62)),
        strokesJson: JSON.stringify(glyph.strokes),
        anchorsJson: glyph.anchors ? JSON.stringify(glyph.anchors) : null,
        contextPosition: glyph.contextPosition || 'any',
        origin: glyph.origin || 'drawn',
        confidence: glyph.confidence ?? 1.0
      };
      await cachePut('profile_glyphs', row);

      if (!isCloudReady()) return { row, synced: false };

      try {
        await tdb.upsertRow({
          databaseId: dbId,
          tableId: T.profileGlyphs,
          rowId,
          data: {
            profileId: row.profileId,
            ownerId: row.ownerId,
            charCode: row.charCode,
            variantIndex: row.variantIndex,
            advanceWidth: row.advanceWidth,
            strokesJson: row.strokesJson,
            anchorsJson: row.anchorsJson,
            contextPosition: row.contextPosition,
            origin: row.origin,
            confidence: row.confidence
          },
          permissions: ownerPermissions(ownerId)
        });
        return { row, synced: true };
      } catch {
        return { row, synced: false };
      }
    },

    async deleteProfile(profileId) {
      await cacheDelete('hand_profiles', profileId);
      const cachedGlyphs = await cacheGetAll('profile_glyphs');
      for (const g of cachedGlyphs) {
        if (g.profileId === profileId) await cacheDelete('profile_glyphs', g.$id);
      }

      if (!isCloudReady()) return { deleted: true, synced: false };

      try {
        const res = await tdb.listRows({
          databaseId: dbId,
          tableId: T.profileGlyphs,
          queries: [Query.equal('profileId', profileId), Query.limit(250)]
        });
        for (const g of res.rows || []) {
          await tdb.deleteRow({ databaseId: dbId, tableId: T.profileGlyphs, rowId: g.$id });
        }
        await tdb.deleteRow({ databaseId: dbId, tableId: T.handProfiles, rowId: profileId });
        return { deleted: true, synced: true };
      } catch {
        return { deleted: true, synced: false };
      }
    }
  };

  // ================= SAVED DOCUMENTS =================
  const DocumentRepo = {
    async listDocuments() {
      const cached = await cacheGetAll('documents');
      cached.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0) || String(b.$updatedAt || '').localeCompare(String(a.$updatedAt || '')));
      if (!isCloudReady()) return cached;

      try {
        const res = await tdb.listRows({
          databaseId: dbId,
          tableId: T.documents,
          queries: [Query.equal('ownerId', currentUserId()), Query.orderDesc('$updatedAt'), Query.limit(50)]
        });
        const rows = (res.rows || []).map((r) => ({
          ...r,
          settings: safeParse(r.settingsJson, {})
        }));
        await cachePutMany('documents', rows);
        return rows;
      } catch {
        return cached;
      }
    },

    async saveDocument({ id = null, title, content, profileId = 'daniel', seed = 2026, settings = {}, isPinned = false }) {
      const ownerId = currentUserId();
      const rowId = id || ID.unique();
      const wordCount = content && content.trim() ? content.trim().split(/\s+/).length : 0;
      const docRow = {
        $id: rowId,
        ownerId,
        title: String(title || 'Untitled Note').slice(0, 160),
        content: String(content || '').slice(0, 65000),
        profileId: String(profileId || 'daniel').slice(0, 64),
        seed: Number(seed) || 2026,
        settingsJson: JSON.stringify(settings || {}),
        settings,
        wordCount,
        isPinned: !!isPinned,
        $updatedAt: new Date().toISOString()
      };

      await cachePut('documents', docRow);
      if (!isCloudReady()) return { doc: docRow, synced: false };

      try {
        await tdb.upsertRow({
          databaseId: dbId,
          tableId: T.documents,
          rowId,
          data: {
            ownerId: docRow.ownerId,
            title: docRow.title,
            content: docRow.content,
            profileId: docRow.profileId,
            seed: docRow.seed,
            settingsJson: docRow.settingsJson,
            wordCount: docRow.wordCount,
            isPinned: docRow.isPinned
          },
          permissions: ownerPermissions(ownerId)
        });
        return { doc: docRow, synced: true };
      } catch {
        return { doc: docRow, synced: false };
      }
    },

    async deleteDocument(rowId) {
      await cacheDelete('documents', rowId);
      if (!isCloudReady()) return { deleted: true, synced: false };
      try {
        await tdb.deleteRow({ databaseId: dbId, tableId: T.documents, rowId });
        return { deleted: true, synced: true };
      } catch {
        return { deleted: true, synced: false };
      }
    }
  };

  // ================= CUSTOM STUDIO PRESETS =================
  const PresetRepo = {
    async listPresets() {
      const cached = await cacheGetAll('style_presets');
      if (!isCloudReady()) return cached;
      try {
        const res = await tdb.listRows({
          databaseId: dbId,
          tableId: T.stylePresets,
          queries: [Query.equal('ownerId', currentUserId()), Query.limit(50)]
        });
        const rows = (res.rows || []).map((r) => ({
          ...r,
          config: safeParse(r.configJson, {})
        }));
        await cachePutMany('style_presets', rows);
        return rows;
      } catch {
        return cached;
      }
    },

    async savePreset({ name, category = 'full', configObj = {} }) {
      const ownerId = currentUserId();
      const rowId = ID.unique();
      const row = {
        $id: rowId,
        ownerId,
        name: String(name || 'Custom Recipe').slice(0, 100),
        category,
        configJson: JSON.stringify(configObj),
        config: configObj,
        $updatedAt: new Date().toISOString()
      };
      await cachePut('style_presets', row);
      if (!isCloudReady()) return { preset: row, synced: false };
      try {
        await tdb.createRow({
          databaseId: dbId,
          tableId: T.stylePresets,
          rowId,
          data: {
            ownerId: row.ownerId,
            name: row.name,
            category: row.category,
            configJson: row.configJson
          },
          permissions: ownerPermissions(ownerId)
        });
        return { preset: row, synced: true };
      } catch {
        return { preset: row, synced: false };
      }
    }
  };

  // ================= AI / CV IMPORT JOBS =================
  const ImportJobRepo = {
    async recordJob({ profileId, mode, aiProvider, status = 'completed', extractedCharCount = 0, synthesizedCharCount = 0, styleReport = {}, errorMessage = null }) {
      if (!isCloudReady()) return null;
      const ownerId = currentUserId();
      try {
        return await tdb.createRow({
          databaseId: dbId,
          tableId: T.importJobs,
          rowId: ID.unique(),
          data: {
            ownerId,
            profileId: profileId || null,
            mode,
            aiProvider,
            status,
            extractedCharCount,
            synthesizedCharCount,
            styleReportJson: JSON.stringify(styleReport || {}).slice(0, 8192),
            errorMessage: errorMessage ? String(errorMessage).slice(0, 512) : null
          },
          permissions: ownerPermissions(ownerId)
        });
      } catch {
        return null;
      }
    }
  };

  return { HandProfileRepo, DocumentRepo, PresetRepo, ImportJobRepo };
}

export const { HandProfileRepo, DocumentRepo, PresetRepo, ImportJobRepo } = createRepositories();
