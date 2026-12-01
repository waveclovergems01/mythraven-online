import * as THREE from 'three';

export function createRainCloud(rainSize:number,altitude:number){
  const halfWidth=rainSize*.56,halfDepth=rainSize*.52;
  const geometry=new THREE.BoxGeometry(halfWidth*2,39,halfDepth*2);
  const uniforms={rain:{value:0},clock:{value:0},light:{value:1},center:{value:new THREE.Vector3()}};
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:THREE.BackSide,
    vertexShader:`varying vec3 cloudWorld;
      void main(){
        cloudWorld=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(cloudWorld,1.);
      }`,
    fragmentShader:`
      uniform float rain,clock,light;
      uniform vec3 center;
      varying vec3 cloudWorld;
      float hash(vec3 p){
        p=fract(p*.1031);p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float noise(vec3 p){
        vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        vec4 k=vec4(hash(i),hash(i+vec3(1,0,0)),hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)));
        vec4 t=vec4(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)));
        k=mix(k,t,f.z);
        return mix(mix(k.x,k.y,f.x),mix(k.z,k.w,f.x),f.y);
      }
      float cloudShape(vec3 p,vec3 offset,vec3 size){return 1.-length((p-offset)/size);}
      float density(vec3 p){
        p.xz*=vec2(${(45/halfWidth).toFixed(3)},${(39/halfDepth).toFixed(3)});
        float body=cloudShape(p,vec3(0,1,0),vec3(33,13,34));
        body=max(body,cloudShape(p,vec3(-25,-3,3),vec3(17,8,21)));
        body=max(body,cloudShape(p,vec3(22,-2,-7),vec3(19,10,22)));
        body=max(body,cloudShape(p,vec3(7,5,19),vec3(20,10,17)));
        body=max(body,cloudShape(p,vec3(-10,7,-13),vec3(20,10,17)));
        body=max(body,cloudShape(p,vec3(-4,-8,0),vec3(24,10,24)));
        body=max(body,cloudShape(p,vec3(-14,-6,23),vec3(17,8,14)));
        body=max(body,cloudShape(p,vec3(17,-5,15),vec3(18,8,17)));
        body=max(body,cloudShape(p,vec3(9,-7,-23),vec3(19,8,14)));
        if(body<-.26)return 0.;
        vec3 q=p*.13+vec3(clock*.15,0.,clock*.04);
        float grain=noise(q)*.75+noise(q*2.23)*.25;
        return smoothstep(.015,.32,body+(.5-grain)*.58);
      }
      void main(){
        vec3 origin=cameraPosition-center;
        vec3 ray=normalize(cloudWorld-cameraPosition);
        vec3 inverse=1./mix(vec3(.00001),ray,step(vec3(.00001),abs(ray)));
        vec3 extent=vec3(${halfWidth.toFixed(1)},19.5,${halfDepth.toFixed(1)});
        vec3 a=(-extent-origin)*inverse,b=(extent-origin)*inverse;
        vec3 lo=min(a,b),hi=max(a,b);
        float near=max(0.,max(lo.x,max(lo.y,lo.z))),far=min(hi.x,min(hi.y,hi.z));
        if(far<=near)discard;
        float stepSize=(far-near)/18.;
        float absorb=0.;
        vec3 tint=vec3(0.);
        for(int i=0;i<18;i++){
          vec3 p=origin+ray*(near+(float(i)+.5)*stepSize);
          float d=density(p);
          if(d>0.){
            float rim=clamp(.62-d*.42+p.y*.035-p.x*.004,0.,1.);
            vec3 shadow=mix(vec3(.016,.026,.048),vec3(.029,.039,.057),light);
            vec3 silver=mix(vec3(.052,.076,.12),vec3(.27,.32,.40),light);
            float a=(1.-exp(-d*stepSize*.16))*(1.-absorb);
            tint+=mix(shadow,silver,rim)*a;absorb+=a;
          }
          if(absorb>.98)break;
        }
        float alpha=absorb*rain*mix(.55,.77,smoothstep(-.65,.15,ray.y));
        if(alpha<.012)discard;
        gl_FragColor=vec4(tint/max(absorb,.001),alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='local-rain-cloud';mesh.visible=false;
  return {mesh,
    update(x:number,y:number,z:number,rain:number,time:number,light:number){
      mesh.visible=rain>.02;
      if(!mesh.visible)return;
      mesh.position.set(x,y+altitude,z);
      uniforms.center.value.copy(mesh.position);
      uniforms.rain.value=rain;uniforms.clock.value=time;uniforms.light.value=light;
    },
    dispose(){mesh.removeFromParent();material.dispose();geometry.dispose();},
  };
}
