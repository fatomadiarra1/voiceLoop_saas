# =============================================================
# VoiceLoop — AI Service (FastAPI + Python)
# Analyse: sentiment, thèmes, anomalies, résumé
# =============================================================
from fastapi import FastAPI, HTTPException, Depends, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, List
import asyncpg
import asyncio
import httpx
import json
import os
import time
import re
from datetime import datetime
from enum import Enum
from dotenv import load_dotenv
import logging

load_dotenv()
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("voiceloop-ai")

app = FastAPI(
    title="VoiceLoop AI Service",
    description="Analyse IA des feedbacks employés",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("BACKEND_URL", "http://localhost:4000")],
    allow_methods=["POST", "GET"],
    allow_headers=["Content-Type", "Authorization"],
)

# =============================================================
# CONFIG
# =============================================================
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
DATABASE_URL = os.getenv("DATABASE_URL", "")
INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "")  # clé partagée backend↔AI

# =============================================================
# MODÈLES PYDANTIC
# =============================================================
class AnalyzeRequest(BaseModel):
    feedback_id: str
    company_id: str
    content: str = Field(..., min_length=5, max_length=50000)
    title: Optional[str] = None

class SentimentLabel(str, Enum):
    very_positive = "very_positive"
    positive = "positive"
    neutral = "neutral"
    negative = "negative"
    very_negative = "very_negative"

class AnalysisResult(BaseModel):
    feedback_id: str
    sentiment_label: SentimentLabel
    sentiment_score: float       # -1.0 à 1.0
    themes: List[str]
    keywords: List[str]
    language: str
    toxicity_score: float        # 0.0 à 1.0
    is_anomaly: bool
    anomaly_reason: Optional[str]
    summary: str
    model_version: str
    processing_time_ms: int

class BatchAnalyzeRequest(BaseModel):
    feedbacks: List[AnalyzeRequest]

class ReportRequest(BaseModel):
    company_id: str
    period_start: str   # ISO date
    period_end: str

# =============================================================
# PROMPT SYSTÈME
# =============================================================
ANALYSIS_SYSTEM_PROMPT = """Tu es un expert en analyse RH et psychologie organisationnelle.
Tu analyses des feedbacks d'employés de manière objective et bienveillante.

Pour chaque feedback, tu retournes UNIQUEMENT un JSON valide avec cette structure:
{
  "sentiment_label": "very_positive|positive|neutral|negative|very_negative",
  "sentiment_score": <float entre -1.0 et 1.0>,
  "themes": [<liste de 1 à 5 thèmes parmi: management, culture, processus, outils, communication, bien-être, rémunération, formation, diversité, environnement-travail, autre>],
  "keywords": [<3 à 8 mots-clés extraits du texte>],
  "language": "<code ISO 639-1 détecté, ex: fr, en>",
  "toxicity_score": <float entre 0.0 et 1.0, 0=sain, 1=très toxique>,
  "is_anomaly": <true si urgent/critique/inhabituel, false sinon>,
  "anomaly_reason": <string expliquant l'anomalie, null si pas anomalie>,
  "summary": "<résumé neutre en 1 phrase de max 150 caractères>"
}

Critères d'anomalie: contenu offensant, harcèlement, urgence RH, discrimination, risque légal.
Sois précis, factuel, et respecte strictement le format JSON."""

