"""Config flow for the Hoymiles Micro Storage integration."""

from __future__ import annotations

import logging
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry, ConfigFlow
from homeassistant.core import callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.selector import (
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
)

from . import mqtt_util
from .const import CONF_CREATE_DASHBOARD, CONF_DEV_ID, DOMAIN, NAME, device_family

_LOGGER = logging.getLogger(__name__)


class HoymilesConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle a config flow for a Hoymiles micro storage device."""

    VERSION = 1

    def __init__(self) -> None:
        self._discovered: list[str] = []
        self._dev_id: str = ""

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> Any:
        """Return the configure wizard that fits this device's family.

        The storage family keeps the TOU wizard it has always had.  A micro
        inverter has no TOU plan, so it gets the inverter wizard instead (the
        optional charts of its Device view).
        """
        dev_id = str(config_entry.data.get(CONF_DEV_ID, ""))
        if device_family(dev_id) == "inverter":
            from .inverter.options_flow import (  # noqa: PLC0415
                HoymilesOptionsFlow as InverterOptionsFlow,
            )

            return InverterOptionsFlow()

        from .options_flow import HoymilesOptionsFlow  # noqa: PLC0415

        return HoymilesOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> Any:
        """Ask for the device id (discovered values are offered as options)."""
        errors: dict[str, str] = {}

        if user_input is not None:
            dev_id = str(user_input[CONF_DEV_ID]).strip()
            if not dev_id:
                errors["base"] = "dev_id_required"
            else:
                await self.async_set_unique_id(dev_id)
                self._abort_if_unique_id_configured()
                self._dev_id = dev_id
                return await self.async_step_dashboard()

        if not self._discovered:
            self._discovered = await self._async_discover()
            _LOGGER.debug("Discovered Hoymiles devices: %s", self._discovered)

        configured = {
            entry.data.get(CONF_DEV_ID)
            for entry in self._async_current_entries()
        }
        options = [dev for dev in self._discovered if dev not in configured]

        schema = vol.Schema(
            {
                vol.Required(CONF_DEV_ID): SelectSelector(
                    SelectSelectorConfig(
                        options=options,
                        custom_value=True,
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                )
            }
        )

        return self.async_show_form(
            step_id="user",
            data_schema=schema,
            errors=errors,
            description_placeholders={
                "name": NAME,
                "count": str(len(options)),
            },
        )

    async def _async_discover(self) -> list[str]:
        """Collect candidate device ids, family by family.

        Both families are recognised from the topics a unit proves itself on,
        never from a single discovery config (a config describes one optional
        control, so binding discovery to it would hide a unit that simply lacks
        that control):

        * a **storage** unit is offered when either its retained
          ``attributes`` document or its 1 s ``quick/state`` heartbeat is seen,
          so an offline unit is still remembered while a freshly booted one is
          caught immediately;
        * a **micro inverter** is offered while its per-second ``quick/state``
          stream is running, so an unplugged inverter drops out of the picker
          instead of lingering there forever on a retained message.
        """
        from .const import is_inverter_dev_id  # noqa: PLC0415
        from .inverter import mqtt_util as inverter_mqtt_util  # noqa: PLC0415

        storage = [
            dev_id
            for dev_id in await mqtt_util.async_discover_dev_ids(self.hass)
            if not is_inverter_dev_id(dev_id)
        ]
        inverters = await inverter_mqtt_util.async_discover_dev_ids(self.hass)

        # A micro inverter's ``quick/state`` matches the storage wildcard too, so
        # an id can appear in both lists; keep the first occurrence.
        merged: list[str] = []
        for dev_id in storage + inverters:
            if dev_id not in merged:
                merged.append(dev_id)
        return merged

    async def async_step_dashboard(
        self, user_input: dict[str, Any] | None = None
    ) -> Any:
        """Ask whether to build the bundled dashboard for this device.

        The dashboard itself cannot be written here: it references entity ids
        that only exist once the config entry has been set up.  The answer is
        therefore stored on the entry and acted on in ``async_setup_entry``.
        """
        if user_input is not None:
            return self.async_create_entry(
                title=self._dev_id,
                data={
                    CONF_DEV_ID: self._dev_id,
                    CONF_CREATE_DASHBOARD: bool(
                        user_input.get(CONF_CREATE_DASHBOARD, True)
                    ),
                },
            )

        return self.async_show_form(
            step_id="dashboard",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_CREATE_DASHBOARD, default=True): cv.boolean,
                }
            ),
            description_placeholders={"dev_id": self._dev_id},
        )
