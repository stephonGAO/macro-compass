import asyncio
import csv

import httpx
import io
import math
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote
from xml.etree import ElementTree
from zipfile import ZipFile


FRED_GRAPH = 'https://fred.stlouisfed.org/graph/fredgraph.csv'
FRED_GROUPS = {
    '美债收益率': 'DGS3MO DGS1 DGS2 DGS5 DGS10 DGS30 DFII10 T10YIE T5YIFR',
    '政策利率与隔夜融资': 'DFEDTARL DFEDTARU EFFR IORB SOFR RRPONTSYD',
    '联储资产负债表与融资工具': 'WALCL WDTGAL WRBWFRBL WLCFLPCL RPONTSYD MMMFFAQ027S',
    '通胀与产出': 'CPIAUCSL CPIAUCNS CPILFESL CPILFENS PCEPI PCEPILFE GDPC1',
    '就业与失业金': 'PAYEMS UNRATE CES0500000003 ICSA CCSA',
    '货币与信用': 'M2SL M2REAL TOTBKCR TOTLL NFCI DRTSCILM BAMLH0A0HYM2 BAMLC0A0CM',
    '美国跨资产行情': 'SP500 NASDAQCOM VIXCLS DTWEXBGS DEXCHUS CBBTCUSD DCOILWTICO',
    '欧洲央行存款便利': 'ECBDFR',
}
FRED_OUTPUTS = {
    'WLCFLPCL': ('discountWindow', 1000), 'RPONTSYD': ('srfRepo', 1),
    'MMMFFAQ027S': ('mmfAum', 1000000), 'ECBDFR': ('ecbRate', 1),
}


def fred_csv(content):
    files = [content]
    if content.startswith(b'PK'):
        with ZipFile(io.BytesIO(content)) as archive:
            files = [archive.read(item) for item in archive.namelist() if item.lower().endswith('.csv')]
    rows = {}
    for body in files:
        table = csv.DictReader(io.StringIO(body.decode('utf-8-sig')))
        if not table.fieldnames or table.fieldnames[0].lower() not in {'observation_date', 'date'}:
            raise ValueError('FRED returned an unexpected CSV header')
        date_key, *keys = table.fieldnames
        for key in keys:
            rows.setdefault(key, [])
        for row in table:
            for key in keys:
                raw = row.get(key)
                if raw and raw.strip() not in {'.', 'NA'}:
                    rows[key].append([row[date_key], float(raw)])
    return rows


async def fetch_fred(client, keys, today):
    # Two years provide benchmarks for growth rates and allow recent revisions.
    start = (today - timedelta(days=780)).isoformat()
    async def download(wanted):
        response = await client.get(FRED_GRAPH, params={'id': ','.join(wanted), 'cosd': start, 'coed': today.isoformat()})
        response.raise_for_status()
        return fred_csv(response.content)
    try:
        observations = await download(keys)
    except Exception:
        if len(keys) == 1:
            raise
        # Some gateways block zipped multi-series downloads.
        observations = {}
    missing = []
    for key in keys:
        if observations.get(key):
            continue
        try:
            observations[key] = (await download([key])).get(key, [])
        except Exception:
            observations[key] = []
        if not observations[key]:
            missing.append(key)
    series = {}
    for key, rows in observations.items():
        label, divisor = FRED_OUTPUTS.get(key, (key, 1))
        if key in keys and rows:
            series[label] = [[day, value/divisor] for day,value in rows]
    if not series:
        raise ValueError('No FRED observations for '+', '.join(keys))
    return {'series': series, 'missing': missing}



TREASURY_DAILY_XML = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml'
TREASURY_NOMINAL = {'DGS3MO':'BC_3MONTH', 'DGS1':'BC_1YEAR', 'DGS2':'BC_2YEAR',
                    'DGS5':'BC_5YEAR','DGS10':'BC_10YEAR','DGS30':'BC_30YEAR'}
TREASURY_REAL = {'DFII10':'TC_10YEAR'}
CBOE_VIX_CSV = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv'


def treasury_xml(content, fields):
    document=ElementTree.fromstring(content)
    series={code:[] for code in fields}
    for node in document.findall('.//{*}properties'):
        values={element.tag.split('}')[-1]:element.text for element in node}
        stamp=(values.get('NEW_DATE') or '')[:10]
        if not stamp:
            continue
        for code,field in fields.items():
            raw=values.get(field)
            if raw and raw.upper() not in {'N/A','NA'}:
                series[code].append([stamp,float(raw)])
    return {code:rows for code,rows in series.items() if rows}


