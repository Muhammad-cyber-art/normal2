import crypto from 'crypto';
import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  admissionApplications,
  cmsStateStore,
  siteMedia,
  siteTranslations,
  users,
} from './schema.ts';

const ADMIN_AUTH_SECTION = 'admin_auth_config';
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(`tdiutf_salt_${password}`).digest('hex');
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  if (!password) return false;
  const candidateHash = hashPassword(password);
  try {
    const rows = await db
      .select()
      .from(cmsStateStore)
      .where(eq(cmsStateStore.section, ADMIN_AUTH_SECTION))
      .limit(1);
    const storedHash = (rows[0]?.payload as { passwordHash?: string } | undefined)?.passwordHash;
    if (storedHash && typeof storedHash === 'string') {
      return storedHash === candidateHash;
    }
  } catch (err) {
    console.warn('Database password lookup fallback to default:', err);
  }
  return candidateHash === hashPassword(DEFAULT_ADMIN_PASSWORD);
}

async function ensureActorUid(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  updatedByUid?: string
): Promise<string | null> {
  if (!updatedByUid) return null;
  await tx
    .insert(users)
    .values({
      uid: updatedByUid,
      email: updatedByUid === 'admin' ? 'admin@tdiutf.uz' : `${updatedByUid}@tdiutf.uz`,
      displayName: updatedByUid === 'admin' ? 'TDIUTF Admin' : updatedByUid,
      role: 'admin',
      updatedAt: new Date(),
    })
    .onConflictDoNothing({ target: users.uid });
  return updatedByUid;
}

export async function updateAdminPasswordInDb(newPassword: string): Promise<void> {
  const passwordHash = hashPassword(newPassword);
  const nowTs = Date.now();
  await db.transaction(async (tx) => {
    const actorUid = await ensureActorUid(tx, 'admin');
    await tx
      .insert(cmsStateStore)
      .values({
        section: ADMIN_AUTH_SECTION,
        payload: { passwordHash },
        updatedByUid: actorUid,
        updatedAtMs: nowTs,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: cmsStateStore.section,
        set: {
          payload: { passwordHash },
          updatedByUid: actorUid,
          updatedAtMs: nowTs,
          updatedAt: new Date(),
        },
      });
  });
}

const INITIAL_ADMIN_EMAILS = new Set([
  'muhammadkomilov.2001@gmail.com',
  ...(process.env.ADMIN_EMAILS
    ? process.env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase())
    : []),
]);

export const ALLOWED_CMS_SECTIONS = new Set([
  'translations',
  'media',
  'news',
  'directions',
  'staff',
  'partners',
  'vacancies',
  'centers',
  'kafedras',
  'articles',
  'legalDocs',
  'navSections',
  'sectionPages',
  'plans2030',
]);

export const ALLOWED_ADMISSION_STATUSES = new Set([
  'yangi',
  'boglanildi',
  'qabul_qilindi',
  'rad_etildi',
]);

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName = ''
) {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    let role = 'user';
    if (existingRows.length > 0) {
      role = existingRows[0].role;
      if (INITIAL_ADMIN_EMAILS.has(normalizedEmail)) {
        role = 'admin';
      }
    } else {
      if (INITIAL_ADMIN_EMAILS.has(normalizedEmail)) {
        role = 'admin';
      } else {
        const existingAdmins = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.role, 'admin'))
          .limit(1);
        if (existingAdmins.length === 0) {
          role = 'admin';
        }
      }
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        displayName,
        role,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          displayName,
          role,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account.');
  }
}

export async function getAllCmsData() {
  try {
    const [sectionRows, translationRows, mediaRows] = await Promise.all([
      db.select().from(cmsStateStore),
      db.select().from(siteTranslations),
      db.select().from(siteMedia),
    ]);

    if (
      sectionRows.length === 0 &&
      translationRows.length === 0 &&
      mediaRows.length === 0
    ) {
      return null;
    }

    const data: Record<string, any> = {};
    const sectionTimestamps: Record<string, number> = {};
    let latestTs = 0;

    for (const row of sectionRows) {
      if (row.section === ADMIN_AUTH_SECTION) continue;
      if (row.section && row.payload !== undefined) {
        data[row.section] = row.payload;
        const ts =
          Number(row.updatedAtMs) ||
          (row.updatedAt ? new Date(row.updatedAt).getTime() : 0);
        sectionTimestamps[row.section] = ts;
        if (ts > latestTs) latestTs = ts;
      }
    }

    if (translationRows.length > 0) {
      if (!data.translations || typeof data.translations !== 'object') {
        data.translations = { uz: {}, ru: {}, en: {} };
      }
      data.translations.uz = { ...(data.translations.uz || {}) };
      data.translations.ru = { ...(data.translations.ru || {}) };
      data.translations.en = { ...(data.translations.en || {}) };

      for (const row of translationRows) {
        if (row.uz) data.translations.uz[row.key] = row.uz;
        if (row.ru) data.translations.ru[row.key] = row.ru;
        if (row.en) data.translations.en[row.key] = row.en;
      }
    }

    if (mediaRows.length > 0) {
      if (!data.media || typeof data.media !== 'object') {
        data.media = {};
      }
      for (const row of mediaRows) {
        if (data.media[row.key] === undefined) {
          try {
            data.media[row.key] = JSON.parse(row.value);
          } catch {
            data.media[row.key] = row.value;
          }
        }
      }
    }

    data._sectionTimestamps = sectionTimestamps;
    data._updatedAt = latestTs;

    return data;
  } catch (error) {
    console.error('Database query failed in getAllCmsData:', error);
    throw new Error('Failed to load site data.');
  }
}

