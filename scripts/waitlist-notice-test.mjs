import assert from 'node:assert/strict';
const base=process.argv[2]??'http://localhost:5290';
function client(){let cookie='';return async(method,path,body)=>{const r=await fetch(base+'/api'+path,{method,headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,200,JSON.stringify(b));return b;};}
const admin=client();await admin('POST','/auth/dev',{email:'admin@slou.test'});
const tag=Date.now().toString(36),date=new Date(Date.now()+86400000).toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'}),time='19:23';
const teacher=await admin('POST','/admin/finance/teachers',{name:'Espera QA '+tag,scheme:'per_class_flat',rateCents:30000});
await admin('POST','/staff/classes/extra',{teacherId:teacher.id,date,time,classTypeId:'class-default'});
const booked=[];let waiting;
for(let i=0;i<7;i++){
 const c=client(),u=await c('POST','/register',{firstName:'Espera',lastName:tag+i,email:`wait-${tag}-${i}@slou.test`,phone:'55'+String(Date.now()+i).slice(-8),privacyAccepted:true,marketingOptIn:false});
 const b=await admin('POST','/staff/bookings',{publicId:u.user.publicId,date,time,via:'courtesy',waitlist:i===6});
 if(i===6)waiting={c,id:b.booking.id};else booked.push(b.booking.id);
}
let schedule=await waiting.c('GET','/me/schedule');assert.equal(schedule.bookings.find(b=>b.id===waiting.id).position,1);
assert.notEqual((await waiting.c('GET','/me/reminder')).title,'Ya tienes lugar');
await admin('POST',`/staff/bookings/${booked[0]}/cancel`,{});
const notice=await waiting.c('GET','/me/reminder');assert.equal(notice.title,'Ya tienes lugar');assert.equal(notice.bookingId,waiting.id);
schedule=await waiting.c('GET','/me/schedule');assert.equal(schedule.bookings.find(b=>b.id===waiting.id).status,'booked');
await admin('POST',`/staff/bookings/${waiting.id}/cancel`,{});assert.notEqual((await waiting.c('GET','/me/reminder')).title,'Ya tienes lugar');
console.log('ALL PASSED (waitlist position; no premature notice; committed promotion; no stale cancelled notice)');
