import type {FastifyRequest} from 'fastify';
import type {Queryable} from './db.js';
import {fail,sha,type User} from './auth.js';

/** Lock the actor before business rows; concurrent revocation must serialize here. */
export async function requireCurrentActor(c:Queryable,req:FastifyRequest,roles?:User['role'][]):Promise<User>{
 const snapshot=req.user??fail(401,'请先登录');
 // Administrative mutations take the exclusive gate before any row lock; business writes share it.
 // This prevents actor→supplier vs supplier→buyer lock inversions during role changes/handover.
 await c.query(snapshot.role==='admin'||snapshot.role==='superadmin'
  ? "SELECT pg_advisory_xact_lock(hashtext('authorization-mutations'))"
  : "SELECT pg_advisory_xact_lock_shared(hashtext('authorization-mutations'))");
 const current=(await c.query(`SELECT * FROM app_users WHERE id=$1 FOR SHARE`,[snapshot.id])).rows[0];
 if(!current?.active||!['superadmin','admin','buyer','follower','supplier'].includes(current.role))fail(401,'登录权限已变更，请重新登录');
 const session=(await c.query(`SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND auth_method=$3`,[sha(req.cookies.session??''),current.id,current.role==='supplier'?'password':'feishu'])).rowCount;
 if(!session)fail(401,'登录已失效，请重新登录后操作');
 if(current.role!==snapshot.role||current.supplier_id!==snapshot.supplier_id||Boolean(current.all_suppliers)!==Boolean(snapshot.all_suppliers))fail(401,'登录身份已变更，请重新登录');
 if(roles&&!roles.includes(current.role))fail(403,'当前角色无权执行此操作');
 if(current.must_change_password)fail(403,'请先修改公司分配的初始密码');
 return current as User;
}
