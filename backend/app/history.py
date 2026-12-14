import calendar
from datetime import date


CURVE = 'DGS3MO DGS1 DGS2 DGS5 DGS10 DGS30'.split()
BALANCE = 'WALCL WRBWFRBL WDTGAL RRPONTSYD'.split()


def close_at(days, cutoff):
    return max((day for day in days if day <= cutoff), default=None)


def quarter_key(day):
    return f'{day.year} Q{(day.month - 1) // 3 + 1}'


def build_history(snapshot, today):
    history = {row['key']: dict(row) for row in snapshot['history']}
    raw = {key: dict(rows) for key, rows in snapshot['data'].items()}
    curves = set.intersection(*(set(raw[key]) for key in CURVE))
    balances = set.intersection(*(set(raw[key]) for key in BALANCE))
    policies = set(raw['DFEDTARU']) & set(raw['DFEDTARL'])

    def balance(stamp):
        assets, reserves, tga = (raw[key][stamp] / 100 for key in BALANCE[:3])
        rrp = raw['RRPONTSYD'][stamp] * 10
        proxy = assets - tga - rrp
        return dict(assets=assets, reserves=reserves, tga=tga, rrp=rrp, proxy=proxy, other=proxy-reserves)

    def inflation(key, start, cutoff, as_of):
        stamp = close_at(raw[key], cutoff) if as_of else cutoff[:8] + '01'
        if not stamp or stamp < start:
            return {'month': None, 'value': None}
        prev = f'{int(stamp[:4])-1}{stamp[4:]}'
        value = round((raw[key][stamp]/raw[key][prev]-1)*100, 1) if stamp in raw[key] and raw[key].get(prev) else None
        return {'month': stamp[:7], 'value': value}

    # Archived quarters remain intact. Rebuild the former snapshot and subsequent quarters.
    first = snapshot.get('history_live_from') or next((key for key,row in sorted(history.items()) if row['snapshot']), quarter_key(today))
    for key in sorted(set(history) | set(snapshot['fiscal'])):
        if key in history:
            history[key]['finance'] = {name:snapshot['fiscal'].get(key, {}).get(name) for name in ('estimate','actual','refunding')}
    for year in range(int(first[:4]), today.year+1):
        for q in range(1, 5):
            key = f'{year} Q{q}'
            start = date(year, 3*q-2, 1).isoformat()
            end = date(year, 3*q, calendar.monthrange(year, 3*q)[1]).isoformat()
            if key < first or start > today.isoformat():
                continue
            cutoff = min(end,today.isoformat())
            curve, flow, policy = (close_at(days,cutoff) for days in (curves,balances,policies))
            prior = max((stamp for stamp in balances if stamp<start),default=None)
            if not all((curve,flow,policy,prior)) or curve<start or flow<start:
                continue
            point, base=balance(flow),balance(prior)
            as_of = today.isoformat() <= end
            history[key] = {
                'key':key,'snapshot':as_of,'curve':{'date':curve,'values':[raw[k][curve] for k in CURVE]},
                'policy':{'date':policy,'lower':raw['DFEDTARL'][policy],'upper':raw['DFEDTARU'][policy]},
                'inflation':{'cpi':inflation('CPIAUCNS',start,cutoff,as_of),'core':inflation('PCEPILFE',start,cutoff,as_of)},
                'finance':{name:snapshot['fiscal'].get(key,{}).get(name) for name in ('estimate','actual','refunding')},
                'liquidity':{'date':flow,'priorDate':prior,**point,'delta':{k:round(v-base[k],5) for k,v in point.items()}},
            }
    return list(dict(sorted(history.items())).values())
