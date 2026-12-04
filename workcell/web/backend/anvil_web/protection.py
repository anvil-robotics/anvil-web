"""Motor protection as the preferences keep it: the SDK's limits, laid over the shipped ones, and what a motor over a
level is called on the page. The judging is the SDK's `anvil.control.MotorWatch`, and carrying an action out is the
robot's. This build ships two temperature warnings ahead of a park, and numbers each warning as a motor reaches it,
where the watch itself only says the most severe action any motor asks for."""

import json
import logging
from typing import Any

import anvil
import anvil.control

from . import config
from .models import UnwatchedMotor

logger = logging.getLogger(__name__)

# The actions that take the arms from whatever drives them, and of those the ones that park them first.
STOPS = frozenset(
    {anvil.control.ProtectionAction.HOLD, anvil.control.ProtectionAction.PARK, anvil.control.ProtectionAction.DISABLE}
)
PARKS = frozenset({anvil.control.ProtectionAction.PARK, anvil.control.ProtectionAction.DISABLE})
# What each action does, as an event says it once a level asks for it.
DOES = {
    anvil.control.ProtectionAction.WARN: "the robot goes on as it was",
    anvil.control.ProtectionAction.HOLD: "the arms are frozen where they are, as by the e-stop, until released",
    anvil.control.ProtectionAction.PARK: "the arms are taken from whatever drives them and go back to their park pose",
    anvil.control.ProtectionAction.DISABLE: "the arms go back to their park pose and the robot is deactivated",
}


# The temperature levels this build ships in place of the SDK's: two warnings as a motor heats, each said as it is
# reached, then the arms parked, well before its drive lets go of the joint. The SDK's own warning and park, with a
# second warning between them, so the park keeps the headroom the SDK gives it. In degrees under each drive's own
# cutoff, so on windings that cut out at 100 °C: a warning at 70, another at 75, and the arms parked at 80.
HEAT_LEVELS: list[dict[str, Any]] = [
    {"below_cutoff_c": 30.0, "action": "warn"},
    {"below_cutoff_c": 25.0, "action": "warn"},
    {"below_cutoff_c": 20.0, "action": "park"},
]


def shipped() -> dict[str, Any]:
    """The limits this build ships, as the SDK's wire: the SDK's own, with `HEAT_LEVELS` for temperature."""
    wire = json.loads(anvil.control.ProtectionLimits().to_json())
    wire["temperature"]["levels"] = [dict(level) for level in HEAT_LEVELS]
    return json.loads(anvil.control.ProtectionLimits.from_json(wire=json.dumps(wire)).to_json())


def read(wire: dict[str, Any], strict: bool = False) -> anvil.control.ProtectionLimits:
    """Limits from `wire`, as `ProtectionLimits.to_json` writes them or any part of them, each field it leaves out
    taken from `shipped`: the SDK alone would fill it with its own, which are not this build's.

    Raises:
        anvil.InvalidArgumentError: as `ProtectionLimits.from_json` does.
    """
    return anvil.control.ProtectionLimits.from_json(wire=json.dumps(_filled(wire=wire, base=shipped())), strict=strict)


def _filled(wire: dict[str, Any], base: dict[str, Any]) -> dict[str, Any]:
    """`base` with each field `wire` states put in its place, an object merged field by field, anything else whole."""
    filled = dict(base)
    for name, value in wire.items():
        under = base.get(name)
        filled[name] = _filled(wire=value, base=under) if isinstance(value, dict) and isinstance(under, dict) else value
    return filled


def limits() -> anvil.control.ProtectionLimits:
    """The limits the robot is held to: what the preferences keep, laid over the shipped ones. Kept ones this build no
    longer reads are passed over for the shipped ones, saying why."""
    kept = config.load_preferences().motor_protection
    try:
        return read(wire=kept or {})
    except anvil.InvalidArgumentError as error:
        logger.warning(
            "the motor protection kept in the preferences does not read (%s); the shipped limits hold", error
        )
        return read(wire={})


def warnings(limits: anvil.control.ProtectionLimits) -> list[float]:
    """The temperature levels that only warn, as how far under the cutoff each trips, the first to trip first: warning
    1 is the coolest."""
    warn = anvil.control.ProtectionAction.WARN
    return sorted((level.below_cutoff_c for level in limits.temperature.levels if level.action is warn), reverse=True)


