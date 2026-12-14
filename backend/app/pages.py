import re
from calendar import month_name
from datetime import date, datetime, time, timedelta
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup
from icalendar import Calendar

ADP = 'https://mediacenter.adp.com/workforce-data-releases'
TREASURY = 'https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/most-recent-quarterly-refunding-documents'
NBS = 'https://www.stats.gov.cn/english/PressRelease/'
BLS = 'https://www.bls.gov/schedule/news_release/bls.ics'
BEA = 'https://www.bea.gov/news/schedule'
FOMC = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
NEW_YORK = ZoneInfo('America/New_York')
SHANGHAI = ZoneInfo('Asia/Shanghai')
MONTHS = {name.lower():i for i,name in enumerate(month_name) if name}
USD = r'\$([\d,.]+)\s+(billion|trillion)'


def clean(value):
    return ' '.join(value.split())


async def page(client, url):
    response=await client.get(url)
    response.raise_for_status()
    return BeautifulSoup(response.content,'html.parser')


def official_links(soup, base, label, path=None):
    result=[]
    for anchor in soup.find_all('a',href=True):
        caption=clean(anchor.get_text(' ',strip=True))
        url=urljoin(base,anchor['href'])
        parts=urlparse(url)
        if (label.search(caption) and parts.scheme=='https' and parts.netloc==urlparse(base).netloc
                and (not path or path.search(parts.path)) and url not in result):
            result.append(url)
    return result


def adp_rows(soup):
    rows=[]
    for row in soup.select('table tr'):
        cells=[clean(cell.get_text(' ',strip=True)) for cell in row.select('td')]
        if len(cells)<2 or not re.fullmatch(r'\d{1,2}/\d{1,2}/\d{4}',cells[0]):
            continue
        amount=cells[1].replace(',','').replace('−','-').replace('+','')
        if re.fullmatch(r'-?\d+',amount):
            rows.append([datetime.strptime(cells[0],'%m/%d/%Y').date().isoformat(),int(amount)])
    if not rows:
        raise ValueError('ADP weekly table missing')
    return sorted(rows)


async def adp(client,today):
    archive=await page(client,ADP)
    links=official_links(archive,ADP,re.compile('National Employment Report Preliminary Estimate',re.I))
    for url in links[:4]:
        try:
            rows=adp_rows(await page(client,url))
        except ValueError:
            continue
        if max(day for day,_ in rows)<=today.isoformat():
            return {'series':{'ADP_NER_PULSE':rows},'links':{'adp':['ADP · NER Pulse',url]}}
    raise ValueError('No usable ADP weekly announcement')


def treasury_date(soup):
    for node in soup.select('time,.field--name-field-news-date,.field--name-field-release-date'):
        text=clean(node.get_text(' ',strip=True))
        try:
            return datetime.strptime(text,'%B %d, %Y').date().isoformat()
        except ValueError:
            continue
    raise ValueError('Missing Treasury release date')


def amount(number,unit):
    return round(float(number.replace(',',''))*(10000 if unit.lower()=='trillion' else 10),3)


def financing_rows(soup,url):
    released=treasury_date(soup)
    result={}
    pattern=re.compile(r'During the (\w+)\s*[-–—]\s*(\w+) (\d{4}) quarter,\s*Treasury\s+(expects to borrow|expects to pay down|borrowed|paid down)\s+'+USD,re.I)
    for node in (soup.find('main') or soup).select('p,li'):
        line=clean(node.get_text(' ',strip=True))
        found=pattern.search(line)
        if not found:
            continue
        start,end,year,verb,debt,unit=found.groups()
        start_month=MONTHS.get(start.lower(),0)
        if start_month not in (1,4,7,10) or MONTHS.get(end.lower())!=start_month+2:
            continue
        cash=re.search(r'cash balance of\s+'+USD,line,re.I)
        if not cash:
            continue
        kind='estimate' if 'expects' in verb.lower() else 'actual'
        key=f'{year} Q{(start_month+2)//3}'
        new={'amount':amount(debt,unit)*(-1 if 'down' in verb.lower() else 1),'cash':amount(*cash.groups()),'date':released,'url':url}
        old=re.search(r'Treasury (?:estimated borrowing of|expected to borrow)\s+'+USD,line[found.end():],re.I)
        result.setdefault(key,{})[kind]=new
        if old:
            result[key]['prior']=amount(*old.groups())
        revision=re.search(r'borrowing estimate is\s+'+USD+r'\s+(lower|higher) than',line,re.I)
        if revision and kind=='estimate':
            delta=amount(*revision.groups()[:2])
            result[key]['prior']=new['amount']+(delta if revision[3].lower()=='lower' else -delta)
    if not result:
        raise ValueError('No Treasury quarterly borrowing disclosures')
    return result


