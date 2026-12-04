# Every column a live Dune card draws must exist in our dataset of the same name.
# Reads the board definition saved in parity/dune-board-2026-12-04 (restore.py --save, 2026-12-04).
import json, glob, os
here = os.path.dirname(__file__)
data = json.load(open(os.path.join(here, '../data/data.json')))['datasets']
board = os.path.join(here, 'dune-board-2026-12-04')
qname = {json.load(open(f))['query_id']: json.load(open(f))['name'] for f in glob.glob(board + '/queries/*.json')}
placed = {w['visualization_id'] for w in json.load(open(board + '/dashboard.json'))['visualization_widgets']}
bad = 0
for f in sorted(glob.glob(board + '/viz/*.json')):
    v = json.load(open(f))
    if v['id'] not in placed: continue
    o, q = v['options'], qname[v['query_id']]
    cols = set(o.get('columnMapping', {})) | {o[k] for k in ('counterColName', 'rowNumber') if isinstance(o.get(k), str)}
    cols |= {c['name'] for c in o.get('columns', []) if isinstance(c, dict) and c.get('isHidden') is not True and 'name' in c}
    rows = data.get(q, {}).get('rows') or []
    have = set(rows[0]) if rows else set()
    missing = sorted(c for c in cols if c not in have)
    if missing or q not in data: bad += 1; print(f"MISSING  {v['name']} ({q}): {missing or 'whole dataset'}")
print(f"{len(placed)} cards checked, {bad} with missing columns")
