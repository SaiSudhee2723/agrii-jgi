from typing import List, Optional
from pydantic import BaseModel, Field


class CommentResponse(BaseModel):
    id: str
    post_id: str
    user_id: str
    author_name: str
    author_email: Optional[str] = None
    author_avatar: Optional[str] = None
    body: str
    content: str
    created_at: str


class CommentCreate(BaseModel):
    body: Optional[str] = Field(None, min_length=1, max_length=1500)
    content: Optional[str] = Field(None, min_length=1, max_length=1500)
    author_name: Optional[str] = None
    author_email: Optional[str] = None


class PostCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    body: Optional[str] = Field(None, min_length=2, max_length=5000)
    content: Optional[str] = Field(None, min_length=2, max_length=5000)
    category: str = Field(default="soil_health")
    author_name: Optional[str] = None
    author_email: Optional[str] = None
    author_location: Optional[str] = None
    image_url: Optional[str] = None


class PostResponse(BaseModel):
    id: str
    author_id: str
    user_id: str
    author_name: str
    author_email: Optional[str] = None
    author_location: Optional[str] = None
    author_avatar: Optional[str] = None
    title: str
    body: str
    content: str
    category: str
    image_url: Optional[str] = None
    likes_count: int = 0
    comments_count: int = 0
    liked_by_me: bool = False
    has_liked: bool = False
    comments: List[CommentResponse] = []
    created_at: str
