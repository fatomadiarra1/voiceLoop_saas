// =============================================================
// VoiceLoop — Utils: errors.ts
// Classe d'erreur applicative typée
// =============================================================
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode = 500, code?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code || inferCode(statusCode);
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

function inferCode(status: number): string {
  const map: Record<number, string> = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'CONFLICT',
    422: 'UNPROCESSABLE',
    429: 'RATE_LIMITED',
    500: 'INTERNAL_ERROR',
  };
  return map[status] || 'UNKNOWN_ERROR';
}

// =============================================================
// Routes: comment.routes.ts
// Commentaires anonymes sur les feedbacks (threaded)
// =============================================================
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { validate } from '../middleware/validate.middleware';
import { hashUserId } from './auth.routes';
import { env } from '../config/env';
import { supabase } from '../config/supabase';

const router = Router();

const createCommentSchema = z.object({
  params: z.object({ feedbackId: z.string().uuid() }),
  body: z.object({
    content: z.string().min(2).max(2000),
    parentId: z.string().uuid().optional(),
    isAnonymous: z.boolean().default(true),
  }),
});

// GET /api/comments/:feedbackId — Lister les commentaires d'un feedback
router.get('/:feedbackId', authenticate, async (req, res, next) => {
  try {
    const { feedbackId } = req.params;
    const companyId = req.user!.companyId;

    // Vérifier que le feedback appartient à la company
    const feedback = await prisma.feedback.findFirst({
      where: { id: feedbackId, companyId },
    });
    if (!feedback) throw new AppError('Feedback introuvable', 404);

    const comments = await prisma.comment.findMany({
      where: { feedbackId, companyId, parentId: null },
      orderBy: { createdAt: 'asc' },
      include: {
        children: {
          orderBy: { createdAt: 'asc' },
          take: 20,
        },
      },
    });

    // Retirer les author_hash
    const sanitize = (c: any) => {
      const { authorHash: _, ...safe } = c;
      if (safe.children) safe.children = safe.children.map(sanitize);
      return safe;
    };

    res.json({ data: comments.map(sanitize) });
  } catch (err) {
    next(err);
  }
});

// POST /api/comments/:feedbackId — Créer un commentaire
router.post('/:feedbackId', authenticate, validate(createCommentSchema), async (req, res, next) => {
  try {
    const { feedbackId } = req.params;
    const { content, parentId, isAnonymous } = req.body;
    const user = req.user!;

    const feedback = await prisma.feedback.findFirst({
      where: { id: feedbackId, companyId: user.companyId },
    });
    if (!feedback) throw new AppError('Feedback introuvable', 404);

    // Vérifier parent si fourni
    if (parentId) {
      const parent = await prisma.comment.findFirst({
        where: { id: parentId, feedbackId },
      });
      if (!parent) throw new AppError('Commentaire parent introuvable', 404);
      // Limiter la profondeur à 1 niveau
      if (parent.parentId) throw new AppError('Imbrication maximale atteinte', 400);
    }

    const authorHash = hashUserId(user.id, env.ANONYMITY_SALT);
    const isAdminResponse = ['admin', 'manager', 'super_admin'].includes(user.role);

    const comment = await prisma.comment.create({
      data: {
        feedbackId,
        companyId: user.companyId,
        parentId: parentId || null,
        authorHash,
        content,
        isAnonymous,
        isAdminResponse,
      },
    });

    // Notifier via Realtime
    await supabase.channel(`feedback-${feedbackId}`).send({
      type: 'broadcast',
      event: 'new-comment',
      payload: {
        feedbackId,
        commentId: comment.id,
        isAdminResponse,
      },
    });

    const { authorHash: _, ...safe } = comment as any;
    res.status(201).json({ data: safe });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/comments/:feedbackId/:commentId — Supprimer
router.delete('/:feedbackId/:commentId', authenticate, async (req, res, next) => {
  try {
    const { feedbackId, commentId } = req.params;
    const user = req.user!;
    const userHash = hashUserId(user.id, env.ANONYMITY_SALT);

    const comment = await prisma.comment.findFirst({
      where: { id: commentId, feedbackId, companyId: user.companyId },
    });
    if (!comment) throw new AppError('Commentaire introuvable', 404);

    const isAdmin = ['admin', 'super_admin'].includes(user.role);
    const isOwner = comment.authorHash === userHash;

    if (!isAdmin && !isOwner) throw new AppError('Non autorisé', 403);

    await prisma.comment.delete({ where: { id: commentId } });
    res.json({ message: 'Commentaire supprimé' });
  } catch (err) {
    next(err);
  }
});

export default router;

// =============================================================
// Routes: admin.routes.ts
// Endpoints réservés aux admins
// =============================================================
import { Router as AdminRouter } from 'express';

const adminRouter = AdminRouter();

// GET /api/admin/users — Liste les utilisateurs de la company
adminRouter.get('/users', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, search } = req.query as any;

    const where: any = { companyId: req.user!.companyId };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip: (page - 1) * limit,
        take: parseInt(limit),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, email: true, name: true, role: true,
          department: true, isActive: true, lastLoginAt: true, createdAt: true,
        },
      }),
      prisma.user.count({ where }),
    ]);

    res.json({ data: users, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/users/:id — Modifier rôle/statut
adminRouter.patch('/users/:id', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role, isActive, department } = req.body;

    // Un admin ne peut pas modifier un super_admin
    const target = await prisma.user.findFirst({
      where: { id, companyId: req.user!.companyId },
    });
    if (!target) throw new AppError('Utilisateur introuvable', 404);
    if (target.role === 'super_admin' && req.user!.role !== 'super_admin') {
      throw new AppError('Impossible de modifier un super admin', 403);
    }

    const updated = await prisma.user.update({
      where: { id },
      data: { ...(role && { role }), ...(isActive !== undefined && { isActive }), ...(department && { department }) },
      select: { id: true, email: true, name: true, role: true, isActive: true, department: true },
    });

    await prisma.auditLog.create({
      data: {
        companyId: req.user!.companyId,
        userId: req.user!.id,
        action: 'user.updated',
        resource: 'user',
        resourceId: id,
        newValues: { role, isActive },
      },
    });

    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/audit-logs — Journal d'audit
adminRouter.get('/audit-logs', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { page = 1, limit = 50 } = req.query as any;

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: { companyId: req.user!.companyId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: parseInt(limit),
        include: {
          user: { select: { name: true, email: true } },
        },
      }),
      prisma.auditLog.count({ where: { companyId: req.user!.companyId } }),
    ]);

    res.json({ data: logs, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/notifications — Notifications non lues
adminRouter.get('/notifications', authenticate, async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.user!.id, isRead: false },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    res.json({ data: notifications, unreadCount: notifications.length });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/notifications/read-all — Tout marquer lu
adminRouter.patch('/notifications/read-all', authenticate, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.user!.id, isRead: false },
      data: { isRead: true },
    });
    res.json({ message: 'Notifications marquées comme lues' });
  } catch (err) {
    next(err);
  }
});

export { adminRouter };
export default router;
