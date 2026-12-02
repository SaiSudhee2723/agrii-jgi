import logging
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, status, Query, Body
from app.schemas.community import (
    PostCreate,
    PostResponse,
    CommentCreate,
    CommentResponse,
)
from app.community_service import SharedCommunityService
from app.core.security import get_current_user_optional

logger = logging.getLogger("geosense.api.community")
router = APIRouter()


def _resolve_actor(current_user: Optional[Dict[str, Any]], fallback_name: Optional[str] = None, fallback_email: Optional[str] = None):
    if current_user:
        uid = str(current_user.get("sub") or current_user.get("email") or "farmer-member")
        meta = current_user.get("user_metadata") or {}
        name = meta.get("full_name") or meta.get("name") or fallback_name or current_user.get("email") or "Farmer Member"
        email = current_user.get("email") or fallback_email or ""
        loc = meta.get("region") or ""
        return uid, name, email, loc
    email = (fallback_email or "").strip()
    name = (fallback_name or "Guest Farmer").strip()
    uid = email or "guest-farmer-local"
    return uid, name, email, ""


@router.get("/posts", response_model=List[PostResponse], summary="Fetch shared community discussion feed")
async def get_posts(
    category: Optional[str] = Query(None, description="Category filter"),
    search: Optional[str] = Query(None, description="Keyword search query"),
    user_email: Optional[str] = Query(None, description="Current user email/identifier for liked_by_me"),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    uid, _, email, _ = _resolve_actor(current_user, fallback_email=user_email)
    return await SharedCommunityService.list_posts(
        category=category,
        search_query=search,
        user_email=user_email or email,
        current_user_id=uid,
    )


@router.post("/posts", response_model=PostResponse, summary="Create a new community post")
async def create_post(
    post_in: PostCreate,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    uid, name, email, loc = _resolve_actor(current_user, post_in.author_name, post_in.author_email)
    try:
        return await SharedCommunityService.create_post(
            post_in,
            user_id=uid,
            author_name=post_in.author_name or name,
            author_email=post_in.author_email or email,
            author_location=post_in.author_location or loc,
        )
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))


@router.post("/posts/{post_id}/like", summary="Toggle like on a community post")
async def toggle_like(
    post_id: str,
    payload: Optional[Dict[str, Any]] = Body(None),
    user_email: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    body_email = (payload or {}).get("user_email") or (payload or {}).get("user_identifier") or user_email
    uid, _, email, _ = _resolve_actor(current_user, fallback_email=body_email)
    user_ident = body_email or email or uid
    return await SharedCommunityService.toggle_like(post_id, user_ident)


@router.get("/posts/{post_id}/comments", response_model=List[CommentResponse], summary="Get comment thread for a post")
async def get_comments(post_id: str):
    return await SharedCommunityService.get_comments(post_id)


@router.post("/posts/{post_id}/comments", summary="Add a reply comment to a post")
async def add_comment(
    post_id: str,
    comment_in: CommentCreate,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    uid, name, email, _ = _resolve_actor(current_user, comment_in.author_name, comment_in.author_email)
    try:
        return await SharedCommunityService.add_comment(
            post_id,
            comment_in,
            user_id=uid,
            author_name=comment_in.author_name or name,
            author_email=comment_in.author_email or email,
        )
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))


@router.delete("/posts/{post_id}", summary="Delete own community post")
async def delete_post(
    post_id: str,
    user_email: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    uid, _, email, _ = _resolve_actor(current_user, fallback_email=user_email)
    try:
        return await SharedCommunityService.delete_post(post_id, user_identifier=uid, user_email=user_email or email)
    except LookupError as le:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(le))
    except PermissionError as pe:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(pe))
