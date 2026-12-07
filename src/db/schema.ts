import { relations } from 'drizzle-orm';
import {
  bigint,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

// Authenticated users synchronized with Firebase Authentication
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  role: varchar('role', { length: 32 }).notNull().default('user'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Persistent CMS section state store (JSONB per section)
export const cmsStateStore = pgTable('cms_state_store', {
  section: varchar('section', { length: 100 }).primaryKey(),
  payload: jsonb('payload').notNull(),
  updatedByUid: text('updated_by_uid').references(() => users.uid, {
    onDelete: 'set null',
  }),
  updatedAtMs: bigint('updated_at_ms', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Individual multilingual translation dictionary entries
export const siteTranslations = pgTable('site_translations', {
  key: varchar('key', { length: 150 }).primaryKey(),
  uz: text('uz').notNull().default(''),
  ru: text('ru').notNull().default(''),
  en: text('en').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Individual site media / contact / map configuration entries
export const siteMedia = pgTable('site_media', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: text('value').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Online admission applications submitted by prospective students
export const admissionApplications = pgTable('admission_applications', {
  id: serial('id').primaryKey(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  passport: varchar('passport', { length: 50 }).notNull().default(''),
  pinfl: varchar('pinfl', { length: 30 }).notNull().default(''),
  direction: text('direction').notNull().default(''),
  educationType: varchar('education_type', { length: 50 }).notNull().default('Kunduzgi'),
  email: text('email').notNull().default(''),
  region: text('region').notNull().default(''),
  gender: varchar('gender', { length: 20 }).notNull().default(''),
  birthDate: varchar('birth_date', { length: 30 }).notNull().default(''),
  notes: text('notes').notNull().default(''),
  status: varchar('status', { length: 50 }).notNull().default('yangi'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  cmsSections: many(cmsStateStore),
}));

export const cmsStateStoreRelations = relations(cmsStateStore, ({ one }) => ({
  updatedBy: one(users, {
    fields: [cmsStateStore.updatedByUid],
    references: [users.uid],
  }),
}));
