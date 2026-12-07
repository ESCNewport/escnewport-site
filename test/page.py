import asyncio, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width':390,'height':844}, device_scale_factor=2)
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type=='error' and errs.append(m.text))
        await pg.goto('http://localhost:8787/', wait_until='load', timeout=120000)
        await pg.wait_for_timeout(5000)
        r = await pg.evaluate('''async()=>{const c=window.claude;const db=await c.use('db');const u=await c.use('user');
          const id=await u.id(); await db.doc('designs/DPAGE01').set({at:1,d:{id:'religiosa'}});
          const s=await db.doc('designs/DPAGE01').get();
          const g=await db.collection('gallery').orderBy('at','desc').limit(5).get();
          return {id, owner:await u.isOwner(), design:s.exists&&s.data().d.id, gallery:g.docs.length,
                  shopLive: typeof shopLive==='function'?shopLive():'n/a', build: window.ESCN_BUILD||null}}''')
        print(json.dumps(r))
        await pg.screenshot(path='test/home.png')
        print('errors:', errs[:8])
        await b.close()
asyncio.run(main())
