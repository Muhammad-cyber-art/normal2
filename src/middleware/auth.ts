import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getOrCreateUser } from '../db/queries.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthRequest extends Request {
  user?: any;
  dbUser?: DbUser;
}

const SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || 'tdiutf_admin_session_secret_2026_key';

export function createAdminSessionToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: 'admin',
      email: 'admin@tdiutf.uz',
      displayName: 'TDIUTF Admin',
      role: 'admin',
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 days
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `tdiutf.${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string): DbUser | null {
  if (!token.startsWith('tdiutf.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return {
      id: 1,
      uid: parsed.uid || 'admin',
      email: parsed.email || 'admin@tdiutf.uz',
      displayName: parsed.displayName || 'TDIUTF Admin',
      role: 'admin',
    };
  } catch {
    return null;
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Empty token' });
  }

  // Verify password-based admin session token first
  const sessionAdmin = verifyAdminSessionToken(token);
  if (sessionAdmin) {
    req.dbUser = sessionAdmin;
    return next();
  }

  // Firebase token verification (agar Firebase sozlangan bo'lsa)
  try {
    const { adminAuth } = await import('../lib/firebase-admin.ts');
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    const dbUser = await getOrCreateUser(
      decodedToken.uid,
      decodedToken.email || '',
      decodedToken.name || ''
    );
    req.dbUser = dbUser;
    return next();
  } catch (error) {
    console.error('Error verifying auth token:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  return requireAuth(req, res, () => {
    if (!req.dbUser || req.dbUser.role !== 'admin') {
      return res
        .status(403)
        .json({ error: 'Forbidden: Administrator permissions required' });
    }
    return next();
  });
};
