"""Per-match eligibility, authenticated seats and passport boundaries without a DB."""

import json
from datetime import date
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from app.core.config import settings
from app.game import Player, Room, RoomManager, welcome_message
from app.main import app
from app.models import InvestigatorProfile, User
from app.routes.ws import _admission
from app.services.passport import CaseResult, record_case_result, serialize_profile
from app.services.room_checkpoint import InvalidCheckpoint, decode_room, encode_room
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


def first_room(member=None):
    room = Room("first-membership")
    host = Player("host", "guest-identity-key", "게임별명", member, None)
    room.players[host.id] = host
    room.host_id = host.id
    assert room.first_start(host.id) is None
    return room, host


def test_midgame_account_reservation_matches_live_socket_admission(monkeypatch):
    monkeypatch.setattr(settings, "dev_fake_user", None)
    monkeypatch.setattr(Room, "_ensure_ticker", lambda _: None)
    manager = RoomManager()
    monkeypatch.setattr("app.routes.ws.rooms", manager)
    room, guest = first_room()
    manager._rooms[room.name] = room
    url = f"/api/ws?room={room.name}&join_only=true&nick=회원&key="
    owner = {"X-Coders-User": str(uuid4())}
    with TestClient(app) as client:
        with client.websocket_connect(url + guest.key, headers=owner) as first:
            assert first.receive_json()["signed_in"]
            assert not first.receive_json()["me"]["ranked"]
            for key, headers, code in (
                (guest.key, {}, 4009),
                (guest.key, {"X-Coders-User": str(uuid4())}, 4009),
                ("other-member-key", owner, 4012),
            ):
                with client.websocket_connect(url + key, headers=headers) as rejected:
                    with pytest.raises(WebSocketDisconnect) as exc:
                        rejected.receive_json()
                    assert exc.value.code == code
            with client.websocket_connect(url + guest.key, headers=owner) as resumed:
                assert resumed.receive_json()["id"] == guest.id
                assert not resumed.receive_json()["me"]["ranked"]
                with pytest.raises(WebSocketDisconnect) as replaced:
                    first.receive_json()
                assert replaced.value.code == 4001


@pytest.mark.parametrize("phase", ["day", "gameover"])
def test_login_during_match_reserves_seat_without_retroactive_rewards(monkeypatch, phase):
    monkeypatch.setattr(Room, "_ensure_ticker", lambda _: None)
    room, guest = first_room()
    room._set_phase(phase, 0 if phase == "gameover" else 30)
    owner = uuid4()
    member, resumed = room.join(None, "회원이름", owner, guest.key)
    assert resumed and member is guest and member.nick == "게임별명"
    assert json.loads(welcome_message(room, member, resumed))["signed_in"]
    assert room._state_for(member)["me"]["ranked"] is False
    if phase == "day":
        room._finish("citizen")
    assert not room._pending_score_results
    payload = encode_room(room)
    assert payload["schema_version"] == 1
    restored = decode_room(payload)
    assert not restored._state_for(restored.players[guest.id])["me"]["ranked"]
    assert str(owner) not in json.dumps(restored._state_for(restored.players[guest.id]))
    assert all("ranked" not in row for row in restored._state_for(restored.players[guest.id])["players"])
    for wrong in (None, uuid4()):
        assert _admission(restored, guest.key, wrong, "다른이름", True, False)[0] == 4009
    assert _admission(restored, "new-identity-key", owner, "새이름", True, False)[0] == 4012
    assert _admission(restored, guest.key, owner, "회원이름", True, False) is None
    recovered, resumed = restored.join(None, "회원이름", owner, guest.key)
    assert resumed and recovered.id == guest.id
    assert restored.rematch(recovered.id) is None
    assert recovered.nick == "회원이름"
    assert restored._state_for(recovered)["me"]["ranked"]
    assert recovered.coders_id == owner
    assert restored.first_start(recovered.id) is None
    restored._finish("citizen")
    assert len(restored._pending_score_results) == 1
    assert restored._pending_score_results[0]["coders_id"] == str(owner)