async def treasury_finance(client,today):
    index=await page(client,TREASURY)
    links=official_links(index,TREASURY,re.compile(r'^Financing Estimates',re.I),re.compile(r'^/news/press-releases/'))
    if not links:
        raise ValueError('Treasury financing release link missing')
    url=links[0]
    fiscal=financing_rows(await page(client,url),url)
    if any(value['date']>today.isoformat() for row in fiscal.values() for key,value in row.items() if key!='prior'):
        raise ValueError('Treasury release dated in the future')
    return {'fiscal':fiscal,'links':{'qra':['美国财政部 · 市场化借款估算',url]}}


async def treasury_refunding(client,today):
    index=await page(client,TREASURY)
    links=official_links(index,TREASURY,re.compile(r'^Policy Statement',re.I),re.compile(r'^/news/press-releases/'))
    if not links:
        raise ValueError('Treasury refunding statement link missing')
    url=links[0]
    content=await page(client,url)
    day=treasury_date(content)
    if day>today.isoformat():
        raise ValueError('Treasury statement dated in the future')
    text=clean((content.find('main') or content).get_text(' ',strip=True))
    match=re.search(r'is offering\s+'+USD+r'\s+of Treasury securities to refund approximately\s+'+USD,text,re.I)
    if not match:
        raise ValueError('Treasury refunding amounts not found')
    total=amount(*match.groups()[:2])
    matures=amount(*match.groups()[2:])
    stamp=date.fromisoformat(day)
    key=f'{stamp.year} Q{(stamp.month-1)//3+1}'
    return {'fiscal':{key:{'refunding':{'amount':total,'matures':matures,'cash':round(total-matures,3),'date':day,'url':url}}},
            'links':{'refund':['美国财政部 · 再融资公告',url]}}


def china_reading(soup):
    title=next((node.get_text(' ',strip=True) for node in soup.select('h1,h2,title') if 'Consumer Price Index in' in node.get_text()),'')
    period=re.search(r'Consumer Price Index in (\w+) (\d{4})',title,re.I)
    if not period or period[1].lower() not in MONTHS:
        raise ValueError('China CPI reference month missing')
    for row in soup.select('tr'):
        cells=[clean(c.get_text(' ',strip=True)) for c in row.select('td')]
        if len(cells)>=3 and cells[0]=='Consumer Price Index':
            return [f'{period[2]}-{MONTHS[period[1].lower()]:02d}-01',float(cells[2].replace('−','-'))]
    text=clean(soup.get_text(' ',strip=True))
    found=re.search(r'Consumer Price Index\s*\(CPI\)\s+(increased|decreased) by ([\d.]+)% year on year',text,re.I)
    if not found:
        if not re.search(r'Consumer Price Index\s*\(CPI\)\s+(?:was |remained )unchanged year on year',text,re.I):
            raise ValueError('China CPI annual change missing')
        value=0
    else:
        value=float(found[2])*(-1 if found[1].lower()=='decreased' else 1)
    return [f'{period[2]}-{MONTHS[period[1].lower()]:02d}-01',value]


async def china_cpi(client,today):
    listing=await page(client,NBS)
    links=official_links(listing,NBS,re.compile(r'^(?:\d+\.\s*)?Consumer Price Index in \w+ \d{4}$',re.I),re.compile(r'/PressRelease/'))
    if not links:
        raise ValueError('NBS CPI release link missing')
    row=china_reading(await page(client,links[0]))
    return {'series':{'cnCpi':[row]},'links':{'cn':['中国国家统计局 · CPI',links[0]]}}


def calendar_record(prefix, stamp, name, agency, link, kind, today):
    if isinstance(stamp,date) and not isinstance(stamp,datetime):
        stamp=datetime.combine(stamp,time(8,30),tzinfo=NEW_YORK)
    if stamp.tzinfo is None:
        stamp=stamp.replace(tzinfo=NEW_YORK)
    local=stamp.astimezone(SHANGHAI)
    if not today-timedelta(days=70)<=local.date()<=today+timedelta(days=160):
        return None
    key=prefix+'-'+kind+'-'+local.date().isoformat()
    return key,{'id':key,'date':local.date().isoformat(),'time':local.strftime('%H:%M'),'name':name,'agency':agency,
                'result':'官方排程，可打开原始发布页面','links':[[agency,link]]}


