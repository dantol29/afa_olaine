"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireOwner } from "@/lib/admin-session";

import { createUser, disableUser, enableUser, resetUserPassword, saveUser } from "./user-writes";

// A temporary password is only ever part of the answer to the owner who asked for it: never a redirect, an address, a
// cookie, the saved notice (`message`), a log or the journal.

type FormState = { error?: string } | undefined;

const LIST_PATH = "/admin/lietotaji";
const resetUserPages = () => revalidatePath(LIST_PATH, "layout");

export type CreateUserState = { error?: string; created?: { id: number; login: string; temporaryPassword: string } } | undefined;

export async function createAdminUser(_prevState: CreateUserState, formData: FormData): Promise<CreateUserState> {
  await requireOwner();
  const result = await createUser(formData);
  if ("error" in result) return result;
  resetUserPages();
  return { created: result.ok };
}

export async function updateAdminUser(userId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireOwner();
  const result = await saveUser(userId, formData);
  if ("error" in result) return result;
  resetUserPages();
  redirect(savedHref(LIST_PATH));
}

export async function disableAdminUser(userId: number): Promise<FormState> {
  const owner = await requireOwner();
  const result = await disableUser(userId, owner.id);
  if ("error" in result) return result;
  resetUserPages();
  return {};
}

export async function enableAdminUser(userId: number): Promise<FormState> {
  await requireOwner();
  const result = await enableUser(userId);
  if ("error" in result) return result;
  resetUserPages();
  return {};
}

export async function resetAdminUserPassword(userId: number): Promise<{ error?: string; temporaryPassword?: string }> {
  const owner = await requireOwner();
  const result = await resetUserPassword(userId, owner.id);
  if ("error" in result) return result;
  resetUserPages();
  return result.ok;
}
