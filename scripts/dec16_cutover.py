"""Builds the explicit 16 December cutover from the audited workbook only."""
import hashlib
import json
import pathlib
import re

from scripts.dec16 import BOOK, preview

PIN = "9f39b8ad0a4e4e50aa21772e7ae6e4fea9ebd79147c06ecf1c21d0bf5df75963"


def quote(text):
    return "'" + str(text).replace("'", "''") + "'"


def model():
    """The reviewed rows, without printing any workbook contents."""
    assert hashlib.sha256(BOOK.read_bytes()).hexdigest() == PIN
    rows = preview()
    assert len(rows) == 216 and len({r["sku"] for r in rows}) == 215
    assert sum(r["qty"] for r in rows) == 5077
    assert sum(r["qty"] for r in rows if r["qty"] == 0) == 0
    assert sum(r["qty"] == 0 for r in rows) == 51
    assert sum(not r["part"] for r in rows) == 7
    types = []
    for row in sorted(rows, key=lambda item: item["rank"]):
        if row["category"] not in types:
            types.append(row["category"])
    assert types[:2] == ["ສາຍຄໍ", "ສາຍແຂນ"] and len(types) == 7
    case7 = [(r["name"], r["qty"]) for r in rows if r["desk"] == "MM-D07"]
    assert len(case7) == 7 and sum(qty for _, qty in case7) == 538
    return rows, types, case7


def build():
    rows, types, case7 = model()
    source = ",\n".join(
        "(%s,%d,%s,%s,%s,%d,%s,%s,%s,%d)"
        % (
            quote(r["desk"]), r["line"], quote(r["sku"]), quote(r["name"]), quote(r["category"]),
            r["rank"], quote(r["note"]) if r["note"] else "null",
            quote(json.dumps(r["part"], ensure_ascii=False, separators=(",", ":"))) if r["part"] else "null",
            r["grams"] if r["grams"] else "null", r["qty"],
        )
        for r in rows
    )
    case7_values = ",".join(f"({quote(name)},{qty})" for name, qty in case7)
    text = pathlib.Path("supabase/reset/dec16-live-cutover.template.sql").read_text(encoding="utf8")
    text = text.replace("/*SOURCE_ROWS*/", source).replace("/*CASE7_PAIRS*/", case7_values)
    text = re.sub(r"qty int\) on commit drop;\n\s*insert into kpv_ts", "qty int) on commit drop;\n  insert into kpv_ts", text)
    target = pathlib.Path(".wrangler/dec16-live-cutover.sql")
    target.parent.mkdir(exist_ok=True)
    target.write_text(text, encoding="utf8")
    print(len(rows), len(case7), sum(qty for _, qty in case7), types, hashlib.sha256(target.read_bytes()).hexdigest())
    pathlib.Path(".wrangler/cutover-model.json").write_text(
        json.dumps({"rows": 216, "unique": 215, "pcs": 5077, "case7": 538, "types": types}, ensure_ascii=False),
        encoding="utf8",
    )


if __name__ == "__main__":
    build()
