import {expect,test} from '@playwright/test';
import {chooseCharacter} from './helpers/character-selection';
import {openSettings,closeSettings} from './helpers/game-settings';

test('weather preview changes cloud cover, anchors rain and accumulates snow',async({page})=>{
  test.setTimeout(120000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error' && /shader|WebGL|THREE/i.test(message.text()))errors.push(message.text());
  });
  await page.route('**/src/terrain/TerrainWorld.ts*',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('daylight.update(camera, focus, network.serverNow);',
      'daylight.configure(window.weatherHour ?? 12, 180); daylight.update(camera, focus);')
      .replace(/(weather\.update\(\{[\s\S]*?)\bfocus,/, '$1focus: window.leafFocus ?? focus,')
      .replace('renderer.render(scene, camera);',`
        const weatherState=weather.inspect();
        const modeStartSnow=window.weatherQA?.mode===weatherState.mode?window.weatherQA.modeStartSnow:weatherState.snow;
        if(window.weatherCloudView && weatherState.cloud){
          const center=new THREE.Vector3(...weatherState.cloud);
          camera.position.copy(center).add(new THREE.Vector3(104,3,105));
          camera.lookAt(center.x,center.y-13,center.z);
          camera.updateMatrixWorld(true);
        }
        if(window.weatherSnowView){
          camera.position.copy(focus).add(new THREE.Vector3(29,116,142));
          camera.lookAt(focus.x,focus.y,focus.z-32);
          camera.updateMatrixWorld(true);
        }
        window.weatherQA={ready:revealed,...weatherState,modeStartSnow,focus:[focus.x,focus.z],brightness:daylight.paintedBrightness,sunIntensity:daylight.sun.intensity,
          treeFocus:()=>{
            const tree=groves.inspect().placements.reduce((east,tree)=>tree.x>east.x?tree:east);
            return {x:tree.x+145,y:0,z:tree.z};
          },
          walk:()=>moveToPoint({point:new THREE.Vector3(0,5,focus.z+12),normal:new THREE.Vector3(0,1,0)})};
        renderer.render(scene, camera);`);
    await route.fulfill({response,body});
  });
  await page.setViewportSize({width:1280,height:820});
  await page.addInitScript(()=>localStorage.setItem('mythraven.weather','spring'));
  await page.goto('/');
  await page.locator('#guest').click();
  await chooseCharacter(page);
  await page.waitForFunction(()=>(window as any).weatherQA?.ready);
  const info=()=>page.evaluate(()=>(window as any).weatherQA);
  const select=page.locator('#weather-mode');
  expect((await info()).mode).toBe('auto');
  await expect(select.locator('option[value="spring"]')).toHaveCount(0);
  const selectMode=async(mode:string)=>{
    await openSettings(page);
    await page.locator('[aria-controls="settings-weather"]').click();
    await select.selectOption(mode);
    await closeSettings(page);
  };

  await selectMode('clear');
  await expect.poll(async()=>(await info()).coverage,{timeout:15000}).toBeLessThan(.17);
  const clearSun=(await info()).sunIntensity;
  await page.screenshot({path:'test-results/weather/clear-day.png'});
  await selectMode('summer');
  await expect.poll(async()=>(await info()).heat,{timeout:15000}).toBeGreaterThan(.9);
  expect((await info()).sunIntensity).toBeGreaterThan(clearSun+1);
  await page.screenshot({path:'test-results/weather/summer-day.png'});
  await page.evaluate(()=>{(window as any).weatherHour=0;});
  await expect.poll(async()=>(await info()).heat).toBe(0);
  expect((await info()).sunIntensity).toBeCloseTo(.65);
  await selectMode('cloudy');
  await expect.poll(async()=>(await info()).coverage,{timeout:15000}).toBeGreaterThan(.68);
  expect((await info()).brightness).toBeLessThan(.4);
  await page.evaluate(()=>{(window as any).weatherHour=12;});
  await selectMode('rain');
  await expect.poll(async()=>(await info()).rain,{timeout:15000}).toBeGreaterThan(.75);
  const rain=await info();
  expect(rain.floorCaptured).toBe(true);
  expect(rain.rainSize).toBe(100);
  expect(rain.rainCenter).toEqual(rain.focus);
  expect([rain.cloud[0],rain.cloud[2]]).toEqual(rain.rainCenter);
  expect(rain.cloud[1]-rain.rainGround).toBeCloseTo(60);
  await page.screenshot({path:'test-results/weather/local-rain.png'});
  await page.evaluate(()=>{(window as any).weatherCloudView=true;});
  await page.screenshot({path:'test-results/weather/rain-cloud.png'});
  await page.evaluate(()=>{(window as any).weatherCloudView=false;});
  await page.evaluate(()=>(window as any).weatherQA.walk());
  await expect.poll(async()=>(await info()).focus[1]).toBeGreaterThan(rain.focus[1]+4);
  expect((await info()).rainCenter).toEqual(rain.rainCenter);
  await openSettings(page);
  await page.locator('#weather-rain-here').click();
  await closeSettings(page);
  await expect.poll(async()=>(await info()).rainCenter[1]).toBeGreaterThan(rain.rainCenter[1]+4);
  const movedRain=await info();
  expect([movedRain.cloud[0],movedRain.cloud[2]]).toEqual(movedRain.rainCenter);
  await selectMode('snow');
  await expect.poll(async()=>(await info()).snow,{timeout:20000}).toBeGreaterThan(.78);
  expect((await info()).modeStartSnow).toBeLessThan(.2);
  expect((await info()).drifts).toBe(true);
  expect((await info()).driftFogStart).toBe(150);
  expect((await info()).cloud).toBeUndefined();
  await page.screenshot({path:'test-results/weather/snow.png'});
  await page.evaluate(()=>{(window as any).weatherSnowView=true;});
  await page.screenshot({path:'test-results/weather/snow-distance.png'});
  await page.evaluate(()=>{(window as any).weatherHour=0;});
  await expect.poll(async()=>(await info()).brightness).toBeLessThan(.4);
  await page.screenshot({path:'test-results/weather/snow-distance-night.png'});
  await page.evaluate(()=>{(window as any).weatherSnowView=false;});
  await selectMode('clear');
  await expect.poll(async()=>(await info()).snow,{timeout:15000}).toBeLessThan(.2);
  await expect.poll(async()=>(await info()).drifts).toBe(false);
  await page.evaluate(()=>{(window as any).leafFocus=(window as any).weatherQA.treeFocus();});
  for(const mode of ['clear','auto','cloudy','summer','rain']){
    await selectMode(mode);
    await expect.poll(async()=>(await info()).mode).toBe(mode);
    await expect.poll(async()=>(await info()).leaves.count).toBeGreaterThan(0);
  }
  expect((await info()).leaves.sourceDistance).toBeGreaterThanOrEqual(145);
  expect((await info()).leaves.fogStart).toBe(150);
  await selectMode('snow');
  await expect.poll(async()=>(await info()).mode).toBe('snow');
  await expect.poll(async()=>(await info()).leaves.count).toBe(0);
  expect(errors).toEqual([]);
});
