"""
Module 6: Real Multi-User Farmer Community Service (`backend/app/community_service.py`).
Backed by normalized SQLite tables (`community_posts`, `community_likes`, `community_comments`)
in `geosense_local.db`, with optional Supabase sync when reachable.
Zero hardcoded seed posts.
"""

import logging
import uuid
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any

from app.schemas.community import PostCreate, PostResponse, CommentCreate, CommentResponse
from app.core.database import get_sqlite_conn
from app.core.supabase import get_supabase_client

logger = logging.getLogger("geosense.community")


def _utc_iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SharedCommunityService:
    @classmethod
    def _fetch_comments_for_post(cls, cursor, post_id: str) -> List[CommentResponse]:
        cursor.execute(
            """
            SELECT id, post_id, user_id, author_name, author_email, author_avatar,
                   COALESCE(body, content) AS body_txt, content, created_at
            FROM community_comments
            WHERE post_id = ?
            ORDER BY created_at ASC
            """,
            (post_id,),
        )
        rows = cursor.fetchall()
        return [
            CommentResponse(
                id=r["id"],
                post_id=r["post_id"],
                user_id=r["user_id"],
                author_name=r["author_name"],
                author_email=r["author_email"],
                author_avatar=r["author_avatar"],
                body=r["body_txt"] or r["content"] or "",
                content=r["content"] or r["body_txt"] or "",
                created_at=r["created_at"],
            )
            for r in rows
        ]

    @classmethod
    async def list_posts(
        cls,
        category: Optional[str] = None,
        search_query: Optional[str] = None,
        user_email: Optional[str] = None,
        current_user_id: Optional[str] = None,
    ) -> List[PostResponse]:
        conn = get_sqlite_conn()
        cursor = conn.cursor()

        # Ensure legacy Balwinder seed is never present
        try:
            cursor.execute("DELETE FROM community_posts WHERE author_name = 'Balwinder Singh'")
            conn.commit()
        except Exception:
            pass

        sql = """
            SELECT id, COALESCE(author_id, user_id) AS eff_author_id, user_id,
                   author_name, author_email, author_location, author_avatar,
                   title, COALESCE(body, content) AS body_txt, content,
                   category, image_url, likes_count, comments_count, created_at
            FROM community_posts
            WHERE 1=1
        """
        params: List[Any] = []
        if category and category.strip().lower() not in ("", "all"):
            sql += " AND category = ?"
            params.append(category.strip())
        if search_query and search_query.strip():
            q = f"%{search_query.strip()}%"
            sql += " AND (title LIKE ? OR content LIKE ? OR COALESCE(body, '') LIKE ? OR author_name LIKE ?)"
            params.extend([q, q, q, q])

        sql += " ORDER BY created_at DESC LIMIT 80"
        cursor.execute(sql, params)
        rows = cursor.fetchall()

        user_ident = (user_email or current_user_id or "").strip().lower()
        results: List[PostResponse] = []
        for r in rows:
            post_id = r["id"]
            cursor.execute("SELECT COUNT(*) FROM community_likes WHERE post_id = ?", (post_id,))
            real_likes = int(cursor.fetchone()[0])

            liked_by_me = False
            if user_ident:
                cursor.execute(
                    "SELECT 1 FROM community_likes WHERE post_id = ? AND LOWER(user_identifier) = ?",
                    (post_id, user_ident),
                )
                liked_by_me = cursor.fetchone() is not None

            comments = cls._fetch_comments_for_post(cursor, post_id)
            results.append(
                PostResponse(
                    id=post_id,
                    author_id=r["eff_author_id"] or r["user_id"],
                    user_id=r["user_id"],
                    author_name=r["author_name"],
                    author_email=r["author_email"],
                    author_location=r["author_location"],
                    author_avatar=r["author_avatar"],
                    title=r["title"],
                    body=r["body_txt"] or r["content"] or "",
                    content=r["content"] or r["body_txt"] or "",
                    category=r["category"],
                    image_url=r["image_url"],
                    likes_count=real_likes,
                    comments_count=len(comments),
                    liked_by_me=liked_by_me,
                    has_liked=liked_by_me,
                    comments=comments,
                    created_at=r["created_at"],
                )
            )

        conn.close()
        return results

    @classmethod
    async def create_post(
        cls,
        post_in: PostCreate,
        user_id: str,
        author_name: str,
        author_email: Optional[str] = None,
        author_location: Optional[str] = None,
    ) -> PostResponse:
        title = (post_in.title or "").strip()
        body_text = (post_in.body or post_in.content or "").strip()
        category = (post_in.category or "soil_health").strip()
        if len(title) < 2 or len(body_text) < 2:
            raise ValueError("Post title and observation/question cannot be empty.")

        eff_name = (post_in.author_name or author_name or "Farmer Member").strip()
        eff_email = (post_in.author_email or author_email or "").strip()
        eff_loc = (post_in.author_location or author_location or "").strip()
        eff_id = user_id or eff_email or "local-farmer"

        now_str = _utc_iso_now()
        post_id = str(uuid.uuid4())

        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO community_posts (
                id, user_id, author_id, author_name, author_email, author_location, author_avatar,
                title, body, content, category, image_url, likes_count, comments_count, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
            """,
            (
                post_id,
                eff_id,
                eff_id,
                eff_name,
                eff_email,
                eff_loc,
                "",
                title,
                body_text,
                body_text,
                category,
                post_in.image_url,
                now_str,
                now_str,
            ),
        )
        conn.commit()
        conn.close()

        # Best-effort Supabase sync when reachable
        supabase = get_supabase_client()
        if supabase and eff_id not in ("anonymous", "guest-farmer-local"):
            try:
                supabase.table("community_posts").insert(
                    {
                        "id": post_id,
                        "user_id": eff_id,
                        "title": title,
                        "content": body_text,
                        "category": category,
                    }
                ).execute()
            except Exception:
                pass

        return PostResponse(
            id=post_id,
            author_id=eff_id,
            user_id=eff_id,
            author_name=eff_name,
            author_email=eff_email,
            author_location=eff_loc,
            author_avatar="",
            title=title,
            body=body_text,
            content=body_text,
            category=category,
            image_url=post_in.image_url,
            likes_count=0,
            comments_count=0,
            liked_by_me=False,
            has_liked=False,
            comments=[],
            created_at=now_str,
        )

    @classmethod
    async def toggle_like(cls, post_id: str, user_identifier: str) -> Dict[str, Any]:
        ident = (user_identifier or "anonymous").strip().lower()
        conn = get_sqlite_conn()
        cursor = conn.cursor()

        cursor.execute(
            "SELECT id FROM community_likes WHERE post_id = ? AND LOWER(user_identifier) = ?",
            (post_id, ident),
        )
        existing = cursor.fetchone()
        if existing:
            cursor.execute("DELETE FROM community_likes WHERE id = ?", (existing["id"],))
            liked_by_me = False
        else:
            cursor.execute(
                "INSERT INTO community_likes (id, post_id, user_identifier, created_at) VALUES (?, ?, ?, ?)",
                (str(uuid.uuid4()), post_id, ident, _utc_iso_now()),
            )
            liked_by_me = True

        cursor.execute("SELECT COUNT(*) FROM community_likes WHERE post_id = ?", (post_id,))
        likes_count = int(cursor.fetchone()[0])
        cursor.execute("UPDATE community_posts SET likes_count = ? WHERE id = ?", (likes_count, post_id))
        conn.commit()
        conn.close()

        return {"post_id": post_id, "likes_count": likes_count, "liked_by_me": liked_by_me, "has_liked": liked_by_me}

    @classmethod
    async def get_comments(cls, post_id: str) -> List[CommentResponse]:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        comments = cls._fetch_comments_for_post(cursor, post_id)
        conn.close()
        return comments

    @classmethod
    async def add_comment(
        cls,
        post_id: str,
        comment_in: CommentCreate,
        user_id: str,
        author_name: str,
        author_email: Optional[str] = None,
    ) -> Dict[str, Any]:
        body_text = (comment_in.body or comment_in.content or "").strip()
        if not body_text:
            raise ValueError("Comment cannot be empty.")

        eff_name = (comment_in.author_name or author_name or "Farmer Member").strip()
        eff_email = (comment_in.author_email or author_email or "").strip()
        comment_id = str(uuid.uuid4())
        now_str = _utc_iso_now()

        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO community_comments (id, post_id, user_id, author_name, author_email, author_avatar, body, content, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (comment_id, post_id, user_id, eff_name, eff_email, "", body_text, body_text, now_str),
        )
        comments = cls._fetch_comments_for_post(cursor, post_id)
        cursor.execute("UPDATE community_posts SET comments_count = ? WHERE id = ?", (len(comments), post_id))
        conn.commit()
        conn.close()

        created = CommentResponse(
            id=comment_id,
            post_id=post_id,
            user_id=user_id,
            author_name=eff_name,
            author_email=eff_email,
            author_avatar="",
            body=body_text,
            content=body_text,
            created_at=now_str,
        )
        return {
            "comment": created.model_dump(),
            "comments": [c.model_dump() for c in comments],
            "comments_count": len(comments),
        }

    @classmethod
    async def delete_post(cls, post_id: str, user_identifier: str, user_email: Optional[str] = None) -> Dict[str, Any]:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute("SELECT id, COALESCE(author_id, user_id) AS aid, author_email FROM community_posts WHERE id = ?", (post_id,))
        row = cursor.fetchone()
        if not row:
            conn.close()
            raise LookupError("Post not found.")

        uid_low = (user_identifier or "").strip().lower()
        uemail_low = (user_email or "").strip().lower()
        row_aid = (row["aid"] or "").strip().lower()
        row_email = (row["author_email"] or "").strip().lower()

        is_owner = bool(
            (uid_low and uid_low == row_aid)
            or (uemail_low and uemail_low == row_email)
            or (uemail_low and uemail_low == row_aid)
        )
        if not is_owner:
            conn.close()
            raise PermissionError("Only the original author can delete this post.")

        cursor.execute("DELETE FROM community_comments WHERE post_id = ?", (post_id,))
        cursor.execute("DELETE FROM community_likes WHERE post_id = ?", (post_id,))
        cursor.execute("DELETE FROM community_posts WHERE id = ?", (post_id,))
        conn.commit()
        conn.close()
        return {"deleted": True, "id": post_id}

