"""Backfill: the cost history of this repo's Claude Code sessions, from local transcripts.

Desktop sessions are never traced, so their cost lives only in the transcripts Claude Code keeps
under ~/.claude/projects. Each API request becomes one `claude_code.llm_request` generation
(model, tokens, cost at API prices, original time); each session one trace. Numbers only: no
message text leaves the machine. Spans go to the local OTel Collector, which labels them `local`.

    uv run python observability/backfill.py --until 2026-12-08T05:43:41Z            # totals only
    uv run python observability/backfill.py --until ... --send http://127.0.0.1:4318
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# nano-USD per token = $ per million tokens x 1000 (platform.claude.com pricing, 2026-12-08):
# input, 5-minute cache write, 1-hour cache write, cache read, output.
PRICE_NUSD = {
    "claude-opus-5-5": (4_000, 5_000, 8_000, 200, 20_000),
    "claude-sonnet-5-5": (2_000, 2_500, 4_000, 100, 10_000),
    "claude-haiku-5-5": (100, 125, 200, 10, 500),
}
# Haiku 5.5 only: a prompt (input and cache tokens) over 100K pays every rate five times.
LONG_PROMPT = {"claude-haiku-5-5": (100_000, 5)}


@dataclass(frozen=True)
class Request:
    session_id: str
    request_id: str
    model: str
    start: datetime
    end: datetime
    input: int
    write_5m: int
    write_1h: int
    read: int
    output: int


def cost_nusd(r: Request) -> int:
    rates = PRICE_NUSD[r.model]
    tokens = (r.input, r.write_5m, r.write_1h, r.read, r.output)
    cost = sum(n * rate for n, rate in zip(tokens, rates, strict=True))
    threshold, factor = LONG_PROMPT.get(r.model, (None, 1))
    prompt = r.input + r.write_5m + r.write_1h + r.read
    return cost * factor if threshold is not None and prompt > threshold else cost


def _time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def read_requests(paths: list[Path], until: datetime) -> list[Request]:
    """One Request per API call made before `until`, in time order.

    A request is written once per content block; the last line carries the final usage.
    """
    found: dict[str, Request] = {}
    for path in paths:
        times: dict[str, datetime] = {}
        for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                entry = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if "uuid" in entry and "timestamp" in entry:
                times[entry["uuid"]] = _time(entry["timestamp"])
            message = entry.get("message")
            if entry.get("type") != "assistant" or not isinstance(message, dict):
                continue
            usage, request_id = message.get("usage"), entry.get("requestId")
            if not usage or not request_id or message.get("model") == "<synthetic>":
                continue
            end = _time(entry["timestamp"])
            if end >= until:
                continue
            split = usage.get("cache_creation") or {}
            write_1h = split.get("ephemeral_1h_input_tokens", 0)
            write_5m = split.get(
                "ephemeral_5m_input_tokens", usage.get("cache_creation_input_tokens", 0)
            )
            # The request began where its first line's parent ended (the prompt or tool result).
            first = found.get(request_id)
            start = first.start if first else times.get(entry.get("parentUuid"), end)
            found[request_id] = Request(
                session_id=entry["sessionId"],
                request_id=request_id,
                model=message["model"],
                start=min(start, end),
                end=end,
                input=usage.get("input_tokens", 0),
                write_5m=write_5m,
                write_1h=write_1h,
                read=usage.get("cache_read_input_tokens", 0),
                output=usage.get("output_tokens", 0),
            )
    return sorted(found.values(), key=lambda r: r.end)


def _id(text: str, hex_chars: int) -> str:
    """Stable ids: sending the same history again names the same spans."""
    return hashlib.sha256(text.encode()).hexdigest()[:hex_chars]


def _nanos(t: datetime) -> str:
    return str(round(t.timestamp() * 1000) * 1_000_000)


def _str(key: str, value: str) -> dict:
    return {"key": key, "value": {"stringValue": value}}


def _int(key: str, value: int) -> dict:
    return {"key": key, "value": {"intValue": str(value)}}


def session_spans(session_id: str, requests: list[Request]) -> dict:
    """One OTLP/JSON body: the session as a root span, each request a generation under it."""
    trace_id, root_id = _id(f"trace:{session_id}", 32), _id(f"root:{session_id}", 16)
    shared = [_str("langfuse.session.id", session_id), _str("ai_factory.source", "transcript")]
    spans = [
        {
            "traceId": trace_id,
            "spanId": root_id,
            "name": "claude_code.session",
            "kind": 1,
            "startTimeUnixNano": _nanos(min(r.start for r in requests)),
            "endTimeUnixNano": _nanos(max(r.end for r in requests)),
            "attributes": shared,
        }
    ]
    for r in requests:
        spans.append(
            {
                "traceId": trace_id,
                "spanId": _id(f"request:{r.request_id}", 16),
                "parentSpanId": root_id,
                "name": "claude_code.llm_request",
                "kind": 3,
                "startTimeUnixNano": _nanos(r.start),
                "endTimeUnixNano": _nanos(r.end),
                "attributes": [
                    *shared,
                    _str("langfuse.observation.type", "generation"),
                    _str("gen_ai.request.model", r.model),
                    _int("gen_ai.usage.input_tokens", r.input),
                    _int("gen_ai.usage.cache_write.input_tokens", r.write_5m + r.write_1h),
                    _int("gen_ai.usage.cache_read.input_tokens", r.read),
                    _int("gen_ai.usage.output_tokens", r.output),
                    {"key": "gen_ai.usage.cost", "value": {"doubleValue": cost_nusd(r) / 1e9}},
                ],
            }
        )
    return {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [
                        _str("service.name", "claude-code"),
                        _str("service.namespace", "ai-factory"),
                    ]
                },
                "scopeSpans": [{"scope": {"name": "ai-factory-backfill"}, "spans": spans}],
            }
        ]
    }


def transcripts(projects: Path) -> list[Path]:
    """This repo's transcripts: Claude Code names the folder after the path, worktrees too."""
    prefix = re.sub(r"[^A-Za-z0-9]", "-", str(REPO))
    return sorted(
        path for folder in projects.glob(f"{prefix}*") for path in folder.rglob("*.jsonl")
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--until", required=True, type=_time, help="ISO time, UTC, exclusive")
    parser.add_argument("--send", metavar="COLLECTOR", help="e.g. http://127.0.0.1:4318")
    parser.add_argument("--projects", type=Path, default=Path.home() / ".claude" / "projects")
    args = parser.parse_args()

    requests = read_requests(transcripts(args.projects), args.until)
    totals: dict[tuple[str, str], list[int]] = defaultdict(lambda: [0, 0])
    for r in requests:
        row = totals[r.end.date().isoformat(), r.model]
        row[0] += 1
        row[1] += cost_nusd(r)
    for (day, model), (count, nusd) in sorted(totals.items()):
        print(f"{day}  {model:<18} {count:>5} requests  ${nusd / 1e9:.6f}")
    total = sum(cost_nusd(r) for r in requests)
    sessions = len({r.session_id for r in requests})
    print(f"total: {len(requests)} requests, {sessions} sessions, ${total / 1e9:.6f}")

    if args.send:
        by_session: dict[str, list[Request]] = defaultdict(list)
        for r in requests:
            by_session[r.session_id].append(r)
        for session_id, session in by_session.items():
            post = urllib.request.Request(
                f"{args.send}/v1/traces",
                data=json.dumps(session_spans(session_id, session)).encode(),
                headers={"content-type": "application/json"},
            )
            with urllib.request.urlopen(post, timeout=10) as res:
                if res.status != 200:
                    print(f"{session_id}: Collector answered {res.status}", file=sys.stderr)
                    return 1
        print(f"sent {len(by_session)} sessions to {args.send}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