def warned(hot: anvil.control.HotMotor, below_cutoff_c: list[float], clear_c: float, was: int) -> int:
    """How many of the warnings `below_cutoff_c` lists, as `warnings` gives them, `hot`'s sensor is past now, given it
    was past `was` of them at the last look. A warning lets go as a level does, only once the sensor is `clear_c` under
    it, so one hovering at a warning is warned once."""
    trips_at = [hot.cutoff_c - below for below in below_cutoff_c]
    reached = sum(hot.temp_c >= at for at in trips_at)
    held = sum(hot.temp_c >= at - clear_c for at in trips_at[:was])
    return max(reached, held)


# What the next level a heating motor reaches does, as a warning says it ahead of time.
NEXT = {
    anvil.control.ProtectionAction.WARN: "the next warning comes",
    anvil.control.ProtectionAction.HOLD: "the arms freeze where they are",
    anvil.control.ProtectionAction.PARK: "the arms stop and go back to their park pose, at rest",
    anvil.control.ProtectionAction.DISABLE: "the arms go back to their park pose and the robot is deactivated",
}


def next_level(hot: anvil.control.HotMotor, limits: anvil.control.ProtectionLimits) -> str | None:
    """What happens next as `hot`'s sensor heats on, and at what temperature: the coolest level it is not yet at, as a
    person reads it. `None` past every level."""
    ahead = [
        (hot.cutoff_c - level.below_cutoff_c, level.action)
        for level in limits.temperature.levels
        if hot.cutoff_c - level.below_cutoff_c > hot.temp_c
    ]
    if not ahead:
        return None
    at_c, action = min(ahead, key=lambda level: level[0])
    return f"at {at_c:g} °C {NEXT[action]}"


def heat_warning(warning: int, warnings: int, why: str | None, then: str | None) -> str:
    """A temperature warning as an event says it: which one it is of how many, the motor, and what comes next."""
    said = f"heat warning {warning} of {warnings}: {why or 'a motor is heating'}"
    return f"{said}; {then}" if then else f"{said}: {DOES[anvil.control.ProtectionAction.WARN]}"


def kept(preferences: config.Preferences, limits: anvil.control.ProtectionLimits) -> config.Preferences:
    """`preferences` keeping `limits`, as the fields that differ from the shipped ones, for every robot to come up
    with."""
    differing = config.differences(shipped=shipped(), kept=json.loads(limits.to_json()))
    return preferences.model_copy(update={"motor_protection": differing or None})


def said(over: anvil.control.HotMotor | anvil.control.OverloadedMotor, arm: str, joint: str) -> str:
    """One motor over a level, as a person reads it."""
    if isinstance(over, anvil.control.OverloadedMotor):
        return (
            f"{arm} {joint} has pulled {over.trips_at_nm:.1f} N·m or more for {over.over_for_s:.1f} s, "
            f"{over.trips_at_nm / over.full_scale_nm:.0%} of its {over.full_scale_nm:g} N·m full scale"
        )
    sensor = "driver stage" if over.sensor is anvil.control.TemperatureSensor.DRIVER else "windings"
    # How far the reading is from the cutoff, not the level's margin: past two warnings, that margin is the first one's.
    return (
        f"{arm} {joint}'s {sensor} read {over.temp_c} °C, {over.cutoff_c - over.temp_c:g} °C under the "
        f"{over.cutoff_c:g} °C its drive lets go of the joint at"
    )


# Why a motor cannot be judged, and what to do about it, as an event and the page say it.
UNWATCHED = {
    anvil.control.Unwatched.WINDING_CUTOFF_UNKNOWN: (
        "its drive has not said the temperature its windings cut out at; Deactivate and Activate to ask it again"
    ),
    anvil.control.Unwatched.DRIVER_CUTOFF_UNKNOWN: (
        "its drive has not said the temperature its driver stage cuts out at; Deactivate and Activate to ask it again"
    ),
    anvil.control.Unwatched.TORQUE_FULL_SCALE_UNKNOWN: (
        "its drive has not said the torque full scale its readings are a share of; Deactivate and Activate to ask again"
    ),
    anvil.control.Unwatched.SILENT: "its drive has stopped answering; check its power and CAN cable",
}


def unwatched(motors: list[UnwatchedMotor]) -> str:
    """The motors no level protects, as a person reads them: the joints by what keeps each from being judged."""
    reasons = []
    for why, does in UNWATCHED.items():
        joints = [f"{motor.arm} {motor.joint}" for motor in motors if motor.why is why]
        if joints:
            reasons.append(f"{', '.join(joints)}: {does}")
    return "; ".join(reasons)


def more_severe(action: anvil.control.ProtectionAction, than: anvil.control.ProtectionAction | None) -> bool:
    """Whether `action` asks for more than `than` does, in the order the SDK lists them, least severe first; any
    action asks for more than none."""
    order = list(anvil.control.ProtectionAction)
    return than is None or order.index(action) > order.index(than)
