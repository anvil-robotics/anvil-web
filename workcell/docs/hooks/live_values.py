"""A griffe extension that shows each value the reference prints as the built package holds it, or not at all.

The reference is read from the source, where a default is often how it is computed rather than what it is: a dataclass
field's `field(default_factory=...)`, a constant read off the library, a struct whose defaults the library fills in.
This imports `anvil` and puts the value itself in their place. A value that is not a plain literal (a whole workcell
preset, an attribute set in `__init__`) is left out rather than shown as the code that makes it.
"""

import ast
import dataclasses
import importlib
from enum import Enum

import griffe
from anvil._lib import Struct


def _shown(value: object) -> str:
    """How a value reads in a signature: an enum member by its name, anything else as its repr."""
    if isinstance(value, Enum):
        return f"{type(value).__name__}.{value.name}"
    return repr(value)


def _literal(value: object) -> str | None:
    """`value` as text when it is a plain literal or an enum member, else `None`."""
    if isinstance(value, Enum):
        return _shown(value)
    try:
        ast.literal_eval(repr(value))
    except (ValueError, SyntaxError):
        return None
    return repr(value)


def _live(obj: griffe.Object) -> object:
    """The object a griffe module, class or attribute path names in the imported package."""
    found: object = importlib.import_module(obj.module.path)
    for name in obj.path.removeprefix(obj.module.path).split(".")[1:]:
        found = vars(found)[name]
    return found


def _defaults(live_class: type) -> dict[str, str]:
    """Each field of a dataclass, or of a struct that builds with no arguments, as a default-built one has it."""
    if dataclasses.is_dataclass(live_class):
        shown = {}
        for data_field in dataclasses.fields(live_class):
            if data_field.default is not dataclasses.MISSING:
                shown[data_field.name] = _shown(data_field.default)
            elif data_field.default_factory is not dataclasses.MISSING:
                shown[data_field.name] = _shown(data_field.default_factory())
        return shown
    if issubclass(live_class, Struct):
        try:
            built = live_class()
        except TypeError:
            return {}
        return {name: _shown(value) for name, value in zip(live_class._FIELDS, built._values(), strict=True)}  # noqa: SLF001
    return {}


class LiveValues(griffe.Extension):
    """Replaces every value the reference prints with the built package's, as the module docstring says."""

    def on_package(self, *, pkg: griffe.Module, **_kwargs: object) -> None:
        """Walks the package once it is loaded, after the dataclass fields have become `__init__` parameters."""
        self._module(module=pkg)

    def _module(self, module: griffe.Module) -> None:
        live_names = vars(_live(module))
        for member in module.members.values():
            if member.is_alias:
                continue
            if member.is_module:
                self._module(module=member)
            elif member.is_class:
                self._class(cls=member)
            # A name bound only under `if __name__ == "__main__":` is in the source and not in the module imported.
            elif member.is_attribute and member.name in live_names:
                member.value = _literal(_live(member))

    def _class(self, cls: griffe.Class) -> None:
        live_class = _live(cls)
        defaults = _defaults(live_class=live_class)
        # A struct's own `__init__` says what its defaults are written as (`None` keeps the library's); a dataclass's is
        # generated from its fields.
        init = cls.members.get("__init__")
        if dataclasses.is_dataclass(live_class) and init is not None and not init.is_alias:
            for parameter in init.parameters:
                if parameter.name in defaults and parameter.default is not None:
                    parameter.default = defaults[parameter.name]
        for member in cls.members.values():
            if member.is_alias:
                continue
            if member.is_class:
                self._class(cls=member)
            elif member.is_attribute and member.name in defaults:
                member.value = defaults[member.name]
            elif member.is_attribute and "instance-attribute" in member.labels:
                member.value = None
            elif member.is_attribute and member.value is not None:
                member.value = _literal(vars(live_class)[member.name])
