import copy
import json
import math
import sqlite3
from datetime import date
from pathlib import Path


def merge_rows(existing, incoming, through):
    values = dict(existing)
    accepted = 0
    for stamp, value in incoming:
        try:
            valid_date = date.fromisoformat(stamp).isoformat() == stamp
        except (ValueError, TypeError):
            valid_date = False
        if valid_date and stamp <= through and type(value) in (int, float) and math.isfinite(value):
            values[stamp] = value
            accepted += 1
    return sorted([stamp, value] for stamp, value in values.items()), accepted


def merge_release_dates(existing, updates, through):
    for group, rows in updates.items():
        stored = existing.setdefault(group, {})
        for reference, record in rows.items():
            published = record['date']
            if (date.fromisoformat(reference).isoformat() != reference or
                    date.fromisoformat(published).isoformat() != published or not reference <= published <= through):
                continue
            previous = stored.get(reference)
            if previous is None or published < previous['date']:
                stored[reference] = record


def merge_patch(snapshot, patch, through):
    # Some series appear in two UI sections and use the same provider values.
    result = copy.deepcopy(snapshot)
    counts = {}
    latest = {}
    added = set()
    revised = set()
    for series, rows in patch.get('series', {}).items():
        accepted, count = merge_rows([], rows, through)
        if not count:
            continue
        for group in ('data', 'liquidity', 'extras'):
            if series not in result[group]:
                continue
            old = dict(result[group][series])
            for stamp,value in accepted:
                if stamp not in old:
                    added.add((series,stamp))
                elif old[stamp]!=value:
                    revised.add((series,stamp))
            combined = {**old,**dict(accepted)}
            result[group][series] = [[stamp,value] for stamp,value in sorted(combined.items())]
            counts[series] = len(accepted)
            latest[series] = max(latest.get(series,''), result[group][series][-1][0])
    for name, updates in patch.get('fiscal', {}).items():
        quarter = result['fiscal'].setdefault(name, {})
        for kind, record in updates.items():
            old = quarter.get(kind)
            if kind == 'prior' or not old or record['date'] >= old['date']:
                quarter[kind] = record
    for group in ('calendar', 'links'):
        result[group].update(patch.get(group, {}))
    if patch.get('release_dates'):
        merge_release_dates(result.setdefault('release_dates', {}), patch['release_dates'], through)
    fiscal_dates = [record['date'] for rows in patch.get('fiscal', {}).values()
                    for kind,record in rows.items() if kind!='prior' and record]
    if fiscal_dates:
        latest['公告日期'] = max(fiscal_dates)
    changes = {'added':len(added), 'revised':len(revised-added),
               'metadata_changed':any(result.get(key)!=snapshot.get(key) for key in ('fiscal','calendar','release_dates'))}
    return result, counts, latest, changes


class Store:
    def __init__(self, path: Path, seed: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(path)
        self.connection.execute('PRAGMA journal_mode=WAL')
        self.connection.execute('CREATE TABLE IF NOT EXISTS dashboard (id INTEGER PRIMARY KEY CHECK(id=1), snapshot TEXT NOT NULL, status TEXT NOT NULL)')
        defaults=json.loads(seed.read_text(encoding='utf-8'))
        releases=seed.with_name('releases.json')
        if releases.is_file():
            defaults['release_dates']=json.loads(releases.read_text(encoding='utf-8'))
        present=self.connection.execute('SELECT snapshot,status FROM dashboard WHERE id=1').fetchone()
        if not present:
            self.connection.execute('INSERT INTO dashboard VALUES (1, ?, ?)',(json.dumps(defaults,ensure_ascii=False,separators=(',',':')),'{}'))
        else:
            current=json.loads(present[0])
            amended={**defaults,**current}
            if defaults.get('release_dates'):
                amended['release_dates']=copy.deepcopy(defaults['release_dates'])
                merge_release_dates(amended['release_dates'],current.get('release_dates',{}),date.max.isoformat())
            for section in ('data','liquidity','extras'):
                amended[section]={**defaults[section],**current[section]}
            if amended!=current:
                self.connection.execute('UPDATE dashboard SET snapshot=? WHERE id=1',
                    (json.dumps(amended,ensure_ascii=False,separators=(',',':')),))
        self.connection.commit()

    def load(self):
        row = self.connection.execute('SELECT snapshot,status FROM dashboard WHERE id=1').fetchone()
        return tuple(json.loads(value) for value in row)

    def save(self, snapshot, status):
        with self.connection:
            self.connection.execute('UPDATE dashboard SET snapshot=?,status=? WHERE id=1', (
                json.dumps(snapshot, ensure_ascii=False, separators=(',', ':'), allow_nan=False),
                json.dumps(status, ensure_ascii=False, separators=(',', ':'), allow_nan=False),
            ))
