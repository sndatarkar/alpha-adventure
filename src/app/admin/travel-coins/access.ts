import "server-only";
import {requireAdmin} from "../data";
import {notFound} from "next/navigation";
export async function coinAdmin() {
  const {user,admin}=await requireAdmin();
  const {data}=await admin.from("user_roles").select("role").eq("user_id",user.id).eq("role","admin").maybeSingle();
  if(!data) notFound();
  return {admin,user};
}
