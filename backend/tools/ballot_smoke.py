"""12 real clients on a disposable loopback server. Run from backend.

Only non-decision waits and the timer after voting starts are shortened. No
test routes: the real websocket handler validates, persists and publishes.
Never print query strings, tokens, raw frames or database connection errors.
"""

import asyncio
import json
import logging
import os
import secrets
import socket
import statistics
import time
from contextlib import AsyncExitStack
from urllib.parse import urlencode, urlsplit

import uvicorn
from tools.recovery_smoke import wait_state
from websockets.asyncio.client import connect

SIZE = 12
clock = time.perf_counter


def span_ms(samples):
    return round(1000 * (max(samples) - min(samples)), 2)


async def exercise(port):
    room = "check-" + secrets.token_hex(6)
    async with AsyncExitStack() as stack:
        clients = []
        initial = []
        for index in range(SIZE):
            query = urlencode({
                "room": room, "nick": f"Seat{index + 1}", "key": secrets.token_hex(14),
                "strict": "true", "join_only" if index else "create_only": "true",
            })
            client = await stack.enter_async_context(connect(
                f"ws://127.0.0.1:{port}/api/ws?{query}", proxy=None, max_size=2**20,
            ))
            clients.append(client)
            initial.append(await wait_state(client, lambda m: m["phase"] == "lobby"))
        ids = [m["me"]["id"] for m in initial]
        assert len(set(ids)) == SIZE

        async def everyone(predicate, group=None):
            return await asyncio.gather(*(
                wait_state(client, predicate) for client in (group or clients)
            ))

        lobby = await everyone(lambda m: len(m["players"]) == SIZE, clients[:-1])
        phase = lobby[0]["phase_id"]
        ready = json.dumps({"t": "ready", "phase_id": phase})
        await asyncio.gather(*(client.send(ready) for client in clients[1:]))
        await wait_state(clients[0], lambda m: all(
            p["id"] == ids[0] or p["ready"] for p in m["players"]
        ))
        await clients[0].send(json.dumps({"t": "start", "phase_id": phase}))
        # No attacks on the first night. All 12 voters must be alive.
        states = await everyone(lambda m: m["phase"] == "vote")
        assert len({m["phase_id"] for m in states}) == 1
        assert all(m["decision_progress"] == {"completed": 0, "total": SIZE} for m in states)
        phase = states[0]["phase_id"]
        targets = [ids[1]] + [ids[0]] * (SIZE - 1)
        commands = [json.dumps({"t": "vote", "phase_id": phase, "target": pid}) for pid in targets]
        starts, times = [], []
        barrier = asyncio.Barrier(SIZE)

        async def submit(index):
            ws = clients[index]
            await barrier.wait()
            start = clock()
            starts.append(start)
            await ws.send(commands[index])
            state = await wait_state(ws, lambda m: (
                m["phase_id"] == phase and m["me"]["vote_target"] == targets[index]
            ), timeout=15)
            times.append(round((clock() - start) * 1000, 2))
            assert state["me"]["id"] == ids[index]
            assert not state["ballot_feed"]

        await asyncio.gather(*(submit(i) for i in range(SIZE)))
        final = await everyone(lambda m: m["phase"] == "defense")
        for state in final:
            ballots = state["ballot_feed"]
            assert len(ballots) == SIZE
            assert {b["voter_id"]: b["target_id"] for b in ballots} == dict(zip(ids, targets, strict=True))
            assert state["accused_id"] == ids[0]
        trial = await everyone(lambda m: m["phase"] == "verdict")
        assert all(m["decision_progress"]["total"] == SIZE - 1 for m in trial)
        command = json.dumps({"t": "judge", "phase_id": trial[0]["phase_id"], "execute": False})
        await asyncio.gather(*(ws.send(command) for ws in clients[1:]))
        await everyone(lambda m: m["judgement_counts"]["spare"] == SIZE - 1)
        return {
            "send_span_ms": span_ms(starts),
            "echo_median_ms": round(statistics.median(times), 2),
            "echo_max_ms": max(times),
            "verified_votes": len(times),
            "verified_judges": SIZE - 1,
        }


async def main():
    url = os.environ.get("BALLOT_TEST_DATABASE_URL", "")
    parsed = urlsplit(url)
    if not (
        parsed.scheme == "postgresql+asyncpg" and parsed.hostname == "127.0.0.1"
        and parsed.path == "/bm_burst_test" and not parsed.query and not parsed.fragment
    ):
        raise ValueError("local_test_database_required")
    os.environ.update(DATABASE_URL=url, DEV_FAKE_USER="", ROOM_PERSISTENCE_ENABLED="true")
    from app.game import Room, rooms
    from app.main import app

    previous = Room._set_phase

    def shorten(room, phase, seconds):
        if phase in {"reveal", "night", "dawn", "day", "defense"}:
            seconds = 1
        elif phase == "vote":
            seconds = 8
        previous(room, phase, seconds)

    received = []
    sends = 0

    async def measure(scope, receive, send):
        if scope["type"] != "websocket":
            return await app(scope, receive, send)

        async def incoming():
            message = await receive()
            received_at = clock()
            if message.get("text") and json.loads(message["text"]).get("t") == "vote":
                received.append(received_at)
            return message

        async def outgoing(message):
            nonlocal sends
            if received and message.get("text"):
                snapshot = json.loads(message["text"])
                if snapshot.get("t") == "state" and snapshot.get("phase") == "vote":
                    sends += 1
            await send(message)

        await app(scope, incoming, outgoing)

    Room._set_phase = shorten
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(
            measure, host="127.0.0.1", port=port, log_level="critical", access_log=False,
        ))
        task = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            async with asyncio.timeout(30):
                while not server.started or not rooms.persistence_ready:
                    if task.done():
                        raise RuntimeError("startup_failed")
                    await asyncio.sleep(0.05)
            result = await asyncio.to_thread(lambda: asyncio.run(exercise(port)))
            assert len(received) == SIZE
            print(json.dumps(result | {"asgi_span_ms": span_ms(received), "vote_states": sends}))
        finally:
            server.should_exit = True
            await task
            Room._set_phase = previous


if __name__ == "__main__":
    logging.getLogger("websockets").disabled = True
    try:
        asyncio.run(main())
    except Exception as exc:
        print(f"ballot_smoke failed ({type(exc).__name__})")
        raise SystemExit(1) from None