async def treasury_curve(client,today,real):
    data='daily_treasury_real_yield_curve' if real else 'daily_treasury_yield_curve'
    fields=TREASURY_REAL if real else TREASURY_NOMINAL
    months=(today, today.replace(day=1)-timedelta(days=1))
    for month in months:
        response=await client.get(TREASURY_DAILY_XML,
            params={'data':data,'field_tdr_date_value_month':month.strftime('%Y%m')})
        response.raise_for_status()
        series=treasury_xml(response.content,fields)
        if series:
            return series
    return {}


def cboe_vix_csv(body, earliest):
    rows=[]
    for row in csv.DictReader(io.StringIO(body.lstrip('\ufeff'))):
        if not row.get('DATE') or not row.get('CLOSE'):
            continue
        date_of_trade=datetime.strptime(row['DATE'],'%m/%d/%Y').date().isoformat()
        if date_of_trade>=earliest:
            rows.append([date_of_trade,float(row['CLOSE'])])
    return rows


async def cboe_vix(client,today):
    response=await client.get(CBOE_VIX_CSV)
    response.raise_for_status()
    return {'VIXCLS':cboe_vix_csv(response.text,(today-timedelta(days=180)).isoformat())}


async def fred_with_primary(client,keys,today,primary):
    base,*direct=await asyncio.gather(fetch_fred(client,keys,today),
        *(load(client,today) for _,load in primary), return_exceptions=True)
    series={} if isinstance(base,Exception) else base['series']
    omitted=[]
    for (name,_), result in zip(primary,direct):
        if isinstance(result,Exception) or not any(result.values()):
            omitted.append(name+'直连')
            continue
        for code,rows in result.items():
            if rows:
                merged={**dict(series.get(code,[])),**dict(rows)}
                series[code]=[[stamp,value] for stamp,value in sorted(merged.items())]
    missing=[key for key in keys if key not in series]+omitted
    if not series:
        raise ValueError('FRED 与原始发布源均未返回可用观测')
    return {'series':series,'missing':missing}


async def treasury_rates(client,today):
    async def nominal(client,today):
        return await treasury_curve(client,today,real=False)

    async def real(client,today):
        return await treasury_curve(client,today,real=True)

    return await fred_with_primary(client,FRED_GROUPS['美债收益率'].split(),today,
        [('美国财政部名义曲线',nominal),('美国财政部实际曲线',real)])


async def market_rates(client,today):
    return await fred_with_primary(client,FRED_GROUPS['美国跨资产行情'].split(),today,[('Cboe VIX',cboe_vix)])


def stamp(value):
    value = float(value)
    return datetime.fromtimestamp(value/1000 if value > 1e12 else value, timezone.utc).date().isoformat()


def epoch(day):
    return int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())


async def get_json(client, url, **params):
    result = await client.get(url, params=params)
    result.raise_for_status()
    return result.json()


async def yahoo(client, symbol, today):
    payload = await get_json(client, 'https://query1.finance.yahoo.com/v8/finance/chart/'+quote(symbol,safe=''),
        period1=epoch(today-timedelta(days=120)), period2=epoch(today+timedelta(days=1)), interval='1d',
        includeAdjustedClose='true')
    result = payload['chart']['result'][0]
    if result['meta']['symbol'] != symbol:
        raise ValueError(f'Unexpected symbol from Yahoo: {symbol}')
    return result


def moving_average(rows, size):
    return [[rows[i][0], round(sum(value for _,value in rows[i-size+1:i+1])/size, 4)]
            for i in range(size-1, len(rows))]


def amihud(payload):
    prices = payload['indicators']['quote'][0]
    adjusted = payload['indicators']['adjclose'][0]['adjclose']
    sessions = [(stamp(ts), close, price, volume) for ts,close,price,volume in
        zip(payload['timestamp'],prices['close'],adjusted,prices['volume'],strict=True)
        if close and price and volume and volume > 0]
    impacts = [[day, abs(price/before[2]-1)*10000/(close*volume/1e9)]
               for before,(day,close,price,volume) in zip(sessions,sessions[1:])]
    return moving_average(impacts,20)


async def etf_impact(client, today, symbol, key):
    return {'series': {key:amihud(await yahoo(client,symbol,today))}}


async def move_index(client,today):
    payload = await yahoo(client,'^MOVE',today)
    return {'series': {'moveIndex': [[stamp(day),value] for day,value in
        zip(payload['timestamp'],payload['indicators']['quote'][0]['close'],strict=True) if value is not None]}}


async def gold_spot(client,today):
    payload=await get_json(client,'https://api.gold-api.com/price/XAU')
    if payload.get('symbol')!='XAU' or payload.get('currency')!='USD':
        raise ValueError('Unexpected spot gold currency or instrument')
    observed=datetime.fromisoformat(payload['updatedAt'].replace('Z','+00:00')).date().isoformat()
    return {'series':{'goldSpot':[[observed,float(payload['price'])]]}}


