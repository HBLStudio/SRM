const FIXED_TONES:Record<string,number>={
 '大货':0,
 '样品':4,
 '银':6,
 '金货':5,
 '非银':8,
 '易发配件':2,
 '件':9,
 '紧急':3,
 '正常交期':1,
};

export function selectTagToneIndex(value:string):number{
 const trimmed=value.trim();
 if(trimmed in FIXED_TONES)return FIXED_TONES[trimmed]!;
 let hash=0;
 for(const ch of trimmed)hash=(hash*31+ch.charCodeAt(0))>>>0;
 return hash%10;
}

export function SelectTag({value,className=''}:{value:string;className?:string}){
 const trimmed=value.trim();
 if(!trimmed)return <span className="muted">—</span>;
 return <span className={`select-tag${className?` ${className}`:''}`} data-select-option={trimmed} data-select-tone={selectTagToneIndex(trimmed)} title={trimmed}>{trimmed}</span>;
}
