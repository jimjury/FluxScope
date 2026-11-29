"""Real browser smoke test with a local HTTP server; no user data or external assets."""
import base64
import csv
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import struct
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def fixture():
    arrays = {
        'proj.0.weight': ([1,4], [0,0,0,0]), 'proj.0.bias': ([1],[0]),
        'rnn.weight_ih_l0': ([3,1],[0,0,0]), 'rnn.weight_hh_l0': ([3,1],[0,0,0]),
        'rnn.bias_ih_l0': ([3],[0,0,0]), 'rnn.bias_hh_l0': ([3],[0,0,0]),
        'norm.0.weight': ([1,1],[0]), 'norm.0.bias': ([1],[0]),
        'head.0.weight': ([1,1],[0]), 'head.0.bias': ([1],[0]),
        'head.3.weight': ([2,1],[0,0]), 'head.3.bias': ([2],[24,3]),
    }
    tensors = {k:dict(shape=shape,data=base64.b64encode(struct.pack('<'+'f'*len(v),*v)).decode()) for k,(shape,v) in arrays.items()}
    return dict(format='fluxscope.gru.fp32.v1', architecture='GRU', warmup=1,
                features=['speed','load','ambient','pressure'], tensors=tensors,
                outputs=[dict(id='Temp',label='排气温度',unit='°C'),dict(id='Energy',label='能耗',unit='kWh',factor=2)])


def upload(page, selector, name, content, mime):
    page.locator(selector).set_input_files(dict(name=name,mimeType=mime,buffer=content.encode()))


def main():
    root=Path(__file__).resolve().parents[1]
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'site'))
    Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROME_EXECUTABLE') or None,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1440,'height':900},accept_downloads=True)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/')
        page.locator('[data-tab="assets"]').click()
        upload(page,'#importWeightFile','dual.flux.json',json.dumps(fixture()),'application/json')
        page.locator('#importModelBtn').click()
        expect(page.locator('#importModelResult')).to_contain_text('已登记')
        upload(page,'#importDataFile','four.csv','time,p,ambient,load,speed,Temp,Energy,extra\n0,3,4,5,6,24,0,\n1,6,7,8,9,22,4,\n2,3,4,5,6,26,6,\n','text/csv')
        page.locator('#importDataBtn').click()
        expect(page.locator('#importDataResult')).to_contain_text('已登记 3 行')
        page.locator('[data-tab="studio"]').click()
        expect(page.locator('#startBtn')).to_be_disabled()
        expect(page.locator('#dataNote')).to_contain_text('pressure')
        page.locator('#openAdvanced').click()
        expect(page.locator('#featureMapping select')).to_have_count(4)
        expect(page.locator('select[data-feature="speed"]')).to_have_value('speed')
        expect(page.locator('select[data-feature="pressure"]')).to_have_value('')
        page.locator('select[data-feature="pressure"]').select_option('load')
        expect(page.locator('#mappingStatus')).to_contain_text('不同')
        page.locator('select[data-feature="pressure"]').select_option('p')
        expect(page.locator('.target-binding[data-target="Temp"] select')).to_have_value('Temp')
        expect(page.locator('.target-binding[data-target="Energy"] select')).to_have_value('Energy')
        page.locator('.target-binding[data-target="Energy"] select').select_option('')
        page.locator('#closeAdvanced').click()
        expect(page.locator('#featureCharts canvas')).to_have_count(4)
        expect(page.locator('#featureCharts')).to_contain_text('pressure ← p')
        expect(page.locator('#extraTargets h3')).to_contain_text('能耗 · kWh')
        page.locator('#trustedModel').check()
        page.locator('#speedRange').fill('6')
        page.locator('#startBtn').click()
        expect(page.locator('#transportTitle')).to_have_text('推理完成')
        expect(page.locator('#lcdValue')).to_have_text('24')
        expect(page.locator('#lcdUnit')).to_have_text('°C')
        expect(page.locator('#targetMetrics0')).to_contain_text('已评分 0 点')
        expect(page.locator('#targetMetrics0')).to_contain_text('预测 6 kWh')
        expect(page.locator('#rmseValue')).to_have_text('2')
        page.locator('#openResults').click()
        with page.expect_download() as downloaded:
            page.locator('#downloadCsv').click()
        path=downloaded.value.path()
        rows=list(csv.DictReader(io.StringIO(path.read_text(encoding='utf-8-sig'))))
        assert len(rows)==3
        assert rows[1]['output.Temp.is_scored']=='true'
        assert rows[1]['output.Energy.is_scored']=='false'
        assert rows[1]['output.Energy.prediction']=='6'
        assert rows[1]['input.4.pressure']=='6'
        page.locator('#closeResults').click()
        page.locator('[data-tab="history"]').click()
        page.locator('[data-load-run]').first.click()
        expect(page.locator('#extraTargets h3')).to_have_count(1)
        expect(page.locator('#targetMetrics0')).to_contain_text('预测 6 kWh')
        for w in (1440, 800, 390):
            page.set_viewport_size({'width':w,'height':900})
            page.wait_for_function("document.documentElement.scrollWidth <= innerWidth+1")
            assert page.locator('#targetCanvas0').bounding_box()['width']>100
        assert not errors,errors
        browser.close()
    server.shutdown()


if __name__=='__main__':
    main()
