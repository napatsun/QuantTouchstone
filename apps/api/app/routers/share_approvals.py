from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth.access import DECIDES, OWNER_ONLY, Data, Now, OwnerChanges
from app.errors import CONFLICT, NOT_FOUND
from app.schemas import Envelope, NoQuery, errors
from app.services import shares
from app.services.shares import Approve, Revoke, ShareCounts, ShareDecision

router = APIRouter(prefix="/share-approvals", tags=["system"])


@router.get("", dependencies=[OWNER_ONLY])
def get_share_approvals(
    _: Annotated[NoQuery, Query()], data: Data, now: Now
) -> Envelope[ShareCounts]:
    """Share counts in the stored reports that wait for the owner, or for the next calculation."""
    return shares.list_counts(data, now.date())


@router.post(
    "",
    dependencies=[OWNER_ONLY, DECIDES],
    responses=errors(NOT_FOUND, CONFLICT),
    openapi_extra=shares.body_schema(Approve),
)
def approve_share_count(
    _: Annotated[NoQuery, Query()],
    body: Annotated[Approve, Depends(shares.body_of(Approve))],
    changes: OwnerChanges,
    now: Now,
) -> Envelope[ShareDecision]:
    """Approve the proposed number. The same request again adds nothing and has the same answer."""
    return shares.approve(changes, now.date(), body)


@router.post(
    "/revoke",
    dependencies=[OWNER_ONLY, DECIDES],
    responses=errors(NOT_FOUND, CONFLICT),
    openapi_extra=shares.body_schema(Revoke),
)
def revoke_share_count(
    _: Annotated[NoQuery, Query()],
    body: Annotated[Revoke, Depends(shares.body_of(Revoke))],
    changes: OwnerChanges,
    now: Now,
) -> Envelope[ShareDecision]:
    """Take an approval back. This also stops automatic approvals of the symbol."""
    return shares.revoke(changes, now.date(), body)
