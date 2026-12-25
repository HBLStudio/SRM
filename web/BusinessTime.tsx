const beijingClock=new Intl.DateTimeFormat('en-CA',{
 timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
 hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
});

export function formatDateTime(value:string|null|undefined){
 if(!value)return '—';
 const instant=new Date(value);
 if(Number.isNaN(instant.getTime()))return '时间未记录';
 const parts=Object.fromEntries(beijingClock.formatToParts(instant).map(part=>[part.type,part.value]));
 return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function BusinessTime({value}:{value:string}){
 const formatted=formatDateTime(value);
 const [date,clock]=formatted.split(' ');
 if(!clock)return formatted;
 return <time className="business-time" dateTime={value} title={`北京时间 ${formatted}`}>{date}{' '}<span>{clock}</span></time>;
}
