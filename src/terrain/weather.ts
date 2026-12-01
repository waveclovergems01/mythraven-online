import * as THREE from 'three';
import {TERRAIN,type TerrainData} from './terrain-data';
import type {SurfaceShader} from './lantern-spill';
import {createRainCloud} from './weather-volume';
import {createSnowDrifts,snowPatternGLSL} from './snow-drifts';
import {createWindLeaves} from './wind-leaves';

const rainSize=100;
const rainHalfSize=rainSize/2;
const rainCloudAltitude=60;
const rainTopAltitude=91;
const rainCount=14400,snowCount=6400;
const atlasSize=768;
const skyHeight=134;
const depthRange=164;
const surfaceGLSL=`float surface(vec2 p){
  vec2 uv=vec2(p.x,-p.y)/${TERRAIN.size.toFixed(1)}+.5;
  return max(0.,${skyHeight.toFixed(1)}-${depthRange.toFixed(1)}*texture2D(floorDepth,uv).r);
}`;

/** Capture the uppermost static surface once, like a grid of downward raycasts. */
function capturePrecipitationFloor(renderer:THREE.WebGLRenderer,roots:THREE.Object3D[]){
  const half=TERRAIN.size/2;
  const camera=new THREE.OrthographicCamera(-half,half,half,-half,0,depthRange);
  camera.position.y=skyHeight;
  camera.up.set(0,0,-1);
  camera.lookAt(0,0,0);
  const target=new THREE.WebGLRenderTarget(atlasSize,atlasSize,{
    depthTexture:new THREE.DepthTexture(atlasSize,atlasSize,THREE.UnsignedIntType),
  });
  const pass=new THREE.Scene();
  const material=new THREE.MeshDepthMaterial({side:THREE.DoubleSide});
  // Share the existing mesh buffers. The render proxies have their own visibility.
  for(const root of roots){
    root.updateWorldMatrix(true,true);
    root.traverse(object=>{
      if(!(object instanceof THREE.Mesh) || object.name==='continuous-terrain')return;
      let proxy:THREE.Mesh;
      if(object instanceof THREE.InstancedMesh){
        const instanced=new THREE.InstancedMesh(object.geometry,material,0);
        instanced.instanceMatrix=object.instanceMatrix;
        instanced.count=object.count;
        instanced.boundingSphere=object.boundingSphere;
        proxy=instanced;
      }else proxy=new THREE.Mesh(object.geometry,material);
      proxy.matrixAutoUpdate=false;
      proxy.matrix.copy(object.matrixWorld);
      pass.add(proxy);
    });
  }
  const previous=renderer.getRenderTarget();
  try{
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(pass,camera);
  }catch(error){
    target.dispose();
    throw error;
  }finally{
    renderer.setRenderTarget(previous);
    material.dispose();
  }
  return target;
}

