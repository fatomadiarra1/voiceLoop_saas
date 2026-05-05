// =============================================================
// VoiceLoop — Feedback Routes & Service
// =============================================================
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { validate } from '../middleware/validate.middleware';
import { hashUserId } from './auth.routes';
import { AppError } from '../utils/errors';
import { env } from '../config/env';
import { aiQueue } from '../queues/ai.queue';
import { supabase } from '../config/supabase';

const router = Router();

// =============================================================
// SCHEMAS DE VALIDATION
// =============================================================
const createFeedbackSchema = z.object({
  body: z.object({
    title: z.string().min(5, 'Titre trop court').max(500),
    content: z.string().min(20, 'Contenu trop court').max(10000),
    type: z.enum(['idea', 'issue', 'praise', 'question', 'other']).default('idea'),
    categoryId: z.string().uuid().optional(),
    tags: z.array(z.string().max(30)).max(5).default([]),
    isAnonymous: z.boolean().default(true),
  }),
});

const updateFeedbackSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    status: z.enum(['pending','under_review','in_progress','resolved','closed']).optional(),
    isPinned: z.boolean().optional(),
    categoryId: z.string().uuid().optional(),
  }),
});

const listFeedbackSchema = z.object({
  query: z.object({
    page: z.coerce.number().min(1).default(1),
    limit: z.coerce.number().min(1).max(50).default(20),
    sort: z.enum(['newest', 'oldest', 'votes', 'comments']).default('newest'),
    status: z.enum(['pending','under_review','in_progress','resolved','closed']).optional(),
    type: z.enum(['idea','issue','praise','question','other']).optional(),
    categoryId: z.string().uuid().optional(),
    search: z.string().max(200).optional(),
  }),
});

