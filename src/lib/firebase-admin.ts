import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Firebase config - agar mavjud bo'lsa yuklash
let firebaseConfig: any = {};
try {
  firebaseConfig = (await import('../../firebase-applet-config.json' as string, { 
    assert: { type: 'json' } 
  })).default;
} catch (e) {
  console.warn('[Firebase] Config not found, using default initialization');
}

if (!getApps().length) {
  try {
    initializeApp({
      projectId: firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID || '',
    });
  } catch (e) {
    console.warn('[Firebase] Failed to initialize:', e);
  }
}

export const adminAuth = getAuth();