export function createWeather(data:TerrainData){
  const accumulation={value:0}, rainfall={value:0}, rainCenter={value:new THREE.Vector2()};
  const heat={value:0},heatClock={value:0};
  const rainCloud=createRainCloud(rainSize,rainCloudAltitude),drifts=createSnowDrifts(surfaceGLSL,data);
  const windLeaves=createWindLeaves(data);
  const group=new THREE.Group();
  const rainGround={value:0};
  const uniforms={
    floorDepth:{value:null as THREE.DepthTexture|null},clock:{value:0},frameRatio:{value:1},
    wet:rainfall,rainCenter,rainGround,snow:{value:0},snowCenter:{value:new THREE.Vector2()},light:{value:1},
  };
  const seeds=new Float32Array(rainCount*3);
  let seed=294643;
  for(let i=0;i<seeds.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    seeds[i]=seed/4294967296;
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(seeds,3));
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      uniform sampler2D floorDepth;
      uniform float clock,frameRatio,wet,snow,light,rainGround;
      uniform vec2 rainCenter,snowCenter;
      varying float alpha,flake,splash;
      ${surfaceGLSL}
      void main(){
        vec3 key=position;
        flake=step(wet,snow);
        float density=mix(wet,snow,flake);
        vec2 rain=rainCenter+(key.xy-.5)*${rainSize.toFixed(1)};
        // Wrap a world-aligned snow field around the render range as the player moves.
        vec2 field=snowCenter+mod((key.xy-.5)*242.-snowCenter+121.,242.)-121.;
        float phase=fract(key.z+clock*mix(.58,.18,flake)*(.73+key.y*.51));
        float fall=min(phase/.88,1.);
        vec2 drift=mix(vec2(-4.7,1.3)*(1.-fall),vec2(sin(clock*1.65+key.y*70.),cos(clock*1.3+key.x*53.))*1.25,flake);
        vec2 xz=mix(rain,field,flake)+drift;
        float floorY=surface(xz);
        float rainColumn=max(8.,rainGround+${rainTopAltitude.toFixed(1)}-floorY);
        float height=mix(rainColumn,31.,flake)*(1.-fall);
        splash=step(.88,phase)*(1.-flake);
        float landing=(phase-.88)/.12;
        vec4 view=viewMatrix*vec4(xz.x,floorY+max(.06,height),xz.y,1.);
        gl_Position=projectionMatrix*view;
        float size=mix(13.,4.6,flake)*clamp(24./max(1.,-view.z),.38,1.);
        gl_PointSize=mix(size,4.+landing*7.,splash)*frameRatio;
        vec2 rainOffset=abs(xz-rainCenter);
        float inside=mix(1.-smoothstep(${(rainHalfSize-5).toFixed(1)},${rainHalfSize.toFixed(1)},max(rainOffset.x,rainOffset.y)),
          1.-smoothstep(94.,112.,distance(xz,snowCenter)),flake);
        alpha=density*inside*mix(.77,.88,flake)*smoothstep(0.,.07,phase);
        alpha*=mix(mix(1.,1.-clamp(landing,0.,1.),splash),1.-smoothstep(.86,.99,phase),flake);
        alpha*=mix(.77,1.,light);
      }`,
    fragmentShader:`
      varying float alpha,flake,splash;
      void main(){
        vec2 p=gl_PointCoord*2.-1.;
        float streak=exp(-19.*abs(p.x+p.y*.26))*(1.-smoothstep(.28,.97,abs(p.y)));
        float ring=exp(-13.*abs(length(vec2(p.x,p.y*1.65))-.61));
        float crystal=1.-smoothstep(.17,.91,length(p));
        float a=alpha*mix(mix(streak,ring*.7,splash),crystal,flake);
        if(a<.012)discard;
        gl_FragColor=vec4(mix(vec3(.64,.80,.96),vec3(.90,.96,1.),flake),a);
        #include <colorspace_fragment>
      }`,
  });
  const particles=new THREE.Points(geometry,material);
  particles.name='weather-precipitation';
  particles.visible=false;
  particles.frustumCulled=false;
  group.add(drifts.mesh,rainCloud.mesh,particles,windLeaves.mesh);
  let atlas:THREE.WebGLRenderTarget|undefined, mode='auto', coverage=.45, storm=0,summer=0;
  function invalidateFloor(){
    atlas?.dispose();
    atlas=undefined;
    uniforms.floorDepth.value=null;
  }
  function moveRain(focus:THREE.Vector3){
    rainCenter.value.set(focus.x,focus.z);
    rainGround.value=focus.y;
  }
  return {
    group,invalidateFloor,moveRain,
    installSurface(shader:SurfaceShader){
      Object.assign(shader.uniforms,{weatherSnow:accumulation,weatherRain:rainfall,weatherRainCenter:rainCenter,weatherHeat:heat,heatClock});
      if(shader.vertexShader.includes('#define WEATHER_GROUND')){
        shader.vertexShader='uniform float weatherSnow;\n'+snowPatternGLSL+shader.vertexShader;
        shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          if(weatherSnow>.002){
            float blanket=smoothstep(0.,.78,weatherSnow)*smoothstep(.12,1.3,position.y);
            transformed.y+=blanket*snowBanks(position.xz)*.28;
          }
        `);
      }
      shader.fragmentShader=`
        uniform float weatherSnow,weatherRain,weatherHeat,heatClock; uniform vec2 weatherRainCenter;
        ${snowPatternGLSL}
      `+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        #ifdef WEATHER_GROUND
          if(weatherHeat>.002){
            float sunBaked=snowNoise(distanceWorld.xz*.035);
            vec3 dry=diffuseColor.rgb*vec3(1.27,1.04,.69)+vec3(.028,.010,.0);
            float straw=groundBlend.x*smoothstep(.30,.78,sunBaked)*.58;
            float grain=dot(diffuseColor.rgb,vec3(.30,.59,.11));
            dry=mix(dry,vec3(.53,.35,.123)*(.33+grain),straw);
            diffuseColor.rgb=mix(diffuseColor.rgb,dry,weatherHeat*.84);
            roughnessFactor=mix(roughnessFactor,.97,weatherHeat*.48);
          }
        #endif
        float snowCover=0.;
        float snowRelief=0.;
        if(weatherSnow>.002 || weatherRain>.002){
          float upwards=dot(normal,normalize(viewMatrix[1].xyz));
          vec2 surfaceXZ=distanceWorld.xz;
          vec2 wetOffset=abs(surfaceXZ-weatherRainCenter);
          float wetSurface=weatherRain*(1.-smoothstep(${(rainHalfSize-5).toFixed(1)},${rainHalfSize.toFixed(1)},max(wetOffset.x,wetOffset.y)));
          diffuseColor.rgb*=1.-wetSurface*.24;
          roughnessFactor=mix(roughnessFactor,min(roughnessFactor,.41),wetSurface*smoothstep(.05,.85,upwards)*.65);
          if(weatherSnow>.002){
            vec3 p=distanceWorld;
            vec2 pattern=snowPattern(p);
            float mask=pattern.x,scraps=pattern.y;
            float heaps=smoothstep(.47,.75,mask);
            float catchSnow=smoothstep(.30,.67,upwards)*smoothstep(.12,1.3,p.y)*smoothstep(0.,.78,weatherSnow);
            snowCover=catchSnow*mix(.965,1.,heaps);
            snowRelief=catchSnow*(heaps*.065+scraps*.016);
            vec3 snowTint=mix(vec3(.79,.86,.93),vec3(.88,.92,.97),heaps)*(.96+scraps*.05);
            #ifdef WEATHER_GROUND
              // One continuous albedo. Large banks read through their shape and lighting.
              snowCover=smoothstep(.12,1.3,groundPoint.y)*smoothstep(0.,.78,weatherSnow);
              normal=normalize(mix(normal,nonPerturbedNormal,snowCover));
              float sheets=snowBanks(surfaceXZ);
              snowRelief=snowCover*sheets*1.35;
              snowTint=vec3(.875,.905,.94);
            #endif
            diffuseColor.rgb=mix(diffuseColor.rgb,snowTint,snowCover);
            roughnessFactor=mix(roughnessFactor,.93,snowCover);
          }
        }
        // Derivatives stay outside the weather branch for defined neighbouring samples.
        vec3 snowDx=dFdx(-vViewPosition),snowDy=dFdy(-vViewPosition);
        vec3 snowR1=cross(snowDy,normal),snowR2=cross(normal,snowDx);
        float snowDet=dot(snowDx,snowR1);
        vec2 reliefSlope=vec2(dFdx(snowRelief),dFdy(snowRelief));
        if(abs(snowDet)>.0000001 && snowCover>0.){
          normal=normalize(abs(snowDet)*normal-sign(snowDet)*(reliefSlope.x*snowR1+reliefSlope.y*snowR2));
        }
      `).replace('#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        totalEmissiveRadiance*=1.-snowCover*.72;
      `).replace('#include <opaque_fragment>',`
        if(weatherHeat>.002){
          float lowAir=1.-smoothstep(5.,22.,distanceWorld.y);
          float remote=smoothstep(23.,140.,distance(distanceWorld.xz,distanceFocus));
          float ripple=sin(distanceWorld.x*.34+distanceWorld.z*.52+distanceWorld.y*2.2+
            sin(distanceWorld.z*.16+heatClock*1.5)*1.8-heatClock*2.4);
          float haze=weatherHeat*lowAir*remote*(.16+.032*ripple);
          outgoingLight=mix(outgoingLight,vec3(.83,.61,.35),haze);
        }
        #include <opaque_fragment>
      `);
    },
    update(options:{mode:string;instant?:boolean;time:number;dt:number;focus:THREE.Vector3;daylight:number;solarHeat:number;lightDirection:THREE.Vector3;reducedMotion:boolean;renderer:THREE.WebGLRenderer;surfaces:THREE.Object3D[]}){
      const {mode:next,instant,time,dt,focus,daylight,solarHeat,lightDirection,reducedMotion,renderer,surfaces}=options;
      const transition=(value:number,target:number,rate:number)=>instant?target:THREE.MathUtils.damp(value,target,rate,dt);
      if(mode!==next && next==='rain')moveRain(focus);
      mode=next;
      summer=transition(summer,mode==='summer'?1:0,2);
      heat.value=summer*solarHeat;
      heatClock.value=reducedMotion?0:time;
      rainfall.value=transition(rainfall.value,mode==='rain'?1:0,2.7);
      uniforms.snow.value=transition(uniforms.snow.value,mode==='snow'?1:0,2.3);
      accumulation.value=transition(accumulation.value,mode==='snow'?1:0,mode==='snow'?.43:.95);
      const rainX=rainCenter.value.x-focus.x,rainZ=rainCenter.value.y-focus.z;
      const rainDistance=Math.hypot(rainX,rainZ),rainEdge=Math.max(Math.abs(rainX),Math.abs(rainZ));
      const localRain=rainfall.value*(1-THREE.MathUtils.smoothstep(rainEdge,rainHalfSize-5,rainHalfSize+19));
      const auto=.46+.24*Math.sin(time*.018)+.15*Math.sin(time*.009+1.3);
      const cloudTarget=mode==='summer'?.07:mode==='clear'?.09:mode==='cloudy'?.86:mode==='snow'?.83:Math.max(auto,.94*localRain);
      coverage=transition(coverage,cloudTarget,.85);
      storm=transition(storm,Math.max(localRain,uniforms.snow.value*.45),1.5);
      rainCloud.update(rainCenter.value.x,rainGround.value,rainCenter.value.y,
        rainfall.value*(1-THREE.MathUtils.smoothstep(rainDistance,95,230)),reducedMotion?0:time,daylight);
      particles.visible=Math.max(rainfall.value,uniforms.snow.value)>.015;
      if(particles.visible){
        geometry.setDrawRange(0,rainfall.value>uniforms.snow.value?rainCount:snowCount);
        atlas??=capturePrecipitationFloor(renderer,surfaces);
        uniforms.floorDepth.value=atlas.depthTexture;
        uniforms.clock.value=reducedMotion?time*.35:time;
        uniforms.frameRatio.value=renderer.getPixelRatio();
        uniforms.snowCenter.value.set(focus.x,focus.z);
        uniforms.light.value=daylight;
      }
      drifts.update(atlas?.depthTexture??null,accumulation.value,focus,daylight,lightDirection);
      windLeaves.update(mode!=='snow' && uniforms.snow.value<=.015,focus,dt,daylight,reducedMotion);
      return {seconds:reducedMotion?0:time,coverage,storm,heat:heat.value};
    },
    inspect:()=>({mode,coverage,storm,heat:heat.value,snow:accumulation.value,rain:rainfall.value,leaves:windLeaves.inspect(),
      rainCenter:rainCenter.value.toArray(),rainSize,rainGround:rainGround.value,floorCaptured:!!atlas,
      cloud:rainCloud.mesh.visible?rainCloud.mesh.position.toArray():undefined,drifts:drifts.mesh.visible,driftFogStart:drifts.fogStart}),
    dispose(){group.removeFromParent();rainCloud.dispose();drifts.dispose();windLeaves.dispose();material.dispose();geometry.dispose();invalidateFloor();},
  };
}
