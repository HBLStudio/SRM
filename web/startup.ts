import type {User} from './api';

const initialCheck={
 started:performance.now(),
 result:import('./api').then(({api})=>api<User>('/auth/me','GET',undefined,{timeoutMs:4000})),
};
void initialCheck.result.catch(()=>{});

function offerReload(){
 const message=document.getElementById('startup-status');
 const retry=document.getElementById('startup-retry');
 if(message&&retry){
  message.textContent='页面暂未打开，请重新加载。';
  retry.classList.remove('waiting');
 }
}

void import('./main').then(({mount})=>mount(initialCheck)).catch(offerReload);
if(['/','/order','/orders','/shipments'].includes(location.pathname))void import('./Orders').catch(()=>{});
