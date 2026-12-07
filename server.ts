import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { initializeDatabase, closeDatabase } from './src/db/index.ts';
import {
  ALLOWED_ADMISSION_STATUSES,
  ALLOWED_CMS_SECTIONS,
  createAdmission,
  deleteAdmission,
  getAllCmsData,
  listAdmissions,
  saveCmsFullState,
  saveCmsSection,
  saveMediaField,
  saveTranslationWord,
  updateAdminPasswordInDb,
  updateAdmission,
  verifyAdminPassword,
} from './src/db/queries.ts';
import {
  createAdminSessionToken,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  // ============================================================================
  // MUHIM: Server ishga tushishidan OLDIN database jadvallarini yaratish
  // ============================================================================
  console.log('🚀 Starting server...');
  console.log('📦 Initializing database schema...');
  
  try {
    await initializeDatabase();
    console.log('✅ Database ready!');
  } catch (dbError) {
    console.error('❌ Database initialization FAILED:', dbError);
    console.error('💡 Please check your SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME environment variables');
    process.exit(1);
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isDev = process.env.NODE_ENV !== 'production';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // -------------------------------------------------------------
  // HEALTH & AUTH ROUTES
  // -------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    try {
      // Database ulanishini tekshirish
      const { db } = await import('./src/db/index.ts');
      const { sql } = await import('drizzle-orm');
      await db.execute(sql`SELECT 1`);
      
      res.json({
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const { password } = req.body || {};
      if (typeof password !== 'string' || !password.trim()) {
        return res.status(400).json({
          success: false,
          error: 'Parolni kiriting.',
        });
      }
      const isValid = await verifyAdminPassword(password.trim());
      if (!isValid) {
        return res.status(401).json({
          success: false,
          error: "Parol noto'g'ri! Iltimos, qaytadan urinib ko'ring.",
        });
      }
      const token = createAdminSessionToken();
      return res.json({
        success: true,
        token,
        user: {
          uid: 'admin',
          email: 'admin@tdiutf.uz',
          displayName: 'TDIUTF Admin',
          role: 'admin',
        },
      });
    } catch (err: any) {
      console.error('Admin login error:', err);
      return res.status(500).json({
        success: false,
        error: 'Server xatoligi yuz berdi.',
      });
    }
  });

  app.post('/api/auth/change-password', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      if (
        typeof currentPassword !== 'string' ||
        typeof newPassword !== 'string' ||
        newPassword.trim().length < 4
      ) {
        return res.status(400).json({
          success: false,
          error: "Yangi parol kamida 4 ta belgidan iborat bo'lishi kerak.",
        });
      }
      const isValid = await verifyAdminPassword(currentPassword.trim());
      if (!isValid) {
        return res.status(401).json({
          success: false,
          error: "Joriy parol noto'g'ri kiritildi.",
        });
      }
      await updateAdminPasswordInDb(newPassword.trim());
      return res.json({
        success: true,
        message: "Parol muvaffaqiyatli yangilandi!",
      });
    } catch (err: any) {
      console.error('Failed to change admin password:', err);
      return res.status(500).json({
        success: false,
        error: "Parolni yangilashda xatolik yuz berdi.",
      });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({
      success: true,
      user: {
        uid: req.dbUser?.uid || req.user?.uid,
        email: req.dbUser?.email || req.user?.email || '',
        displayName: req.dbUser?.displayName || req.user?.name || '',
        role: req.dbUser?.role || 'user',
      },
    });
  });

  // -------------------------------------------------------------
  // CMS DATA HYDRATION & PERSISTENCE ROUTES (PostgreSQL)
  // -------------------------------------------------------------
  app.get('/api/cms/data', async (_req, res) => {
    try {
      const data = await getAllCmsData();
      res.json({
        success: true,
        data: data || null,
      });
    } catch (err: any) {
      console.error('Failed to load CMS data:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to load site data.',
      });
    }
  });

  app.post('/api/cms/save', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { section, payload, fullState, updatedAt } = req.body || {};
      const nowTs =
        typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0
          ? Math.floor(updatedAt)
          : Date.now();
      const actorUid = req.dbUser?.uid;

      if (fullState && typeof fullState === 'object' && !Array.isArray(fullState)) {
        console.log(`[CMS] Saving full state by ${actorUid || 'unknown'}...`);
        await saveCmsFullState(fullState, nowTs, actorUid);
      } else if (
        typeof section === 'string' &&
        ALLOWED_CMS_SECTIONS.has(section) &&
        payload !== undefined
      ) {
        console.log(`[CMS] Saving section "${section}" by ${actorUid || 'unknown'}...`);
        await saveCmsSection(section, payload, nowTs, actorUid);
      } else {
        return res.status(400).json({
          success: false,
          error: 'Invalid CMS section or payload.',
        });
      }

      // Saqlangan ma'lumotni tekshirish
      const verifyData = await getAllCmsData();
      console.log(`[CMS] ✓ Data saved. Current sections: ${verifyData ? Object.keys(verifyData).join(', ') : 'none'}`);

      res.json({
        success: true,
        updatedAt: nowTs,
        message: "Ma'lumotlar muvaffaqiyatli saqlandi!",
      });
    } catch (err: any) {
      console.error('❌ Error saving CMS data:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to save CMS data.',
      });
    }
  });

  app.post('/api/cms/words', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { key, uz, ru, en } = req.body || {};
      if (typeof key !== 'string' || !key.trim() || key.length > 150) {
        return res.status(400).json({ success: false, error: 'Valid key is required.' });
      }

      const nowTs = Date.now();
      await saveTranslationWord(
        key.trim(),
        typeof uz === 'string' ? uz : '',
        typeof ru === 'string' ? ru : '',
        typeof en === 'string' ? en : '',
        nowTs,
        req.dbUser?.uid
      );

      console.log(`[CMS] ✓ Translation word saved: ${key.trim()}`);
      res.json({ success: true, updatedAt: nowTs, message: `So'z saqlandi: ${key.trim()}` });
    } catch (err: any) {
      console.error('Error saving translation word:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to save translation.',
      });
    }
  });

  app.post('/api/cms/media', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { key, value } = req.body || {};
      if (typeof key !== 'string' || !key.trim() || key.length > 100) {
        return res.status(400).json({ success: false, error: 'Valid media key is required.' });
      }

      const nowTs = Date.now();
      await saveMediaField(key.trim(), value, nowTs, req.dbUser?.uid);

      console.log(`[CMS] ✓ Media field saved: ${key.trim()}`);
      res.json({ success: true, updatedAt: nowTs, message: `Media saqlandi: ${key.trim()}` });
    } catch (err: any) {
      console.error('Error saving media field:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to save media field.',
      });
    }
  });

  // -------------------------------------------------------------
  // ADMISSIONS API
  // -------------------------------------------------------------
  app.get('/api/cms/admissions', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const admissions = await listAdmissions();
      res.json({
        success: true,
        admissions,
      });
    } catch (err: any) {
      console.error('Failed to list admissions:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to load admission applications.',
      });
    }
  });

  app.post('/api/cms/admissions', async (req, res) => {
    try {
      const {
        full_name,
        phone,
        passport,
        pinfl,
        direction,
        education_type,
        email,
        region,
        gender,
        birth_date,
        notes,
      } = req.body || {};

      if (
        typeof full_name !== 'string' ||
        !full_name.trim() ||
        typeof phone !== 'string' ||
        !phone.trim()
      ) {
        return res
          .status(400)
          .json({ success: false, error: 'Ism va telefon raqam talab qilinadi' });
      }

      const record = await createAdmission({
        full_name,
        phone,
        passport: typeof passport === 'string' ? passport : '',
        pinfl: typeof pinfl === 'string' ? pinfl : '',
        direction: typeof direction === 'string' ? direction : '',
        education_type: typeof education_type === 'string' ? education_type : 'Kunduzgi',
        email: typeof email === 'string' ? email : '',
        region: typeof region === 'string' ? region : '',
        gender: typeof gender === 'string' ? gender : '',
        birth_date: typeof birth_date === 'string' ? birth_date : '',
        notes: typeof notes === 'string' ? notes : '',
      });

      console.log(`[Admissions] ✓ New application #${record.id} from ${record.full_name}`);
      res.status(201).json({
        success: true,
        message: 'Arizangiz muvaffaqiyatli saqlandi!',
        record,
      });
    } catch (err: any) {
      console.error('Failed to create admission:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to submit application.',
      });
    }
  });

  app.patch('/api/cms/admissions/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const numericId = Number(req.params.id);
      if (!Number.isInteger(numericId) || numericId <= 0) {
        return res.status(400).json({ success: false, error: 'Invalid application ID.' });
      }

      const { status, notes } = req.body || {};
      if (status !== undefined && (typeof status !== 'string' || !ALLOWED_ADMISSION_STATUSES.has(status))) {
        return res.status(400).json({ success: false, error: 'Invalid status value.' });
      }
      if (notes !== undefined && typeof notes !== 'string') {
        return res.status(400).json({ success: false, error: 'Invalid notes value.' });
      }

      const updated = await updateAdmission(numericId, { status, notes });
      if (!updated) {
        return res.status(404).json({ success: false, error: 'Ariza topilmadi' });
      }

      console.log(`[Admissions] ✓ Application #${numericId} updated to status: ${status || 'unchanged'}`);
      res.json({ success: true, message: 'Ariza holati yangilandi', record: updated });
    } catch (err: any) {
      console.error('Failed to update admission:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to update application.',
      });
    }
  });

  app.delete('/api/cms/admissions/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const numericId = Number(req.params.id);
      if (!Number.isInteger(numericId) || numericId <= 0) {
        return res.status(400).json({ success: false, error: 'Invalid application ID.' });
      }

      const deleted = await deleteAdmission(numericId);
      if (!deleted) {
        return res.status(404).json({ success: false, error: 'Ariza topilmadi' });
      }

      console.log(`[Admissions] ✓ Application #${numericId} deleted`);
      res.json({ success: true, message: "Ariza o'chirildi" });
    } catch (err: any) {
      console.error('Failed to delete admission:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to delete application.',
      });
    }
  });

  // -------------------------------------------------------------
  // VITE (DEVELOPMENT) OR STATIC DIST (PRODUCTION) SERVING
  // -------------------------------------------------------------
  const distPath = path.resolve(__dirname, 'dist');
  const publicPath = path.resolve(__dirname, 'public');
  const hasDist = fs.existsSync(path.resolve(distPath, 'index.html'));

  if (isDev && !process.env.FORCE_STATIC) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (hasDist) {
    app.use(
      express.static(distPath, {
        maxAge: '7d',
        index: false,
      })
    );
    app.use(
      express.static(publicPath, {
        maxAge: '7d',
        index: false,
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // ============================================================================
  // GRACEFUL SHUTDOWN
  // ============================================================================
  const gracefulShutdown = async (signal: string) => {
    console.log(`\n🛑 Received ${signal}. Shutting down gracefully...`);
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `\n🎓 TDIU To'rtko'l Fakulteti Server running on http://0.0.0.0:${PORT} [${isDev ? 'DEV' : 'PROD'}]`
    );
    console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
  });
}

startServer().catch((err) => {
  console.error('❌ Server failed to start:', err);
  process.exit(1);
});
