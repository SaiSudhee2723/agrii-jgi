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
from app.core.supabase import get_supabase_client, get_supabase_admin_client


def _is_uuid(val: Optional[str]) -> bool:
    s = str(val or "").strip()
    return len(s) == 36 and "-" in s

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
        user_ident = (user_email or current_user_id or "").strip().lower()

        # Prefer shared Supabase community_posts so all accounts & Vercel instances see the same feed
        sb = get_supabase_admin_client() or get_supabase_client()
        if sb:
            try:
                q_sb = sb.table("community_posts").select("*").order("created_at", desc=True).limit(80)
                if category and category.strip().lower() not in ("", "all"):
                    q_sb = q_sb.eq("category", category.strip())
                sb_posts = q_sb.execute().data or []

                if search_query and search_query.strip():
                    sq = search_query.strip().lower()
                    sb_posts = [
                        p for p in sb_posts
                        if sq in (p.get("title") or "").lower() or sq in (p.get("content") or "").lower()
                    ]

                user_ids = list({str(p.get("user_id")) for p in sb_posts if p.get("user_id")})
                prof_map: Dict[str, Dict[str, Any]] = {}
                farm_loc_map: Dict[str, str] = {}
                if user_ids:
                    for pr in (sb.table("profiles").select("id,full_name,region,avatar_url").in_("id", user_ids).execute().data or []):
                        prof_map[str(pr["id"])] = pr
                    for fr in (sb.table("farms").select("user_id,location_name").in_("user_id", user_ids).execute().data or []):
                        if fr.get("location_name"):
                            farm_loc_map[str(fr["user_id"])] = str(fr["location_name"])

                post_ids = [str(p["id"]) for p in sb_posts]
                comments_by_post: Dict[str, List[CommentResponse]] = {pid: [] for pid in post_ids}
                liked_post_ids = set()
                if post_ids:
                    c_rows = sb.table("community_comments").select("*").in_("post_id", post_ids).order("created_at", desc=False).execute().data or []
                    c_uids = list({str(c.get("user_id")) for c in c_rows if c.get("user_id")})
                    for cid_u in c_uids:
                        if cid_u not in prof_map:
                            try:
                                pr2 = sb.table("profiles").select("id,full_name,avatar_url").eq("id", cid_u).limit(1).execute().data or []
                                if pr2:
                                    prof_map[cid_u] = pr2[0]
                            except Exception:
                                pass
                    for c in c_rows:
                        pid_c = str(c["post_id"])
                        c_uid = str(c.get("user_id") or "")
                        c_prof = prof_map.get(c_uid, {})
                        comments_by_post.setdefault(pid_c, []).append(
                            CommentResponse(
                                id=str(c["id"]),
                                post_id=pid_c,
                                user_id=c_uid,
                                author_name=c_prof.get("full_name") or "Farmer Member",
                                author_email="",
                                author_avatar=c_prof.get("avatar_url") or "",
                                body=c.get("content") or "",
                                content=c.get("content") or "",
                                created_at=c.get("created_at") or "",
                            )
                        )
                    if _is_uuid(current_user_id):
                        l_rows = sb.table("post_likes").select("post_id").eq("user_id", str(current_user_id)).in_("post_id", post_ids).execute().data or []
                        liked_post_ids = {str(lr["post_id"]) for lr in l_rows}

                sb_results: List[PostResponse] = []
                for p in sb_posts:
                    pid = str(p["id"])
                    uid_p = str(p.get("user_id") or "")
                    prof = prof_map.get(uid_p, {})
                    raw_reg = (prof.get("region") or "").strip()
                    resolved_loc = farm_loc_map.get(uid_p) or ("" if raw_reg.lower() == "punjab" else raw_reg)
                    p_comments = comments_by_post.get(pid, [])
                    sb_results.append(
                        PostResponse(
                            id=pid,
                            author_id=uid_p,
                            user_id=uid_p,
                            author_name=prof.get("full_name") or "Farmer Member",
                            author_email="",
                            author_location=resolved_loc,
                            author_avatar=prof.get("avatar_url") or "",
                            title=p.get("title") or "",
                            body=p.get("content") or "",
                            content=p.get("content") or "",
                            category=p.get("category") or "general",
                            image_url=p.get("image_url"),
                            likes_count=int(p.get("likes_count") or 0),
                            comments_count=max(int(p.get("comments_count") or 0), len(p_comments)),
                            liked_by_me=pid in liked_post_ids,
                            has_liked=pid in liked_post_ids,
                            comments=p_comments,
                            created_at=p.get("created_at") or "",
                        )
                    )
                return sb_results
            except Exception as exc:
                logger.warning(f"Supabase community list fallback to SQLite: {exc}")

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

        # Persist to shared Supabase community_posts so all accounts see the post
        supabase = get_supabase_admin_client() or get_supabase_client()
        if supabase and _is_uuid(eff_id):
            try:
                if eff_loc and eff_loc.lower() != "punjab":
                    supabase.table("profiles").update({"region": eff_loc}).eq("id", eff_id).execute()
                supabase.table("community_posts").insert(
                    {
                        "id": post_id,
                        "user_id": eff_id,
                        "title": title,
                        "content": body_text,
                        "category": category,
                        "image_url": post_in.image_url,
                    }
                ).execute()
            except Exception as exc:
                logger.warning(f"Supabase community_posts insert failed: {exc}")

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
        sb = get_supabase_admin_client() or get_supabase_client()
        if sb and _is_uuid(user_identifier) and _is_uuid(post_id):
            try:
                uid_s = str(user_identifier).strip()
                existing_sb = sb.table("post_likes").select("post_id").eq("post_id", post_id).eq("user_id", uid_s).limit(1).execute().data or []
                if existing_sb:
                    sb.table("post_likes").delete().eq("post_id", post_id).eq("user_id", uid_s).execute()
                    liked_sb = False
                else:
                    sb.table("post_likes").insert({"post_id": post_id, "user_id": uid_s}).execute()
                    liked_sb = True
                cnt_res = sb.table("post_likes").select("post_id", count="exact").eq("post_id", post_id).execute()
                sb_likes = int(cnt_res.count or len(cnt_res.data or []))
                sb.table("community_posts").update({"likes_count": sb_likes}).eq("id", post_id).execute()
                return {"post_id": post_id, "likes_count": sb_likes, "liked_by_me": liked_sb, "has_liked": liked_sb}
            except Exception as exc:
                logger.warning(f"Supabase toggle_like fallback to SQLite: {exc}")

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

        sb = get_supabase_admin_client() or get_supabase_client()
        if sb and _is_uuid(user_id) and _is_uuid(post_id):
            try:
                sb.table("community_comments").insert(
                    {
                        "id": comment_id,
                        "post_id": post_id,
                        "user_id": str(user_id),
                        "content": body_text,
                    }
                ).execute()
                c_res = sb.table("community_comments").select("*").eq("post_id", post_id).order("created_at", desc=False).execute().data or []
                sb.table("community_posts").update({"comments_count": len(c_res)}).eq("id", post_id).execute()
                sb_comments = [
                    CommentResponse(
                        id=str(c["id"]),
                        post_id=post_id,
                        user_id=str(c.get("user_id") or ""),
                        author_name=eff_name if str(c["id"]) == comment_id else "Farmer Member",
                        author_email="",
                        author_avatar="",
                        body=c.get("content") or "",
                        content=c.get("content") or "",
                        created_at=c.get("created_at") or "",
                    )
                    for c in c_res
                ]
                created_sb = CommentResponse(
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
                    "comment": created_sb.model_dump(),
                    "comments": [c.model_dump() for c in sb_comments],
                    "comments_count": len(sb_comments),
                }
            except Exception as exc:
                logger.warning(f"Supabase add_comment fallback to SQLite: {exc}")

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
        sb = get_supabase_admin_client() or get_supabase_client()
        if sb and _is_uuid(post_id) and _is_uuid(user_identifier):
            try:
                p_row = sb.table("community_posts").select("id,user_id").eq("id", post_id).limit(1).execute().data or []
                if p_row:
                    if str(p_row[0]["user_id"]).lower() != str(user_identifier).strip().lower():
                        raise PermissionError("Only the original author can delete this post.")
                    sb.table("community_posts").delete().eq("id", post_id).execute()
                    return {"deleted": True, "id": post_id}
            except PermissionError:
                raise
            except Exception as exc:
                logger.warning(f"Supabase delete_post fallback to SQLite: {exc}")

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

