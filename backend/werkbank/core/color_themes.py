"""Farbthemes der Oberfläche: fünf feste Themes, je hell und dunkel (frontend/src/farbthemes.css).

Die Verwaltung legt den Standard fest und ob jede Person selbst wählen darf (Einstellung
„farbthemes“, mit dem Branding ausgeliefert, weil die Anmeldeseite den Standard braucht). Die
Wahl einer Person steht am Konto (`users.color_theme`) und gilt auf allen Geräten.
"""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.core.app_settings import get_setting, set_setting
from werkbank.core.audit import write_audit
from werkbank.core.deps import CurrentUserDep, DbDep, require_recent_login
from werkbank.core.models import User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser

ColorTheme = Literal["werkbank", "petrol", "graphit", "aubergine", "kontrast"]
THEMES: tuple[str, ...] = ("werkbank", "petrol", "graphit", "aubergine", "kontrast")
SETTING_KEY = "farbthemes"
DEFAULT_THEME = "werkbank"

router = APIRouter(prefix="/api")
AdminUser = Annotated[CurrentUser, Depends(require_recent_login(Role.WERKBANK_ADMIN))]


def theme_settings(db: Session) -> tuple[str, bool]:
    """Standard-Theme und ob Personen selbst wählen dürfen."""
    value: Any = get_setting(db, SETTING_KEY)
    data = value if isinstance(value, dict) else {}
    default = data.get("default")
    return (
        default if isinstance(default, str) and default in THEMES else DEFAULT_THEME,
        data.get("choice") is not False,
    )


def personal_theme(row: User | None) -> str | None:
    if row is None or row.color_theme not in THEMES:
        return None
    return row.color_theme


class ThemesIn(BaseModel):
    default: ColorTheme
    choice: bool


class ThemesOut(BaseModel):
    default: str
    choice: bool


@router.put("/admin/branding/themes")
def update_themes(request: Request, body: ThemesIn, user: AdminUser, db: DbDep) -> ThemesOut:
    """Standard-Theme und ob jede Person selbst wählen darf."""
    value = {"default": body.default, "choice": body.choice}
    set_setting(db, SETTING_KEY, value, user.user_id)
    write_audit(
        db,
        module="kern",
        action="einstellungen.farbthemes_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=SETTING_KEY,
        ip=request.client.host if request.client else None,
        details=value,
    )
    db.commit()
    return ThemesOut(default=body.default, choice=body.choice)


class PersonalIn(BaseModel):
    # None: wieder den Standard der Verwaltung verwenden
    color_theme: ColorTheme | None


class PersonalOut(BaseModel):
    color_theme: str | None


@router.put("/me/color-theme")
def set_personal_theme(body: PersonalIn, user: CurrentUserDep, db: DbDep) -> PersonalOut:
    """Eigenes Farbtheme; nur, solange die Verwaltung die Wahl erlaubt."""
    _, choice = theme_settings(db)
    if not choice and body.color_theme is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Die Verwaltung hat die Auswahl der Farben abgeschaltet.",
        )
    row = db.get(User, user.user_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    row.color_theme = body.color_theme
    db.commit()
    return PersonalOut(color_theme=row.color_theme)