# =============================================================
# SERVICE D'ANALYSE
# =============================================================
class AIAnalyzer:

    def __init__(self):
        self.openai_url = "https://api.openai.com/v1/chat/completions"
        self.model = "gpt-4o-mini"   # rapide et économique pour le volume

    async def analyze_single(self, request: AnalyzeRequest) -> AnalysisResult:
        start_time = time.time()

        full_text = f"Titre: {request.title}\n\nContenu: {request.content}" \
            if request.title else request.content

        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    self.openai_url,
                    headers={
                        "Authorization": f"Bearer {OPENAI_API_KEY}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": self.model,
                        "messages": [
                            {"role": "system", "content": ANALYSIS_SYSTEM_PROMPT},
                            {"role": "user", "content": f"Analyse ce feedback:\n\n{full_text}"},
                        ],
                        "temperature": 0.1,   # déterministe
                        "max_tokens": 500,
                        "response_format": {"type": "json_object"},
                    },
                )
                response.raise_for_status()
                data = response.json()

        except httpx.TimeoutException:
            logger.error(f"Timeout OpenAI pour feedback {request.feedback_id}")
            return self._fallback_analysis(request, "timeout")
        except Exception as e:
            logger.error(f"Erreur OpenAI: {e}")
            return self._fallback_analysis(request, str(e))

        elapsed_ms = int((time.time() - start_time) * 1000)

        raw_content = data["choices"][0]["message"]["content"]
        parsed = json.loads(raw_content)

        return AnalysisResult(
            feedback_id=request.feedback_id,
            sentiment_label=SentimentLabel(parsed.get("sentiment_label", "neutral")),
            sentiment_score=float(parsed.get("sentiment_score", 0.0)),
            themes=parsed.get("themes", [])[:5],
            keywords=parsed.get("keywords", [])[:8],
            language=parsed.get("language", "fr"),
            toxicity_score=float(parsed.get("toxicity_score", 0.0)),
            is_anomaly=bool(parsed.get("is_anomaly", False)),
            anomaly_reason=parsed.get("anomaly_reason"),
            summary=parsed.get("summary", "")[:150],
            model_version=f"openai/{self.model}",
            processing_time_ms=elapsed_ms,
        )

    def _fallback_analysis(self, request: AnalyzeRequest, reason: str) -> AnalysisResult:
        """Analyse de secours basée sur des heuristiques simples"""
        content_lower = request.content.lower()

        # Heuristique sentiment naïve
        positive_words = ['super', 'excellent', 'bien', 'top', 'bravo', 'génial', 'parfait']
        negative_words = ['problème', 'mauvais', 'nul', 'pire', 'inadmissible', 'urgent', 'bug']

        pos_count = sum(1 for w in positive_words if w in content_lower)
        neg_count = sum(1 for w in negative_words if w in content_lower)

        if pos_count > neg_count:
            sentiment = SentimentLabel.positive
            score = 0.3
        elif neg_count > pos_count:
            sentiment = SentimentLabel.negative
            score = -0.3
        else:
            sentiment = SentimentLabel.neutral
            score = 0.0

        return AnalysisResult(
            feedback_id=request.feedback_id,
            sentiment_label=sentiment,
            sentiment_score=score,
            themes=["autre"],
            keywords=[],
            language="fr",
            toxicity_score=0.0,
            is_anomaly=False,
            anomaly_reason=None,
            summary="Analyse automatique indisponible, traitement simplifié appliqué.",
            model_version="fallback/heuristic",
            processing_time_ms=0,
        )

    async def generate_report(self, company_id: str, feedbacks_summary: list) -> dict:
        """Génère un rapport narratif agrégé"""
        prompt = f"""En tant qu'expert RH, génère un rapport synthétique sur {len(feedbacks_summary)} feedbacks d'employés.

Données:
{json.dumps(feedbacks_summary, ensure_ascii=False, indent=2)}

Retourne uniquement un JSON avec:
{{
  "executive_summary": "<paragraphe de synthèse 3-5 phrases>",
  "key_insights": ["<insight 1>", "<insight 2>", "<insight 3>"],
  "recommendations": [
    {{"action": "<action concrète>", "priority": "high|medium|low", "theme": "<thème concerné>"}}
  ],
  "positive_highlights": ["<point positif 1>", "<point positif 2>"],
  "areas_of_concern": ["<préoccupation 1>", "<préoccupation 2>"]
}}"""

        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                self.openai_url,
                headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                json={
                    "model": "gpt-4o",  # plus puissant pour les rapports
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.3,
                    "max_tokens": 1500,
                    "response_format": {"type": "json_object"},
                },
            )
        return json.loads(response.json()["choices"][0]["message"]["content"])


analyzer = AIAnalyzer()

# =============================================================
# DATABASE
# =============================================================
async def get_db():
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        yield conn
    finally:
        await conn.close()