async function syncTranslationsTable(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  transPayload: any
) {
  if (!transPayload || typeof transPayload !== 'object') return;
  const uz = transPayload.uz && typeof transPayload.uz === 'object' ? transPayload.uz : {};
  const ru = transPayload.ru && typeof transPayload.ru === 'object' ? transPayload.ru : {};
  const en = transPayload.en && typeof transPayload.en === 'object' ? transPayload.en : {};

  const keys = Array.from(
    new Set([...Object.keys(uz), ...Object.keys(ru), ...Object.keys(en)])
  );

  for (const key of keys) {
    if (!key || key.length > 150) continue;
    await tx
      .insert(siteTranslations)
      .values({
        key,
        uz: String(uz[key] ?? ''),
        ru: String(ru[key] ?? ''),
        en: String(en[key] ?? ''),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: siteTranslations.key,
        set: {
          uz: String(uz[key] ?? ''),
          ru: String(ru[key] ?? ''),
          en: String(en[key] ?? ''),
          updatedAt: new Date(),
        },
      });
  }
}

export async function saveCmsSection(
  section: string,
  payload: unknown,
  updatedAtMs: number,
  updatedByUid?: string
) {
  try {
    await db.transaction(async (tx) => {
      const actorUid = await ensureActorUid(tx, updatedByUid);
      await tx
        .insert(cmsStateStore)
        .values({
          section,
          payload: payload as Record<string, unknown>,
          updatedByUid: actorUid,
          updatedAtMs,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: cmsStateStore.section,
          set: {
            payload: payload as Record<string, unknown>,
            updatedByUid: actorUid,
            updatedAtMs,
            updatedAt: new Date(),
          },
        });

      if (section === 'translations') {
        await syncTranslationsTable(tx, payload);
      }
    });
  } catch (error) {
    console.error('Database query failed in saveCmsSection:', error);
    throw new Error('Failed to save CMS section.');
  }
}

export async function saveCmsFullState(
  fullState: Record<string, unknown>,
  updatedAtMs: number,
  updatedByUid?: string
) {
  try {
    await db.transaction(async (tx) => {
      const actorUid = await ensureActorUid(tx, updatedByUid);
      for (const [secKey, secVal] of Object.entries(fullState)) {
        if (!ALLOWED_CMS_SECTIONS.has(secKey) || secVal === undefined) continue;

        await tx
          .insert(cmsStateStore)
          .values({
            section: secKey,
            payload: secVal as Record<string, unknown>,
            updatedByUid: actorUid,
            updatedAtMs,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: cmsStateStore.section,
            set: {
              payload: secVal as Record<string, unknown>,
              updatedByUid: actorUid,
              updatedAtMs,
              updatedAt: new Date(),
            },
          });

        if (secKey === 'translations') {
          await syncTranslationsTable(tx, secVal);
        }
      }
    });
  } catch (error) {
    console.error('Database query failed in saveCmsFullState:', error);
    throw new Error('Failed to save CMS state.');
  }
}

export async function saveTranslationWord(
  key: string,
  uz: string,
  ru: string,
  en: string,
  updatedAtMs: number,
  updatedByUid?: string
) {
  try {
    await db.transaction(async (tx) => {
      const actorUid = await ensureActorUid(tx, updatedByUid);
      await tx
        .insert(siteTranslations)
        .values({
          key,
          uz,
          ru,
          en,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: siteTranslations.key,
          set: {
            uz,
            ru,
            en,
            updatedAt: new Date(),
          },
        });

      const existing = await tx
        .select()
        .from(cmsStateStore)
        .where(eq(cmsStateStore.section, 'translations'))
        .limit(1);

      const currentPayload: any =
        existing[0]?.payload && typeof existing[0].payload === 'object'
          ? { ...(existing[0].payload as Record<string, any>) }
          : { uz: {}, ru: {}, en: {} };

      currentPayload.uz = { ...(currentPayload.uz || {}), [key]: uz };
      currentPayload.ru = { ...(currentPayload.ru || {}), [key]: ru };
      currentPayload.en = { ...(currentPayload.en || {}), [key]: en };

      await tx
        .insert(cmsStateStore)
        .values({
          section: 'translations',
          payload: currentPayload,
          updatedByUid: actorUid,
          updatedAtMs,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: cmsStateStore.section,
          set: {
            payload: currentPayload,
            updatedByUid: actorUid,
            updatedAtMs,
            updatedAt: new Date(),
          },
        });
    });
  } catch (error) {
    console.error('Database query failed in saveTranslationWord:', error);
    throw new Error('Failed to save translation word.');
  }
}

