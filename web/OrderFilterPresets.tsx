import {useRef,useState,type FormEvent} from 'react';
import {Bookmark,Check,ChevronDown,RotateCcw,Trash2,X} from 'lucide-react';
import {Modal} from './common';
import {WorkbenchSubPopover} from './OrderWorkbenchPopover';

type Condition={key:string;label:string;value:string};
type Preset={name:string;values:Record<string,string>};
const keys=['q','searchScope','status','supplier','category','orderType','contractType','filters','filterLogic'];

function readPresets(storageKey:string):Preset[]{
 try{
  const raw:unknown=JSON.parse(localStorage.getItem(storageKey)??'[]');
  if(!Array.isArray(raw))return [];
  return raw.flatMap(entry=>{
   if(typeof entry?.name!=='string'||!entry.name.trim()||!entry.values||typeof entry.values!=='object')return [];
   const values=Object.fromEntries(keys.flatMap(key=>typeof entry.values[key]==='string'?[[key,entry.values[key].slice(0,2000)]]:[]));
   return Object.keys(values).length?[{name:entry.name.slice(0,32),values}]:[];
  }).slice(0,12);
 }catch{return [];}
}

export function OrderFilterPresets({scope,conditions,rawValues,onRemove,onApply}:{scope:string;conditions:Condition[];rawValues?:Record<string,string>;onRemove:(key:string)=>void;onApply:(values:Record<string,string>)=>void}){
 const storageKey=`srm-order-filters:${scope}`;
 const [presets,setPresets]=useState(()=>readPresets(storageKey));
 const [selected,setSelected]=useState('');
 const [presetOpen,setPresetOpen]=useState(false);
 const [editing,setEditing]=useState(false);
 const [name,setName]=useState('');
 const [message,setMessage]=useState('');
 const presetTriggerRef=useRef<HTMLButtonElement>(null);
 function persist(next:Preset[]){
  try{localStorage.setItem(storageKey,JSON.stringify(next));setPresets(next);return true;}
  catch{setMessage('当前浏览器无法保存常用筛选。');return false;}
 }
 function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const label=name.trim();
  if(!label||!conditions.length)return;
  if(presets.length>=12){setMessage('最多可保存 12 项，请先移除一项。');return;}
  if(presets.some(item=>item.name===label)){setMessage('该名称已存在，请换一个名称。');return;}
  const payload=rawValues
   ?Object.fromEntries(Object.entries(rawValues).filter(([key,val])=>keys.includes(key)&&Boolean(val)))
   :Object.fromEntries(conditions.map(({key,value})=>[key,value]));
  if(persist([...presets,{name:label,values:payload}])){setSelected(label);setEditing(false);}
 }
 return <>
  {(conditions.length>0||presets.length>0)&&<div className="order-active-filters" aria-label="生效条件">
   {conditions.map(({key,label,value})=><button key={key} type="button" className="order-filter-chip" title={`${label}：${value}`} aria-label={`移除${label}条件：${value}`} onClick={()=>{onRemove(key);setSelected('');}}>
    <span className="order-filter-chip-text"><em className="order-filter-chip-key">{label}：</em>{value}</span>
    <span className="order-filter-chip-close" aria-hidden="true"><X size={12}/></span>
   </button>)}
   {conditions.length>0&&<div className="order-filter-actions">
    <button type="button" className="wb-filter-action-clear" onClick={()=>{onApply({});setSelected('');}}><RotateCcw size={12} aria-hidden="true"/>清除全部</button>
    <button type="button" className="wb-filter-action-save" onClick={()=>{setName('');setMessage('');setEditing(true);}}><Bookmark size={12} aria-hidden="true"/>保存常用筛选</button>
   </div>}
   {conditions.length>0&&presets.length>0&&<span className="order-filter-divider" aria-hidden="true"/>}
   {!!presets.length&&<div className="order-preset-actions order-preset-group" role="group" aria-label="常用筛选操作">
    <div className="wb-preset-picker">
     <button
      ref={presetTriggerRef}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={presetOpen}
      aria-label="常用筛选"
      data-value={selected}
      className={`wb-preset-trigger${presetOpen?' is-open':''}${selected?' has-value':''}`}
      onClick={()=>setPresetOpen(open=>!open)}
      onKeyDown={event=>{
       if(event.nativeEvent.isComposing)return;
       if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();setPresetOpen(true);}
      }}
     >
      <Bookmark size={12} className="wb-preset-icon" aria-hidden="true"/>
      <span className={`wb-preset-label${selected?'':' is-placeholder'}`}>{selected||'常用筛选'}</span>
      {!selected&&<span className="wb-preset-count" aria-hidden="true">{presets.length}</span>}
      <ChevronDown size={13} className={`wb-picker-caret${presetOpen?' is-open':''}`} aria-hidden="true"/>
     </button>
     {presetOpen&&<WorkbenchSubPopover anchorRef={presetTriggerRef} label="常用筛选" width={220} maxHeight={260} onClose={()=>setPresetOpen(false)}>
      <div className="wb-preset-menu-head">
       <span>已保存的常用筛选</span>
       <span className="wb-preset-menu-count">{presets.length}/12</span>
      </div>
      <div className="wb-sub-list">
       {presets.map(item=>{
        const isSelected=item.name===selected;
        return <button
         key={item.name}
         type="button"
         role="option"
         aria-selected={isSelected}
         title={item.name}
         className={`wb-sub-option wb-sub-option-brand${isSelected?' is-selected':''}`}
         onClick={()=>{setSelected(item.name);setPresetOpen(false);presetTriggerRef.current?.focus({preventScroll:true});}}
        >
         <Bookmark size={13} className="wb-preset-option-icon" aria-hidden="true"/>
         <span className="wb-sub-option-text">{item.name}</span>
         {isSelected&&<Check size={14} className="wb-sub-check-brand" aria-hidden="true"/>}
        </button>;
       })}
      </div>
     </WorkbenchSubPopover>}
    </div>
    <button type="button" className="wb-preset-btn wb-preset-btn-apply" disabled={!selected} onClick={()=>{const preset=presets.find(item=>item.name===selected);if(preset)onApply(preset.values);}}>应用</button>
    <button type="button" className="wb-preset-btn wb-preset-btn-remove" disabled={!selected} aria-label="移除所选常用筛选" onClick={()=>{if(persist(presets.filter(item=>item.name!==selected))){setSelected('');setPresetOpen(false);}}}><Trash2 size={12} aria-hidden="true"/>移除</button>
   </div>}
   {!editing&&message&&<span className="wb-preset-status" role="status">{message}</span>}
  </div>}
  {editing&&<Modal title="保存常用筛选" onClose={()=>{setEditing(false);setMessage('');}}><form className="form-stack" onSubmit={save}>
   <label>筛选名称<input data-dialog-safe-focus value={name} placeholder="例如：待发货加急单、本周交期" onChange={event=>{setName(event.target.value);setMessage('');}} maxLength={32} required/></label>
   {message&&<p role="alert" className="field-err">{message}</p>}
   <div className="button-group"><button type="button" className="button" onClick={()=>{setEditing(false);setMessage('');}}>取消</button><button type="submit" className="button primary" disabled={!name.trim()}>保存筛选</button></div>
  </form></Modal>}
 </>;
}
