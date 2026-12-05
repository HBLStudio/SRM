import {RecordsPage} from './RecordsPage';
export {SuppliersPage} from './SuppliersPage';
export {PeoplePage,PeoplePage as AccountsPage} from './PeoplePage';
export {RecordsPage} from './RecordsPage';
export function IntegrationPage(){return <RecordsPage defaultTab="integration"/>;}
export function AuditPage(){return <RecordsPage defaultTab="audit"/>;}
