// =============================================================
// VoiceLoop — Middleware: role.middleware.ts
// Contrôle d'accès basé sur les rôles (RBAC)
// =============================================================
import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors';

type Role = 'employee' | 'manager' | 'admin' | 'super_admin';

const ROLE_HIERARCHY: Record<Role, number> = {
  employee:    1,
  manager:     2,
  admin:       3,
  super_admin: 4,
};

/**
 * requireRole(['admin', 'manager']) → accepte admin ET manager
 * requireRole('admin') → accepte admin et super_admin (hiérarchie)
 */
export function requireRole(roles: Role | Role[]) {
  const allowed = Array.isArray(roles) ? roles : [roles];

  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Non authentifié', 401));
    }

    const userRole = req.user.role as Role;
    const userLevel = ROLE_HIERARCHY[userRole] ?? 0;

    // super_admin a toujours accès
    if (userRole === 'super_admin') return next();

    // Vérifier si le rôle est dans la liste OU si le niveau est suffisant
    const hasAccess = allowed.some((role) => {
      const requiredLevel = ROLE_HIERARCHY[role] ?? 99;
      return userLevel >= requiredLevel;
    });

    if (!hasAccess) {
      return next(new AppError(`Rôle insuffisant. Requis: ${allowed.join(' ou ')}`, 403));
    }

    next();
  };
}

// =============================================================
// Middleware: validate.middleware.ts
// Validation des requêtes avec Zod
// =============================================================
import { z, ZodSchema } from 'zod';

interface ValidationSchema {
  body?:   ZodSchema;
  params?: ZodSchema;
  query?:  ZodSchema;
}

export function validate(schema: ValidationSchema) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schema.body) {
        const parsed = schema.body.parse(req.body);
        req.body = parsed;
      }
      if (schema.params) {
        const parsed = schema.params.parse(req.params);
        req.params = parsed;
      }
      if (schema.query) {
        const parsed = schema.query.parse(req.query);
        req.query = parsed as any;
      }
      next();
    } catch (err) {
      if (err instanceof z.ZodError) {
        const messages = err.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
        return next(new AppError(`Validation échouée: ${messages}`, 400));
      }
      next(err);
    }
  };
}

// =============================================================
// Middleware: csrf.middleware.ts
// Protection CSRF via double-submit cookie
// =============================================================
import crypto from 'crypto';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_COOKIE = 'csrf_token';
const CSRF_HEADER = 'x-csrf-token';

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  // Générer et envoyer le token CSRF si absent
  if (!req.cookies[CSRF_COOKIE]) {
    const token = crypto.randomBytes(32).toString('hex');
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: false,   // doit être lisible par le JS client
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }

  // Les méthodes "safe" ne nécessitent pas de validation
  if (SAFE_METHODS.has(req.method)) return next();

  // Exclure les webhooks Stripe (signés via signature)
  if (req.path.startsWith('/webhooks')) return next();

  const cookieToken = req.cookies[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER] as string;

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return next(new AppError('Token CSRF invalide ou manquant', 403));
  }

  next();
}

// =============================================================
// Middleware: tenant.middleware.ts
// Résolution du company_id depuis le header X-Company-Slug
// =============================================================
import { prisma } from '../config/database';

declare global {
  namespace Express {
    interface Request {
      company?: { id: string; slug: string; plan: string; maxEmployees: number };
    }
  }
}

export async function tenantMiddleware(req: Request, _res: Response, next: NextFunction) {
  // Les routes d'auth publiques n'ont pas besoin du tenant
  const publicPaths = ['/auth/login', '/auth/register', '/auth/refresh'];
  if (publicPaths.some(p => req.path.startsWith(p))) return next();

  const slug = req.headers['x-company-slug'] as string;
  if (!slug) return next(); // Le middleware auth vérifiera via le JWT

  try {
    const company = await prisma.company.findUnique({
      where: { slug },
      select: { id: true, slug: true, plan: true, maxEmployees: true, subscriptionStatus: true },
    });

    if (!company) return next(new AppError('Entreprise introuvable', 404));

    req.company = company;
    next();
  } catch (err) {
    next(err);
  }
}

// =============================================================
// Middleware: error.middleware.ts
// Gestionnaire d'erreurs global
// =============================================================
import { logger } from '../config/logger';

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  // Erreur applicative connue
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
  }

  // Erreur Prisma: contrainte d'unicité
  if (err.code === 'P2002') {
    const field = err.meta?.target?.[0] || 'champ';
    return res.status(409).json({
      error: `Ce ${field} existe déjà`,
      code: 'DUPLICATE_ENTRY',
    });
  }

  // Erreur Prisma: enregistrement introuvable
  if (err.code === 'P2025') {
    return res.status(404).json({
      error: 'Ressource introuvable',
      code: 'NOT_FOUND',
    });
  }

  // Erreur JSON malformé
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Corps de la requête JSON invalide',
      code: 'INVALID_JSON',
    });
  }

  // Erreur inattendue → log complet
  logger.error('Erreur non gérée:', {
    message: err.message,
    stack: err.stack,
    url: req.url,
    method: req.method,
    body: req.body,
    user: req.user?.id,
  });

  // En production: ne pas exposer les détails
  const message = process.env.NODE_ENV === 'production'
    ? 'Erreur interne du serveur'
    : err.message;

  res.status(500).json({
    error: message,
    code: 'INTERNAL_ERROR',
  });
}

// =============================================================
// Middleware: logger.middleware.ts
// Logs HTTP structurés (format JSON pour Grafana Loki)
// =============================================================
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    const level = res.statusCode >= 500 ? 'error'
                : res.statusCode >= 400 ? 'warn'
                : 'info';

    logger[level]({
      type:       'http',
      method:     req.method,
      url:        req.originalUrl,
      status:     res.statusCode,
      duration_ms: duration,
      user_id:    req.user?.id,
      company_id: req.user?.companyId,
      ip:         req.ip,
      user_agent: req.headers['user-agent'],
    });
  });

  next();
}
