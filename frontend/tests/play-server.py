"""Isolated, accelerated browser fixture. Run from the desired backend directory."""

import json
import os
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from fastapi import WebSocket

if __name__ != "__main__":
    raise RuntimeError("Use as a standalone local test process only")

sys.path.insert(0, str(Path.cwd()))
os.environ["ROOM_PERSISTENCE_ENABLED"] = "false"
database = os.environ["PLAY_DATABASE_URL"]
parsed = urlsplit(database)
if (
    parsed.scheme != "postgresql+asyncpg"
    or parsed.hostname != "127.0.0.1"
    or parsed.path != "/bm_browser"
    or parsed.query
):
    raise RuntimeError("The fixture requires a local bm_browser database")
os.environ["DATABASE_URL"] = database
os.environ["DEV_FAKE_USER"] = ""

from app.game import Room, rooms  # noqa: E402
from app.main import app  # noqa: E402
from app.routes import ws as route  # noqa: E402

# Cap waiting time, preserving production commands, role logic and phase order.
# No debug endpoint, external database or socket URL logs.
original = Room._set_phase
limits = dict(reveal=8, night=18, dawn=6, day=19, vote=20, defense=12, verdict=18, result=6)
full_table = dict(limits, night=36, vote=75, verdict=55)
burst = "--burst" in sys.argv
samples = {}


def instrument():
    """Observe server-local timing, never publish traces to players."""
    receive = WebSocket.receive_text
    apply = route._apply_game_command

    async def timed_receive(socket):
        raw = await receive(socket)
        now, wall = time.monotonic_ns(), time.time()
        try:
            command = json.loads(raw)
        except (ValueError, TypeError):
            return raw
        if isinstance(command, dict) and command.get("t") in {"vote", "judge"}:
            room = rooms.find(socket.query_params.get("room", ""))
            if room:
                row = dict(
                    seat=next((n for n, p in enumerate(room.players.values(), 1) if p.ws is socket), 0),
                    recv=now, left_ms=round((room.deadline - wall) * 1000, 1),
                    current=room.phase_id == command.get("phase_id"),
                )
                samples.setdefault(room, []).append(row)
                socket.test_row = row
        return raw

    def timed_apply(room, player, msg):
        row = getattr(player.ws, "test_row", None)
        if row and msg.get("t") in {"vote", "judge"}:
            row["to_apply_ms"] = round((time.monotonic_ns() - row["recv"]) / 1e6, 2)
            row["apply_left_ms"] = round((room.deadline - time.time()) * 1000, 1)
            result = apply(room, player, msg)
            row["accepted"] = not result[0]
            return result
        return apply(room, player, msg)

    WebSocket.receive_text = timed_receive
    route._apply_game_command = timed_apply


if burst:
    instrument()


def fast_phase(room, phase, seconds):
    if burst and room.phase in {"vote", "verdict"}:
        rows = samples.pop(room, [])
        start = min((row["recv"] for row in rows), default=0)
        for row in rows:
            row["offset_ms"] = round((row.pop("recv") - start) / 1e6, 2)
        print(json.dumps(dict(
            phase=room.phase, day=room.round, count=len(rows),
            accepted=sum(bool(row.get("accepted")) for row in rows),
            span_ms=max((row["offset_ms"] for row in rows), default=0),
            rows=rows,
        )), flush=True)
    caps = full_table if len(room.players) == 12 else limits
    original(room, phase, min(seconds, caps.get(phase, seconds)))


Room._set_phase = fast_phase
uvicorn.run(app, host="127.0.0.1", port=8123, log_level="error", access_log=False)