export async function saveMediaField(
  key: string,
  value: unknown,
  updatedAtMs: number,
  updatedByUid?: string
) {
  try {
    const serialized = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    await db.transaction(async (tx) => {
      const actorUid = await ensureActorUid(tx, updatedByUid);
      await tx
        .insert(siteMedia)
        .values({
          key,
          value: serialized,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: siteMedia.key,
          set: {
            value: serialized,
            updatedAt: new Date(),
          },
        });

      const existing = await tx
        .select()
        .from(cmsStateStore)
        .where(eq(cmsStateStore.section, 'media'))
        .limit(1);

      const currentMedia: Record<string, unknown> =
        existing[0]?.payload && typeof existing[0].payload === 'object'
          ? { ...(existing[0].payload as Record<string, unknown>) }
          : {};

      currentMedia[key] = value;

      await tx
        .insert(cmsStateStore)
        .values({
          section: 'media',
          payload: currentMedia,
          updatedByUid: actorUid,
          updatedAtMs,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: cmsStateStore.section,
          set: {
            payload: currentMedia,
            updatedByUid: actorUid,
            updatedAtMs,
            updatedAt: new Date(),
          },
        });
    });
  } catch (error) {
    console.error('Database query failed in saveMediaField:', error);
    throw new Error('Failed to save media field.');
  }
}

export interface AdmissionRecordDTO {
  id: number;
  full_name: string;
  phone: string;
  passport: string;
  pinfl: string;
  direction: string;
  education_type: string;
  email: string;
  region: string;
  gender: string;
  birth_date: string;
  notes: string;
  status: string;
  created_at: string;
}

function mapAdmissionRow(
  row: typeof admissionApplications.$inferSelect
): AdmissionRecordDTO {
  return {
    id: row.id,
    full_name: row.fullName,
    phone: row.phone,
    passport: row.passport,
    pinfl: row.pinfl,
    direction: row.direction,
    education_type: row.educationType,
    email: row.email,
    region: row.region,
    gender: row.gender,
    birth_date: row.birthDate,
    notes: row.notes,
    status: row.status,
    created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
}

export async function listAdmissions(): Promise<AdmissionRecordDTO[]> {
  try {
    const rows = await db
      .select()
      .from(admissionApplications)
      .orderBy(desc(admissionApplications.id));
    return rows.map(mapAdmissionRow);
  } catch (error) {
    console.error('Database query failed in listAdmissions:', error);
    throw new Error('Failed to load admission applications.');
  }
}

export interface CreateAdmissionInput {
  full_name: string;
  phone: string;
  passport?: string;
  pinfl?: string;
  direction?: string;
  education_type?: string;
  email?: string;
  region?: string;
  gender?: string;
  birth_date?: string;
  notes?: string;
}

export async function createAdmission(
  input: CreateAdmissionInput
): Promise<AdmissionRecordDTO> {
  try {
    const inserted = await db
      .insert(admissionApplications)
      .values({
        fullName: input.full_name.trim().slice(0, 200),
        phone: input.phone.trim().slice(0, 50),
        passport: (input.passport || '').trim().slice(0, 50),
        pinfl: (input.pinfl || '').trim().slice(0, 30),
        direction: (input.direction || '').trim().slice(0, 200),
        educationType: (input.education_type || 'Kunduzgi').trim().slice(0, 50),
        email: (input.email || '').trim().slice(0, 150),
        region: (input.region || '').trim().slice(0, 150),
        gender: (input.gender || '').trim().slice(0, 20),
        birthDate: (input.birth_date || '').trim().slice(0, 30),
        notes: (input.notes || '').trim().slice(0, 2000),
        status: 'yangi',
        updatedAt: new Date(),
      })
      .returning();

    return mapAdmissionRow(inserted[0]);
  } catch (error) {
    console.error('Database query failed in createAdmission:', error);
    throw new Error('Failed to submit admission application.');
  }
}

export async function updateAdmission(
  id: number,
  updates: { status?: string; notes?: string }
): Promise<AdmissionRecordDTO | null> {
  try {
    const setValues: Partial<typeof admissionApplications.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (updates.status !== undefined) {
      setValues.status = updates.status;
    }
    if (updates.notes !== undefined) {
      setValues.notes = updates.notes.slice(0, 4000);
    }

    const updated = await db
      .update(admissionApplications)
      .set(setValues)
      .where(eq(admissionApplications.id, id))
      .returning();

    return updated[0] ? mapAdmissionRow(updated[0]) : null;
  } catch (error) {
    console.error('Database query failed in updateAdmission:', error);
    throw new Error('Failed to update admission application.');
  }
}

export async function deleteAdmission(id: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(admissionApplications)
      .where(eq(admissionApplications.id, id))
      .returning({ id: admissionApplications.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database query failed in deleteAdmission:', error);
    throw new Error('Failed to delete admission application.');
  }
}
