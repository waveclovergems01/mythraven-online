import * as THREE from 'three';
import {TERRAIN,type TerrainData} from './terrain-data';
import {FOG_START,VIEW_DISTANCE} from './view-distance';

export const snowPatternGLSL=`
  float snowHash(vec2 p){
    vec3 k=fract(p.xyx*.1031);k+=dot(k,k.yzx+33.33);
    return fract((k.x+k.y)*k.z);
  }
  float snowNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(snowHash(i),snowHash(i+vec2(1,0)),f.x),
               mix(snowHash(i+vec2(0,1)),snowHash(i+1.),f.x),f.y);
  }
  vec2 snowPattern(vec3 p){
    vec2 grain=p.xz+vec2(p.y*.18,-p.y*.15);
    float banks=snowNoise(grain*.63)*.66+snowNoise(grain*1.7)*.34;
    float scraps=snowNoise(grain*3.9);
    return vec2(banks*.89+scraps*.11,scraps);
  }
  float snowBanks(vec2 p){
    vec2 wind=vec2(dot(p,vec2(.84,.54)),dot(p,vec2(-.54,.84)));
    vec2 rolling=wind+7.*(vec2(snowNoise(p*.043+12.),snowNoise(p*.051-19.))-.5);
    float sheet=snowNoise(rolling*vec2(.036,.057));
    float ridges=snowNoise(rolling*vec2(.082,.14)+23.);
    return smoothstep(.23,.74,sheet*.79+ridges*.21);
  }
`;

