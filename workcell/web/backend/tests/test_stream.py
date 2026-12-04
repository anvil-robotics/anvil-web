"""The stream and the hardware report, in the sim."""

import json
import logging
import time

import anvil.workcell
import pytest
from conftest import PRESET, ROBOT, wait_for_phase
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from anvil_web import app, stream

STATE_HZ = 10
WINDOW_S = 1.0
# A homing's phase event follows its 202 by a pass at most; a ceiling, polled.
EVENT_TIMEOUT_S = 5.0


def test_state_arrives_at_the_rate_asked_and_events_as_they_happen(client: TestClient) -> None:
    """One second of `state` at 10 Hz is about ten messages of the robot's actuators; a homing says so on `events`."""
    assert client.post(ROBOT).status_code == 200
    robot = anvil.workcell.WorkcellConfig.presets()[PRESET].robot
    num_actuators = robot.num_actuators
    grippers = {arm.gripper_actuator for arm in robot.arms}
    with client.websocket_connect("/api/v1/stream") as socket:
        socket.send_text(json.dumps({"subscribe": {"state": STATE_HZ, "events": True}}))
        start_s = time.monotonic()
        states = []
        while (now_s := time.monotonic()) - start_s < WINDOW_S:
            envelope = socket.receive_json()
            if envelope["topic"] == "state" and now_s - start_s < WINDOW_S:
                states.append(envelope)
        assert 8 <= len(states) <= 12, len(states)
        assert all(len(envelope["data"]["q"]) == num_actuators for envelope in states)
        assert all(envelope["data"]["active"] == "joint" for envelope in states)
        assert all(0.0 <= envelope["data"]["gain_ramp"] <= 1.0 for envelope in states)
        grip_m = states[-1]["data"]["grip_m"]
        assert {actuator for actuator, opening_m in enumerate(grip_m) if opening_m is not None} == grippers, grip_m
        # Each drive's cutoffs, for the page's Heat to scale both temperatures by; the sim's drives state none.
        cutoffs = states[-1]["data"]["temp_rotor_cutoff_c"], states[-1]["data"]["temp_mos_cutoff_c"]
        assert [len(each) for each in cutoffs] == [num_actuators, num_actuators], cutoffs

        assert client.post(f"{ROBOT}/home").status_code == 202
        deadline_s = time.monotonic() + EVENT_TIMEOUT_S
        while (envelope := socket.receive_json())["topic"] != "events":
            assert time.monotonic() < deadline_s, "no event followed the homing"
        assert (envelope["data"]["kind"], envelope["data"]["message"]) == ("phase", "the robot is homing")

        # As bytes, which a socket may send as well as text.
        socket.send_bytes(json.dumps({"subscribe": {"nonsense": 1}}).encode())
        while (envelope := socket.receive_json())["topic"] != "events" or envelope["data"]["kind"] != "refused":
            pass
        assert "nonsense" in envelope["data"]["message"]
    wait_for_phase(client=client, phase="up")
    kept = client.get("/api/v1/events").json()
    homing = [event for event in kept if event["message"] == "the robot is homing"]
    assert homing, kept
    assert homing[-1]["kind"] == "phase"
    assert homing[-1]["t_ns"] > 0
    assert homing[-1]["at"].endswith("Z") or "+00:00" in homing[-1]["at"]
    assert kept.index(homing[-1]) < max(i for i, event in enumerate(kept) if event["message"] == "the robot is up")


def test_a_flush_sends_every_topic_as_it_stands_after_an_action_then_says_so(client: TestClient) -> None:
    """A topic subscribed far slower than the flush takes still comes before `flushed`, saying the robot is up."""
    with client.websocket_connect("/api/v1/stream") as socket:
        socket.send_text(json.dumps({"subscribe": {"robot": 0.1, "recording": 0.1}}))
        assert {socket.receive_json()["topic"] for _ in range(2)} == {"robot", "recording"}
        assert client.post(ROBOT).status_code == 200
        socket.send_text(json.dumps({"flush": 7}))
        envelopes = []
        while (envelope := socket.receive_json())["topic"] != "flushed":
            envelopes.append(envelope)
        assert envelope["data"] == 7
        assert {envelope["topic"] for envelope in envelopes} == {"robot", "recording"}
        assert next(envelope for envelope in envelopes if envelope["topic"] == "robot")["data"]["phase"] == "up"


def test_a_topic_that_has_not_changed_is_not_sent_again_until_a_flush(client: TestClient) -> None:
    """Nothing recording, the recording's status stays as it is: sent once however fast it is asked for, then again
    for a flush."""
    with client.websocket_connect("/api/v1/stream") as socket:
        socket.send_text(json.dumps({"subscribe": {"recording": 30}}))
        assert socket.receive_json()["topic"] == "recording"
        time.sleep(WINDOW_S)
        socket.send_text(json.dumps({"flush": 1}))
        assert [socket.receive_json()["topic"] for _ in range(2)] == ["recording", "flushed"]


def test_the_backends_log_lines_are_kept_for_the_page_its_events_among_them(client: TestClient) -> None:
    logging.getLogger("anvil_web.test").info("a line the page reads")
    logging.getLogger("uvicorn.access").info("a poll nobody wants")
    app.hub.event(kind="fault", message="a fault the journal keeps")
    lines = client.get("/api/v1/logs").json()
    [line] = [line for line in lines if line["message"] == "a line the page reads"]
    assert (line["level"], line["logger"]) == ("INFO", "anvil_web.test")
    [line] = [line for line in lines if line["message"] == "fault: a fault the journal keeps"]
    assert (line["level"], line["logger"]) == ("WARNING", "anvil_web.events")
    assert not any(line["message"] == "a poll nobody wants" for line in lines)


def test_the_hardware_report_is_the_live_joints_while_up_in_sim(client: TestClient) -> None:
    assert client.post(ROBOT).status_code == 200
    reply = client.get("/api/v1/hardware")
    assert reply.status_code == 200, reply.text
    robot_config = anvil.workcell.WorkcellConfig.presets()[PRESET].robot
    assert reply.json()["source"] == "sim"
    joints = reply.json()["joints"]
    assert [joint["actuator"] for joint in joints] == list(range(robot_config.num_actuators))
    assert {joint["status"] for joint in joints} == {"Enabled"}
    assert not any(joint["fault"] for joint in joints)
    assert client.get(ROBOT).json()["faults"] == []
    assert [link["arm"] for link in reply.json()["links"]] == [arm.name for arm in robot_config.arms]


def test_a_client_that_falls_behind_is_closed_to_reconnect_afresh(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(stream, "CLIENT_BACKLOG", 0)
    with client.websocket_connect("/api/v1/stream") as socket:
        socket.send_text(json.dumps({"subscribe": {"events": True}}))
        # As bytes, which a socket may send as well as text.
        socket.send_bytes(json.dumps({"subscribe": {"nonsense": 1}}).encode())
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
    assert closed.value.code == stream.CLOSE_TRY_AGAIN


def test_a_state_sampled_again_for_another_client_keeps_the_older_ones() -> None:
    """Two clients' passes can sample one tick; its stamp seen again is no restarted clock, so older states stay."""
    hub = stream.Hub()
    for t_ns in (1, 2, 2):
        hub._keep_state(t_ns=t_ns, data={"state": {"q": [float(t_ns)]}})  # noqa: SLF001
    assert hub.measured_q(t_ns=1) == [1.0]
    hub._keep_state(t_ns=0, data={"state": {"q": [0.0]}})  # noqa: SLF001
    assert hub.measured_q(t_ns=1) is None, "a stamp before the newest is a new clock"
