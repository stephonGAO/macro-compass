import asyncio
import io
import json
import tempfile
import unittest
from datetime import date, datetime, time
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup
from fastapi.testclient import TestClient
from app.history import build_history
from app.main import create_app, Service, BASE
from app.pages import adp_rows, financing_rows, china_reading, calendar_record, fomc_rows
from app.providers import fred_csv, moving_average, cboe_vix_csv, treasury_xml
from app.releases import bea_pce_rows, bls_archive_rows, bls_current_rows, h41_rows
from app.store import Store, merge_rows, merge_patch


class Parsers(unittest.TestCase):
    def test_fred_zip_and_missing(self):
        output=io.BytesIO()
        with ZipFile(output,'w') as zip_file:
            zip_file.writestr('spread.csv','observation_date,T5YIFR\n2026-12-11,2.1\n2026-12-12,.\n')
            zip_file.writestr('rate.csv','DATE,DGS10\n2026-12-11,4.2\n')
        self.assertEqual(fred_csv(output.getvalue()),{'T5YIFR':[['2026-12-11',2.1]],'DGS10':[['2026-12-11',4.2]]})

    def test_adp_keeps_signed_weekly_observations(self):
        html='<table><tr><td>11/21/2026</td><td>9,000</td></tr><tr><td>11/14/2026</td><td>−4,750</td></tr></table>'
        self.assertEqual(adp_rows(BeautifulSoup(html,'html.parser')),[['2026-11-14',-4750],['2026-11-21',9000]])

    def test_treasury_units_and_vintages(self):
        html='''<main><time>November 2, 2026</time><ul>
        <li>During the October–December 2026 quarter, Treasury expects to borrow $618 billion, assuming a cash balance of $850 billion. The borrowing estimate is $10 billion lower than announced in August.</li>
        <li>During the July–September 2026 quarter, Treasury borrowed $742 billion and ended with a cash balance of $984 billion.</li>
        <li>During the January–March 2027 quarter, Treasury expects to pay down $28 billion, assuming an end-of-March cash balance of $1.000 trillion.</li>
        </ul></main>'''
        fiscal=financing_rows(BeautifulSoup(html,'html.parser'),'https://home.treasury.gov/news/press-releases/example')
        self.assertEqual(fiscal['2026 Q4']['prior'],6280)
        self.assertEqual(fiscal['2026 Q3']['actual']['amount'],7420)
        self.assertEqual(fiscal['2027 Q1']['estimate']['cash'],10000)
        self.assertEqual(fiscal['2027 Q1']['estimate']['amount'],-280)

    def test_china_cpi_keeps_reference_month(self):
        html='<h1>Consumer Price Index in November 2026</h1><table><tr><td>Consumer Price Index</td><td>-0.2</td><td>0.6</td></tr></table>'
        self.assertEqual(china_reading(BeautifulSoup(html,'html.parser')),['2026-11-01',0.6])

    def test_calendar_shanghai_date_rollover(self):
        key,item=calendar_record('bls',datetime(2026,12,10,16),'CPI','BLS','https://www.bls.gov/', 'cpi',date(2026,12,12))
        self.assertEqual(key,'bls-cpi-2026-12-11')
        self.assertEqual(item['time'],'05:00')

    def test_fomc_preserves_official_meeting_end(self):
        html='<div class="panel"><div class="panel-heading">2026 FOMC Meetings</div><div class="fomc-meeting"><div class="fomc-meeting__month">December</div><div class="fomc-meeting__date">8-9*</div></div></div>'
        _,event=fomc_rows(BeautifulSoup(html,'html.parser'),date(2026,12,13))[0]
        self.assertEqual((event['date'],event['time']),('2026-12-10','03:00'))

    def test_moving_average_keeps_final_timestamp(self):
        self.assertEqual(moving_average([['2026-01-01',1],['2026-01-02',3],['2026-01-03',5]],2),[['2026-01-02',2],['2026-01-03',4]])

    def test_observation_validation_and_revision(self):
        rows,count=merge_rows([['2026-12-01',2.1]],[['2026-12-01',2.2],['2027-01-01',8],['2026-12-02',float('inf')]],'2026-12-13')
        self.assertEqual((rows,count),([['2026-12-01',2.2]],1))

    def test_primary_treasury_and_cboe_read_official_dates(self):
        xml=b"""<feed xmlns="http://www.w3.org/2005/Atom" xmlns:m="urn:metadata" xmlns:d="urn:data">
        <entry><content><m:properties><d:NEW_DATE>2026-12-11T00:00:00</d:NEW_DATE>
        <d:BC_10YEAR>4.88</d:BC_10YEAR><d:BC_30YEAR m:null="true"/></m:properties></content></entry></feed>"""
        self.assertEqual(treasury_xml(xml,{'DGS10':'BC_10YEAR','DGS30':'BC_30YEAR'}),{'DGS10':[['2026-12-11',4.88]]})
        vix="DATE,OPEN,HIGH,LOW,CLOSE\n12/10/2026,21.7,26.53,21.5,26.23\n12/11/2026,27.37,27.95,22.68,23.25\n"
        self.assertEqual(cboe_vix_csv(vix,'2026-12-11'),[['2026-12-11',23.25]])

    def test_refresh_freshness_separates_revisions_from_new_observations(self):
        original={'data':{'SOFR':[['2026-12-10',4.12]]},'liquidity':{'SOFR':[['2026-12-10',4.12]]},
                  'extras':{},'fiscal':{},'calendar':{},'links':{}}
        patch={'series':{'SOFR':[['2026-12-10',4.15],['2026-12-11',4.16]]}}
        updated,counts,latest,changes=merge_patch(original,patch,'2026-12-14')
        self.assertEqual(counts,{'SOFR':2})
        self.assertEqual(latest,{'SOFR':'2026-12-11'})
        self.assertEqual(changes,{'added':1,'revised':1,'metadata_changed':False})
        self.assertEqual(updated['data'],updated['liquidity'])
        repeated,_,_,unchanged=merge_patch(updated,patch,'2026-12-14')
        self.assertEqual(repeated,updated)
        self.assertEqual(unchanged,{'added':0,'revised':0,'metadata_changed':False})

    def test_bls_releases_distinguish_month_and_publication(self):
        archive=BeautifulSoup('''<a href="/news.release/archives/cpi_10142026.htm">September 2026 Consumer Price Index</a>
        <a href="/news.release/archives/cpi_12312026.htm">December 2026 Consumer Price Index</a>
        <a href="https://example.com/news.release/archives/cpi_11102026.htm">October 2026 Consumer Price Index</a>''','html.parser')
        current=BeautifulSoup('''<pre>Transmission of material in this release is embargoed until
        8:30 a.m. (ET) Thursday, December 10, 2026 USDL-26-1764
        Technical information: contact
        CONSUMER PRICE INDEX - NOVEMBER 2026</pre>''','html.parser')
        today=date(2026,12,14)
        archive_rows=bls_archive_rows(archive,'cpi','Consumer Price Index',today)
        self.assertEqual(list(archive_rows),['2026-09-01'])
        self.assertEqual(archive_rows['2026-09-01']['date'],'2026-10-14')
        current_rows=bls_current_rows(current,'cpi','Consumer Price Index',today)
        self.assertEqual(current_rows['2026-11-01']['date'],'2026-12-10')

    def test_bea_and_fed_use_published_notices(self):
        bea=BeautifulSoup('''<table><tr><td><a href="/news/2026/combined">
        Personal Income and Outlays, October and November 2025</a></td><td>January 22, 2026</td></tr>
        <tr><td><a href="/news/2026/update">Personal Income and Outlays, Data Update, October 2025</a></td>
        <td>January 23, 2026</td></tr></table>''','html.parser')
        rows=bea_pce_rows(bea,date(2026,12,14))
        self.assertEqual({key:item['date'] for key,item in rows.items()},
                         {'2025-10-01':'2026-01-22','2025-11-01':'2026-01-22'})
        h41=BeautifulSoup('''<p>Release Date: November 27, 2026</p><table>
        <tr><th>Averages of daily figures</th><th>Wednesday<br>Nov 25, 2026</th></tr>
        <tr><th>Week ended Nov 25, 2026</th></tr></table>''','html.parser')
        self.assertEqual(h41_rows(h41,date(2026,12,14))['2026-11-25']['date'],'2026-11-27')

    def test_release_metadata_persists_without_moving_observations(self):
        original={'data':{'CPIAUCNS':[['2026-11-01',339.0]]},'liquidity':{},'extras':{},
                  'fiscal':{},'calendar':{},'links':{}}
        first={'date':'2026-12-10','url':'https://www.bls.gov/news.release/archives/cpi_12102026.htm'}
        updated, counts, _, changes=merge_patch(original,{'release_dates':{'cpi':{'2026-11-01':first}}},'2026-12-14')
        self.assertEqual(updated['data'],original['data'])
        self.assertEqual(counts,{})
        self.assertTrue(changes['metadata_changed'])
        update={'release_dates':{'cpi':{'2026-11-01':{'date':'2026-12-11','url':first['url']},
            '2026-12-01':{'date':'2027-01-12','url':first['url']}}}}
        result, _, _, changes=merge_patch(updated,update,'2026-12-14')
        self.assertEqual(result['release_dates']['cpi'],{'2026-11-01':first})
        self.assertFalse(changes['metadata_changed'])

    def test_history_quarter_retains_historical_comparison(self):
        seed=json.loads((BASE/'seed'/'dashboard.json').read_text(encoding='utf8'))
        archived=seed['history'][0]
        updated=build_history(seed,date(2026,12,13))
        self.assertEqual(updated[0],archived)
        self.assertEqual(updated[-1]['key'],'2026 Q4')
        self.assertTrue(updated[-1]['snapshot'])
        self.assertIsNotNone(updated[-1]['finance']['estimate'])


