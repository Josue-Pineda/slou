// Run against a local server with LOYALTY_ENABLED unset (the production default).
import assert from 'node:assert/strict';
const base=process.argv[2]??'http://localhost:5248';let cookie='',passed=0;
async function req(method,path,body,status=200){const r=await fetch(base+'/api'+path,{method,headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;}
const check=(label,value)=>{assert.ok(value,label);console.log(`PASS ${++passed}: ${label}`);};
check('loyalty is disabled by default',(await req('GET','/config')).loyaltyEnabled===false);
await req('POST','/auth/dev',{email:'admin@slou.test'});
const stamp=Date.now().toString(36);
const {customer}=await req('POST','/staff/customers',{firstName:'Prueba',lastName:stamp,phone:'55'+String(Date.now()).slice(-8),email:`pause-${stamp}@slou.test`});
const {product}=await req('POST','/staff/catalog',{name:`Pausa ${stamp}`,category:'smoothie',priceCents:12300});
const sale=await req('POST','/staff/sales',{saleId:crypto.randomUUID(),customerPublicId:customer.publicId,items:[{productId:product.id,qty:1}],paymentMethod:'cash'});
check('sale still works but does not award stamps',sale.stampsAdded===0&&sale.member.card.balance===0);
const other=await req('POST','/staff/catalog',{name:`Otro ${stamp}`,category:'other',priceCents:10000});
await req('POST','/staff/sales',{saleId:crypto.randomUUID(),customerPublicId:customer.publicId,items:[{productId:other.product.id,qty:1}],paymentMethod:'cash'});
const changed=await req('PATCH',`/staff/catalog/${other.product.id}`,{category:'smoothie',grantStamps:true});
check('product changes do not award retroactive stamps while paused',!changed.stampsGranted&&(await req('GET',`/staff/member/${customer.publicId}`)).member.card.balance===0);
await req('POST','/staff/sales',{saleId:crypto.randomUUID(),customerPublicId:customer.publicId,rewardProductId:product.id,items:[]},409);check('reward redemption is paused',true);
await req('POST','/admin/adjust',{eventId:crypto.randomUUID(),userId:customer.id,qty:8,note:'QA'},409);check('manual stamp adjustments are paused',true);
await req('POST','/staff/bookings/checkin-card',{publicId:customer.publicId},404);check('QR check-in is retired',true);
check('name search remains available',(await req('GET',`/staff/search?q=${stamp}`)).members.some(m=>m.id===customer.id));
console.log(`${passed} ALL PASSED`);
