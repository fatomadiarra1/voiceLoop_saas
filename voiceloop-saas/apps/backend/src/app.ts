// =============================================================
// VoiceLoop Backend — app.ts (Entry Point)
// Node.js + Express + TypeScript
// =============================================================
import express, { Application, Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { json, urlencoded } from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { createClient } from '@supabase/supabase-js';

// Routes
import authRoutes from './routes/auth.routes';
import feedbackRoutes from './routes/feedback.routes';
import commentRoutes from './routes/comment.routes';
import voteRoutes from './routes/vote.routes';
import adminRoutes from './routes/admin.routes';
import analyticsRoutes from './routes/analytics.routes';
import webhookRoutes from './routes/webhook.routes';
import companyRoutes from './routes/company.routes';

// Middleware
import { errorHandler } from './middleware/error.middleware';
import { requestLogger } from './middleware/logger.middleware';
import { csrfProtection } from './middleware/csrf.middleware';
import { tenantMiddleware } from './middleware/tenant.middleware';

// Config
import { env } from './config/env';
import { prisma } from './config/database';
import { logger } from './config/logger';

const app: Application = express();

// =============================================================
// SÉCURITÉ — Headers HTTP
// =============================================================
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// =============================================================
// CORS
// =============================================================
app.use(cors({
  origin: (origin, callback) => {
    const allowed = [env.FRONTEND_URL, 'http://localhost:3000'];
    if (!origin || allowed.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('CORS non autorisé'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Company-Slug'],
}));

// =============================================================
// RATE LIMITING
// =============================================================
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes, réessayez dans 15 minutes.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,  // plus strict pour auth
  message: { error: 'Trop de tentatives d\'authentification.' },
});

app.use('/api', globalLimiter);
app.use('/api/auth', authLimiter);

// =============================================================
// PARSING & UTILITAIRES
// =============================================================
// Stripe webhooks nécessitent le body brut
app.use('/api/webhooks/stripe', express.raw({ type: 'application/json' }));

app.use(json({ limit: '10kb' }));           // limite taille payload
app.use(urlencoded({ extended: true, limit: '10kb' }));
app.use(cookieParser(env.COOKIE_SECRET));
app.use(compression());
app.use(requestLogger);

// =============================================================
// MULTI-TENANT: résolution du company_id via header/subdomain
// =============================================================
app.use('/api', tenantMiddleware);

// =============================================================
// CSRF (sur les mutations)
// =============================================================
app.use('/api', csrfProtection);

// =============================================================
// ROUTES
// =============================================================
app.use('/api/auth',      authRoutes);
app.use('/api/feedbacks', feedbackRoutes);
app.use('/api/comments',  commentRoutes);
app.use('/api/votes',     voteRoutes);
app.use('/api/admin',     adminRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/company',   companyRoutes);
app.use('/api/webhooks',  webhookRoutes);

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 404
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Route introuvable' });
});

// =============================================================
// ERROR HANDLER GLOBAL
// =============================================================
app.use(errorHandler);

// =============================================================
// DÉMARRAGE
// =============================================================
const PORT = env.PORT || 4000;

async function bootstrap() {
  try {
    await prisma.$connect();
    logger.info('✅ PostgreSQL connecté');

    app.listen(PORT, () => {
      logger.info(`🚀 VoiceLoop API démarrée sur http://localhost:${PORT}`);
    });
  } catch (err) {
    logger.error('❌ Erreur démarrage:', err);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM reçu, fermeture gracieuse...');
  await prisma.$disconnect();
  process.exit(0);
});

bootstrap();

export default app;