class HttpService(unittest.TestCase):
    def settings(self,folder,scheduler=False):
        return SimpleNamespace(database=Path(folder)/'test.db',timezone=ZoneInfo('Asia/Shanghai'),
            daily_at=time(7,30),scheduler=scheduler)

    def test_manual_refresh_deduplication_partial_and_reopen(self):
        async def success(client,today):
            await asyncio.sleep(.12)
            return {'series':{'DGS10':[[today.isoformat(),3.1415]]}}
        async def fail(client,today):
            raise ValueError('source unavailable')

        with tempfile.TemporaryDirectory() as folder:
            settings=self.settings(folder)
            app=create_app(settings,{'test success':success,'test failure':fail})
            with TestClient(app) as client:
                self.assertEqual(client.get('/api/health').json(),{'ok':True})
                self.assertEqual(client.post('/api/refresh',json={},headers={'Sec-Fetch-Site':'cross-site'}).status_code,415)
                launched=client.post('/api/refresh',json={}).json()
                joined=client.post('/api/refresh',json={}).json()
                self.assertTrue(launched['started'])
                self.assertFalse(joined['started'])
                self.assertEqual(launched['run']['id'],joined['run']['id'])
                for _ in range(100):
                    from time import sleep
                    sleep(.025)
                    response=client.get('/api/status').json()
                    if not response['running']:
                        break
                self.assertEqual(response['last_run']['state'],'partial')
                self.assertEqual(response['sources']['test failure']['state'],'failed')
                self.assertIn(3.1415,[row[1] for row in client.get('/api/dashboard').json()['data']['DGS10']])
            with TestClient(create_app(settings,{})) as client:
                self.assertEqual(client.get('/api/status').json()['last_run']['id'],launched['run']['id'])

    def test_startup_scheduler_and_local_day(self):
        async def fake(client,today):
            return {'series':{'DGS10':[[today.isoformat(),4.1]]}}
        with tempfile.TemporaryDirectory() as folder:
            settings=self.settings(folder,True)
            with TestClient(create_app(settings,{'FRED':fake})) as client:
                from time import sleep
                for _ in range(100):
                    sleep(.02)
                    status=client.get('/api/status').json()
                    if status.get('last_run'):
                        break
                self.assertEqual(status['last_run']['kind'],'scheduled')
                local=ZoneInfo('Asia/Shanghai')
                service=client.app.state.service
                service.status.update(scheduled_date='2026-12-13',last_run={'state':'ok'})
                self.assertFalse(service.due(datetime(2026,12,13,16,tzinfo=local)))
                self.assertFalse(service.due(datetime(2026,12,14,7,29,tzinfo=local)))
                self.assertTrue(service.due(datetime(2026,12,14,7,30,tzinfo=local)))
