"""Phase 0 regressions that need the real app stack (CORS headers) or Redis (rate limiter)."""
from app.core.rate_limit import check_rate_limit


async def test_cors_allows_last_event_id_and_exposes_idempotency_replayed(client):
    origin = "http://localhost:3000"
    pre = await client.options("/api/v1/notifications/stream", headers={
        "Origin": origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization,last-event-id"})
    assert pre.status_code == 200 and "last-event-id" in pre.headers["access-control-allow-headers"].lower()
    r = await client.get("/health/live", headers={"Origin": origin})
    assert "idempotency-replayed" in r.headers["access-control-expose-headers"].lower()


async def test_rejected_requests_do_not_extend_the_rate_limit_window(redis):
    for _ in range(3):
        assert (await check_rate_limit(redis, "rl:t:x", 3, 60))[0] is True
    for _ in range(10):  # a client hammering while blocked...
        ok, retry = await check_rate_limit(redis, "rl:t:x", 3, 60)
        assert ok is False and 1 <= retry <= 60
    assert await redis.zcard("rl:t:x") == 3  # ...adds nothing, so it recovers when the window slides
