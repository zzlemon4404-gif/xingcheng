from pathlib import Path
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROME_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--single-process'])
 page=b.new_page(viewport={'width':1440,'height':900},device_scale_factor=1)
 page.set_default_timeout(6000);errs=[]
 page.on('pageerror',lambda e: errs.append(str(e)))
 page.goto(Path('羽落星城_V2_Astryx_交互预览.html').resolve().as_uri(),wait_until='networkidle')
 assert page.locator('h1').inner_text()=='差异对账'
 assert page.locator('tbody tr').count()==8
 page.screenshot(path='V2_差异对账.png')
 page.get_by_role('button',name='盘亏',exact=True).click()
 assert page.locator('tbody tr').count()==3
 page.get_by_role('button',name='详情',exact=True).first.click()
 page.get_by_role('button',name='+ 1',exact=True).click()
 page.get_by_role('button',name='确认核对').click()
 assert page.locator('tbody tr').count()==2
 page.get_by_role('button',name='返回扫码').click()
 page.get_by_role('textbox',name='商品条码').fill('6901000000001')
 page.get_by_role('button',name='确认录入').click()
 assert '已记录' in page.locator('.message').inner_text()
 page.screenshot(path='V2_扫码录入.png')
 page.get_by_role('button',name='去核对差异').click()
 page.get_by_role('button',name='核对全部').click()
 page.get_by_role('button',name='结束盘点').click()
 assert page.locator('h1').inner_text()=='盘点记录'
 assert not errs,errs
 print('PASS: standalone render, 8 rows, filter, detail, quantity edit, scan, review, finish, no page errors')
 b.close()