// =============================================================
// GET /api/feedbacks — Liste paginée
// =============================================================
router.get('/', authenticate, validate(listFeedbackSchema), async (req, res, next) => {
  try {
    const { page, limit, sort, status, type, categoryId, search } = req.query as any;
    const companyId = req.user!.companyId;
    const offset = (page - 1) * limit;

    const orderBy = {
      newest: { createdAt: 'desc' },
      oldest: { createdAt: 'asc' },
      votes: { voteCount: 'desc' },
      comments: { commentCount: 'desc' },
    }[sort] as any;

    const where: any = { companyId };
    if (status) where.status = status;
    if (type) where.type = type;
    if (categoryId) where.categoryId = categoryId;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [feedbacks, total] = await Promise.all([
      prisma.feedback.findMany({
        where,
        orderBy,
        skip: offset,
        take: limit,
        include: {
          category: { select: { id: true, name: true, color: true, icon: true } },
          aiAnalysis: {
            select: {
              sentimentLabel: true,
              sentimentScore: true,
              themes: true,
              summary: true,
            },
          },
          // Ne jamais exposer author_hash dans la liste
        },
      }),
      prisma.feedback.count({ where }),
    ]);

    // Masquer author_hash
    const sanitized = feedbacks.map(f => {
      const { authorHash: _, ...safe } = f as any;
      return safe;
    });

    res.json({
      data: sanitized,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    next(err);
  }
});

// =============================================================
// GET /api/feedbacks/:id — Détail
// =============================================================
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const feedback = await prisma.feedback.findFirst({
      where: { id: req.params.id, companyId: req.user!.companyId },
      include: {
        category: true,
        aiAnalysis: true,
        comments: {
          where: { parentId: null },
          orderBy: { createdAt: 'asc' },
          include: {
            children: {
              orderBy: { createdAt: 'asc' },
              take: 10,
            },
          },
          take: 50,
        },
      },
    });

    if (!feedback) throw new AppError('Feedback introuvable', 404);

    // Incrémenter view_count
    await prisma.feedback.update({
      where: { id: feedback.id },
      data: { viewCount: { increment: 1 } },
    });

    // Vérifier si l'utilisateur a voté
    const userHash = hashUserId(req.user!.id, env.ANONYMITY_SALT);
    const userVote = await prisma.vote.findUnique({
      where: { feedbackId_userHash: { feedbackId: feedback.id, userHash } },
    });

    const { authorHash: _, ...safeFeedback } = feedback as any;

    res.json({
      data: {
        ...safeFeedback,
        userVote: userVote?.voteType || null,
        isOwner: feedback.authorHash === userHash,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =============================================================
// POST /api/feedbacks — Créer un feedback
// =============================================================
router.post('/', authenticate, validate(createFeedbackSchema), async (req, res, next) => {
  try {
    const { title, content, type, categoryId, tags, isAnonymous } = req.body;
    const user = req.user!;

    // Hash pour l'anonymat
    const authorHash = hashUserId(user.id, env.ANONYMITY_SALT);

    const feedback = await prisma.feedback.create({
      data: {
        companyId: user.companyId,
        authorHash,
        title: sanitizeHtml(title),
        content: sanitizeHtml(content),
        type,
        categoryId: categoryId || null,
        tags,
        isAnonymous,
      },
      include: { category: true },
    });

    // Enqueue analyse IA
    await aiQueue.add('analyze-feedback', {
      feedbackId: feedback.id,
      companyId: user.companyId,
      content: `${title}\n\n${content}`,
    });

    // Notifier les admins via Supabase Realtime
    await supabase.channel('admin-notifications').send({
      type: 'broadcast',
      event: 'new-feedback',
      payload: {
        companyId: user.companyId,
        feedbackId: feedback.id,
        type: feedback.type,
      },
    });

    const { authorHash: _, ...safe } = feedback as any;

    res.status(201).json({ data: safe, message: 'Feedback soumis avec succès' });
  } catch (err) {
    next(err);
  }
});

// =============================================================
// PATCH /api/feedbacks/:id — Mettre à jour (admin)
// =============================================================
router.patch(
  '/:id',
  authenticate,
  requireRole(['admin', 'manager']),
  validate(updateFeedbackSchema),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const companyId = req.user!.companyId;

      const feedback = await prisma.feedback.findFirst({
        where: { id, companyId },
      });
      if (!feedback) throw new AppError('Feedback introuvable', 404);

      const updated = await prisma.feedback.update({
        where: { id },
        data: req.body,
      });

      // Log audit
      await prisma.auditLog.create({
        data: {
          companyId,
          userId: req.user!.id,
          action: 'feedback.updated',
          resource: 'feedback',
          resourceId: id,
          oldValues: { status: feedback.status },
          newValues: req.body,
        },
      });

      // Diffuser le changement de statut
      await supabase.channel(`feedback-${id}`).send({
        type: 'broadcast',
        event: 'status-updated',
        payload: { feedbackId: id, status: updated.status },
      });

      const { authorHash: _, ...safe } = updated as any;
      res.json({ data: safe });
    } catch (err) {
      next(err);
    }
  }
);

// =============================================================
// DELETE /api/feedbacks/:id — Supprimer (admin ou auteur)
// =============================================================
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userHash = hashUserId(user.id, env.ANONYMITY_SALT);

    const feedback = await prisma.feedback.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!feedback) throw new AppError('Feedback introuvable', 404);

    // Seul l'auteur ou un admin peut supprimer
    const isAdmin = ['admin', 'super_admin'].includes(user.role);
    const isOwner = feedback.authorHash === userHash;

    if (!isAdmin && !isOwner) {
      throw new AppError('Non autorisé', 403);
    }

    await prisma.feedback.delete({ where: { id } });

    res.json({ message: 'Feedback supprimé' });
  } catch (err) {
    next(err);
  }
});

// =============================================================
// POST /api/feedbacks/:id/vote — Voter
// =============================================================
router.post('/:id/vote', authenticate, async (req, res, next) => {
  try {
    const { id: feedbackId } = req.params;
    const { voteType = 'up' } = req.body;
    const user = req.user!;
    const userHash = hashUserId(user.id, env.ANONYMITY_SALT);

    const feedback = await prisma.feedback.findFirst({
      where: { id: feedbackId, companyId: user.companyId },
    });
    if (!feedback) throw new AppError('Feedback introuvable', 404);

    const existing = await prisma.vote.findUnique({
      where: { feedbackId_userHash: { feedbackId, userHash } },
    });

    let action: string;

    if (existing) {
      if (existing.voteType === voteType) {
        // Même vote → retrait
        await prisma.vote.delete({ where: { id: existing.id } });
        action = 'removed';
      } else {
        // Vote différent → changement
        await prisma.vote.update({
          where: { id: existing.id },
          data: { voteType },
        });
        action = 'changed';
      }
    } else {
      await prisma.vote.create({
        data: { feedbackId, companyId: user.companyId, userHash, voteType },
      });
      action = 'added';
    }

    const updatedFeedback = await prisma.feedback.findUnique({
      where: { id: feedbackId },
      select: { voteCount: true },
    });

    res.json({ action, voteCount: updatedFeedback?.voteCount });
  } catch (err) {
    next(err);
  }
});

// Helper XSS simple (utiliser DOMPurify côté serveur avec jsdom en prod)
function sanitizeHtml(input: string): string {
  return input
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

export default router;
