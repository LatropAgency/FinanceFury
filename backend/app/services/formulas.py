from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

ZERO = Decimal("0")

# Excel cell refs like $F29 are treated as the capital as-of date.
_CELL_REF = re.compile(r"^\$?[A-Za-z]+\d+$")
_DATE_LITERAL = re.compile(
    r'^"(?P<body>\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})"$'
)


class FormulaError(ValueError):
    """Raised when a receivable/account formula cannot be evaluated."""


@dataclass
class _Tok:
    kind: str
    value: str


def _parse_date_literal(raw: str) -> date:
    body = raw.strip().strip('"').replace("/", ".").replace("-", ".")
    parts = body.split(".")
    if len(parts) != 3:
        raise FormulaError(f"Invalid date literal: {raw}")
    year, month, day = (int(parts[0]), int(parts[1]), int(parts[2]))
    return date(year, month, day)


def _excel_fv(
    rate: Decimal,
    nper: Decimal,
    pmt: Decimal,
    pv: Decimal = ZERO,
    typ: Decimal = ZERO,
) -> Decimal:
    """Excel FV(rate, nper, pmt, pv, type)."""
    typ_i = 1 if typ else 0
    if rate == 0:
        return -(pv + pmt * nper)
    growth = (Decimal("1") + rate) ** nper
    return -(pv * growth + pmt * (Decimal("1") + rate * typ_i) * (growth - Decimal("1")) / rate)


def _excel_days(end: date, start: date) -> Decimal:
    return Decimal((end - start).days)


def evaluate_formula(expression: str, *, as_of: date) -> Decimal:
    """
    Evaluate a small Excel-like formula used for receivable valuation.

    Supported:
      БС / FV(rate; nper; pmt; pv; type)
      ДНЕЙ / DAYS(end; start)
      ASOF / $ASOF / TODAY / cell refs like $F29  → as_of date
      date literals "YYYY.MM.DD" / "YYYY-MM-DD"
      arithmetic + - * / and percent (10% → 0.1)
      argument separators `;` or `,`
    """
    text = (expression or "").strip()
    if not text:
        raise FormulaError("Empty formula")
    if text.startswith("="):
        text = text[1:].strip()

    tokens = _tokenize(text)
    parser = _Parser(tokens, as_of=as_of)
    value = parser.parse_expression()
    if parser.pos != len(tokens):
        raise FormulaError(f"Unexpected token near: {tokens[parser.pos].value}")
    if not isinstance(value, Decimal):
        raise FormulaError("Formula must evaluate to a number")
    return value


def validate_formula(expression: str, *, as_of: date | None = None) -> Decimal:
    return evaluate_formula(expression, as_of=as_of or date.today())


def _tokenize(text: str) -> list[_Tok]:
    tokens: list[_Tok] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch.isspace():
            i += 1
            continue
        if ch in "+-*/()%;,":
            tokens.append(_Tok("sym", ch))
            i += 1
            continue
        if ch == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 1
            if j >= n:
                raise FormulaError("Unterminated string literal")
            tokens.append(_Tok("str", text[i : j + 1]))
            i = j + 1
            continue
        if ch.isdigit() or (ch == "." and i + 1 < n and text[i + 1].isdigit()):
            j = i + 1
            while j < n and (text[j].isdigit() or text[j] == "."):
                j += 1
            tokens.append(_Tok("num", text[i:j]))
            i = j
            continue
        if ch.isalpha() or ch == "$" or ch == "_":
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] in "$_."):
                j += 1
            tokens.append(_Tok("id", text[i:j]))
            i = j
            continue
        raise FormulaError(f"Unexpected character: {ch}")
    return tokens