def calendar_patch(prefix, events):
    data=dict(event for event in events if event)
    if not data:
        raise ValueError('No calendar events found in the supported window')
    return {'calendar':{prefix:list(data.values())}}


async def bls_calendar(client,today):
    response=await client.get(BLS)
    response.raise_for_status()
    items=[]
    for event in Calendar.from_ical(response.content).walk('VEVENT'):
        title=str(event.get('summary',''))
        if 'Consumer Price Index' in title:
            kind,name,url='cpi','美国 CPI','https://www.bls.gov/schedule/news_release/cpi.htm'
        elif 'Employment Situation' in title:
            kind,name,url='jobs','美国就业报告','https://www.bls.gov/schedule/news_release/empsit.htm'
        else:
            continue
        items.append(calendar_record('bls',event.decoded('dtstart'),name,'美国劳工统计局',url,kind,today))
    return calendar_patch('bls',items)


def bea_rows(soup,today):
    items=[]
    format_day=re.compile(r'\b('+'|'.join(month_name[1:])+r')\s+(\d{1,2})(?:,\s*(\d{4}))?',re.I)
    for row in soup.select('tr'):
        text=clean(row.get_text(' ',strip=True))
        if 'Personal Income and Outlays' in text:
            name,kind='美国 PCE 与个人收入','pce'
        elif 'Gross Domestic Product' in text:
            name,kind='美国 GDP','gdp'
        else:
            continue
        text_date=format_day.search(text)
        time_node=row.select_one('time[datetime]')
        if time_node:
            stamp=datetime.fromisoformat(time_node['datetime'].replace('Z','+00:00'))
        elif text_date:
            label,day,year=text_date.groups()
            month=MONTHS[label.lower()]
            # Calendar tables can omit the year where it is shown in the page heading.
            period=next((n.get_text(' ',strip=True) for n in soup.select('h1,h2,caption') if re.search(r'20\d{2}',n.get_text())),'')
            page_year=re.search(r'20\d{2}',period)
            year=int(year) if year else int(page_year[0]) if page_year else today.year
            clock=re.search(r'(\d{1,2}):(\d\d)\s*(AM|PM)?',text,re.I)
            hour=int(clock[1]) if clock else 8
            if clock and clock[3]:
                hour=hour%12+(12 if clock[3].lower()=='pm' else 0)
            stamp=datetime(year,month,int(day),hour,int(clock[2]) if clock else 30,tzinfo=NEW_YORK)
        else:
            continue
        link=next((url for a in row.find_all('a',href=True) if (url:=urljoin(BEA,a['href'])).startswith('https://www.bea.gov/')),BEA)
        items.append(calendar_record('bea',stamp,name,'美国经济分析局',link,kind,today))
    return items


async def bea_calendar(client,today):
    items=bea_rows(await page(client,BEA),today)
    if today.month>=9:
        try:
            items.extend(bea_rows(await page(client,BEA+'/next-year'),date(today.year+1,1,1)))
        except Exception:
            if not any(items):
                raise
    return calendar_patch('bea',items)


def fomc_rows(soup,today):
    items=[]
    for panel in soup.select('.panel,.panel-default'):
        heading=panel.select_one('.panel-heading')
        year=re.search(r'\b(20\d{2})\b',heading.get_text() if heading else '')
        if not year:
            continue
        for node in panel.select('.fomc-meeting'):
            month_node=node.select_one('.fomc-meeting__month')
            day_node=node.select_one('.fomc-meeting__date')
            if not month_node or not day_node:
                continue
            tag=re.findall(r'[A-Za-z]+',month_node.get_text())
            day_parts=re.findall(r'\d+',day_node.get_text())
            if not tag or not day_parts:
                continue
            month=next((index for name,index in MONTHS.items() if name.startswith(tag[-1].lower())),None)
            if not month:
                continue
            release=datetime(int(year[1]),month,int(day_parts[-1]),14,tzinfo=NEW_YORK)
            links=official_links(node,FOMC,re.compile('Statement',re.I),re.compile('monetary'))
            items.append(calendar_record('fomc',release,'美联储 FOMC 会议决议','美联储',links[0] if links else FOMC,'decision',today))
    return items


async def fomc_calendar(client,today):
    return calendar_patch('fomc',fomc_rows(await page(client,FOMC),today))
