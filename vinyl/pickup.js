import {T,V,PI,group,mesh,material,box,rod,ring,curve,cyl,ball} from './geometry.js';
export function pickup(stage){
 const bronze=material('Patinated brass',0x9a7651,.31,.76),gold=material('Turned champagne brass',0xc4a178,.24,.84),gun=material('Blued steel',0x383a40,.30,.70),ivory=material('Ceramic insulator',0xccc3ac,.48,.12),ruby=material('Stylus diamond',0xdac9a9,.2,.25);
 const chassis=group('Bearing pedestal',stage);chassis.position.set(2.598,0,-1.13);
 // The pivot is outside the vinyl and bears directly on the top of the case.
 let pod=cyl(chassis,gun,[-.041,.354,.012],.219,.186,.123,64);pod.scale.x=1.12;for(let a of [-1.9,.52,2.64])cyl(chassis,gold,[Math.cos(a)*.185-.020,.415,Math.sin(a)*.167],.013,.014,.012,16);
 cyl(chassis,gun,[0,.422,0],.195,.224,.081,56);cyl(chassis,bronze,[0,.487,0],.172,.194,.059,56);
 cyl(chassis,gun,[0,.569,0],.090,.12,.134,48);cyl(chassis,gold,[0,.635,0],.140,.140,.043,48);
 for(let side of [-1,1]){let x=side*.114;box(chassis,bronze,[x,.700,0],[.045,.156,.136]);let cap=rod(chassis,gun,[x-side*.015,.759,0],[x+side*.032,.759,0],.061,.061,32);rod(chassis,gold,[x+side*.032,.759,0],[x+side*.036,.759,0],.033,.033,24);}

 const arm=group('Gimballed pickup',stage);arm.position.set(2.598,.759,-1.13);
 rod(arm,gun,[-.121,0,0],[.121,0,0],.040,.040,24);
 curve(arm,gold,[[0,0,-.435],[0,0,-.05],[.012,.007,.36],[.039,.005,.76],[.063,-.017,1.28],[.057,-.066,1.65],[-.059,-.102,1.92],[-.177,-.134,2.079]],.025,54);
 rod(arm,gun,[0,0,-.41],[0,0,-.223],.093,.095,48);for(let i=0;i<9;i++)rod(arm,i%3?bronze:gun,[0,0,-.407+i*.020],[0,0,-.398+i*.020],.095,.095,48);
 rod(arm,bronze,[.0,.002,.075],[.006,.004,.184],.046,.041,24);
 const shell=group('Headshell with removable cartridge',arm);shell.position.set(-.174,-.134,2.075);shell.rotation.y=-.57;
 const shellPlate=new T.Shape();shellPlate.moveTo(-.044,-.03);shellPlate.lineTo(.044,-.03);shellPlate.lineTo(.064,.115);shellPlate.lineTo(.047,.241);shellPlate.lineTo(-.054,.241);shellPlate.lineTo(-.063,.148);shellPlate.closePath();
 const top=mesh(shell,new T.ExtrudeGeometry(shellPlate,{depth:.015,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:.006,bevelThickness:.004}),gun,[0,.007,0]);top.rotation.x=Math.PI/2;
 for(let s of [-1,1]){cyl(shell,gold,[s*.037,.014,.118],.012,.012,.010,14);box(shell,gun,[s*.037,.020,.118],[.013,.0018,.0027]);}
 box(shell,ivory,[0,-.035,.152],[.085,.065,.139]);box(shell,gun,[0,-.078,.167],[.076,.037,.115]);
 curve(shell,gold,[[.052,.003,.068],[.084,.037,.071],[.124,.078,.085],[.141,.085,.125]],.008,16);
 const tip=group('Diamond contact',shell);tip.position.set(-.003,.474-.759+.134,.200);
 rod(shell,bronze,[0,-.087,.142],[-.003,tip.position.y+.007,.200],.008,.003,10);ball(shell,ruby,tip.position.toArray(),[.003,.004,.003],8);
 arm.userData.contact=tip;return arm;
}
