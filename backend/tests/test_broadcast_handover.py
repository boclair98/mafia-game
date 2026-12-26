"""Socket failures must not freeze a room or let an old tab reclaim control."""
import asyncio
import json

import pytest
from app.game import Room


class Peer:
    def __init__(self):
        self.frames = []
        self.blocked = False
        self.disconnected = False

    async def send_text(self, payload):
        if self.blocked:
            raise RuntimeError("connection lost")
        self.frames.append(json.loads(payload))

    async def close(self, **_):
        self.disconnected = True


@pytest.mark.parametrize("phase", ["lobby", "vote", "gameover"])
async def test_broadcast_failure_elects_and_notifies_without_waiting_for_receive(phase, monkeypatch):
    room = Room("handover-test")
    monkeypatch.setattr(room, "_ensure_ticker", lambda: None)
    host, guest = Peer(), Peer()
    owner, _ = room.join(host, "owner", None, "owner-socket-key")
    next_host, _ = room.join(guest, "guest", None, "guest-socket-key")
    owner.voice = True
    room.phase = phase
    host.blocked = True
    await asyncio.wait_for(room.broadcast(), 1)
    assert room.host_id == next_host.id
    assert guest.frames[-1]["host"] == next_host.id
    assert not next(p["connected"] for p in guest.frames[-1]["players"] if p["id"] == owner.id)
    assert not owner.voice and host.disconnected
    assert owner.id in room.players
    replacement = Peer()
    resumed, returning = room.join(replacement, "owner", None, owner.key)
    assert returning and resumed is owner and owner.connected
    assert not room.leave(owner.id, host)
    assert room.host_id == next_host.id


async def test_vote_acknowledgement_is_personal_until_next_room_update(monkeypatch):
    room = Room("test-vote-acks")
    monkeypatch.setattr(room, "_ensure_ticker", lambda: None)
    peers = [Peer() for _ in range(12)]
    voters = [room.join(peer, f"seat{i}", None, f"test-key-seat-{i}")[0] for i, peer in enumerate(peers)]
    room._set_phase("vote", 60)
    await room.broadcast()
    for i, voter in enumerate(voters):
        choice = voters[(i + 1) % len(voters)].id
        assert room.vote(voter.id, choice) is None
        await room._broadcast_committed(only=voter)
        assert peers[i].frames[-1]["me"]["vote_target"] == choice
        assert not peers[i].frames[-1]["ballot_feed"]
    assert all(len(peer.frames) == 2 for peer in peers)
    await room.broadcast()
    for index, peer in enumerate(peers):
        latest = peer.frames[-1]
        assert latest["decision_progress"] == {"completed": 12, "total": 12}
        assert latest["me"]["id"] == voters[index].id
        assert latest["me"]["vote_target"] == voters[(index + 1) % len(voters)].id
        assert len(peer.frames) <= 3


async def test_slow_host_does_not_expire_guest_or_block_its_ack(monkeypatch):
    from app.game import settings

    class Blocked(Peer):
        async def send_text(self, payload):
            await asyncio.Event().wait()

    room = Room("slow-host")
    monkeypatch.setattr(room, "_ensure_ticker", lambda: None)
    monkeypatch.setattr(settings, "broadcast_timeout", 0.1)
    host, guest = Blocked(), Peer()
    owner, _ = room.join(host, "owner", None, "owner-socket-key")
    voter, _ = room.join(guest, "guest", None, "guest-socket-key")
    room._set_phase("vote", 60)
    assert room.vote(voter.id, owner.id) is None
    await room._broadcast_committed(only=voter)
    assert guest.frames[-1]["me"]["vote_target"] == owner.id
    assert owner.connected
    await asyncio.wait_for(room.broadcast(), 1)
    assert host.disconnected and not owner.connected and voter.connected
    assert room.host_id == voter.id == guest.frames[-1]["host"]
    assert room.votes == {voter.id: owner.id}
