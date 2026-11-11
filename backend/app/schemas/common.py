from decimal import Decimal

from pydantic import BaseModel, ConfigDict


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageOut(BaseModel):
    message: str


class PaginatedMeta(BaseModel):
    total: int
    page: int
    page_size: int


class Money(BaseModel):
    amount: Decimal
    currency: str
