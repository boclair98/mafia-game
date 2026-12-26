"""An explicit AI start may reopen the owner's finished case, never an invite."""

from uuid import uuid4

import pytest
from app.core.config import settings
from app.game import Player, Room, RoomManager
from app.main import app
from app.services.room_checkpoint import decode_room, encode_room
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


@pytest.fixture
def sockets(monkeypatch):
    manager = RoomManager()
    monkeypatch.setattr(settings, "dev_fake_user", None)
    monkeypatch.setattr("app.routes.ws.rooms", manager)
    monkeypatch.setattr(Room, "_ensure_ticker", lambda _: None)
    with TestClient(app) as client:
        yield client, manager


def completed_room(mode="first"):
    room = Room(f"{mode}-again")
    host = Player("host", "original-player-key", "게스트", None, None)
    room.players[host.id] = host
    room.host_id = host.id
    launch = room.first_start if mode == "first" else room.solo_start
    assert launch(host.id) is None
    room._finish("citizen")
    room.leave(host.id)
    assert room.host_id is None
    return room


def request(room, query, key="original-player-key"):
    return f"/api/ws?room={room}&key={key}&nick=탐정&strict=true&{query}"


@pytest.mark.parametrize("mode, total", [("first", 4), ("solo", 8)])
def test_explicit_ai_start_after_login_sends_clean_lobby_then_fresh_match(sockets, mode, total):
    client, manager = sockets
    room = decode_room(encode_room(completed_room(mode)))
    manager._rooms[room.name] = room
    previous_match = room.match_id
    url = request(room.name, f"create_only=true&start_ai={mode}")
    headers = {"X-Coders-User": str(uuid4())}
    with client.websocket_connect(url, headers=headers) as ws:
        welcome = ws.receive_json()
        assert welcome["resumed"] and welcome["id"] == "host"
        state = ws.receive_json()
        assert state["phase"] == "lobby" and state["winner"] is None
        assert state["host"] == "host" and state["me"]["ranked"]
        assert not state["me"]["intel"] and not state["night_replay"]
        assert all(p["score"] == 0 and p["role"] is None for p in state["players"])
        ws.send_json({"t": f"{mode}_start", "phase_id": state["phase_id"]})
        started = ws.receive_json()
        assert started["phase"] == "reveal" and len(started["players"]) == total
        assert previous_match != room.match_id and not room._pending_score_results
        with client.websocket_connect(url, headers=headers) as repeated:
            assert repeated.receive_json()["resumed"]
            restored = repeated.receive_json()
            assert restored["phase_id"] == started["phase_id"]
            assert restored["me"]["role"] == started["me"]["role"]


@pytest.mark.parametrize("query", ["join_only=true", "join_only=true&start_ai=first", "create_only=true"])
def test_ordinary_reconnect_preserves_result(sockets, query):
    client, manager = sockets
    room = completed_room()
    manager._rooms[room.name] = room
    result = room.phase_id
    with client.websocket_connect(request(room.name, query)) as ws:
        assert ws.receive_json()["resumed"]
        state = ws.receive_json()
        assert state["phase"] == "gameover" and state["phase_id"] == result


@pytest.mark.parametrize("mode, start_ai, key, code", [
    ("first", "solo", "original-player-key", 4015),
    ("first", "party", "original-player-key", 4010),
    ("first", "first", "unrelated-key", 4015),
    ("party", "solo", "original-player-key", 4015),
])
def test_conflicting_start_cannot_change_result(sockets, mode, start_ai, key, code):
    client, manager = sockets
    room = completed_room(mode)
    manager._rooms[room.name] = room
    result = room.phase_id
    url = request(room.name, f"create_only=true&start_ai={start_ai}", key)
    with client.websocket_connect(url) as rejected:
        with pytest.raises(WebSocketDisconnect) as exc:
            rejected.receive_json()
        assert exc.value.code == code
    assert room.phase == "gameover" and room.phase_id == result and room.host_id is None


def test_empty_ai_creation_is_unchanged(sockets):
    client, manager = sockets
    with client.websocket_connect(request("first-new", "create_only=true&start_ai=first")) as ws:
        assert not ws.receive_json()["resumed"]
        state = ws.receive_json()
        assert state["phase"] == "lobby" and len(state["players"]) == 1
        assert manager.find("first-new").round == 0


@pytest.mark.parametrize("conflict", ["lobby_mode", "mode", "case_mode", "host", "spectator", "participant"])
def test_matching_prefix_alone_cannot_authorize_a_fresh_case(sockets, conflict):
    client, manager = sockets
    room = completed_room()
    manager._rooms[room.name] = room
    if conflict == "lobby_mode":
        room.lobby_mode = "party"
    elif conflict == "mode":
        room.mode = "party"
    elif conflict == "case_mode":
        room.case_mode = "classic"
    elif conflict == "host":
        room.host_id = "someone-else"
    elif conflict == "spectator":
        room.players["host"].role = "spectator"
    else:
        room.players["friend"] = Player("friend", "friend-room-key", "친구", None, None)
    previous = room.phase_id
    with client.websocket_connect(request(room.name, "create_only=true&start_ai=first")) as rejected:
        with pytest.raises(WebSocketDisconnect) as exc:
            rejected.receive_json()
        assert exc.value.code == 4015
    assert room.phase_id == previous and not room.players["host"].connected


def test_reopening_ai_lobby_keeps_unsettled_result_and_checks_owner(sockets, monkeypatch):
    client, manager = sockets
    monkeypatch.setattr(Room, "_schedule_scores", lambda _: None)
    owner = uuid4()
    room = Room("solo-unsettled")
    host = Player("host", "original-player-key", "회원", owner, None)
    room.players[host.id] = host
    room.host_id = host.id
    assert room.solo_start(host.id) is None
    room._finish("mafia")
    room.leave(host.id)
    manager._rooms[room.name] = room
    url = request(room.name, "create_only=true&start_ai=solo")
    with client.websocket_connect(url, headers={"X-Coders-User": str(uuid4())}) as rejected:
        with pytest.raises(WebSocketDisconnect) as exc:
            rejected.receive_json()
        assert exc.value.code == 4009 and room.phase == "gameover"
    with client.websocket_connect(url, headers={"X-Coders-User": str(owner)}) as resumed:
        assert resumed.receive_json()["resumed"]
        assert resumed.receive_json()["phase"] == "lobby"
        assert len(room._pending_score_results) == 1
        assert room._pending_score_results[0]["result"]["match_id"] == room.match_id
