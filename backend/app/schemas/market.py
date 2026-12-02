from typing import List, Optional
from pydantic import BaseModel


class MarketPriceRecord(BaseModel):
    id: Optional[str] = None
    commodity: str
    variety: str = "Common"
    mandi_name: str
    district: str
    state: str
    min_price: float
    max_price: float
    modal_price: float
    unit: str = "INR / Quintal"
    price_date: str
    is_live: bool = True
    source: str = "Agmarknet (Directorate of Marketing & Inspection, GoI)"


class PriceTrendPoint(BaseModel):
    date: str
    modal_price: float


class CommodityAnalysis(BaseModel):
    commodity: str
    state: str = ""
    district: str = ""
    city: str = ""
    current_modal_price: float
    latest_price_date: str = ""
    weekly_change_pct: float = 0.0
    trend_direction: str = "stable"
    source_status: str = "Live Agmarknet Feed"
    records: List[MarketPriceRecord] = []
    price_history: List[PriceTrendPoint] = []
    is_live: bool = True
    empty_reason: Optional[str] = None
