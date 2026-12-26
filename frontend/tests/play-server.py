"""Isolated, accelerated browser fixture. Run from the desired backend directory."""

import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn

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

from app.game import Room  # noqa: E402
from app.main import app  # noqa: E402

# Cap waiting time, preserving production commands, role logic and phase order.
# No debug endpoint, external database or socket URL logs.
original = Room._set_phase
limits = dict(reveal=8, night=18, dawn=6, day=19, vote=20, defense=12, verdict=18, result=6)
full_table = dict(limits, night=36, vote=75, verdict=55)


def fast_phase(room, phase, seconds):
    caps = full_table if len(room.players) == 12 else limits
    original(room, phase, min(seconds, caps.get(phase, seconds)))


Room._set_phase = fast_phase
uvicorn.run(app, host="127.0.0.1", port=8123, log_level="error", access_log=False)
