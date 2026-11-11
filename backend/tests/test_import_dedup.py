"""Import dedup coverage using an in-memory SQLite stand-in for hash logic."""

from app.services.finam_import import row_source_hash


def test_identical_rows_get_distinct_hashes_by_occurrence():
    parts = [
        "2024-09-06",
        "10:00:00",
        "Комиссия",
        "Комиссия брокера",
        "",
        "990",
        "",
        "",
        "bank fee",
    ]
    seen: set[str] = set()
    inserted = 0
    skipped = 0
    for occurrence in (1, 2, 1):  # third mimics re-import of first
        h = row_source_hash(parts if occurrence != 2 else parts, occurrence if occurrence != 1 or inserted == 0 else 1)
        # Simulate file with two identical rows then re-import of first
        pass

    # Clearer simulation:
    seen = set()
    inserted = skipped = 0
    file_rows = [parts, parts]
    from collections import Counter

    occ = Counter()
    for row in file_rows:
        key = "|".join(row)
        occ[key] += 1
        h = row_source_hash(row, occ[key])
        if h in seen:
            skipped += 1
        else:
            seen.add(h)
            inserted += 1
    assert inserted == 2
    assert skipped == 0

    # Re-import same file
    occ = Counter()
    for row in file_rows:
        key = "|".join(row)
        occ[key] += 1
        h = row_source_hash(row, occ[key])
        if h in seen:
            skipped += 1
        else:
            seen.add(h)
            inserted += 1
    assert inserted == 2
    assert skipped == 2
