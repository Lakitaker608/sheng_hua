import * as T from 'three';
export {T}; export const PI=Math.PI, TAU=2*PI;
let seed=2491;export function random(){ seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296; }export const between=(a,b)=>a+(b-a)*random();
export const V=(x,y,z)=>new T.Vector3(x,y,z);export function group(name,parent){let g=new T.Group();g.name=name;parent?.add(g);return g;}
export function material(n,color,roughness=.52,metalness=0,extra={}){let m=new T.MeshStandardMaterial({color,roughness,metalness,...extra});m.name=n;return m;}
export function mesh(g,geo,m,pos=[0,0,0]){let obj=new T.Mesh(geo,m);obj.position.set(...pos);obj.castShadow=true;obj.receiveShadow=true;g.add(obj);return obj;}
export function box(g,m,pos,size){return mesh(g,new T.BoxGeometry(...size),m,pos);}
export function ball(g,m,pos,size,seg=10){let o=mesh(g,new T.SphereGeometry(1,seg,Math.max(5,seg>>1)),m,pos);o.scale.set(...size);return o;}
export function cyl(g,m,pos,rt,rb,h,n=80){return mesh(g,new T.CylinderGeometry(rt,rb,h,n),m,pos);}
export function ring(g,m,pos,r,t,flat=true,n=120){let o=mesh(g,new T.TorusGeometry(r,t,8,n),m,pos);if(flat)o.rotation.x=PI/2;return o;}
export function rod(g,m,a,b,r,r2=r,n=8){let A=V(...a),B=V(...b);let o=mesh(g,new T.CylinderGeometry(r2,r,A.distanceTo(B),n),m);o.position.copy(A).lerp(B,.5);o.quaternion.setFromUnitVectors(V(0,1,0),B.sub(A).normalize());return o;}
export function curve(g,m,pts,r,n=36){let c=new T.CatmullRomCurve3(pts.map(p=>V(...p)));return mesh(g,new T.TubeGeometry(c,n,r,7,false),m);}