async def defi(client,today,stable):
    url = 'https://stablecoins.llama.fi/stablecoincharts/all' if stable else 'https://api.llama.fi/v2/historicalChainTvl'
    reply = await get_json(client,url)
    rows=[]
    for item in reply:
        value=item.get('totalCirculatingUSD',{}).get('peggedUSD') if stable else item.get('tvl')
        if value is not None:
            rows.append([stamp(item['date']),round(float(value)/1e9,4)])
    return {'series': {'stableUsd' if stable else 'defiTvl':rows}}


async def sofr_tail(client,today):
    payload=await get_json(client,'https://markets.newyorkfed.org/api/rates/secured/sofr/search.json',
        startDate=(today-timedelta(days=180)).isoformat(),endDate=today.isoformat(),type='rate')
    rows=[[row['effectiveDate'],round((float(row['percentPercentile99'])-float(row['percentRate']))*100,2)]
          for row in payload['refRates'] if row.get('percentPercentile99') is not None]
    return {'series': {'sofrTail':rows}}


async def btc_impact(client,today):
    payload=await get_json(client,'https://data-api.binance.vision/api/v3/klines',symbol='BTCUSDT',interval='1d',limit=365)
    sessions=[(stamp(row[0]),float(row[4]),float(row[7])) for row in payload if stamp(row[0])<today.isoformat()]
    values=[[day,abs(close/prior[1]-1)*10000/(total/1e9)]
            for prior,(day,close,total) in zip(sessions,sessions[1:]) if prior[1]>0 and total>0]
    return {'series':{'btcImpact':moving_average(values,20)}}


async def deribit_dvol(client,today):
    fields=await get_json(client,'https://www.deribit.com/api/v2/public/get_volatility_index_data',
        currency='BTC',start_timestamp=epoch(today-timedelta(days=90))*1000,
        end_timestamp=epoch(today)*1000,resolution='86400')
    return {'series':{'btcDvol':[[stamp(row[0]),float(row[4])] for row in fields['result']['data']]}}


async def deribit_funding(client,today):
    fields=await get_json(client,'https://www.deribit.com/api/v2/public/get_funding_rate_history',
        instrument_name='BTC-PERPETUAL',start_timestamp=epoch(today-timedelta(days=23))*1000,end_timestamp=epoch(today)*1000)
    days={}
    for row in fields['result']:
        day=stamp(row['timestamp'])
        value=float(row['interest_8h'])
        if math.isfinite(value) and day<today.isoformat():
            days.setdefault(day,[]).append(value)
    daily=sorted([day,sum(values)/len(values)*3*365*100] for day,values in days.items())
    return {'series':{'btcFunding':moving_average(daily,7)}}


async def btc_open_interest(client,today):
    # The USD field measures total BTC futures and swaps on OKX.
    for attempt in range(3):
        try:
            payload=await get_json(client,'https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume',ccy='BTC',period='1D')
            break
        except (httpx.TransportError, httpx.HTTPStatusError) as error:
            if attempt==2 or isinstance(error,httpx.HTTPStatusError) and error.response.status_code not in (429,500,502,503,504):
                raise
            await asyncio.sleep(1+attempt)
    if payload['code'] != '0':
        raise ValueError('OKX contract statistics unavailable')
    return {'series':{'btcOi':[[stamp(row[0]),float(row[1])/1e9] for row in payload['data']]}}


async def euro_inflation(client,today):
    url='https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr'
    payload=await get_json(client,url,lang='en',freq='M',unit='RCH_A',coicop18='TOTAL',geo='EA21',lastTimePeriod='24')
    times=payload['dimension']['time']['category']['index']
    values=payload['value']
    rows=[[month+'-01',values[str(index)]] for month,index in times.items() if str(index) in values]
    if not rows:
        raise ValueError('No Eurostat EA21 HICP observations')
    return {'series':{'euCpi':rows},'links':{'eu':['Eurostat · EA21 HICP','https://ec.europa.eu/eurostat/databrowser/view/prc_hicp_minr/default/table?lang=en']}}


async def bis_policy(client,today,country,key):
    url='https://stats.bis.org/api/v1/data/BIS,WS_CBPOL,1.0/D.'+country
    reply=await client.get(url,params={'startPeriod':(today-timedelta(days=180)).isoformat(),'format':'csv'})
    reply.raise_for_status()
    rows=[]
    for row in csv.DictReader(io.StringIO(reply.text.lstrip('\ufeff'))):
        day,value=row.get('TIME_PERIOD'),row.get('OBS_VALUE')
        if day and value:
            rows.append([day,float(value)])
    if not rows:
        raise ValueError('No BIS policy-rate observations')
    return {'series':{key:rows}}
