// =============================================================
// VoiceLoop — Auth Service (backend)
// JWT + bcrypt + sessions sécurisées
// =============================================================
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import type { User } from '@prisma/client';

const BCRYPT_ROUNDS = 12;
const JWT_ACCESS_EXPIRY = '15m';
const JWT_REFRESH_EXPIRY = '7d';

// ---- Interfaces ----
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface JWTPayload {
  sub: string;       // user_id
  company: string;   // company_id
  role: string;
  iat?: number;
  exp?: number;
}

// =============================================================
// Hash user_id pour l'anonymat des feedbacks
// =============================================================
export function hashUserId(userId: string, salt: string): string {
  return crypto
    .createHmac('sha256', salt)
    .update(userId)
    .digest('hex');
}

// =============================================================
// Génération tokens JWT
// =============================================================
export function generateTokens(user: User): AuthTokens {
  const payload: JWTPayload = {
    sub: user.id,
    company: user.companyId,
    role: user.role,
  };

  const accessToken = jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: JWT_ACCESS_EXPIRY,
  });

  const refreshToken = jwt.sign(
    { sub: user.id },
    env.JWT_REFRESH_SECRET,
    { expiresIn: JWT_REFRESH_EXPIRY }
  );

  return { accessToken, refreshToken };
}

// =============================================================
// Vérification token
// =============================================================
export function verifyAccessToken(token: string): JWTPayload {
  try {
    return jwt.verify(token, env.JWT_SECRET) as JWTPayload;
  } catch {
    throw new AppError('Token invalide ou expiré', 401);
  }
}

// =============================================================
// Auth Service
// =============================================================
export class AuthService {

  // ---- Inscription ----
  async register(data: {
    email: string;
    password: string;
    name: string;
    companySlug: string;
  }) {
    // Vérifier existence company
    const company = await prisma.company.findUnique({
      where: { slug: data.companySlug },
    });
    if (!company) throw new AppError('Entreprise introuvable', 404);

    // Vérifier unicité email dans la company
    const existing = await prisma.user.findUnique({
      where: { companyId_email: { companyId: company.id, email: data.email } },
    });
    if (existing) throw new AppError('Cet email est déjà utilisé', 409);

    // Validation mot de passe fort
    if (!isStrongPassword(data.password)) {
      throw new AppError(
        'Le mot de passe doit contenir 8+ caractères, une majuscule, un chiffre et un symbole',
        400
      );
    }

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    const user = await prisma.user.create({
      data: {
        companyId: company.id,
        email: data.email,
        passwordHash,
        name: data.name,
        role: 'employee',
      },
    });

    const tokens = generateTokens(user);
    await this._saveRefreshToken(user.id, tokens.refreshToken);

    return { user: sanitizeUser(user), tokens };
  }

  // ---- Connexion ----
  async login(data: {
    email: string;
    password: string;
    companySlug: string;
  }) {
    const company = await prisma.company.findUnique({
      where: { slug: data.companySlug },
    });
    if (!company) throw new AppError('Entreprise introuvable', 404);

    const user = await prisma.user.findUnique({
      where: { companyId_email: { companyId: company.id, email: data.email } },
    });

    // Timing-safe: on hash quand même si user inexistant
    const dummyHash = '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LeAFh1YiGJxVBZKGO';
    const isValid = await bcrypt.compare(
      data.password,
      user?.passwordHash || dummyHash
    );

    if (!user || !isValid) {
      throw new AppError('Email ou mot de passe incorrect', 401);
    }

    if (!user.isActive) throw new AppError('Compte désactivé', 403);

    // Mise à jour last_login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = generateTokens(user);
    await this._saveRefreshToken(user.id, tokens.refreshToken);

    return { user: sanitizeUser(user), tokens };
  }

  // ---- Refresh token ----
  async refresh(refreshToken: string) {
    let payload: { sub: string };
    try {
      payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as { sub: string };
    } catch {
      throw new AppError('Refresh token invalide', 401);
    }

    const session = await prisma.session.findFirst({
      where: { token: refreshToken, userId: payload.sub },
    });
    if (!session || session.expiresAt < new Date()) {
      throw new AppError('Session expirée', 401);
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive) throw new AppError('Utilisateur introuvable', 404);

    const tokens = generateTokens(user);

    // Rotation du refresh token
    await prisma.session.update({
      where: { id: session.id },
      data: {
        token: tokens.refreshToken,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    return { tokens };
  }

  // ---- Déconnexion ----
  async logout(userId: string, refreshToken: string) {
    await prisma.session.deleteMany({
      where: { userId, token: refreshToken },
    });
  }

  // ---- Sauvegarde refresh token ----
  private async _saveRefreshToken(userId: string, token: string) {
    await prisma.session.create({
      data: {
        userId,
        token,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
  }
}

// =============================================================
// Utilitaires
// =============================================================
function sanitizeUser(user: User) {
  const { passwordHash: _, ...safe } = user as any;
  return safe;
}

function isStrongPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

// =============================================================
// Routes Auth
// =============================================================
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.middleware';
import { authenticate } from '../middleware/auth.middleware';

const router = Router();
const authService = new AuthService();

const registerSchema = z.object({
  body: z.object({
    email: z.string().email('Email invalide'),
    password: z.string().min(8, 'Mot de passe trop court'),
    name: z.string().min(2).max(100),
    companySlug: z.string().min(2).max(100),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(1),
    companySlug: z.string().min(1),
  }),
});

// POST /api/auth/register
router.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    const result = await authService.register(req.body);

    // Refresh token en cookie HttpOnly
    res.cookie('refreshToken', result.tokens.refreshToken, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.status(201).json({
      user: result.user,
      accessToken: result.tokens.accessToken,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const result = await authService.login(req.body);

    res.cookie('refreshToken', result.tokens.refreshToken, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.json({
      user: result.user,
      accessToken: result.tokens.accessToken,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/refresh
router.post('/refresh', async (req, res, next) => {
  try {
    const token = req.cookies.refreshToken;
    if (!token) throw new AppError('Refresh token manquant', 401);

    const result = await authService.refresh(token);

    res.cookie('refreshToken', result.tokens.refreshToken, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.json({ accessToken: result.tokens.accessToken });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
router.post('/logout', authenticate, async (req, res, next) => {
  try {
    const token = req.cookies.refreshToken;
    await authService.logout(req.user!.id, token);
    res.clearCookie('refreshToken');
    res.json({ message: 'Déconnexion réussie' });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  res.json({ user: req.user });
});

export default router;
