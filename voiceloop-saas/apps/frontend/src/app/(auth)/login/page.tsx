// =============================================================
// VoiceLoop — Page Login
// apps/frontend/src/app/(auth)/login/page.tsx
// =============================================================
'use client';
import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Loader2, MessageSquareHeart } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

const schema = z.object({
  email:       z.string().email('Email invalide'),
  password:    z.string().min(1, 'Mot de passe requis'),
  companySlug: z.string().min(1, 'Identifiant entreprise requis'),
});
type FormData = z.infer<typeof schema>;

export default function LoginPage() {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormData>({
    resolver: zodResolver(schema),
  });

  const onSubmit = async (data: FormData) => {
    setError(null);
    const result = await signIn('credentials', {
      ...data,
      redirect: false,
    });

    if (result?.error) {
      setError('Email, mot de passe ou entreprise incorrect');
      return;
    }

    router.push('/feedbacks');
  };

  return (
    <div className="min-h-screen bg-[#080810] flex items-center justify-center p-4 relative overflow-hidden">
      {/* Background effects */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[600px] h-[600px] bg-indigo-600/8 rounded-full blur-3xl" />
        <div className="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] bg-violet-600/5 rounded-full blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="w-full max-w-md relative z-10"
      >
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-indigo-600/20 border border-indigo-500/30 rounded-2xl mb-4">
            <MessageSquareHeart className="w-7 h-7 text-indigo-400" />
          </div>
          <h1 className="text-2xl font-bold text-white">VoiceLoop</h1>
          <p className="text-slate-500 text-sm mt-1">Connectez-vous à votre espace</p>
        </div>

        {/* Card */}
        <div className="bg-[#0f0f1a] border border-white/8 rounded-2xl p-8 shadow-2xl">
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-xl px-4 py-3 mb-5"
            >
              {error}
            </motion.div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {/* Company slug */}
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">
                Identifiant entreprise
              </label>
              <input
                {...register('companySlug')}
                placeholder="ex: acme-corp"
                autoComplete="organization"
                className={cn(
                  'w-full bg-white/5 border rounded-xl px-4 py-3 text-white text-sm',
                  'placeholder:text-slate-600 focus:outline-none focus:ring-2 transition',
                  errors.companySlug
                    ? 'border-red-500/50 focus:ring-red-500/30'
                    : 'border-white/10 focus:ring-indigo-500/40 focus:border-indigo-500/40'
                )}
              />
              {errors.companySlug && (
                <p className="text-red-400 text-xs mt-1">{errors.companySlug.message}</p>
              )}
            </div>

            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Email</label>
              <input
                {...register('email')}
                type="email"
                autoComplete="email"
                placeholder="vous@entreprise.com"
                className={cn(
                  'w-full bg-white/5 border rounded-xl px-4 py-3 text-white text-sm',
                  'placeholder:text-slate-600 focus:outline-none focus:ring-2 transition',
                  errors.email
                    ? 'border-red-500/50 focus:ring-red-500/30'
                    : 'border-white/10 focus:ring-indigo-500/40 focus:border-indigo-500/40'
                )}
              />
              {errors.email && <p className="text-red-400 text-xs mt-1">{errors.email.message}</p>}
            </div>

            {/* Password */}
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Mot de passe</label>
              <div className="relative">
                <input
                  {...register('password')}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className={cn(
                    'w-full bg-white/5 border rounded-xl px-4 py-3 pr-12 text-white text-sm',
                    'placeholder:text-slate-600 focus:outline-none focus:ring-2 transition',
                    errors.password
                      ? 'border-red-500/50 focus:ring-red-500/30'
                      : 'border-white/10 focus:ring-indigo-500/40 focus:border-indigo-500/40'
                  )}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {errors.password && <p className="text-red-400 text-xs mt-1">{errors.password.message}</p>}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed
                         text-white font-semibold py-3 rounded-xl transition flex items-center justify-center gap-2 mt-6"
            >
              {isSubmitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Connexion...</> : 'Se connecter'}
            </button>
          </form>

          <p className="text-center text-sm text-slate-600 mt-5">
            Pas encore de compte ?{' '}
            <Link href="/register" className="text-indigo-400 hover:text-indigo-300 transition">
              Créer un compte
            </Link>
          </p>
        </div>
      </motion.div>
    </div>
  );
}

// =============================================================
// apps/frontend/src/app/(dashboard)/feedbacks/page.tsx
// Page liste des feedbacks (vue employé + admin)
// =============================================================
'use client';
import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { useGetFeedbacksQuery } from '@/store/api/feedbackApi';
import { FeedbackCard } from '@/components/feedback/FeedbackCard';
import { FeedbackSubmitForm } from '@/components/feedback/FeedbackCard';
import { cn } from '@/lib/utils';

const FILTERS_STATUS = ['', 'pending', 'under_review', 'in_progress', 'resolved'] as const;
const FILTERS_TYPE   = ['', 'idea', 'issue', 'praise', 'question'] as const;
const SORT_OPTIONS   = [
  { value: 'newest',   label: 'Plus récents' },
  { value: 'votes',    label: 'Plus votés' },
  { value: 'comments', label: 'Plus commentés' },
] as const;

export default function FeedbacksPage() {
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch]     = useState('');
  const [status, setStatus]     = useState('');
  const [type, setType]         = useState('');
  const [sort, setSort]         = useState<'newest' | 'votes' | 'comments'>('newest');
  const [page, setPage]         = useState(1);

  const { data, isLoading, isFetching } = useGetFeedbacksQuery({
    page, limit: 15, sort,
    ...(search && { search }),
    ...(status && { status }),
    ...(type && { type }),
  });

  const feedbacks = data?.data || [];
  const pagination = data?.pagination;

  return (
    <div className="min-h-screen bg-[#080810]">
      {/* Header sticky */}
      <div className="sticky top-0 z-30 bg-[#080810]/90 backdrop-blur-xl border-b border-white/6 px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center gap-4">
          {/* Barre de recherche */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Rechercher des feedbacks..."
              className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white
                         placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition"
            />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2">
                <X className="w-3.5 h-3.5 text-slate-500" />
              </button>
            )}
          </div>

          {/* Bouton nouveau feedback */}
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setShowForm(!showForm)}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm
                       font-medium px-4 py-2.5 rounded-xl transition shrink-0"
          >
            <Plus className="w-4 h-4" />
            Nouveau
          </motion.button>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-6 py-6 space-y-6">
        {/* Formulaire de soumission */}
        <AnimatePresence>
          {showForm && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <FeedbackSubmitForm onSuccess={() => setShowForm(false)} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Filtres */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Tri */}
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value as any); setPage(1); }}
            className="bg-white/5 border border-white/10 text-slate-300 text-sm rounded-xl px-3 py-2
                       focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>

          {/* Statut */}
          {['', 'pending', 'in_progress', 'resolved'].map((s) => (
            <button
              key={s}
              onClick={() => { setStatus(s); setPage(1); }}
              className={cn(
                'text-xs px-3 py-1.5 rounded-lg border transition',
                status === s
                  ? 'bg-indigo-600/20 border-indigo-500/50 text-indigo-300'
                  : 'bg-white/3 border-white/8 text-slate-500 hover:border-white/20'
              )}
            >
              {s === ''           ? 'Tous' :
               s === 'pending'    ? 'En attente' :
               s === 'in_progress'? 'En cours' :
               'Résolus'}
            </button>
          ))}
        </div>

        {/* Résultats */}
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="bg-white/3 rounded-2xl h-40 animate-pulse" />
            ))}
          </div>
        ) : feedbacks.length === 0 ? (
          <div className="text-center py-20">
            <div className="text-4xl mb-4">💬</div>
            <h3 className="text-lg font-semibold text-white mb-2">Aucun feedback</h3>
            <p className="text-slate-500 text-sm">Soyez le premier à partager votre voix.</p>
          </div>
        ) : (
          <motion.div layout className="space-y-3">
            <AnimatePresence mode="popLayout">
              {feedbacks.map((feedback) => (
                <FeedbackCard
                  key={feedback.id}
                  feedback={feedback}
                  onClick={() => window.location.href = `/feedbacks/${feedback.id}`}
                />
              ))}
            </AnimatePresence>
          </motion.div>
        )}

        {/* Pagination */}
        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-4">
            <button
              disabled={page === 1}
              onClick={() => setPage(p => p - 1)}
              className="px-4 py-2 text-sm bg-white/5 border border-white/10 rounded-xl
                         text-slate-400 hover:text-white disabled:opacity-30 transition"
            >
              ← Précédent
            </button>
            <span className="text-sm text-slate-500">
              Page {pagination.page} / {pagination.totalPages}
            </span>
            <button
              disabled={page === pagination.totalPages}
              onClick={() => setPage(p => p + 1)}
              className="px-4 py-2 text-sm bg-white/5 border border-white/10 rounded-xl
                         text-slate-400 hover:text-white disabled:opacity-30 transition"
            >
              Suivant →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
