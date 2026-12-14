import asyncio
import re
from calendar import month_abbr, month_name
from datetime import date, datetime
from urllib.parse import urljoin, urlparse

from .pages import MONTHS, clean, page

BLS_ROOT = 'https://www.bls.gov'
BLS_MIRROR = 'https://blsmon1.bls.gov'
BEA_ROOT = 'https://www.bea.gov'
BEA_ARCHIVE = BEA_ROOT + '/news/archive?created_1=All&field_related_product_target_id=476&title='
H41_ROOT = 'https://www.federalreserve.gov/releases/h41/'
FIRST_REFERENCE = '2015-01-01'
MONTH = '|'.join(month_name[1:])
MONTH_OR_ABBR = MONTH+'|'+'|'.join(month_abbr[1:])
DATE_TEXT = r'(?:'+MONTH_OR_ABBR+r')\s+\d{1,2},\s+\d{4}'


def put_release(rows, reference, published, url, today):
    if FIRST_REFERENCE <= reference <= published <= today.isoformat():
        previous = rows.get(reference)
        if previous is None or published < previous['date']:
            rows[reference] = {'date': published, 'url': url}


def release_patch(group, rows):
    if not rows:
        raise ValueError('No published notices matched '+group)
    return {'release_dates': {group: rows}}


def bls_archive_rows(soup, code, title, today):
    rows = {}
    period_pattern = re.compile(rf'({MONTH}) (\d{{4}}) {re.escape(title)}', re.I)
    archive_path = re.compile(rf'/news\.release/archives/{code}_(\d{{8}})\.htm', re.I)
    for anchor in soup.select('a[href]'):
        period = period_pattern.fullmatch(clean(anchor.get_text(' ', strip=True)))
        link = urlparse(urljoin(BLS_ROOT, anchor['href']))
        archive = archive_path.fullmatch(link.path)
        if not period or not archive or link.hostname not in {'www.bls.gov','blsmon1.bls.gov'}:
            continue
        reference = date(int(period[2]), MONTHS[period[1].lower()], 1).isoformat()
        try:
            published = datetime.strptime(archive[1], '%m%d%Y').date().isoformat()
        except ValueError:
            continue
        put_release(rows, reference, published, BLS_ROOT+link.path, today)
    return rows


def bls_current_rows(soup, code, title, today):
    body = clean(soup.get_text(' ', strip=True))
    header = re.search(rf'embargoed until .{{0,150}}?({DATE_TEXT}).{{0,600}}?'
                       rf'{re.escape(title)}\s*[-–—]\s*({MONTH})\s+(\d{{4}})', body, re.I)
    if not header:
        return {}
    published = datetime.strptime(header[1], '%B %d, %Y').date()
    reference = date(int(header[3]), MONTHS[header[2].lower()], 1).isoformat()
    url = BLS_ROOT + f'/news.release/archives/{code}_{published:%m%d%Y}.htm'
    rows = {}
    put_release(rows, reference, published.isoformat(), url, today)
    return rows


async def bls_page(client, path):
    try:
        return await page(client, BLS_ROOT+path)
    except Exception:
        return await page(client, BLS_MIRROR+path)


async def bls_releases(client, today, code, title, group):
    results = await asyncio.gather(bls_page(client, f'/bls/news-release/{code}.htm'),
        bls_page(client, f'/news.release/{code}.nr0.htm'), return_exceptions=True)
    rows = {}
    for parser, result in zip((bls_archive_rows, bls_current_rows), results):
        if not isinstance(result, Exception):
            for reference, notice in parser(result, code, title, today).items():
                put_release(rows, reference, notice['date'], notice['url'], today)
    return release_patch(group, rows)


def bea_pce_rows(soup, today):
    rows = {}
    headline = re.compile(rf'Personal Income and Outlays,\s*({MONTH})(?:\s+and\s+({MONTH}))?\s+(\d{{4}})', re.I)
    for row in soup.select('tr'):
        cells = row.find_all('td', recursive=False)
        anchor = cells[0].find('a', href=True) if len(cells) >= 2 else None
        if not anchor:
            continue
        title = headline.fullmatch(clean(anchor.get_text(' ', strip=True)))
        url = urljoin(BEA_ROOT, anchor['href'])
        if not title or not url.startswith(BEA_ROOT+'/news/'):
            continue
        stamp = clean(cells[1].get_text(' ', strip=True))
        try:
            published = datetime.strptime(stamp, '%B %d, %Y').date().isoformat()
        except ValueError:
            continue
        for label in filter(None, title.group(1, 2)):
            reference = date(int(title[3]), MONTHS[label.lower()], 1).isoformat()
            put_release(rows, reference, published, url, today)
    return rows


async def bea_pce_releases(client, today):
    archive_pages = ((today.year-2015+1)*12)//20+2
    urls = [BEA_ROOT+'/news/current-releases', *(f'{BEA_ARCHIVE}&page={i}' for i in range(archive_pages))]
    gate = asyncio.Semaphore(3)

    async def fetch(url):
        async with gate:
            return bea_pce_rows(await page(client, url), today)

    rows = {}
    for result in await asyncio.gather(*(fetch(url) for url in urls), return_exceptions=True):
        if not isinstance(result, Exception):
            for reference, notice in result.items():
                put_release(rows, reference, notice['date'], notice['url'], today)
    return release_patch('pce', rows)


def h41_rows(soup, today):
    published = re.search(rf'Release Date:\s*({DATE_TEXT})', clean(soup.get_text(' ', strip=True)), re.I)
    for table in soup.find_all('table', limit=8):
        header = ' '.join(clean(row.get_text(' ', strip=True)) for row in table.find_all('tr', limit=3))
        reference = re.search(rf'(?:Monday|Tuesday|Wednesday|Thursday|Friday)\s+({DATE_TEXT})', header, re.I)
        if 'Week ended' in header and reference:
            break
    else:
        return {}
    if not published:
        return {}
    published = datetime.strptime(published[1], '%B %d, %Y').date()
    text = reference[1]
    format_string = '%B %d, %Y' if text.split()[0].lower() in MONTHS else '%b %d, %Y'
    reference = datetime.strptime(text, format_string).date()
    rows = {}
    put_release(rows, reference.isoformat(), published.isoformat(), H41_ROOT+f'{published:%Y%m%d}/', today)
    return rows


async def h41_releases(client, today):
    soup = await page(client, H41_ROOT+'current/default.htm')
    return release_patch('h41', h41_rows(soup, today))