export function createSnowDrifts(surfaceGLSL:string,data:TerrainData){
  const groundHeights=new THREE.DataTexture(data.heights,data.side,data.side,THREE.RedFormat,THREE.FloatType);
  groundHeights.needsUpdate=true;
  const sides=24,rings=6;
  const positions=[0,0,0],indices:number[]=[];
  for(let ring=1;ring<=rings;ring++){
    for(let side=0;side<sides;side++){
      const angle=side/sides*Math.PI*2;
      positions.push(Math.cos(angle)*ring/rings,0,Math.sin(angle)*ring/rings);
      const inner=1+(ring-2)*sides,outer=inner+sides;
      const next=(side+1)%sides;
      if(ring===1)indices.push(0,outer+next,outer+side);
      else indices.push(inner+side,outer+next,outer+side,inner+side,inner+next,outer+next);
    }
  }
  const geometry=new THREE.InstancedBufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  // Fixed world cells keep the same drifts visible as the player crosses the map.
  const width=Math.ceil(TERRAIN.size/12),cellCount=width*width;
  const offsets=new Float32Array(cellCount*2);
  for(let i=0;i<cellCount;i++){
    const x=i%width-Math.floor(width/2),z=Math.floor(i/width)-Math.floor(width/2);
    offsets.set([x,z],i*2);
  }
  geometry.instanceCount=cellCount;
  geometry.setAttribute('driftCell',new THREE.InstancedBufferAttribute(offsets,2));
  const uniforms={
    floorDepth:{value:null as THREE.DepthTexture|null},groundHeights:{value:groundHeights},snow:{value:0},light:{value:1},
    focus:{value:new THREE.Vector2()},lightDirection:{value:new THREE.Vector3()},
  };
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      attribute vec2 driftCell;
      uniform sampler2D floorDepth,groundHeights;
      uniform vec2 focus;
      uniform float snow;
      varying vec3 driftWorld;
      varying vec3 driftNormal;
      varying float driftAlpha;
      ${surfaceGLSL}
      ${snowPatternGLSL}
      void main(){
        vec2 cell=driftCell;
        float seed=snowHash(cell+17.);
        vec2 p=(cell+vec2(snowHash(cell+6.),snowHash(cell+29.)))*12.;
        if(seed<.27 || distance(p,focus)>${(VIEW_DISTANCE+8).toFixed(1)}
          || max(abs(p.x),abs(p.y))>${(TERRAIN.size/2-5).toFixed(1)}){
          gl_Position=vec4(2.,2.,2.,1.);return;
        }
        float floorY=surface(p);
        vec2 groundUV=((p/${TERRAIN.size.toFixed(1)}+.5)*${(data.side-1).toFixed(1)}+.5)/${data.side.toFixed(1)};
        // Ground banks are part of the shared terrain surface, so this layer only sits on props.
        if(abs(floorY-texture2D(groundHeights,groundUV).r)<.6){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec2 gradient=vec2(surface(p+vec2(1.3,0.))-surface(p-vec2(1.3,0.)),
                          surface(p+vec2(0.,1.3))-surface(p-vec2(0.,1.3)))/2.6;
        float diagonal=gradient.x+gradient.y;
        vec2 errors=vec2(surface(p+1.)-floorY-diagonal,surface(p-1.)-floorY+diagonal);
        bool fits=max(abs(errors.x),abs(errors.y))<.78 && length(gradient)<1.05 && floorY>1.1;
        float growth=smoothstep(.21+seed*.26,.59+seed*.24,snow);
        if(!fits || growth<.02){gl_Position=vec4(2.,2.,2.,1.);return;}
        float a=snowHash(cell+57.)*6.283185;
        mat2 rotation=mat2(cos(a),sin(a),-sin(a),cos(a));
        float size=pow(snowHash(cell+8.),1.55);
        float slope=length(gradient);
        float wide=1.-.58*smoothstep(.24,.75,slope);
        vec2 radii=mix(vec2(.85,.64),vec2(5.,4.),size)*wide;
        radii.y*=mix(.54,1.,snowHash(cell-9.));
        float r=length(position.xz),angle=atan(position.z,position.x+.0001);
        float outline=1.+r*(.17*sin(angle*2.+seed*6.)+.13*cos(angle*3.-a)+.07*sin(angle*5.+a));
        vec2 shift=rotation*(position.xz*radii)*outline;
        vec2 xz=p+shift;
        float plane=floorY+dot(gradient,shift),support=surface(xz);
        float fit=1.-smoothstep(.44,1.25,abs(support-plane));
        float roundness=max(0.,1.-r*r);
        float shoulder=pow(roundness,1.75);
        vec2 phase=position.xz*vec2(5.,7.)+vec2(a,seed*7.);
        float folds=.79+.13*sin(phase.x)+.08*cos(phase.y);
        float thickness=mix(.23,.93,size)*growth;
        float height=thickness*shoulder*folds;
        vec2 ridgeSlope=-3.5*position.xz*pow(roundness,.75)*folds+
          shoulder*vec2(.65*cos(phase.x),-.56*sin(phase.y));
        vec2 totalSlope=gradient+rotation*(ridgeSlope*thickness/radii);
        float y=mix(plane,support,fit*.64)+height+.018;
        driftWorld=vec3(xz.x,y,xz.y);
        driftNormal=vec3(-totalSlope.x,1.,-totalSlope.y);
        driftAlpha=growth*fit*(1.-smoothstep(.58,.99,r));
        gl_Position=projectionMatrix*viewMatrix*vec4(driftWorld,1.);
      }`,
    fragmentShader:`
      uniform vec3 lightDirection;
      uniform float light;
      uniform vec2 focus;
      varying vec3 driftWorld;
      varying vec3 driftNormal;
      varying float driftAlpha;
      ${snowPatternGLSL}
      void main(){
        float lambert=max(0.,dot(normalize(driftNormal),lightDirection));
        float fluff=snowNoise(driftWorld.xz*6.);
        vec3 pale=vec3(.85,.91,.98)*(.97+fluff*.055);
        vec3 shade=mix(vec3(.23,.32,.48),vec3(.85,.89,.92),light);
        float fog=1.-smoothstep(${FOG_START.toFixed(1)},${VIEW_DISTANCE.toFixed(1)},distance(driftWorld.xz,focus));
        gl_FragColor=vec4(pale*shade*(.53+.67*lambert),driftAlpha*fog*.94);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='snow-drifts';mesh.frustumCulled=false;mesh.visible=false;
  return {mesh,fogStart:FOG_START,
    update(depth:THREE.DepthTexture|null,snow:number,focus:THREE.Vector3,light:number,direction:THREE.Vector3){
      mesh.visible=!!depth && snow>.18;
      if(!mesh.visible)return;
      uniforms.floorDepth.value=depth;uniforms.snow.value=snow;
      uniforms.focus.value.set(focus.x,focus.z);uniforms.light.value=light;uniforms.lightDirection.value.copy(direction);
    },
    dispose(){mesh.removeFromParent();material.dispose();geometry.dispose();groundHeights.dispose();},
  };
}
