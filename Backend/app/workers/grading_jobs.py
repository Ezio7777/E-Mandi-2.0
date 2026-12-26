"""arq job: Crop Grading Agent. Idempotent; retried with backoff; final attempt routes to manual review.
Emits the grading.completed event by dispatching the Smart Pricing Agent after a result is persisted."""
import uuid
from typing import Any

from arq import Retry

from app.agents.fraud_risk.events import emit_risk_event
from app.agents.runtime import AgentOutcome, dispatch, run_tracked
from app.core.config import get_settings
from app.core.database import get_sessionmaker
from app.core.logging import get_logger
from app.integrations.storage import build_storage
from app.models.enums import AgentName, AgentStatus, GradingProvider
from app.services.grading import GradingService, GradingUnavailable, build_graders
from app.workers.queue import ArqJobQueue

log = get_logger(__name__)


async def grade_listing_job(ctx: dict[str, Any], listing_id: str, execution_id: str | None = None) -> None:
    settings = get_settings()
    storage = ctx.get("storage") or build_storage(settings)
    graders = ctx.get("graders") or build_graders(settings)
    queue = ctx.get("queue") or ArqJobQueue(settings)
    attempt = int(ctx.get("job_try", 1))
    final = attempt >= settings.GRADING_MAX_ATTEMPTS
    async with get_sessionmaker()() as session:
        svc = GradingService(session, settings, storage, graders)
        produced: dict[str, Any] = {}

        async def fn() -> AgentOutcome:
            res = await svc.grade_listing(uuid.UUID(listing_id), final_attempt=final)
            if res is None:
                return AgentOutcome(AgentStatus.REVIEW_REQUIRED if final else AgentStatus.COMPLETED,
                                    "no result: listing not analyzing, or AI unavailable and routed to manual review")
            produced["result"] = res
            return AgentOutcome(
                AgentStatus.REVIEW_REQUIRED if res.requires_review else AgentStatus.COMPLETED,
                f"grade {res.grade.value}, confidence {res.confidence:.2f}" + (" (cached)" if res.from_cache else ""),
                res.provider.value, res.fallback_used,
                [{"tool": "vision_grade", "ok": True, "provider": res.provider.value, "cached": res.from_cache}])

        try:
            await run_tracked(session, uuid.UUID(execution_id) if execution_id else None, fn, attempt=attempt,
                              max_attempts=settings.GRADING_MAX_ATTEMPTS)
        except GradingUnavailable as exc:
            log.warning("grading_retry", listing_id=listing_id, attempt=attempt)
            raise Retry(defer=attempt * 30) from exc
        except Exception as exc:  # storage / DB / unexpected: arq does not retry plain exceptions, so do it explicitly
            if not final:
                log.warning("grading_retry_unexpected", listing_id=listing_id, attempt=attempt, error_type=type(exc).__name__)
                raise Retry(defer=attempt * 30) from exc
            log.error("grading_failed_final", listing_id=listing_id, error_type=type(exc).__name__)
            await svc.route_to_review(uuid.UUID(listing_id), type(exc).__name__)  # never leave the listing in ANALYZING
            return
        res = produced.get("result")
        if res is None:
            # Retry after a crash between "result committed" and "events dispatched" (or a duplicate delivery): re-emit the
            # events for the latest real result. Every dispatch below is idempotent, so this is safe when nothing was lost.
            latest = await svc.latest_result(uuid.UUID(listing_id))
            if latest is not None and latest.provider != GradingProvider.MANUAL:
                res = latest
        if res is not None:
            # Results that need review are priced too (the admin sees the suggestion); an OVERRIDE re-prices on the final grade.
            await dispatch(session, queue, agent=AgentName.SMART_PRICING, job_name="price_listing_job",
                           trigger_type="grading.completed", entity_type="listing", entity_id=listing_id,
                           job_args=(listing_id, str(res.id)), idempotency_key=f"pricing:{res.id}")
            await emit_risk_event(session, queue, "grading.completed", listing_id, idempotency_key=f"risk:grading.completed:{res.id}")
