import re
from typing import Optional
from pydantic import BaseModel, Field, field_validator


class FarmerProfileSetupRequest(BaseModel):
    user_identifier: Optional[str] = None
    full_name: str = Field(..., min_length=2, max_length=120)
    mobile_number: str = Field(..., min_length=10, max_length=16)
    place_village: str = Field(..., min_length=2, max_length=120)
    district: str = Field(..., min_length=2, max_length=120)
    state: str = Field(..., min_length=2, max_length=120)
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    farm_area_acres: float = Field(..., gt=0.0, le=100000.0)
    soil_type: str = Field(..., min_length=2, max_length=80)
    primary_crop: str = Field(..., min_length=2, max_length=80)
    irrigation_type: str = Field(..., min_length=2, max_length=80)
    role: str = Field(default="farmer", max_length=40)
    preferred_lang: str = Field(default="en", max_length=10)

    @field_validator("mobile_number")
    @classmethod
    def validate_indian_mobile(cls, v: str) -> str:
        digits = re.sub(r"\D", "", v or "")
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        elif len(digits) == 11 and digits.startswith("0"):
            digits = digits[1:]
        if not re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Enter a valid 10-digit Indian mobile number.")
        return digits


class FarmerProfileResponse(BaseModel):
    user_identifier: str
    full_name: str = ""
    mobile_number: str = ""
    place_village: str = ""
    district: str = ""
    state: str = ""
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    farm_area_acres: float = 0.0
    soil_type: str = ""
    primary_crop: str = ""
    irrigation_type: str = ""
    role: str = "farmer"
    preferred_lang: str = "en"
    profile_completed: bool = False
    updated_at: Optional[str] = None

