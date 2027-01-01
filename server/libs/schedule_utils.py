from __future__ import annotations

from datetime import datetime

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
""" Weekday names used by schedules. Monday is first, matching `datetime.weekday()`. """

DAY_INDEX = {day: index for index, day in enumerate(DAYS)}


def minutes_from_hhmm(value: str) -> int:
    """Convert an `HH:MM` time string to minutes after midnight."""
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def is_overnight(on_time: str, off_time: str) -> bool:
    """Return True when the off time falls on the next calendar day."""
    return minutes_from_hhmm(off_time) < minutes_from_hhmm(on_time)


def next_day(day: str) -> str:
    """Return the weekday after `day`."""
    return DAYS[(DAY_INDEX[day] + 1) % 7]


def previous_day(day: str) -> str:
    """Return the weekday before `day`."""
    return DAYS[(DAY_INDEX[day] - 1) % 7]


def weekday_name(now: datetime) -> str:
    """Return the schedule weekday name for `now`."""
    return DAYS[now.weekday()]


def is_schedule_active(schedule: dict, now: datetime | None = None) -> bool:
    """Return True when `now` is inside the schedule's on window."""
    if not schedule.get("enabled"):
        return False

    now = now or datetime.now().astimezone()
    today = weekday_name(now)
    yesterday = previous_day(today)
    current = now.hour * 60 + now.minute
    on_minutes = minutes_from_hhmm(schedule["on_time"])
    off_minutes = minutes_from_hhmm(schedule["off_time"])
    days = schedule["days"]

    if on_minutes < off_minutes:
        return today in days and on_minutes <= current < off_minutes

    if today in days and current >= on_minutes:
        return True
    return yesterday in days and current < off_minutes


def cron_days_for_on(schedule: dict) -> str:
    """Return APScheduler `day_of_week` values for the on action."""
    return ",".join(schedule["days"])


def cron_days_for_off(schedule: dict) -> str:
    """Return APScheduler `day_of_week` values for the off action.

    Overnight schedules turn off on the day after each selected on day.
    """
    days = schedule["days"]
    if is_overnight(schedule["on_time"], schedule["off_time"]):
        days = [next_day(day) for day in days]

    unique_days: list[str] = []
    for day in days:
        if day not in unique_days:
            unique_days.append(day)
    return ",".join(unique_days)
