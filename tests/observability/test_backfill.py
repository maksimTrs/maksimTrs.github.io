"""observability/backfill.py: Claude Code transcripts → numbers-only spans for Langfuse."""

import importlib.util
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[2] / "observability" / "backfill.py"
_spec = importlib.util.spec_from_file_location("backfill", SCRIPT)
assert _spec and _spec.loader
backfill = importlib.util.module_from_spec(_spec)
sys.modules["backfill"] = backfill  # dataclasses look their module up there
_spec.loader.exec_module(backfill)

UNTIL = datetime(2026, 12, 8, 5, 43, 41, tzinfo=UTC)


def line(**fields) -> str:
    return json.dumps(fields)


def assistant(uuid, parent, ts, request, model, usage, session="s1", text="secret answer"):
    return line(
        type="assistant",
        uuid=uuid,
        parentUuid=parent,
        timestamp=ts,
        sessionId=session,
        requestId=request,
        message={
            "id": f"msg_{request}",
            "model": model,
            "content": [{"type": "text", "text": text}],
            "usage": usage,
        },
    )


def usage(inp=0, w5=0, w1=0, read=0, out=0):
    return {
        "input_tokens": inp,
        "cache_creation_input_tokens": w5 + w1,
        "cache_creation": {"ephemeral_5m_input_tokens": w5, "ephemeral_1h_input_tokens": w1},
        "cache_read_input_tokens": read,
        "output_tokens": out,
    }


@pytest.fixture
def transcript(tmp_path):
    path = tmp_path / "s1.jsonl"
    path.write_text(
        "\n".join(
            [
                line(
                    type="user",
                    uuid="u1",
                    timestamp="2026-12-07T10:00:00.000Z",
                    sessionId="s1",
                    message={"role": "user", "content": "secret question"},
                ),
                # One API request is written once per content block: the last line counts.
                assistant(
                    "a1",
                    "u1",
                    "2026-12-07T10:00:03.000Z",
                    "req_1",
                    "claude-opus-5-5",
                    usage(inp=10, w1=1000, read=0, out=5),
                ),
                assistant(
                    "a2",
                    "a1",
                    "2026-12-07T10:00:04.000Z",
                    "req_1",
                    "claude-opus-5-5",
                    usage(inp=10, w1=1000, read=0, out=50),
                ),
                assistant("a3", "a2", "2026-12-07T10:01:00.000Z", "req_2", "<synthetic>", usage()),
                assistant(
                    "a4",
                    "a2",
                    "2026-12-08T05:43:42.000Z",
                    "req_3",
                    "claude-opus-5-5",
                    usage(inp=1, out=1),
                ),
            ]
        ),
        encoding="utf-8",
    )
    return path


def test_one_request_per_api_call_before_the_cutoff(transcript):
    requests = backfill.read_requests([transcript], UNTIL)

    assert [r.request_id for r in requests] == ["req_1"]
    (r,) = requests
    assert (r.model, r.input, r.write_5m, r.write_1h, r.read, r.output) == (
        "claude-opus-5-5",
        10,
        0,
        1000,
        0,
        50,
    )
    assert r.start == datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
    assert r.end == datetime(2026, 12, 7, 10, 0, 4, tzinfo=UTC)


def test_cost_at_api_prices_in_nano_usd():
    opus = backfill.Request("s", "r", "claude-opus-5-5", UNTIL, UNTIL, 10, 100, 1000, 2000, 50)
    # 10*4000 + 100*5000 + 1000*8000 + 2000*200 + 50*20000
    assert backfill.cost_nusd(opus) == 40_000 + 500_000 + 8_000_000 + 400_000 + 1_000_000


def test_haiku_over_100k_prompt_pays_five_times():
    small = backfill.Request("s", "r", "claude-haiku-5-5", UNTIL, UNTIL, 0, 0, 0, 100_000, 10)
    large = backfill.Request("s", "r", "claude-haiku-5-5", UNTIL, UNTIL, 1, 0, 0, 100_000, 10)
    assert backfill.cost_nusd(small) == 100_000 * 10 + 10 * 500
    assert backfill.cost_nusd(large) == 5 * (1 * 100 + 100_000 * 10 + 10 * 500)


def test_unknown_model_is_an_error():
    odd = backfill.Request("s", "r", "claude-unknown", UNTIL, UNTIL, 1, 0, 0, 0, 1)
    with pytest.raises(KeyError):
        backfill.cost_nusd(odd)


def test_session_is_one_trace_with_numbers_only(transcript):
    requests = backfill.read_requests([transcript], UNTIL)
    body = backfill.session_spans("s1", requests)
    text = json.dumps(body)

    assert "secret" not in text
    spans = body["resourceSpans"][0]["scopeSpans"][0]["spans"]
    root, call = spans
    assert root["name"] == "claude_code.session"
    assert call["name"] == "claude_code.llm_request"
    assert call["traceId"] == root["traceId"]
    assert call["parentSpanId"] == root["spanId"]
    attributes = {a["key"]: next(iter(a["value"].values())) for a in call["attributes"]}
    assert attributes["langfuse.session.id"] == "s1"
    assert attributes["langfuse.observation.type"] == "generation"
    assert attributes["gen_ai.request.model"] == "claude-opus-5-5"
    assert attributes["gen_ai.usage.cache_write.input_tokens"] == "1000"
    assert attributes["gen_ai.usage.cost"] == pytest.approx(backfill.cost_nusd(requests[0]) / 1e9)
    assert attributes["ai_factory.source"] == "transcript"


def test_ids_are_stable_across_runs(transcript):
    requests = backfill.read_requests([transcript], UNTIL)
    assert backfill.session_spans("s1", requests) == backfill.session_spans("s1", requests)
