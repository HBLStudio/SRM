import {createRoot} from 'react-dom/client';import {App} from './App';import './styles.css';import './management.css';
import type {InitialLoginCheck} from './App';

export function mount(initialCheck:InitialLoginCheck){
 createRoot(document.getElementById('root')!).render(<App initialCheck={initialCheck}/>);
}
