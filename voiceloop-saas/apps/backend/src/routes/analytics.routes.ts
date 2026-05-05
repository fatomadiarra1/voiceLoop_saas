// =============================================================
// VoiceLoop — Analytics Routes
// =============================================================
import { Router } from 'express';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';

const router = Router();

// GET /api/analytics/overview — KPIs principaux
router.get('/overview', authenticate, requireRole(['admin', 'manager']), async (req, res, next) => {
  try {
    const companyId = req.user!.companyId;
    const { period = '30' } = req.query;
    const days = parseInt(period as string, 10);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const [
      totalFeedbacks,
      feedbacksThisPeriod,
      feedbacksByStatus,
      feedbacksByType,
      sentimentDist,
      topThemes,
      avgVotes,
      engagementData,
    ] = await Promise.all([
      // Total feedbacks
      prisma.feedback.count({ where: { companyId } }),

      // Feedbacks sur la période
      prisma.feedback.count({ where: { companyId, createdAt: { gte: since } } }),

      // Par statut
      prisma.feedback.groupBy({
        by: ['status'],
        where: { companyId },
        _count: true,
      }),

      // Par type
      prisma.feedback.groupBy({
        by: ['type'],
        where: { companyId },
        _count: true,
      }),

      // Distribution sentiment
      prisma.aiAnalysis.groupBy({
        by: ['sentimentLabel'],
        where: { companyId, analyzedAt: { gte: since } },
        _count: true,
      }),

      // Top thèmes (via raw query car UNNEST)
      prisma.$queryRaw`
        SELECT unnest(themes) AS theme, COUNT(*) AS count
        FROM ai_analyses
        WHERE company_id = ${companyId}
          AND analyzed_at >= ${since}
        GROUP BY theme
        ORDER BY count DESC
        LIMIT 10
      `,

      // Moyenne votes
      prisma.feedback.aggregate({
        where: { companyId, createdAt: { gte: since } },
        _avg: { voteCount: true },
        _sum: { voteCount: true },
      }),

      // Feedbacks par jour (trend)
      prisma.$queryRaw`
        SELECT DATE_TRUNC('day', created_at) AS day, COUNT(*) AS count
        FROM feedbacks
        WHERE company_id = ${companyId}
          AND created_at >= ${since}
        GROUP BY day
        ORDER BY day ASC
      `,
    ]);

    res.json({
      data: {
        kpis: {
          totalFeedbacks,
          feedbacksThisPeriod,
          avgVotesPerFeedback: Math.round((avgVotes._avg.voteCount || 0) * 10) / 10,
          totalVotes: avgVotes._sum.voteCount || 0,
        },
        feedbacksByStatus: feedbacksByStatus.map(s => ({
          status: s.status,
          count: s._count,
        })),
        feedbacksByType: feedbacksByType.map(t => ({
          type: t.type,
          count: t._count,
        })),
        sentimentDistribution: sentimentDist.map(s => ({
          label: s.sentimentLabel,
          count: s._count,
        })),
        topThemes,
        trend: engagementData,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/anomalies — Feedbacks détectés anormaux
router.get('/anomalies', authenticate, requireRole(['admin']), async (req, res, next) => {
  try {
    const companyId = req.user!.companyId;

    const anomalies = await prisma.aiAnalysis.findMany({
      where: { companyId, isAnomaly: true },
      include: {
        feedback: {
          select: { id: true, title: true, type: true, status: true, createdAt: true },
        },
      },
      orderBy: { analyzedAt: 'desc' },
      take: 50,
    });

    res.json({ data: anomalies });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/sentiment-trend — Évolution sentiment
router.get('/sentiment-trend', authenticate, requireRole(['admin', 'manager']), async (req, res, next) => {
  try {
    const companyId = req.user!.companyId;
    const { weeks = '12' } = req.query;

    const data = await prisma.$queryRaw`
      SELECT
        DATE_TRUNC('week', a.analyzed_at) AS week,
        AVG(a.sentiment_score) AS avg_sentiment,
        COUNT(*) AS feedback_count
      FROM ai_analyses a
      WHERE a.company_id = ${companyId}
        AND a.analyzed_at >= NOW() - INTERVAL '${parseInt(weeks as string)} weeks'
      GROUP BY week
      ORDER BY week ASC
    `;

    res.json({ data });
  } catch (err) {
    next(err);
  }
});

export default router;

// =============================================================
// VoiceLoop — Stripe Webhook Handler
// =============================================================
import Stripe from 'stripe';
import { env } from '../config/env';
import { logger } from '../config/logger';

const stripe = new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' });
const webhookRouter = Router();

webhookRouter.post('/stripe', async (req, res) => {
  const sig = req.headers['stripe-signature'] as string;

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, env.STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    logger.warn('Stripe webhook signature invalide:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Idempotence: éviter double traitement
  const existing = await prisma.stripeEvent.findUnique({
    where: { eventId: event.id },
  });
  if (existing?.processed) {
    return res.json({ received: true });
  }

  // Enregistrer l'événement
  await prisma.stripeEvent.upsert({
    where: { eventId: event.id },
    create: { eventId: event.id, eventType: event.type, payload: event as any },
    update: {},
  });

  try {
    switch (event.type) {

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription;
        const company = await prisma.company.findFirst({
          where: { stripeCustomerId: sub.customer as string },
        });
        if (!company) break;

        const planItem = sub.items.data[0];
        const plan = getPlanFromPriceId(planItem.price.id);

        await prisma.company.update({
          where: { id: company.id },
          data: {
            stripeSubscriptionId: sub.id,
            subscriptionStatus: sub.status,
            plan,
            maxEmployees: getMaxEmployees(plan),
          },
        });
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const company = await prisma.company.findFirst({
          where: { stripeCustomerId: sub.customer as string },
        });
        if (!company) break;

        await prisma.company.update({
          where: { id: company.id },
          data: { subscriptionStatus: 'inactive', plan: 'free', maxEmployees: 10 },
        });
        break;
      }

      case 'invoice.payment_succeeded': {
        logger.info(`Paiement réussi pour customer ${(event.data.object as any).customer}`);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        logger.warn(`Paiement échoué pour customer ${invoice.customer}`);
        // Envoyer email via SendGrid ici
        break;
      }
    }

    await prisma.stripeEvent.update({
      where: { eventId: event.id },
      data: { processed: true },
    });

    res.json({ received: true });
  } catch (err) {
    logger.error('Erreur traitement webhook Stripe:', err);
    res.status(500).json({ error: 'Erreur traitement' });
  }
});

function getPlanFromPriceId(priceId: string): string {
  const map: Record<string, string> = {
    [env.STRIPE_PRICE_STARTER]: 'starter',
    [env.STRIPE_PRICE_PRO]: 'pro',
    [env.STRIPE_PRICE_ENTERPRISE]: 'enterprise',
  };
  return map[priceId] || 'free';
}

function getMaxEmployees(plan: string): number {
  const map: Record<string, number> = {
    free: 10, starter: 50, pro: 500, enterprise: 99999,
  };
  return map[plan] || 10;
}

export { webhookRouter };
