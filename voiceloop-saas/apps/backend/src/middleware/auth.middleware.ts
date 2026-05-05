// =============================================================
// VoiceLoop — Middleware: auth.middleware.ts
// Vérification JWT sur chaque requête protégée
// =============================================================
import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../routes/auth.routes';
import { prisma } from '../config/database';
import { AppError } from '../utils/errors';

// Extension du type Request pour y injecter l'utilisateur
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        name: string | null;
        role: string;
        companyId: string;
        companySlug: string;
      };
    }
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    // 1. Extraire le token du header Authorization: Bearer <token>
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new AppError('Token d\'authentification manquant', 401);
    }

    const token = authHeader.slice(7);
    const payload = verifyAccessToken(token);

    // 2. Charger l'utilisateur depuis la DB (vérifie qu'il est toujours actif)
    const user = await prisma.user.findFirst({
      where: {
        id: payload.sub,
        companyId: payload.company,
        isActive: true,
      },
      include: {
        company: { select: { slug: true } },
      },
    });

    if (!user) {
      throw new AppError('Utilisateur introuvable ou désactivé', 401);
    }

    // 3. Injecter dans req.user
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      companyId: user.companyId,
      companySlug: user.company.slug,
    };

    next();
  } catch (err) {
    next(err);
  }
}

// Variante: authentification optionnelle (routes publiques enrichies)
export async function optionalAuthenticate(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return next();

  try {
    const token = authHeader.slice(7);
    const payload = verifyAccessToken(token);

    const user = await prisma.user.findFirst({
      where: { id: payload.sub, isActive: true },
      include: { company: { select: { slug: true } } },
    });

    if (user) {
      req.user = {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        companyId: user.companyId,
        companySlug: user.company.slug,
      };
    }
  } catch {
    // Token invalide → on ignore silencieusement
  }

  next();
}
