import {test,expect} from '@playwright/test';
import {chooseCharacter} from './helpers/character-selection';

test('minimap travel walks to the portal, can cancel, and warps both ways',async({page})=>{
  test.setTimeout(120000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error' && message.text().includes('WebGLProgram'))errors.push(message.text());
  });
  await page.route('**/src/terrain/TerrainWorld.ts*',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('daylight.update(camera, focus, network.serverNow);',`
      const capture=window.portalCapture;
      if(capture)daylight.configure(capture.hour,180);
      daylight.update(camera,focus,capture ? undefined : network.serverNow);
    `).replace('renderer.render(scene, camera);',`
      if(capture){
        const gate=scene.getObjectByName('warp-gate');
        camera.position.copy(gate.localToWorld(new THREE.Vector3(.8,1.95,4.25)));
        camera.lookAt(gate.localToWorld(new THREE.Vector3(0,.83,0)));
      }
      const previous=window.portalQA?.area===area?window.portalQA:undefined;
      const cover=host.parentElement.querySelector('.scene-loading');
      const beforeReveal=previous?.beforeReveal ?? (cover?.dataset.completed?.split(',').includes('weather')?weather.inspect():undefined);
      const afterReveal=previous?.afterReveal ?? (!cover?weather.inspect():undefined);
      window.portalQA={area,network,portal,beforeReveal,afterReveal,read:()=>({area,portalTravel,
        mine:network.players.get(network.room?.sessionId),position:prediction.position,
        path:prediction.movement.path}),gate:()=>{
          const gate=scene.getObjectByName('warp-gate');
          const model=gate?.getObjectByName('model');
          return {scale:gate?.scale.x,emissive:!!model?.material?.emissiveMap,intensity:model?.material?.emissiveIntensity,
            layers:gate?.children.map(layer=>layer.name).filter(name=>name.startsWith('warp-')),
            arrival:Math.hypot(focus.x-portal.x,focus.z-portal.z),
            rise:warpGate.destination.y-warpGate.group.position.y};
        },redirect:()=>{
          const p=prediction.position;
          moveToPoint({point:new THREE.Vector3(p.x,terrainHeight(data,p.x,p.z),p.z),normal:new THREE.Vector3(0,1,0)});
        }};
      renderer.render(scene, camera);`);
    await route.fulfill({response,body});
  });
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(()=>localStorage.setItem('mythraven.weather','snow'));
  await page.goto('/');await page.locator('#guest').click();await chooseCharacter(page);
  const expectSnowOnEntry=async()=>{
    const settled={mode:'snow',snow:1,floorCaptured:true,drifts:true};
    await expect.poll(()=>page.evaluate(()=>(window as any).portalQA?.afterReveal)).toMatchObject(settled);
    expect(await page.evaluate(()=>(window as any).portalQA?.beforeReveal)).toMatchObject(settled);
  };
  const button=page.locator('.terrain-portal-travel');
  const portalIcon=page.locator('.terrain-minimap [data-marker-type="portal"]');
  await expect(button).toBeEnabled({timeout:60000});
  await expectSnowOnEntry();
  await expect(portalIcon).toBeVisible();
  await expect(portalIcon).toHaveAttribute('transform',/^translate\(13 /);
  const expectedLayers=['warp-floor-sigil','warp-dimensional-veil','warp-rising-light',
    'warp-rising-light-cross','warp-spiral-ribbon','warp-ascending-motes'];
  expect(await page.evaluate(()=>(window as any).portalQA.gate())).toMatchObject({
    scale:13.8,emissive:true,layers:expectedLayers,
  });
  const map=await page.locator('.terrain-minimap-map > svg').boundingBox();
  const bounds=await button.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(map!.y+map!.height);
  const start=await page.evaluate(()=>(window as any).portalQA.read().position);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>page.evaluate(()=>{
    const q=(window as any).portalQA;return q.read().mine?.moving;
  })).toBe(true);
  await page.screenshot({path:'test-results/portal-travel/desktop.png'});
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','false');
  await expect.poll(()=>page.evaluate(()=>(window as any).portalQA.read().mine?.moving)).toBe(false);
  await button.click();
  await page.evaluate(()=>(window as any).portalQA.redirect());
  await expect(button).toHaveAttribute('aria-pressed','false');
  await button.click();
  await page.keyboard.press('i');
  await expect(button).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('i');
  // Use the normal server simulation and default speed all the way from the fountain.
  await expect.poll(()=>page.evaluate(()=>{
    const q=(window as any).portalQA,p=q.read().position;
    return q.area==='west-march' || Math.hypot(p.x,p.z)>100;
  }),{timeout:30000}).toBe(true);
  await page.waitForFunction(()=>{
    const q=(window as any).portalQA;return q?.area==='west-march' && q.network.connected;
  },undefined,{timeout:45000});
  expect(Math.hypot(start.x,start.z)).toBeLessThan(40);
  await expect(button).toHaveAttribute('aria-pressed','false');
  await expect(button).toBeEnabled();
  await expectSnowOnEntry();
  await expect(page.locator('.terrain-minimap-groves circle')).toHaveCount(536);
  await expect(portalIcon).toBeVisible();
  const fieldGate=await page.evaluate(()=>(window as any).portalQA.gate());
  expect(fieldGate).toMatchObject({scale:13.8,emissive:true,layers:expectedLayers});
  expect(fieldGate.arrival).toBeGreaterThan(13);
  expect(fieldGate.rise).toBeCloseTo(4.28);
  await page.evaluate(()=>((window as any).portalCapture={hour:12}));
  await expect.poll(()=>page.evaluate(()=>(window as any).portalQA.gate().intensity)).toBeCloseTo(.32);
  await page.screenshot({path:'test-results/portal-travel/gate-day.png'});
  await page.evaluate(()=>((window as any).portalCapture={hour:0}));
  await expect.poll(()=>page.evaluate(()=>(window as any).portalQA.gate().intensity)).toBeCloseTo(1.52);
  await page.screenshot({path:'test-results/portal-travel/gate-night.png'});
  await page.evaluate(()=>delete (window as any).portalCapture);
  await page.setViewportSize({width:390,height:844});
  const mobileButton=await button.boundingBox(),mobileMap=await page.locator('.terrain-minimap-map > svg').boundingBox();
  expect(mobileButton!.x).toBeGreaterThanOrEqual(0);
  expect(mobileButton!.x+mobileButton!.width).toBeLessThanOrEqual(390);
  expect(mobileButton!.y).toBeGreaterThanOrEqual(mobileMap!.y+mobileMap!.height);
  await page.screenshot({path:'test-results/portal-travel/mobile-return.png'});
  await button.click();
  await page.waitForFunction(()=>{
    const q=(window as any).portalQA;return q?.area==='city' && q.network.connected;
  },undefined,{timeout:30000});
  await expect(button).toHaveAttribute('aria-pressed','false');
  expect((await page.evaluate(()=>(window as any).portalQA.gate())).arrival).toBeGreaterThan(13);
  await expectSnowOnEntry();
  expect(errors).toEqual([]);
});
