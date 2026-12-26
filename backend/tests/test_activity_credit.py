"""Membership and per-match activity must survive reconnects and bounded feeds."""

import json
from uuid import uuid4

import pytest
from app.core.config import settings
from app.game import Player, Room, RoomManager
from app.main import app
from app.services.room_checkpoint import InvalidCheckpoint, decode_room, encode_room
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


def test_login_on_guest_resume_cannot_claim_a_second_seat(monkeypatch):
    manager = RoomManager()
    monkeypatch.setattr("app.routes.ws.rooms", manager)
    monkeypatch.setattr(settings, "dev_fake_user", None)
    guest_url = "/api/ws?room=login-test&nick=친구&key=guest-seat-key"
    member_url = "/api/ws?room=login-test&nick=회원&key=member-seat-key"
    headers = {"X-Coders-User": str(uuid4())}
    with TestClient(app) as client:
        with client.websocket_connect(guest_url) as guest:
            guest_id = guest.receive_json()["id"]
            guest.receive_json()
            with client.websocket_connect(member_url, headers=headers) as member:
                member_id = member.receive_json()["id"]
                member.receive_json()
                with client.websocket_connect(guest_url + "&join_only=true", headers=headers) as duplicate:
                    with pytest.raises(WebSocketDisconnect) as rejected:
                        duplicate.receive_json()
                    assert rejected.value.code == 4012
                seats = manager.find("login-test").players
                assert seats[guest_id].coders_id is None
                assert str(seats[member_id].coders_id) == headers["X-Coders-User"]
                assert all(p.connected for p in seats.values())


def test_login_on_guest_resume_binds_one_member_and_allows_return(monkeypatch):
    manager = RoomManager()
    monkeypatch.setattr("app.routes.ws.rooms", manager)
    monkeypatch.setattr(settings, "dev_fake_user", None)
    url = "/api/ws?room=bind-test&nick=탐정&key=guest-seat-key"
    headers = {"X-Coders-User": str(uuid4())}
    with TestClient(app) as client:
        with client.websocket_connect(url) as guest:
            guest_id = guest.receive_json()["id"]
            guest.receive_json()
            with client.websocket_connect(url + "&join_only=true", headers=headers) as member:
                assert member.receive_json()["id"] == guest_id
                member.receive_json()
                with client.websocket_connect(url + "&join_only=true", headers=headers) as resumed:
                    assert resumed.receive_json()["id"] == guest_id
                    resumed.receive_json()
                    seats = manager.find("bind-test").players
                    assert list(seats) == [guest_id]
                    assert str(seats[guest_id].coders_id) == headers["X-Coders-User"]


def active_room(owner):
    room = Room("active-session")
    for i, role in enumerate(("citizen", "mafia", "doctor", "detective")):
        pid = f"p{i}"
        room.players[pid] = Player(pid, f"seat-key-{i}", pid, owner if i == 0 else None, None, role=role)
    room.round = 1
    room.host_id = "p0"
    room._set_phase("day", 60)
    room.speaker_id = "p3"
    return room


@pytest.mark.parametrize("source", ["oath", "question"])
async def test_activity_lasts_beyond_round_and_feed_after_recovery(
    client, fake_user_id, signed_in_headers, source,
):
    room = active_room(fake_user_id)
    if source == "oath":
        assert room.make_oath("p0", "p1", "다음 표를 공개합니다") is None
        assert room.make_oath("p0", "p1", "같은 라운드 재시도") is not None
        room._set_phase("result", 5)
        room._advance()
        assert not room.oaths
    else:
        assert room.add_question("p0", "첫 목격자는 누구인가요?") is None
        for i in range(room.questions.maxlen):
            room.players["p1"].last_chat_at = 0
            assert room.add_question("p1", f"추가 질문 {i}") is None
        assert all(item["from_id"] != "p0" for item in room.questions)
    restored = decode_room(encode_room(room))
    restored.players["p0"].score = 70
    restored.winner = "mafia"
    restored._freeze_score_results()
    assert restored._pending_score_results[0]["result"]["social_actions"] == 1
    await restored._persist_scores()
    profile = (await client.get("/api/passport", headers=signed_in_headers)).json()
    assert profile["investigator"]["xp"] == 80
    assert profile["recent_cases"][0]["social_actions"] == 1
    assert any(item["id"] == "social-detective" and item["unlocked"] for item in profile["badges"])


def test_legacy_checkpoint_counts_retained_activity_only_then_resets():
    room = active_room(uuid4())
    assert room.add_question("p0", "누가 있었나요?") is None
    assert room.make_oath("p0", "p1", "공개 맹세") is None
    assert room.make_contract("p0", "p1", "둘만 확인할 계약") is None
    assert room.make_contract("p0", "p2", "같은 낮에 수정할 계약") is None
    payload = encode_room(room)
    assert payload["schema_version"] == 1
    assert payload["room"]["scene_results"].pop("p0") == {"social_actions": 3}
    restored = decode_room(payload)
    actor = restored.players["p0"]
    assert actor.social_actions == 3
    assert "social_actions" not in json.dumps(restored._state_for(restored.players["p2"]))
    restored.speaker_id = actor.id
    assert restored.add_claim(actor.id, "공식 진술입니다") is None
    actor.alive = False
    assert restored.ghost_echo(actor.id, "계단에서 소리가 났습니다") is None
    assert actor.social_actions == 5
    assert decode_room(encode_room(restored)).players["p0"].social_actions == 5
    actor.connected = True
    restored.host_id = actor.id
    restored._set_phase("gameover", 0)
    assert restored.rematch(actor.id) is None
    assert actor.social_actions == 0


def test_activity_cap_rejection_and_reconstruction_are_independent():
    room = active_room(uuid4())
    actor = room.players["p0"]
    assert room.add_question(actor.id, "어디 있었나요?") is None
    assert room.add_question(actor.id, "다시 묻습니다") is not None
    assert actor.social_actions == 1
    for index in range(21):
        actor.last_chat_at = 0
        assert room.add_question(actor.id, f"질문 {index}") is None
    assert actor.social_actions == 20
    scene = {"round": 1, "score": 60, "best_score": 80}
    room.scene_results[actor.id] = scene
    payload = encode_room(room)
    restored = decode_room(payload)
    assert "social_actions" not in scene
    assert payload["room"]["scene_results"][actor.id]["social_actions"] == 20
    assert restored.players[actor.id].social_actions == 20
    assert restored.scene_results == {actor.id: scene}
    assert "social_actions" not in json.dumps(restored._state_for(restored.players[actor.id]))


@pytest.mark.parametrize("invalid", [-1, 21, True, "3"])
def test_activity_credit_validates_bounds(invalid):
    payload = encode_room(active_room(uuid4()))
    payload["room"]["scene_results"]["p0"] = {"social_actions": invalid}
    with pytest.raises(InvalidCheckpoint):
        decode_room(payload)
