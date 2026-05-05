// =============================================================
// VoiceLoop — Config: env.ts
// Validation des variables d'environnement au démarrage
// =============================================================
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV:               z.enum(['development', 'test', 'production']).default('development'),
  PORT:                   z.coerce.number().default(4000),

  // Base de données
  DATABASE_URL:           z.string().url(),

  // Redis
  REDIS_URL:              z.string().url(),

  // JWT
  JWT_SECRET:             z.string().min(32),
  JWT_REFRESH_SECRET:     z.string().min(32),
  COOKIE_SECRET:          z.string().min(16),

  // Sécurité
  ANONYMITY_SALT:         z.string().min(16),
  INTERNAL_API_KEY:       z.string().min(16),

  // URLs
  FRONTEND_URL:           z.string().url(),
  AI_SERVICE_URL:         z.string().url(),

  // Stripe
  STRIPE_SECRET_KEY:      z.string().startsWith('sk_'),
  STRIPE_WEBHOOK_SECRET:  z.string().startsWith('whsec_'),
  STRIPE_PRICE_STARTER:   z.string().startsWith('price_'),
  STRIPE_PRICE_PRO:       z.string().startsWith('price_'),
  STRIPE_PRICE_ENTERPRISE: z.string().startsWith('price_'),

  // Supabase
  SUPABASE_URL:           z.string().url(),
  SUPABASE_SERVICE_KEY:   z.string().min(20),
});

// Parse et valide les variables d'environnement
const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Variables d\'environnement invalides:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

// =============================================================
// Config: database.ts
// Client Prisma singleton
// =============================================================
import { PrismaClient } from '@prisma/client';
import { logger } from './logger';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: [
      { level: 'query',   emit: 'event' },
      { level: 'error',   emit: 'stdout' },
      { level: 'warn',    emit: 'stdout' },
    ],
  });

// Log les requêtes lentes en développement
if (env.NODE_ENV === 'development') {
  prisma.$on('query' as never, (e: any) => {
    if (e.duration > 500) {
      logger.warn(`Requête lente (${e.duration}ms): ${e.query}`);
    }
  });
}

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// =============================================================
// Config: logger.ts
// Winston logger structuré JSON
// =============================================================
import winston from 'winston';
import path from 'path';

const { combine, timestamp, json, colorize, simple, errors } = winston.format;

const transports: winston.transport[] = [
  new winston.transports.Console({
    format: process.env.NODE_ENV === 'production'
      ? combine(timestamp(), errors({ stack: true }), json())
      : combine(colorize(), simple()),
  }),
];

// En production, écrire aussi dans des fichiers
if (process.env.NODE_ENV === 'production') {
  transports.push(
    new winston.transports.File({
      filename: path.join('logs', 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,  // 10MB
      maxFiles: 5,
      format: combine(timestamp(), json()),
    }),
    new winston.transports.File({
      filename: path.join('logs', 'combined.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 10,
      format: combine(timestamp(), json()),
    })
  );
}

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  transports,
  exitOnError: false,
});

// =============================================================
// Config: supabase.ts
// Client Supabase pour le Realtime
// =============================================================
import { createClient } from '@supabase/supabase-js';

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
  throw new Error('Variables Supabase manquantes');
}

export const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  {
    auth: { persistSession: false },
    realtime: { params: { eventsPerSecond: 10 } },
  }
);

// =============================================================
// Config: ai.queue.ts
// File d'attente BullMQ pour l'analyse IA asynchrone
// =============================================================
import { Queue, Worker, QueueEvents } from 'bullmq';
import IORedis from 'ioredis';
import axios from 'axios';

const connection = new IORedis(process.env.REDIS_URL!, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

// Queue publique (pour ajouter des jobs)
export const aiQueue = new Queue('ai-analysis', {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 50 },
  },
});

// Worker qui consomme les jobs
const aiWorker = new Worker(
  'ai-analysis',
  async (job) => {
    const { feedbackId, companyId, content } = job.data;

    logger.info(`[AI Queue] Analyse feedback ${feedbackId}...`);

    const response = await axios.post(
      `${process.env.AI_SERVICE_URL}/analyze`,
      { feedback_id: feedbackId, company_id: companyId, content },
      {
        headers: { 'X-Internal-Key': process.env.INTERNAL_API_KEY },
        timeout: 30000,
      }
    );

    logger.info(
      `[AI Queue] Feedback ${feedbackId} analysé: ` +
      `${response.data.sentiment_label} (${response.data.processing_time_ms}ms)`
    );

    return response.data;
  },
  {
    connection,
    concurrency: 5,   // 5 analyses en parallèle max
  }
);

// Events de monitoring
const queueEvents = new QueueEvents('ai-analysis', { connection });

queueEvents.on('failed', ({ jobId, failedReason }) => {
  logger.error(`[AI Queue] Job ${jobId} échoué: ${failedReason}`);
});

queueEvents.on('stalled', ({ jobId }) => {
  logger.warn(`[AI Queue] Job ${jobId} bloqué`);
});

aiWorker.on('error', (err) => {
  logger.error('[AI Queue] Erreur worker:', err);
});

export { aiWorker };
