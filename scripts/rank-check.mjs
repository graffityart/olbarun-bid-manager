import { chromium, devices } from 'playwright';
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { rankCapturePath } from '../lib/rank-capture.mjs';
import { unverifiedRegionalObservation } from '../lib/regional-rank.ts';
import { normalizeAdHost } from '../lib/ad-sites.ts';
import { mobileMoreBatch,validRankList, matchRank, safeMoreUrl } from '../lib/rank-observation.ts';

const [keyword, rawHost, device = 'PC'] = process.argv.slice(2);
const collectorEnvironment=process.argv.includes('--notebook')?'WINDOWS_NOTEBOOK':'VPS';
const startedAt=Date.now();let captureMs=0;
const capture=process.argv.includes('--capture'),captureSuccess=process.env.OLBARUN_CAPTURE_MODE!=='errors',capturePaths=[],captureEvidence=[];
async function saveEvidence(page,path,stage){
  const captureStarted=Date.now();
  await mkdir(dirname(path),{recursive:true});
  await page.screenshot({path,fullPage:true});
  const bytes=await readFile(path);
  captureMs+=Date.now()-captureStarted;
  capturePaths.push(path);
  captureEvidence.push({stage,path,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
}
const expectedHost = rawHost && normalizeAdHost(rawHost);
if (!keyword?.trim() || !expectedHost || !['PC', 'MOBILE'].includes(device)) {
  console.error('Usage: node scripts/rank-check.mjs "keyword" domain PC|MOBILE');
  process.exit(1);
}
const browser = await chromium.launch({ headless: true });
let diagnosticPage = null;
try {
  const context = await browser.newContext(device === 'MOBILE'
    ? { ...devices['iPhone 13'], locale: 'ko-KR' }
    : { locale: 'ko-KR', viewport: { width: 1365, height: 900 } });
  let page = await context.newPage();
  diagnosticPage = page;
  const url = new URL(device === 'MOBILE'
    ? 'https://m.search.naver.com/search.naver' : 'https://search.naver.com/search.naver');
  url.searchParams.set('query', keyword);
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
  if (response?.status() !== 200) throw Error(`Search HTTP ${response?.status()}`);
  const selector = device === 'PC' ? '#power_link_body > ul.lst_type > li.lst a.lnk_head'
    : 'a.txt_link[onclick*="a=pwl.tit&"]';
  // An absent ad section is not evidence that the advertiser is out of rank.
  // Preserve fail-closed behavior and capture diagnostics rather than guessing.
  try {
    await page.locator(selector).first().waitFor({ state: 'visible', timeout: 5000 });
  } catch (waitError) {
    const adLinkCount = await page.locator(selector).count().catch(() => 0);
    const adAreaCount = await page.locator(device === 'PC' ? '#power_link_body' : '[class*="power_link"],[id*="power_link"],[class*="ad_area"]').count().catch(() => 0);
    const error = new Error(adLinkCount === 0 && adAreaCount === 0
      ? 'AD_SECTION_NOT_OBSERVED: no recognizable Powerlink area or links on the VPS search page'
      : 'AD_COLLECTION_FAILED: Powerlink area or links present but no visible ad title matched');
    error.cause = waitError;
    throw error;
  }
  if(capture&&captureSuccess){const path=rankCapturePath(device,'main',process.env.OLBARUN_CAPTURE_DIR);await saveEvidence(page,path,'MAIN');}
  const ads = await page.locator(selector).evaluateAll((links, isMobile) => links
    .filter(link => link.getClientRects().length > 0)
    .map(link => {
      const info = link.getAttribute('onclick') || '';
      return {
        rank: Number(info.match(/&r=(\d+)/)?.[1]) || null,
        adId: info.match(/&i=(nad-[\w-]+)/)?.[1] ?? null,
        destination: info.match(/(?:urlencode|encodeURIComponent)\("([^"\\]+)"\)/)?.[1] ?? null,
        displayUrl: (isMobile ? link.querySelector('.url')
          : link.closest('li.lst')?.querySelector('a.lnk_url'))?.textContent?.trim() ?? null,
        title: (isMobile ? link.querySelector('.tit_area') : link)?.textContent?.trim() ?? null,
      };
    }), device === 'MOBILE');
  const valid = validRankList(ads);
  let result = valid ? matchRank(ads, expectedHost) : { status: 'unknown', rank: null, adId: null };
  const mainRank = result.rank;
  let source = result.status === 'visible' ? 'MAIN' : null;
  let moreRank = null, moreObservedCount = 0, morePages = 0, moreStatus = null;
  let observedAds = ads;
  let moreAds = [];
  let moreError = null;
  // Use the mobile search page's actual More link; never use PC results as mobile ranks.
  const moreLinks = await page.locator('a[href]').evaluateAll(links => links
    .filter(a => a.getClientRects().length && ['ad.search.naver.com','m.ad.search.naver.com'].includes(new URL(a.href).hostname))
    .map(a => a.href));
  let moreUrl = moreLinks.map(u => safeMoreUrl(u, keyword, device, 1)).find(Boolean);
  if (!moreUrl && device === 'PC') {
    const u = new URL('https://ad.search.naver.com/search.naver');
    u.searchParams.set('query', keyword); moreUrl = u.href;
  }
  const deadline = Date.now() + 150000;
  if (valid && result.status === 'not_in_observed_list' && moreUrl) {
    // Match the standalone successful mobile test: a fresh tab in the same context.
    if(device==='MOBILE'){const mainPage=page;page=await mainPage.context().newPage();diagnosticPage=page;await mainPage.close();}

    const collected = [];
    let appended = false;
    let nextExpansionAt=0;
    try {
      for (let pageIndex = 1; pageIndex <= 7; pageIndex++) {
        const remaining = deadline-Date.now();
        if (remaining < 1000) throw Error('More observation time limit');
        const moreResponse = appended ? null : await page.goto(moreUrl, {waitUntil:'domcontentloaded',timeout:Math.min(15000,remaining)});
        if(moreResponse?.status()===403)throw Error('Search HTTP 403');
        if ((!appended && moreResponse?.status() !== 200) || !safeMoreUrl(page.url(),keyword,device,appended?1:pageIndex)) throw Error('More page identity changed');
        const moreSelector = device === 'PC' ? '.ad_section.section > ol.lst_type > li.lst' : 'a.txt_link[onclick*="sct.title"]';
        await page.locator(moreSelector).first().waitFor({state:'visible',timeout:Math.min(5000,Math.max(1,deadline-Date.now()))});
        if(capture&&captureSuccess){const path=rankCapturePath(device,`more-${pageIndex}`,process.env.OLBARUN_CAPTURE_DIR);await saveEvidence(page,path,'MORE');}
        let batch = await page.locator(moreSelector).evaluateAll((items, mobile) => items.filter(el=>el.getClientRects().length).map(el=>{
          const link = mobile ? el : el.querySelector('a.favicon_wrap');
          const title = mobile ? el : el.querySelector('a.tit_wrap');
          const info = link?.getAttribute('onclick') ?? '';
          const nclk = mobile ? info.match(/'sct\.title',\s*'(nad-[\w-]+)',\s*(\d+)\)/) : null;
          return {rank:mobile?Number(nclk?.[2])||null:Number(info.match(/&r=(\d+)/)?.[1])||null,
            adId:mobile?nclk?.[1]??null:info.match(/&i=(nad-[\w-]+)/)?.[1]??null,
            destination:mobile?null:info.match(/(?:urlencode|encodeURIComponent)\("([^"\\]+)"\)/)?.[1]??null,
            displayUrl:(mobile?el.querySelector('.url_link'):el.querySelector('a.url'))?.textContent?.trim()??null,
            title:(mobile?el.querySelector('.tit_area'):title)?.textContent?.trim()??null};
        }),device==='MOBILE');
        if(appended){
          if(!validRankList(batch,1,true)||batch.length<=collected.length||collected.some((ad,i)=>ad.adId!==batch[i]?.adId||ad.rank!==batch[i]?.rank))throw Error('More cumulative list changed');
          batch=batch.slice(collected.length);
        }
        if(device==='MOBILE'){const normalized=mobileMoreBatch(batch,collected.length);if(!normalized)throw Error('More rank metadata invalid');batch=normalized;}
        if (!validRankList(batch,collected.length+1,device==='MOBILE')) throw Error('More rank metadata invalid');
        collected.push(...batch);
        if (!validRankList(collected,1,device==='MOBILE')) throw Error('Duplicate more ad IDs');
        morePages=pageIndex; moreObservedCount=collected.length;
        moreAds=collected.map(({rank,adId,displayUrl,title})=>({rank,adId,displayUrl,title}));
        const found = matchRank(collected.slice(0,100),expectedHost); moreStatus=found.status;
        if (found.status==='unknown') throw Error('Multiple matching ads');
        if (found.status==='visible') {result=found;source='MORE';moreRank=found.rank;observedAds=collected;break;}
        if(collected.length>=100){moreStatus='limit_reached';break;}
        if(device==='MOBILE'){
          // Complete initial script loading before using the dynamic More control.
          await page.waitForLoadState('load',{timeout:Math.min(10000,Math.max(1,deadline-Date.now()))});
          const loadMore=page.locator('a#_get_more');
          if(await loadMore.count() && await loadMore.isVisible()){
            const total=Number(await loadMore.getAttribute('data-total'));
            if(Number.isInteger(total)&&total>0&&collected.length>=total)break;
            if(pageIndex===7){moreStatus='limit_reached';break;}
            const before=collected.length;
            let denied=false;
            const loadDiagnostics=[];
            const failed=request=>loadDiagnostics.push('request failed: '+(request.failure()?.errorText??'unknown'));
            const scriptError=error=>loadDiagnostics.push('script: '+error.message.slice(0,180));
            const checkResponse=response=>{if(response.status()===403)denied=true;if(response.status()>=400){const u=new URL(response.url());loadDiagnostics.push('HTTP '+response.status()+' '+response.request().resourceType()+' '+u.origin+u.pathname);}};
            page.on('response',checkResponse);page.on('requestfailed',failed);page.on('pageerror',scriptError);
            try{
              const pause=Math.max(0,nextExpansionAt-Date.now());
              if(pause>0){if(Date.now()+pause>=deadline)throw Error('More observation time limit');await page.waitForTimeout(pause);}
              await loadMore.scrollIntoViewIfNeeded({timeout:Math.min(5000,Math.max(1,deadline-Date.now()))});
              await page.waitForTimeout(500);
              await loadMore.tap({timeout:Math.min(5000,Math.max(1,deadline-Date.now()))});
              nextExpansionAt=Date.now()+15000;
              await page.waitForFunction(({selector,before})=>document.querySelectorAll(selector).length>before,{selector:moreSelector,before},{timeout:Math.min(20000,Math.max(1,deadline-Date.now()))});
            }catch(error){if(denied)throw Error('Search HTTP 403');throw Error(error.message+'; more-load diagnostics: '+(loadDiagnostics.slice(-5).join(' | ')||'no HTTP/network/script error observed'));}
            finally{page.off('response',checkResponse);page.off('requestfailed',failed);page.off('pageerror',scriptError);}
            if(denied)throw Error('Search HTTP 403');
            appended=true;
            continue;
          }
        }
        const nextLinks = await page.locator(device==='PC'?'a.next[href]':'a[href]').evaluateAll(links=>links.filter(a=>a.getClientRects().length).map(a=>a.href));
        const next = nextLinks.map(u=>safeMoreUrl(u,keyword,device,pageIndex+1)).find(Boolean);
        if (!next) break;
        if (pageIndex===7) {moreStatus='limit_reached';break;}
        moreUrl=next;
      }
    } catch(error) { if(error.message==='Search HTTP 403')throw error; moreError=error.message; moreStatus='unknown'; result={status:'unknown',rank:null,adId:null}; source=null; }
  }
  if(capture&&!captureSuccess&&result.status==='unknown'){try{await saveEvidence(page,rankCapturePath(device,'failure',process.env.OLBARUN_CAPTURE_DIR),'FAILURE');}catch{/* Evidence failure must not turn an unknown rank into a bid signal. */}}
  console.log(JSON.stringify(unverifiedRegionalObservation({keyword,expectedHost,device,collectorEnvironment,observedAt:new Date().toISOString(),...result,
    timings:{totalMs:Date.now()-startedAt,captureMs},capturePaths,captureEvidence,source,mainRank,moreRank,mainObservedCount:ads.length,moreObservedCount,morePages,moreStatus,moreError,
    observedCount:source==='MORE'||morePages>0?moreObservedCount:ads.length,ads:observedAds,
    mainAds:ads.map(({rank,adId,displayUrl,title})=>({rank,adId,displayUrl,title})),
    moreAds,
    note:'Read-only observation. Collector location is not independently verified. More ranks are separate from main search ranks. No ad clicks or bid changes.'},collectorEnvironment),null,2));
} catch (error) {
  let failureCaptureError = null;
  if(capture && diagnosticPage && !diagnosticPage.isClosed()) {
    try {
      const path=rankCapturePath(device,'failure',process.env.OLBARUN_CAPTURE_DIR);
      await saveEvidence(diagnosticPage,path,'FAILURE');
    } catch(captureError) { failureCaptureError=String(captureError.message ?? captureError); }
  }
  let pageDiagnostics = null;
  if(diagnosticPage && !diagnosticPage.isClosed()) {
    try {
      pageDiagnostics={url:diagnosticPage.url(),title:(await diagnosticPage.title()).slice(0,160),
        bodyPreview:(await diagnosticPage.locator('body').innerText({timeout:2000})).slice(0,500)};
    } catch(_) { /* Diagnostics must never override original error. */ }
  }
  console.log(JSON.stringify(unverifiedRegionalObservation({ keyword, expectedHost, device,collectorEnvironment,observedAt:new Date().toISOString(), status: 'unknown', rank: null,
    error: error.message,capturePaths,captureEvidence,failureCaptureError,pageDiagnostics },collectorEnvironment), null, 2));
  process.exitCode = 1;
} finally { await browser.close(); }
