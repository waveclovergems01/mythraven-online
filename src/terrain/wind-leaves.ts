import * as THREE from 'three';
import {createTreePlacements,TREE_MODELS} from '../../shared/terrain-props.mjs';
import type {TerrainData} from './terrain-data';
import {terrainHeight} from './terrain-movement';
import {FOG_START,VIEW_DISTANCE} from './view-distance';

function random(seed:number){
  const value=Math.sin(seed*127.1)*43758.5453;
  return value-Math.floor(value);
}

export function createWindLeaves(data:TerrainData){
  const trees=createTreePlacements(data).map((tree,index)=>{
    const seed=index+1;
    const interval=14+random(seed+5)*18;
    return {x:tree.x,z:tree.z,seed,interval,phase:random(seed+13)*interval,
      ground:terrainHeight(data,tree.x,tree.z),height:TREE_MODELS[tree.model].height*tree.scale};
  });
  const maxLeaves=Math.max(1,trees.length);
  const geometry=new THREE.PlaneGeometry(1,1);
  const opacity=new THREE.InstancedBufferAttribute(new Float32Array(maxLeaves),1);
  const tint=new THREE.InstancedBufferAttribute(new Float32Array(maxLeaves),1);
  geometry.setAttribute('leafOpacity',opacity);
  geometry.setAttribute('leafTint',tint);
  const light={value:1};
  const material=new THREE.ShaderMaterial({
    uniforms:{light},transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`
      attribute float leafOpacity,leafTint;
      varying vec2 leafUv;
      varying float alpha,tone;
      void main(){
        leafUv=uv;
        alpha=leafOpacity;tone=leafTint;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform float light;
      varying vec2 leafUv;
      varying float alpha,tone;
      void main(){
        vec2 p=leafUv*2.-1.;
        float bend=.16*(p.y*p.y-.5);
        float width=.74*pow(max(0.,1.-abs(p.y)),.73)*(1.-p.y*.18);
        float margin=width-abs(p.x-bend);
        float edge=smoothstep(-.045,.04,margin);
        if(edge*alpha<.015)discard;
        float vein=1.-smoothstep(.018,.075,abs(p.x-bend));
        vec3 base=mix(vec3(.21,.46,.045),vec3(.73,.65,.13),tone);
        vec3 color=base*(.72+.26*leafUv.y+.21*vein)*mix(.51,1.,light);
        gl_FragColor=vec4(color,edge*alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new THREE.InstancedMesh(geometry,material,maxLeaves);
  mesh.name='wind-leaves';
  mesh.frustumCulled=false;mesh.count=0;mesh.visible=false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const transform=new THREE.Object3D();
  let elapsedTime=0,sourceDistance:number|null=null;
  return {mesh,
    update(enabled:boolean,focus:THREE.Vector3,dt:number,brightness:number,reducedMotion:boolean){
      if(!enabled){
        mesh.count=0;mesh.visible=false;sourceDistance=null;
        return;
      }
      light.value=brightness;
      elapsedTime+=dt*(reducedMotion?.65:1);
      let active=0;
      sourceDistance=null;
      for(const tree of trees){
        if(reducedMotion && tree.seed%2===0)continue;
        const elapsed=elapsedTime+tree.phase,age=elapsed%tree.interval;
        if(age>=4.95 || (tree.x-focus.x)**2+(tree.z-focus.z)**2>(VIEW_DISTANCE+16)**2)continue;
        // Each tree has an independent schedule. The player never restarts a gust.
        const seed=random(tree.seed+Math.floor(elapsed/tree.interval)*617);
        const life=3.6+seed*1.35,phase=age/life;
        if(phase>=1)continue;
        const angle=random(seed*451+tree.seed)*Math.PI*2,offset=1.05+seed*2.2;
        const wave=age*2.4+seed*6.28;
        const x=tree.x+Math.cos(angle)*offset+age*(1.3+seed*.72)+Math.sin(wave)*.56;
        const z=tree.z+Math.sin(angle)*offset+age*.55+Math.cos(wave*.76)*.74;
        const ground=terrainHeight(data,x,z);
        const gap=(tree.ground+tree.height*(.36+seed*.18)-ground)*(1-phase);
        const distance=Math.hypot(x-focus.x,z-focus.z);
        if(gap<=.035 || distance>=VIEW_DISTANCE)continue;
        sourceDistance=Math.max(sourceDistance??0,Math.hypot(tree.x-focus.x,tree.z-focus.z));
        transform.position.set(x,ground+gap+.08,z);
        transform.rotation.set(.65+Math.sin(wave)*.8,wave*.84,wave*.66);
        const size=(.27+seed*.23)*(1+.48*THREE.MathUtils.smoothstep(distance,35,FOG_START));
        transform.scale.set(size*.78,size,1);
        transform.updateMatrix();
        mesh.setMatrixAt(active,transform.matrix);
        opacity.setX(active,THREE.MathUtils.smoothstep(phase,0,.12)*
          (1-THREE.MathUtils.smoothstep(phase,.78,1))*(1-THREE.MathUtils.smoothstep(distance,FOG_START,VIEW_DISTANCE))*.86);
        tint.setX(active,seed);
        active++;
      }
      mesh.count=active;mesh.visible=active>0;
      mesh.instanceMatrix.needsUpdate=opacity.needsUpdate=tint.needsUpdate=true;
    },
    inspect:()=>({count:mesh.count,sourceDistance,fogStart:FOG_START}),
    dispose(){mesh.removeFromParent();mesh.dispose();material.dispose();geometry.dispose();},
  };
}
