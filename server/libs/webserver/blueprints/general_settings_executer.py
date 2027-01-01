from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from apscheduler.triggers.cron import CronTrigger
from libs.schedule_utils import cron_days_for_off, cron_days_for_on, is_schedule_active, minutes_from_hhmm
from libs.webserver.executer_base import ExecuterBase, update
from libs.webserver.messages import BadRequest, DeviceNotFound, ScheduleLimitReached, ScheduleNotFound
from loguru import logger

if TYPE_CHECKING:
    from libs.webserver.messages import NotFound

_SCHEDULE_JOB_PREFIX = "power_schedule_"
_MAX_SCHEDULES = 100


class GeneralSettingsExecuter(ExecuterBase):
    def get_general_setting(self, setting_key: str) -> dict | NotFound:
        """Return a specific general setting."""
        return {"setting_key": setting_key, "setting_value": self._config["general_settings"][setting_key]}

    def get_general_settings(self) -> dict[str, dict]:
        """Return all general settings."""
        return {"setting_value": self._config["general_settings"]}

    def set_general_setting(self, settings: dict) -> dict | NotFound | BadRequest:
        """Set multiple general settings."""
        update(self._config["general_settings"], settings)

        self.save_config()
        self.refresh_device(self.all_devices_id)
        if "device_groups" in settings or "schedules" in settings:
            self.sync_schedule_jobs()

        return {"settings": settings}

    def get_group_controls(self, group: str) -> dict | DeviceNotFound:
        """Return the effect and brightness shared by a group.

        Uses the first device in the group when members differ.
        """
        devices = self._devices_for_target(group)
        if devices is DeviceNotFound:
            return DeviceNotFound

        device = self._config["device_configs"][devices[0]]
        return {
            "group": group,
            "effect": device["effects"]["last_effect"],
            "brightness": device["led_brightness"],
        }

    def set_group_brightness(self, group: str, brightness: int) -> list[str] | DeviceNotFound:
        """Set LED brightness for every device in a group and return those device ids."""
        devices = self._devices_for_target(group)
        if devices is DeviceNotFound:
            return DeviceNotFound

        for device_id in devices:
            self._config["device_configs"][device_id]["led_brightness"] = brightness

        self.save_config()
        return devices

    def get_webserver_port(self) -> int:
        """Return the webserver port, 8080 by default."""
        if "webserver_port" in self._config["general_settings"]:
            return self._config["general_settings"]["webserver_port"]
        return 8080

    def reset_settings(self) -> dict:
        """Reset all general settings to default."""
        self._reset_config()
        self.refresh_device(self.all_devices_id)
        self.sync_schedule_jobs()
        self.apply_schedule_state()
        return {}

    def _reset_config(self) -> None:
        """Reset the config to default. Internal method."""
        self._config_instance.reset_config()
        self._config = self._config_instance.config

    def import_config(self, imported_config: dict) -> bool:
        """Import a new config and load it."""
        if imported_config is None:
            logger.error("Could not import Config. Config is None.")
            return False

        logger.debug(f"Type of imported config: {type(imported_config)}")
        if isinstance(imported_config, dict):
            self._config = imported_config
            self.save_config()
            self._config_instance.check_compatibility()
            self._config = self._config_instance.config
            self.refresh_device(self.all_devices_id)
            self.sync_schedule_jobs()
            self.apply_schedule_state()
            return True
        logger.error("Unknown Type.")
        return False

    def start_schedules(self) -> None:
        """Register saved schedules and apply the current on/off window."""
        self._ensure_schedules()
        self.sync_schedule_jobs()
        self.apply_schedule_state()

    def get_schedules(self) -> dict[str, dict]:
        """Return all power schedules."""
        self._ensure_schedules()
        self._prune_invalid_schedules()
        return {"schedules": self._config["general_settings"]["schedules"]}

    def create_schedule(self, schedule: dict) -> dict | ScheduleLimitReached | DeviceNotFound | BadRequest:
        """Create a new power schedule."""
        self._ensure_schedules()
        validation_error = self._validate_schedule(schedule)
        if validation_error is not None:
            return validation_error

        schedules = self._config["general_settings"]["schedules"]
        if len(schedules) >= _MAX_SCHEDULES:
            return ScheduleLimitReached

        for index in range(_MAX_SCHEDULES):
            schedule_id = f"schedule_{index}"
            if schedule_id in schedules:
                continue

            schedules[schedule_id] = schedule
            self.save_config()
            self.sync_schedule_jobs()
            self.apply_schedule_state()
            return {"schedule": schedule_id, **schedule}

        return ScheduleLimitReached

    def update_schedule(self, schedule_id: str, schedule: dict) -> dict | ScheduleNotFound | DeviceNotFound | BadRequest:
        """Update an existing power schedule."""
        self._ensure_schedules()
        schedules = self._config["general_settings"]["schedules"]
        if schedule_id not in schedules:
            return ScheduleNotFound

        validation_error = self._validate_schedule(schedule)
        if validation_error is not None:
            return validation_error

        schedules[schedule_id] = schedule
        self.save_config()
        self.sync_schedule_jobs()
        self.apply_schedule_state()
        return {"schedule": schedule_id, **schedule}

    def delete_schedule(self, schedule_id: str) -> dict[str, str] | ScheduleNotFound:
        """Delete a power schedule."""
        self._ensure_schedules()
        if self._config["general_settings"]["schedules"].pop(schedule_id, ScheduleNotFound) is ScheduleNotFound:
            return ScheduleNotFound

        self.save_config()
        self.sync_schedule_jobs()
        self.apply_schedule_state()
        return {"deleted_schedule": schedule_id}

    def sync_schedule_jobs(self) -> None:
        """Replace APScheduler jobs with the currently saved schedules."""
        self._ensure_schedules()
        self._prune_invalid_schedules()

        for job in list(self.scheduler.get_jobs()):
            if job.id.startswith(_SCHEDULE_JOB_PREFIX):
                self.scheduler.remove_job(job.id)

        for schedule_id, schedule in self._config["general_settings"]["schedules"].items():
            if not schedule.get("enabled"):
                continue
            self._add_schedule_jobs(schedule_id, schedule)

    def apply_schedule_state(self, now: datetime | None = None) -> None:
        """Turn scheduled devices on or off to match the current time."""
        from libs.webserver.executer import Executer  # noqa: PLC0415

        if not hasattr(Executer, "instance"):
            return

        self._ensure_schedules()
        now = now or datetime.now().astimezone()
        desired_effects: dict[str, str | None] = dict.fromkeys(self._config["device_configs"])

        for schedule in self._config["general_settings"]["schedules"].values():
            if not schedule.get("enabled"):
                continue

            devices = self._devices_for_target(schedule["target"])
            if devices is DeviceNotFound:
                continue

            active = is_schedule_active(schedule, now)
            for device_id in devices:
                if active:
                    desired_effects[device_id] = schedule["on_effect"]
                elif desired_effects[device_id] is None:
                    desired_effects[device_id] = "effect_off"

        effect_executer = Executer.instance.effect_executer
        for device_id, effect in desired_effects.items():
            if effect is None:
                continue
            current_effect = self._config["device_configs"][device_id]["effects"]["last_effect"]
            if current_effect != effect:
                effect_executer.set_active_effect(device_id, effect)

    def run_schedule_action(self, schedule_id: str, action: str) -> None:
        """Re-evaluate schedules when an on or off time is reached."""
        logger.info(f"Running schedule {schedule_id} ({action}).")
        self.apply_schedule_state()

    def _ensure_schedules(self) -> None:
        """Create the schedules mapping when loading an older config."""
        self._config["general_settings"].setdefault("schedules", {})

    def _validate_schedule(self, schedule: dict) -> DeviceNotFound | BadRequest | None:
        """Return an error message class when a schedule cannot be saved."""
        if minutes_from_hhmm(schedule["on_time"]) == minutes_from_hhmm(schedule["off_time"]):
            return BadRequest

        if not self._target_exists(schedule["target"]):
            return DeviceNotFound

        return None

    def _target_exists(self, target: str) -> bool:
        """Return True when the target device, group, or all-devices id exists."""
        if target == self.all_devices_id:
            return True
        if target in self._config["device_configs"]:
            return True
        return target in self._config["general_settings"]["device_groups"]

    def _prune_invalid_schedules(self) -> None:
        """Remove schedules whose device or group target no longer exists."""
        schedules = self._config["general_settings"]["schedules"]
        invalid_ids = [schedule_id for schedule_id, schedule in schedules.items() if not self._target_exists(schedule["target"])]
        if not invalid_ids:
            return

        for schedule_id in invalid_ids:
            logger.info(f"Removing schedule {schedule_id} because its target no longer exists.")
            schedules.pop(schedule_id, None)
        self.save_config()

    def _add_schedule_jobs(self, schedule_id: str, schedule: dict) -> None:
        """Register cron jobs for a schedule's on and off times."""
        on_hour, on_minute = (int(part) for part in schedule["on_time"].split(":"))
        off_hour, off_minute = (int(part) for part in schedule["off_time"].split(":"))

        self.scheduler.add_job(
            func=self.run_schedule_action,
            trigger=CronTrigger(day_of_week=cron_days_for_on(schedule), hour=on_hour, minute=on_minute),
            id=f"{_SCHEDULE_JOB_PREFIX}{schedule_id}_on",
            args=(schedule_id, "on"),
            replace_existing=True,
        )
        self.scheduler.add_job(
            func=self.run_schedule_action,
            trigger=CronTrigger(day_of_week=cron_days_for_off(schedule), hour=off_hour, minute=off_minute),
            id=f"{_SCHEDULE_JOB_PREFIX}{schedule_id}_off",
            args=(schedule_id, "off"),
            replace_existing=True,
        )
