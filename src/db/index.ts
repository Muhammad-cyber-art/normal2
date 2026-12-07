import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _schemaInitialized: boolean | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    if (process.env.PGPORT === '1') {
      delete process.env.PGPORT;
    }
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST || 'localhost',
      port: Number(process.env.SQL_PORT) || 5432,
      user: process.env.SQL_USER || 'tdiutf_admin',
      password: process.env.SQL_PASSWORD || '',
      database: process.env.SQL_DB_NAME || 'tdiutf_db',
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

// ============================================================================
// AVTOMATIK SCHEMA YARATISH (MIGRATION)
// Bu funksiya server ishga tushganda barcha jadvallar mavjudligini ta'minlaydi
// ============================================================================
export async function initializeDatabase(): Promise<void> {
  if (global._schemaInitialized) {
    console.log('[DB] Schema already initialized, skipping...');
    return;
  }

  console.log('[DB] Initializing database schema...');

  try {
    // 1. Users jadvali
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        uid TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        role VARCHAR(32) NOT NULL DEFAULT 'user',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] ✓ users table ready');

    // 2. CMS State Store jadvali
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS cms_state_store (
        section VARCHAR(100) PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_by_uid TEXT REFERENCES users(uid) ON DELETE SET NULL,
        updated_at_ms BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] ✓ cms_state_store table ready');

    // 3. Site Translations jadvali
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS site_translations (
        key VARCHAR(150) PRIMARY KEY,
        uz TEXT NOT NULL DEFAULT '',
        ru TEXT NOT NULL DEFAULT '',
        en TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] ✓ site_translations table ready');

    // 4. Site Media jadvali
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS site_media (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] ✓ site_media table ready');

    // 5. Admission Applications jadvali
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS admission_applications (
        id SERIAL PRIMARY KEY,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        passport VARCHAR(50) NOT NULL DEFAULT '',
        pinfl VARCHAR(30) NOT NULL DEFAULT '',
        direction TEXT NOT NULL DEFAULT '',
        education_type VARCHAR(50) NOT NULL DEFAULT 'Kunduzgi',
        email TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        gender VARCHAR(20) NOT NULL DEFAULT '',
        birth_date VARCHAR(30) NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status VARCHAR(50) NOT NULL DEFAULT 'yangi',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] ✓ admission_applications table ready');

    // 6. Tekshirish - barcha jadvallar mavjudligini tasdiqlash
    const tableCheck = await db.execute(sql`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    
    const tableNames = tableCheck.rows.map((row: any) => row.table_name);
    console.log('[DB] ✓ All tables in database:', tableNames.join(', '));

    global._schemaInitialized = true;
    console.log('[DB] ✅ Database schema initialized successfully!');
  } catch (error) {
    console.error('[DB] ❌ Failed to initialize database schema:', error);
    throw error;
  }
}

// Pool'ni yopish funksiyasi (graceful shutdown uchun)
export async function closeDatabase(): Promise<void> {
  if (global._postgresPool) {
    await global._postgresPool.end();
    console.log('[DB] Database pool closed.');
  }
}
