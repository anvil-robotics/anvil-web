"""`GET /motors/{arm}/{joint}`: one motor's identity record and registers, read only. Read off its bus while the robot
is down, and kept by the address it was read at for while the robot is up and has the bus. `GET
/motors/{arm}/{joint}/checked`: what the latest readiness check read of it, which asks its drive nothing more."""

from datetime import UTC, datetime
from typing import Any

import anvil.workcell
from anvil.hw import DamiaoBus, DamiaoMotor, buses

from .models import ApiError, CheckedMotor, MotorDetails, SurveyedMotor
from .robot import Robot, load_workcell, motors

# The registers that follow the shaft, which the loop reports live and a kept reading would show stale.
LIVE_REGISTERS = {"motor_position", "output_shaft_position"}


class Motors:
    """Every motor read since the backend started, by interface and address."""

    def __init__(self) -> None:
        self._kept: dict[tuple[str, int, int], MotorDetails] = {}
        # The hardware of the latest scan's readiness check, and when it was read.
        self._scanned: tuple[datetime, list[dict[str, Any]]] | None = None

    def note_scan(self, report: anvil.hw.Report | None) -> None:
        """Keeps what a scan's readiness check read of every drive, in place of the scan before it."""
        if report is not None:
            self._scanned = (datetime.now(tz=UTC), report.hardware)

    def checked(self, robot: Robot, arm: str, joint: str) -> CheckedMotor | None:
        """What the readiness check the robot came up on read of the motor, or while it is down the latest scan's;
        `None` where there is neither, as in the sim."""
        readiness, up_since, robot_config = robot.readiness, robot.up_since, robot.robot_config
        if readiness is not None and up_since is not None and robot_config is not None:
            checked_at, hardware = up_since, readiness.hardware
        elif self._scanned is not None and robot_config is None:
            (checked_at, hardware), robot_config = self._scanned, load_workcell().robot
        else:
            return None
        address = _joint(robot_config=robot_config, arm=arm, joint=joint)
        placed = next((placed for placed in hardware if placed["arm"] == arm), None)
        if placed is None:
            return None
        answered = next((motor for motor in placed["motors"] if motor["slave"] == address.slave_id), None)
        return CheckedMotor(
            checked_at=checked_at,
            interface=placed["interface"],
            motor=None if answered is None else SurveyedMotor.model_validate(answered),
        )

    def details(self, robot: Robot, arm: str, joint: str) -> MotorDetails:
        """Read off the bus while the robot is down; while it is up, the reading kept from before it came up."""
        robot_config, links = robot.robot_config, dict(robot.links)
        if robot_config is not None:
            address = _joint(robot_config=robot_config, arm=arm, joint=joint)
            # Read once, so a robot going down meanwhile reads as one not up rather than as a missing arm.
            kept = None if arm not in links else self._kept.get((links[arm], address.slave_id, address.master_id))
            if kept is None:
                message = f"{arm} {joint} was not read before the robot came up; bring the robot down to read it"
                raise ApiError(status_code=409, code="robot_up", message=message)
            return kept.model_copy(update={"kept": True})
        with robot.held_down(doing=f"the {arm} {joint} motor's registers are being read"):
            details = _read(robot_config=load_workcell().robot, arm=arm, joint=joint)
        self._kept[details.interface, details.slave_id, details.master_id] = details
        return details


def _read(robot_config: anvil.workcell.RobotConfig, arm: str, joint: str) -> MotorDetails:
    address = _joint(robot_config=robot_config, arm=arm, joint=joint)
    index = [arm_config.name for arm_config in robot_config.arms].index(arm)
    motor = DamiaoMotor(slave_id=address.slave_id, master_id=address.master_id)
    with DamiaoBus(interface=buses(robot=robot_config)[index].interface) as bus:
        # Asked first so a motor that is not there fails on one read rather than on every register's.
        try:
            bus.versions(motor=motor)
        except anvil.UnreachableError as error:
            message = f"{arm} {joint} does not answer on {bus.interface}: {error}; check the arm is powered"
            raise ApiError(status_code=422, code="refused", message=message) from error
        return MotorDetails(
            arm=arm,
            joint=joint,
            interface=bus.interface,
            slave_id=motor.slave_id,
            master_id=motor.master_id,
            read_at=datetime.now(tz=UTC),
            kept=False,
            identity=bus.identity(motor=motor),
            registers=[register for register in bus.registers(motor=motor) if register["name"] not in LIVE_REGISTERS],
        )


def _joint(robot_config: anvil.workcell.RobotConfig, arm: str, joint: str) -> anvil.workcell.JointDescription:
    """The joint named, the gripper's included; a 404 naming what there is."""
    for arm_config in robot_config.arms:
        if arm_config.name != arm:
            continue
        description = arm_config.description
        joints = motors(description=description)
        for candidate in joints:
            if candidate.name == joint:
                return candidate
        names = ", ".join(candidate.name for candidate in joints)
        raise ApiError(status_code=404, code="not_found", message=f"no joint {joint} on {arm}; it has {names}")
    names = ", ".join(arm_config.name for arm_config in robot_config.arms)
    raise ApiError(status_code=404, code="not_found", message=f"no arm {arm} in the workcell; it has {names}")
