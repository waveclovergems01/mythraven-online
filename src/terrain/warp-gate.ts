import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {WARP_GATE_SCALE} from '../../shared/west-march.mjs';
import {FOG_START,VIEW_DISTANCE} from './view-distance';

const path='/assets/models/warp-gate/';
const scale=WARP_GATE_SCALE;
const deck=.31;
const portalDepth=.12;
const tau=Math.PI*2;

export async function loadWarpGate(position:THREE.Vector3,yaw:number){
  const {scene:model}=await new GLTFLoader().loadAsync(path+'warp-gate.glb');
  const group=new THREE.Group();
  group.name='warp-gate';
  group.position.copy(position);
  group.rotation.y=yaw;
  group.scale.setScalar(scale);
  group.add(model);
  const labelPosition=position.clone();
  labelPosition.y=new THREE.Box3().setFromObject(group).max.y+.65;
  const resources=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>();
  const surfaces:THREE.MeshStandardMaterial[]=[];
  model.traverse(object=>{
    if(!(object instanceof THREE.Mesh))return;
    const material=object.material as THREE.MeshStandardMaterial;
    object.castShadow=object.receiveShadow=true;
    resources.add(object.geometry);
    resources.add(material);
    if(material.emissiveMap)resources.add(material.emissiveMap);
    surfaces.push(material);
  });
  function dispose(){
    group.removeFromParent();
    for(const resource of resources){
      resource.dispose();
      if(resource instanceof THREE.Texture && resource.image instanceof ImageBitmap)resource.image.close();
    }
  }
  let emissive:THREE.Texture;
  try{emissive=await new THREE.TextureLoader().loadAsync(path+'texture_emissive.png');}
  catch(error){dispose();throw error;}
  emissive.flipY=false;
  emissive.colorSpace=THREE.SRGBColorSpace;
  emissive.anisotropy=4;
  resources.add(emissive);
  for(const material of surfaces){
    material.map=material.emissiveMap;
    if(material.map)material.map.anisotropy=4;
    material.color.set('white');
    material.emissiveMap=emissive;
    material.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        // The supplied atlas also contains painted stone. Boost the cool magic.
        vec3 glow=texture2D(emissiveMap,vEmissiveMapUv).rgb;
        float magic=smoothstep(.035,.26,max(glow.b,glow.g)-glow.r*.85);
        totalEmissiveRadiance*=mix(.12,1.,magic);
      `);
    };
  }

  const uniforms={clock:{value:0},night:{value:0},distanceFade:{value:1},pixelRatio:{value:1}};
  const header=`uniform float clock,night,distanceFade;
    vec3 magicColor(float t){return mix(vec3(.36,.19,1.),vec3(.22,.87,1.),t);}`;
  function layer(name:string,geometry:THREE.BufferGeometry,fragment:string){
    const material=new THREE.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
      vertexShader:`varying vec2 vUv;
        void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:header+`varying vec2 vUv;
        void main(){${fragment}
          gl_FragColor=vec4(color,alpha*distanceFade*mix(.85,1.18,night));
          #include <colorspace_fragment>
        }`,
    });
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;group.add(mesh);
    resources.add(geometry);resources.add(material);
    return mesh;
  }
  const floor=layer('warp-floor-sigil',new THREE.PlaneGeometry(1.37,1.37),`
    vec2 p=vUv*2.-1.;
    float r=length(p),a=atan(p.y,p.x);
    float pulse=fract(r*.95-clock*.45);
    float ripples=pow(1.-pulse,18.)*(1.-smoothstep(.24,.95,r))*smoothstep(.0,.11,r);
    float ring=exp(-185.*abs(r-.66))+exp(-180.*abs(r-.83));
    float glints=pow(.5+.5*cos(a*14.+clock*1.8),15.)*exp(-68.*abs(r-.75));
    float alpha=.11*max(0.,1.-r)+.31*ring+.33*ripples+.48*glints;
    vec3 color=magicColor(.72)+vec3(.3)*ring;
  `);
  floor.rotation.x=-Math.PI/2;
  floor.position.set(0,deck+.018,portalDepth);

  const veil=layer('warp-dimensional-veil',new THREE.PlaneGeometry(1.15,.86),`
    vec2 p=vec2(vUv.x*2.-1.,vUv.y);
    float arch=length(vec2(p.x,max(0.,p.y-.39)*1.7));
    float silhouette=(1.-smoothstep(.74,1.,arch))*smoothstep(.0,.075,p.y);
    float drift=sin(11.*p.y-clock*2.9+4.*p.x)+.62*cos(p.x*14.+p.y*8.-clock*1.5);
    float threads=pow(.5+.5*cos(p.x*35.+sin(p.y*6.-clock*2.)*1.5),9.);
    float alpha=silhouette*(.14+.075*drift+.085*threads);
    vec3 color=magicColor(.48+.22*drift)+vec3(.11);
  `);
  veil.position.set(0,deck+.43,-.22);

  const rays=layer('warp-rising-light',new THREE.PlaneGeometry(1.13,.83),`
    float x=vUv.x*2.-1.,y=vUv.y;
    float light=0.;
    for(int i=0;i<7;i++){
      float n=float(i),center=(n-3.)*.26;
      float life=fract(clock*(.69+mod(n,3.)*.13)+n*.379);
      float head=life*(.71+.23*sin(n*2.19)*sin(n*2.19));
      float tail=max(0.,head-.38);
      float seam=x-center-(y-.5)*.048*sin(n*7.2);
      float shape=exp(-abs(seam)*mix(21.,68.,clamp(y/max(head,.01),0.,1.)));
      light+=shape*smoothstep(tail,tail+.1,y)*(1.-smoothstep(head-.11,head,y))
        *(1.-smoothstep(.66,1.,life));
    }
    float alpha=light*.67;
    vec3 color=magicColor(.92)+vec3(.42);
  `);
  rays.position.set(0,deck+.415,portalDepth+.04);
  const crossedRays=new THREE.Mesh(rays.geometry,rays.material);
  crossedRays.name='warp-rising-light-cross';
  crossedRays.rotation.y=Math.PI/2;
  crossedRays.position.copy(rays.position);
  group.add(crossedRays);

  // A ribbon winds upward through the portal volume, with both ends fading.
  const ribbonGeometry=new THREE.PlaneGeometry(1,1,88,1);
  const ribbonMaterial=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    vertexShader:`uniform float clock;
      varying vec2 vUv;
      void main(){
        vUv=uv;
        float h=uv.x,angle=h*10.8-clock*2.35;
        float radius=mix(.49,.26,h);
        vec3 p=vec3(cos(angle)*radius,.33+h*.76+(uv.y-.5)*.075*sin(h*3.14159),${portalDepth}+sin(angle)*radius*.82);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:header+`varying vec2 vUv;
      void main(){
        float edge=abs(vUv.y-.5)*2.;
        float ribbon=pow(1.-edge,1.8)+.38*exp(-74.*abs(vUv.y-.28));
        float fade=sin(vUv.x*3.14159)*(1.-smoothstep(.76,1.,vUv.x));
        float wave=.58+.42*cos(vUv.x*17.-clock*4.);
        gl_FragColor=vec4(magicColor(.91)+vec3(.53),ribbon*fade*wave*distanceFade*mix(.56,.78,night));
        #include <colorspace_fragment>
      }`,
  });
  const ribbon=new THREE.Mesh(ribbonGeometry,ribbonMaterial);
  ribbon.name='warp-spiral-ribbon';
  ribbon.frustumCulled=false;
  group.add(ribbon);
  resources.add(ribbonGeometry);resources.add(ribbonMaterial);

  const motesGeometry=new THREE.BufferGeometry();
  const motes=Float32Array.from({length:216},()=>Math.random());
  motesGeometry.setAttribute('position',new THREE.BufferAttribute(motes,3));
  const motesMaterial=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:`uniform float clock,pixelRatio;
      varying float visibility,tint;
      void main(){
        float life=fract(position.x+clock*(.35+.67*position.y));
        float a=position.z*6.28318+life*1.9;
        float r=sqrt(position.y)*mix(.55,.42,life);
        vec3 p=vec3(cos(a)*r,.323+life*(.48+.46*position.y),${portalDepth}+sin(a)*r);
        vec4 view=modelViewMatrix*vec4(p,1.);
        visibility=smoothstep(0.,.19,life)*(1.-smoothstep(.54,1.,life));
        tint=position.z;
        gl_Position=projectionMatrix*view;
        gl_PointSize=clamp((210.+630.*pow(position.z,5.))/-view.z,1.,10.)*pixelRatio;
      }`,
    fragmentShader:header+`varying float visibility,tint;
      void main(){
        vec2 p=abs(gl_PointCoord-.5)*2.;
        float r=length(p);
        float star=exp(-7.*min(p.x,p.y))*max(0.,1.-r)*step(.82,tint);
        float alpha=(.8*exp(-7.*r*r)+star)*visibility*distanceFade*smoothstep(0.,.4,1.-r);
        gl_FragColor=vec4(magicColor(tint)+vec3(.8),alpha);
        #include <colorspace_fragment>
      }`,
  });
  const particles=new THREE.Points(motesGeometry,motesMaterial);
  particles.name='warp-ascending-motes';particles.frustumCulled=false;
  group.add(particles);
  resources.add(motesGeometry);resources.add(motesMaterial);

  const sin=Math.sin(yaw),cos=Math.cos(yaw);
  const destination=new THREE.Vector3(position.x,position.y+deck*scale,position.z);
  const up=new THREE.Vector3(0,1,0);
  return {group,model,destination,labelPosition,dispose,
    walkHeight(x:number,z:number,ground:number){
      const dx=(x-position.x)/scale,dz=(z-position.z)/scale;
      const localX=dx*cos-dz*sin,localZ=dx*sin+dz*cos;
      // Ease onto the raised stone deck from its front lip and rounded sides.
      const radius=Math.hypot(localX/.78,(localZ-.03)/.89);
      const step=1-THREE.MathUtils.smoothstep(radius,.69,1.05);
      return THREE.MathUtils.lerp(ground,Math.max(ground,destination.y),step);
    },
    pick(raycaster:THREE.Raycaster){
      if(!group.visible)return;
      const hit=raycaster.intersectObject(model,true)[0];
      if(hit)return {distance:hit.distance,point:destination,normal:up};
    },
    update(seconds:number,night:number,focus:THREE.Vector3,pixelRatio:number){
      const distance=Math.hypot(position.x-focus.x,position.z-focus.z);
      group.visible=distance<VIEW_DISTANCE;
      if(!group.visible)return;
      uniforms.clock.value=seconds;
      uniforms.night.value=night;
      uniforms.distanceFade.value=1-THREE.MathUtils.smoothstep(distance,FOG_START,VIEW_DISTANCE);
      uniforms.pixelRatio.value=pixelRatio;
      for(const material of surfaces)material.emissiveIntensity=.32+night*1.2;
    },
  };
}