class _Parser:
    def __init__(self, tokens: list[_Tok], *, as_of: date) -> None:
        self.tokens = tokens
        self.pos = 0
        self.as_of = as_of

    def peek(self) -> _Tok | None:
        if self.pos >= len(self.tokens):
            return None
        return self.tokens[self.pos]

    def consume(self, kind: str | None = None, value: str | None = None) -> _Tok:
        tok = self.peek()
        if tok is None:
            raise FormulaError("Unexpected end of formula")
        if kind is not None and tok.kind != kind:
            raise FormulaError(f"Expected {kind}, got {tok.value}")
        if value is not None and tok.value != value:
            raise FormulaError(f"Expected {value}, got {tok.value}")
        self.pos += 1
        return tok

    def match_sym(self, *values: str) -> bool:
        tok = self.peek()
        if tok and tok.kind == "sym" and tok.value in values:
            self.pos += 1
            return True
        return False

    def parse_expression(self) -> Decimal | date:
        return self._parse_add()

    def _parse_add(self) -> Decimal | date:
        left = self._parse_mul()
        while True:
            if self.match_sym("+"):
                right = self._parse_mul()
                left = self._as_number(left) + self._as_number(right)
            elif self.match_sym("-"):
                right = self._parse_mul()
                left = self._as_number(left) - self._as_number(right)
            else:
                break
        return left

    def _parse_mul(self) -> Decimal | date:
        left = self._parse_unary()
        while True:
            if self.match_sym("*"):
                right = self._parse_unary()
                left = self._as_number(left) * self._as_number(right)
            elif self.match_sym("/"):
                right = self._parse_unary()
                denom = self._as_number(right)
                if denom == 0:
                    raise FormulaError("Division by zero")
                left = self._as_number(left) / denom
            else:
                break
        return left

    def _parse_unary(self) -> Decimal | date:
        if self.match_sym("+"):
            return self._as_number(self._parse_unary())
        if self.match_sym("-"):
            return -self._as_number(self._parse_unary())
        return self._parse_postfix()

    def _parse_postfix(self) -> Decimal | date:
        value = self._parse_primary()
        if self.match_sym("%"):
            return self._as_number(value) / Decimal("100")
        return value

    def _parse_primary(self) -> Decimal | date:
        tok = self.peek()
        if tok is None:
            raise FormulaError("Unexpected end of formula")

        if tok.kind == "num":
            self.pos += 1
            try:
                return Decimal(tok.value)
            except InvalidOperation as exc:
                raise FormulaError(f"Invalid number: {tok.value}") from exc

        if tok.kind == "str":
            self.pos += 1
            if not _DATE_LITERAL.match(tok.value):
                raise FormulaError(f"Unsupported string literal: {tok.value}")
            return _parse_date_literal(tok.value)

        if tok.kind == "id":
            name = tok.value
            self.pos += 1
            if self.match_sym("("):
                return self._call_function(name)
            return self._resolve_identifier(name)

        if self.match_sym("("):
            value = self.parse_expression()
            self.consume("sym", ")")
            return value

        raise FormulaError(f"Unexpected token: {tok.value}")

    def _resolve_identifier(self, name: str) -> date:
        key = name.upper()
        if key in {"ASOF", "$ASOF", "TODAY", "СЕГОДНЯ"} or _CELL_REF.match(name):
            return self.as_of
        raise FormulaError(f"Unknown identifier: {name}")

    def _call_function(self, name: str) -> Decimal:
        args = self._parse_args()
        key = name.upper()
        if key in {"БС", "FV", "BS"}:
            return self._call_fv(args)
        if key in {"ДНЕЙ", "DAYS", "DAY"}:
            return self._call_days(args)
        raise FormulaError(f"Unknown function: {name}")

    def _parse_args(self) -> list[Decimal | date]:
        args: list[Decimal | date] = []
        if self.match_sym(")"):
            return args
        while True:
            args.append(self.parse_expression())
            if self.match_sym(";") or self.match_sym(","):
                continue
            self.consume("sym", ")")
            break
        return args

    def _call_fv(self, args: list[Decimal | date]) -> Decimal:
        if len(args) < 3 or len(args) > 5:
            raise FormulaError("БС/FV expects 3 to 5 arguments")
        rate = self._as_number(args[0])
        nper = self._as_number(args[1])
        pmt = self._as_number(args[2])
        pv = self._as_number(args[3]) if len(args) > 3 else ZERO
        typ = self._as_number(args[4]) if len(args) > 4 else ZERO
        return _excel_fv(rate, nper, pmt, pv, typ)

    def _call_days(self, args: list[Decimal | date]) -> Decimal:
        if len(args) != 2:
            raise FormulaError("DAYS expects 2 arguments")
        end = self._as_date(args[0])
        start = self._as_date(args[1])
        return _excel_days(end, start)

    @staticmethod
    def _as_number(value: Decimal | date) -> Decimal:
        if isinstance(value, date):
            raise FormulaError("Expected a number, got a date")
        return value

    @staticmethod
    def _as_date(value: Decimal | date) -> date:
        if isinstance(value, date) and not isinstance(value, datetime):
            return value
        raise FormulaError("Expected a date")
