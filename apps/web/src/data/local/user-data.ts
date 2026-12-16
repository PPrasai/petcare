import { v7 as uuidv7 } from 'uuid';
import type { RecordType } from '@petcare/domain';
import type { RemoteApi } from '../../application/ports/remote-api';
import type { RecordStore, StoredRecord } from '../../application/ports/record-store';
import type { SyncControl } from '../../application/ports/sync-control';
import { LocalDb } from './local-db';
import type { HouseholdRow, LocalRecord } from './local-db';
import { createSyncEngine } from '../sync/engine';
import type { SyncEngine, SyncStatus } from '../sync/engine';
import { LocalStore } from '../sync/local-store';
import type { FileApi } from '../../application/ports/file-api';
import type { ConflictStore } from '../../application/ports/conflict-store';
import type { FileGateway } from '../../application/ports/file-gateway';
import { clearFileCaches } from './file-cache';
import { createFileGateway } from './file-access';

export interface UserData {
  records: RecordStore;
  sync: SyncControl;
  engine: SyncEngine;
  files: FileGateway;
  conflicts: ConflictStore;
  households(): Promise<HouseholdRow[]>;
  /** Renames a household stored on this device (the demo's household; a real one is renamed on the server). */
  renameHousehold(id: string, name: string): Promise<void>;
  /** Small per-user settings kept in this database (the demo's preferences). */
  readSetting(key: string): Promise<string | undefined>;
  writeSetting(key: string, value: string): Promise<void>;
  /** Closes the database and deletes it and every cached file (sign-out). */
  wipe(): Promise<void>;
  close(): void;
}

export interface UserDataHooks {
  /** Records of these types changed on this device: a local write, or the server's changes applied. */
  onChanged(types: string[]): void;
  onStatus(status: SyncStatus): void;
  /**
   * A local write was queued to sync. Only this asks for a sync (SPEC-petcare-001: 2 s after a local
   * write). The server's own changes that a sync applies are not writes to send: asking for a sync
   * after them ran a second, empty sync near the end of every Undo hold (DEF-076).
   */
  onLocalWrite?(): void;
}

const present = (r: LocalRecord): StoredRecord => ({
  id: r.id,
  type: r.type,
  householdId: r.householdId,
  version: r.version,
  createdBy: r.createdBy,
  updatedAt: r.updatedAt,
  deletedAt: r.deletedAt,
  pending: r._pending === true,
  data: r.data,
});

/** Opens (creating if needed) the signed-in user's database and wires the sync engine to it. */
export function openUserData(
  userId: string,
  remote: RemoteApi,
  fileApi: FileApi,
  hooks: UserDataHooks,
): UserData {
  const db = new LocalDb(userId);
  const clock = { now: () => new Date() };
  const ids = { next: () => uuidv7() };
  const engine = createSyncEngine({
    db,
    remote,
    clock,
    ids,
    onChanged: hooks.onChanged,
    files: { api: fileApi, userId },
  });
  engine.subscribe(hooks.onStatus);
  const store = new LocalStore({
    db,
    clock,
    ids,
    actorId: userId,
    onWrite: (types: RecordType[]) => {
      hooks.onChanged(types);
      hooks.onLocalWrite?.();
      void engine.refreshPending();
    },
  });

  const records: RecordStore = {
    async list(type, householdId) {
      const rows = await db.records(type).where('householdId').equals(householdId).toArray();
      return rows.map(present);
    },
    async get(type, id) {
      const row = await store.get(type, id);
      return row ? present(row) : undefined;
    },
    async create(type, householdId, data) {
      return present(await store.create(type, householdId, data));
    },
    async createMany(householdId, items) {
      return (await store.createMany(householdId, items)).map(present);
    },
    writeMany: (householdId, ops) => store.writeMany(householdId, ops),
    async update(type, id, fields) {
      return present(await store.update(type, id, fields));
    },
    remove: (type, id) => store.remove(type, id),
    async restore(record) {
      return present(await store.restore(record.type, record.id, record.householdId, record.data));
    },
  };

  const sync: SyncControl = {
    async syncNow() {
      return (await engine.sync()).error;
    },
    pendingCount: () => db.outbox.count(),
    async problems() {
      const rows = await db.problems.orderBy('id').reverse().toArray();
      return rows.map((p) => ({
        id: p.id ?? 0,
        at: p.at,
        code: p.code,
        recordType: p.type,
        recordId: p.recordId,
        message: p.message,
      }));
    },
  };

  return {
    records,
    sync,
    engine,
    conflicts: {
      async list(householdId) {
        const rows = await db.conflicts.where('householdId').equals(householdId).toArray();
        const open = (c: { resolvedAt: string | null }) => (c.resolvedAt === null ? 0 : 1);
        return rows.sort((a, b) => open(a) - open(b) || b.createdAt.localeCompare(a.createdAt));
      },
      async markResolved(conflictId, at) {
        await db.conflicts.update(conflictId, { resolvedAt: at });
      },
    },
    // A file queued for upload is a local write: it asks for a sync.
    files: createFileGateway(db, fileApi, userId, () => {
      hooks.onChanged([]);
      hooks.onLocalWrite?.();
    }),
    households: () => db.households.toArray(),
    async renameHousehold(id, name) {
      await db.households.update(id, { name });
    },
    async readSetting(key) {
      const value = (await db.meta.get(key))?.value;
      return typeof value === 'string' ? value : undefined;
    },
    async writeSetting(key, value) {
      await db.meta.put({ key, value });
    },
    async wipe() {
      await db.wipe();
      await clearFileCaches();
    },
    close: () => db.close(),
  };
}
