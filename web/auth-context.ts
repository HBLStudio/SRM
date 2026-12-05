import {createContext,useContext} from 'react';
import type {User} from './api';

export type Auth={user:User;environment:string;refresh:()=>Promise<void>};
export const AuthContext=createContext<Auth>(null!);
export const useAuth=()=>useContext(AuthContext);
