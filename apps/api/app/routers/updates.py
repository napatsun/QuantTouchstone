from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth.access import OWNER_ONLY, UPDATES, Data, Now
from app.errors import CONFLICT
from app.schemas import Envelope, NoQuery, errors
from app.services import updates
from app.services.updates import Timer, UpdateAsked, UpdateStatus

router = APIRouter(prefix="/data-updates", tags=["system"])

OfTimer = Annotated[Timer, Depends(updates.timer)]


@router.post("", status_code=202, dependencies=[OWNER_ONLY, UPDATES], responses=errors(CONFLICT))
def update_now(
    _: Annotated[NoQuery, Query()],
    data: Data,
    now: Now,
    timer: OfTimer,
) -> Envelope[UpdateAsked]:
    """Start the timer of this Mac now. The answer says that it was asked, not that it is done.

    A body is not read, so nothing that is sent can change what is started."""
    return updates.ask(data, now, timer)


@router.get("/latest", dependencies=[OWNER_ONLY])
def get_latest_update(
    _: Annotated[NoQuery, Query()], data: Data, now: Now, timer: OfTimer
) -> Envelope[UpdateStatus]:
    """If the owner can ask for an update, and how the last one went."""
    return updates.latest(data, now, timer)