async def save_analysis(result: AnalysisResult, raw: dict):
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        await conn.execute("""
            INSERT INTO ai_analyses (
                feedback_id, company_id, sentiment_label, sentiment_score,
                themes, keywords, language, toxicity_score,
                is_anomaly, anomaly_reason, summary, raw_response,
                model_version, processing_time_ms
            )
            SELECT
                $1,
                (SELECT company_id FROM feedbacks WHERE id = $1),
                $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
            ON CONFLICT (feedback_id) DO UPDATE SET
                sentiment_label = EXCLUDED.sentiment_label,
                sentiment_score = EXCLUDED.sentiment_score,
                themes = EXCLUDED.themes,
                keywords = EXCLUDED.keywords,
                toxicity_score = EXCLUDED.toxicity_score,
                is_anomaly = EXCLUDED.is_anomaly,
                anomaly_reason = EXCLUDED.anomaly_reason,
                summary = EXCLUDED.summary,
                model_version = EXCLUDED.model_version,
                processing_time_ms = EXCLUDED.processing_time_ms,
                analyzed_at = NOW()
        """,
            result.feedback_id,
            result.sentiment_label.value,
            result.sentiment_score,
            result.themes,
            result.keywords,
            result.language,
            result.toxicity_score,
            result.is_anomaly,
            result.anomaly_reason,
            result.summary,
            json.dumps(raw),
            result.model_version,
            result.processing_time_ms,
        )

        # Si anomalie détectée → créer notification pour les admins
        if result.is_anomaly:
            await conn.execute("""
                INSERT INTO notifications (user_id, company_id, type, title, message, link)
                SELECT u.id,
                       f.company_id,
                       'ai_anomaly',
                       'Anomalie détectée dans un feedback',
                       $2,
                       '/admin/feedbacks/' || f.id
                FROM feedbacks f
                JOIN users u ON u.company_id = f.company_id AND u.role = 'admin'
                WHERE f.id = $1
            """, result.feedback_id, result.anomaly_reason or "Contenu signalé par l'IA")

    finally:
        await conn.close()

# =============================================================
# MIDDLEWARE AUTH (clé interne)
# =============================================================
from fastapi import Header

async def verify_internal_key(x_internal_key: str = Header(...)):
    if x_internal_key != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="Clé API invalide")

# =============================================================
# ENDPOINTS
# =============================================================

@app.get("/health")
async def health():
    return {"status": "ok", "service": "voiceloop-ai", "timestamp": datetime.utcnow().isoformat()}

@app.post("/analyze", response_model=AnalysisResult)
async def analyze_feedback(
    request: AnalyzeRequest,
    background_tasks: BackgroundTasks,
    _: str = Depends(verify_internal_key),
):
    """Analyse un feedback unique et persiste le résultat"""
    result = await analyzer.analyze_single(request)

    # Sauvegarde en arrière-plan
    background_tasks.add_task(save_analysis, result, {})

    logger.info(
        f"Analysé feedback {request.feedback_id}: "
        f"{result.sentiment_label} | anomaly={result.is_anomaly} | {result.processing_time_ms}ms"
    )

    return result

@app.post("/analyze/batch")
async def analyze_batch(
    request: BatchAnalyzeRequest,
    background_tasks: BackgroundTasks,
    _: str = Depends(verify_internal_key),
):
    """Analyse plusieurs feedbacks en parallèle (max 20)"""
    if len(request.feedbacks) > 20:
        raise HTTPException(status_code=400, detail="Maximum 20 feedbacks par batch")

    tasks = [analyzer.analyze_single(fb) for fb in request.feedbacks]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    successful = []
    errors = []
    for i, result in enumerate(results):
        if isinstance(result, Exception):
            errors.append({"feedback_id": request.feedbacks[i].feedback_id, "error": str(result)})
        else:
            successful.append(result)
            background_tasks.add_task(save_analysis, result, {})

    return {
        "analyzed": len(successful),
        "errors": len(errors),
        "results": successful,
        "error_details": errors,
    }

@app.post("/report")
async def generate_company_report(
    request: ReportRequest,
    _: str = Depends(verify_internal_key),
):
    """Génère un rapport narratif pour une période donnée"""
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        rows = await conn.fetch("""
            SELECT
                a.sentiment_label,
                a.sentiment_score,
                a.themes,
                a.summary,
                f.type,
                f.created_at
            FROM ai_analyses a
            JOIN feedbacks f ON f.id = a.feedback_id
            WHERE f.company_id = $1
              AND f.created_at BETWEEN $2 AND $3
            ORDER BY f.created_at DESC
            LIMIT 200
        """, request.company_id, request.period_start, request.period_end)

        if not rows:
            raise HTTPException(status_code=404, detail="Aucun feedback sur cette période")

        summaries = [
            {
                "sentiment": r["sentiment_label"],
                "score": float(r["sentiment_score"] or 0),
                "themes": list(r["themes"] or []),
                "summary": r["summary"],
                "type": r["type"],
            }
            for r in rows
        ]

        report = await analyzer.generate_report(request.company_id, summaries)
        return {"data": report, "period_feedbacks": len(rows)}

    finally:
        await conn.close()

# =============================================================
# DÉMARRAGE
# =============================================================
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.getenv("AI_PORT", 8000)),
        reload=os.getenv("NODE_ENV") != "production",
        workers=int(os.getenv("AI_WORKERS", 2)),
    )
