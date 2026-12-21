import {api} from '../../api.js';
import {state} from '../../state.js';
import {isViewOnly} from '../../session.js';
import {getLang,t} from '../../i18n.js';
import {toast} from '../../ui.js';
import {setSizeLabels} from '../../sku-groups.js';

export async function renderConverter(root) {
  const {units}=await api.skuUnits();
  const grams=u=>Number(units.find(x=>x.unit===u)?.gram_value);
  const g=grams('ບາດ'), s=grams('ສະຫຼຶງ'), h=grams('ຫຸນ');
  const lo=getLang()==='lo';
  if (isViewOnly(state.user)) {
    root.innerHTML = `<div class="card text-sm tabular-nums">
      <p>1 ບາດ = ${g} g = ${g/s} ສະຫຼຶງ</p>
      <p>1 ສະຫຼຶງ = ${s} g = ${s/h} ຫຸນ</p>
      <p>1 ຫຸນ = ${h} g</p>
    </div>`;
    return;
  }
  const phrase='UPDATE WEIGHT CONVERSION';
  const row=(id,left,right,v,step)=>`<label class="grid grid-cols-3 items-center gap-2 py-2"><span>${left} =</span><input name="${id}" class="input-filled tabular-nums" type="number" min="${step}" step="${step}" required value="${v}">${right}</label>`;
  root.innerHTML=`<form class="card text-sm">
    ${row('g','1 ບາດ','g',g.toFixed(4).replace(/(\.\d\d)00$/,'$1'),0.0001)}
    ${row('s','1 ບາດ','ສະຫຼຶງ',g/s,1)}${row('h','1 ສະຫຼຶງ','ຫຸນ',s/h,1)}
    <output class="block py-3 font-bold tabular-nums"></output>
    <p class="my-3 text-warning">${lo?'ການປ່ຽນຈະຄິດໄລ່ນ້ຳໜັກໃໝ່ ລວມທັງລາຍງານເກົ່າ':'Changes recalculate current weights and previously closed reports. Archived exports stay unchanged.'}</p>
    <div hidden><p role="status" class="my-3"></p><label>${lo?'ພິມ':'Type'} ${phrase}<input name="confirmation" autocomplete="off" class="input-filled my-2"></label></div>
    <p role="alert" class="text-danger"></p><button class="btn-primary mt-2 w-full"></button></form>`;
  const form=root.querySelector('form'), btn=form.querySelector('button'), confirm=form.elements.confirmation, panel=confirm.closest('div');
  const values=()=>Object.fromEntries(['g','s','h'].map(k=>[k,form.elements[k].valueAsNumber]));
  let version;
  function reset(){
    version=null;panel.hidden=true;confirm.value='';btn.textContent=lo?'ກວດສອບ':'Preview changes';
    const {g,s,h}=values();
    form.querySelector('output').textContent=g>0&&s>0&&h>0?`1 ສະຫຼຶງ = ${+(g/s).toFixed(4)} g · 1 ຫຸນ = ${+(g/s/h).toFixed(4)} g`:'';
  }
  reset();form.oninput=e=>{if(e.target!==confirm)reset()};
  form.onsubmit=async e=>{
    e.preventDefault();const error=form.querySelector('[role=alert]');error.textContent='';
    if(version&&confirm.value!==phrase){error.textContent=phrase;return}
    const payload=values(), apply=!!version;
    btn.disabled=true;
    try {
      const res=await api.conversion({...payload,...(apply?{version,confirmation:confirm.value}:{})});
      if(apply){setSizeLabels((await api.skuWeights()).weights);toast(t('settings.save'),'success');await renderConverter(root);return}
      if(JSON.stringify(payload)!==JSON.stringify(values()))return;
      version=res.version;panel.hidden=false;btn.textContent=t('settings.save');
      panel.querySelector('p').textContent=`${res.sizes} ${lo?'ຂະໜາດ':'sizes'} · ${res.items} SKU · ${res.oldBaht} → ${res.baht} ບາດ · ${res.oldGrams} → ${res.grams} g`;
    }catch(err){reset();error.textContent=err.message}finally{btn.disabled=false}
  };
}