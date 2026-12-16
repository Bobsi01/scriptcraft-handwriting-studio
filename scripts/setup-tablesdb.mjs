#!/usr/bin/env node
/**
 * Idempotent Appwrite TablesDB Provisioning Script
 *
 * Reads schema directly from appwrite.config.json and provisions the database,
 * tables, columns, indexes, and optional private storage bucket using native fetch
 * against the Appwrite TablesDB REST API (works on Appwrite Cloud and local Appwrite).
 *
 * Usage:
 *   APPWRITE_API_KEY=<server-api-key> node scripts/setup-tablesdb.mjs
 *   APPWRITE_ENDPOINT=http://localhost/v1 APPWRITE_PROJECT_ID=... APPWRITE_API_KEY=... node scripts/setup-tablesdb.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.resolve(__dirname, '..', 'appwrite.config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const ENDPOINT = (process.env.APPWRITE_ENDPOINT || config.endpoint || '').replace(/\/+$/, '');
const PROJECT_ID = process.env.APPWRITE_PROJECT_ID || config.projectId || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';

if (!ENDPOINT || !PROJECT_ID || !API_KEY) {
  console.error('Missing required configuration. Set APPWRITE_API_KEY (and optionally APPWRITE_ENDPOINT / APPWRITE_PROJECT_ID).');
  process.exit(1);
}

async function api(method, route, body = null) {
  const res = await fetch(`${ENDPOINT}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Appwrite-Project': PROJECT_ID,
      'X-Appwrite-Key': API_KEY
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  if (res.status === 409) {
    return { existed: true, data: json };
  }
  if (!res.ok) {
    throw new Error(`Appwrite ${method} ${route} failed (${res.status}): ${json?.message || text}`);
  }
  return { existed: false, data: json };
}

function columnRoute(dbId, tableId, col) {
  const base = `/tablesdb/${dbId}/tables/${tableId}/columns`;
  switch (col.type) {
    case 'string':
      return {
        route: `${base}/string`,
        payload: {
          key: col.key,
          size: col.size || 255,
          required: !!col.required,
          default: col.required ? undefined : col.default,
          array: !!col.array
        }
      };
    case 'integer':
      return {
        route: `${base}/integer`,
        payload: {
          key: col.key,
          required: !!col.required,
          min: col.min,
          max: col.max,
          default: col.required ? undefined : col.default,
          array: !!col.array
        }
      };
    case 'double':
    case 'float':
      return {
        route: `${base}/float`,
        payload: {
          key: col.key,
          required: !!col.required,
          min: col.min,
          max: col.max,
          default: col.required ? undefined : col.default,
          array: !!col.array
        }
      };
    case 'boolean':
      return {
        route: `${base}/boolean`,
        payload: {
          key: col.key,
          required: !!col.required,
          default: col.required ? undefined : col.default,
          array: !!col.array
        }
      };
    default:
      throw new Error(`Unsupported column type: ${col.type}`);
  }
}

async function run() {
  console.log(`Provisioning ScriptCraft TablesDB on ${ENDPOINT} (project: ${PROJECT_ID})...`);

  for (const db of config.tablesDB || []) {
    const dbRes = await api('POST', '/tablesdb', {
      databaseId: db.$id,
      name: db.name,
      enabled: db.enabled !== false
    });
    console.log(`  Database "${db.$id}": ${dbRes.existed ? 'already exists' : 'created'}`);

    for (const table of db.tables || []) {
      const tRes = await api('POST', `/tablesdb/${db.$id}/tables`, {
        tableId: table.$id,
        name: table.name,
        permissions: ['create("users")'],
        rowSecurity: table.rowSecurity !== false,
        enabled: table.enabled !== false
      });
      console.log(`    Table "${table.$id}": ${tRes.existed ? 'already exists' : 'created'}`);

      for (const col of table.columns || []) {
        const { route, payload } = columnRoute(db.$id, table.$id, col);
        const cRes = await api('POST', route, payload);
        console.log(`      Column "${col.key}" (${col.type}): ${cRes.existed ? 'exists' : 'created'}`);
      }

      // Brief pause so Appwrite finishes building columns before creating indexes
      if ((table.indexes || []).length > 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }

      for (const idx of table.indexes || []) {
        const iRes = await api('POST', `/tablesdb/${db.$id}/tables/${table.$id}/indexes`, {
          key: idx.key,
          type: idx.type || 'key',
          columns: idx.columns,
          orders: idx.orders || idx.columns.map(() => 'ASC')
        });
        console.log(`      Index "${idx.key}": ${iRes.existed ? 'exists' : 'created'}`);
      }
    }
  }

  // Optional private storage bucket for opt-in handwriting sample photos
  const bucketRes = await api('POST', '/storage/buckets', {
    bucketId: 'handwriting_samples',
    name: 'Handwriting Samples (Private)',
    permissions: ['create("users")'],
    fileSecurity: true,
    enabled: true,
    maximumFileSize: 8 * 1024 * 1024,
    allowedFileExtensions: ['png', 'jpg', 'jpeg', 'webp'],
    encryption: true,
    antivirus: true
  });
  console.log(`  Storage Bucket "handwriting_samples": ${bucketRes.existed ? 'already exists' : 'created'}`);
  console.log('Done.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