def test_malformed_deferred_membership_fails_closed():
    room, host = first_room(uuid4())
    payload = encode_room(room)
    payload["room"]["case_solution"]["_next_members"] = {host.id: str(uuid4())}
    with pytest.raises(InvalidCheckpoint):
        decode_room(payload)


def test_zero_score_signed_participant_is_eligible_but_guests_and_bots_are_not():
    room, member = first_room(uuid4())
    room.players["guest"] = Player("guest", "guest-other-key", "다른이름", None, None)
    room.winner = "mafia" if member.role != "mafia" else "citizen"
    room._set_phase("gameover", 0)
    room._freeze_score_results()
    assert room._state_for(member)["me"]["ranked"]
    assert not room._state_for(room.players["guest"])["me"]["ranked"]
    assert len(room._pending_score_results) == 1
    result = CaseResult(**room._pending_score_results[0]["result"])
    assert result.score == 0 and result.xp_earned == 20


async def test_signed_and_spectator_eligibility_and_legacy_score_nickname(monkeypatch):
    owner = uuid4()
    room, player = first_room(owner)
    observer = Player("watch", "watcher-identity-key", "구경", uuid4(), None, role="spectator")
    room.players[observer.id] = observer
    assert room._state_for(player)["me"]["ranked"]
    assert not room._state_for(observer)["me"]["ranked"]
    monkeypatch.setattr(room, "_schedule_scores", lambda: None)
    room._finish("mafia")
    assert len(room._pending_score_results) == 1
    # Older snapshots contain the in-room nickname. It is not a profile name.
    room._pending_score_results[0]["name"] = "이전게스트이름"
    restored = decode_room(encode_room(room))
    settle = AsyncMock()
    monkeypatch.setattr("app.routes.leaderboard.persist_best_score", settle)
    await restored._persist_scores()
    settle.assert_awaited_once()
    assert settle.await_args.args[:2] == (owner, None)


def profile_with_totals():
    return InvestigatorProfile(
        xp=0, cases_played=0, cases_won=0, best_score=0, solo_cases=0,
        party_cases=0, current_streak=0, best_streak=0, unlocked_badges=[],
    )


@pytest.mark.parametrize("guided", [False, True])
async def test_first_account_badge_does_not_determine_guided_mode(monkeypatch, guided):
    user = User(id=uuid4(), display_name="회원")
    profile = profile_with_totals()
    monkeypatch.setattr("app.services.passport.ensure_profile", AsyncMock(return_value=profile))
    session = Mock(flush=AsyncMock(), scalar=AsyncMock(return_value=None))
    monkeypatch.setattr(Room, "_schedule_scores", lambda _: None)
    room = Room("first-guided" if guided else "solo-classic")
    player = Player("host", "solo-member-key", "회원", uuid4(), None)
    room.players[player.id] = player
    room.host_id = player.id
    start = room.first_start if guided else room.solo_start
    assert start(player.id) is None
    room._finish("mafia")
    result = CaseResult(**room._pending_score_results[0]["result"])
    await record_case_result(session, user, result)
    run = session.add.call_args.args[0]
    assert run.mode == ("first" if guided else "solo")
    assert profile.solo_cases == 1 and profile.party_cases == 0
    assert profile.xp == result.xp_earned and profile.cases_played == 1
    assert {"first-case", "solo-survivor"} <= set(profile.unlocked_badges)


def test_streak_expiry_and_max_level_leave_persisted_totals_intact():
    profile = profile_with_totals()
    profile.xp = 51_000
    profile.current_streak, profile.best_streak = 3, 4
    profile.last_play_date = date(2026, 12, 31)
    user = User(display_name="회원")
    yesterday = serialize_profile(user, profile, [], today=date(2027, 1, 1))["investigator"]
    assert yesterday["current_streak"] == 3
    current = serialize_profile(user, profile, [], today=date(2027, 1, 2))["investigator"]
    assert current["current_streak"] == 0 and current["best_streak"] == 4
    assert current["level"] == 100 and current["xp"] == 51_000
    assert current["level_xp"] == current["next_level_xp"] == 0
    assert profile.current_streak == 3 and profile.xp == 51_000
