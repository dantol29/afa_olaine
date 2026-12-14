"use client";

import { unstable_rethrow } from "next/navigation";
import { type FormEvent, startTransition, useActionState } from "react";

import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { announceSaved } from "@/components/admin/saved-notice";

// How every admin form with fields is sent. By hand, not by `<form action>`: React empties a form after its action,
// so a refusal by the server would erase what was typed. A success is announced in the shared notice; an answer that
// never arrived is told like a refusal, so a window waiting for it does not stay open forever.

export type FormResult = { error?: string; message?: string } | undefined;

type Options = {
  /** For forms that add something: empty the fields after a success. */
  clear?: boolean;
  onSaved?: () => void;
};

export function useAdminForm<Result extends FormResult>(
  action: (prevState: Result | undefined, formData: FormData) => Promise<Result | undefined>,
  { clear = false, onSaved }: Options = {},
) {
  const [state, run, pending] = useActionState(
    async (previous: Result | undefined, { form, data }: { form: HTMLFormElement; data: FormData }): Promise<Result | undefined> => {
      let result: Result | undefined;
      try {
        result = await action(previous, data);
      } catch (error) {
        unstable_rethrow(error); // A redirect after a save arrives as a thrown value.
        return { error: NO_ANSWER_TEXT } as Result;
      }
      if (!result?.error) {
        announceSaved(result?.message);
        if (clear) form.reset();
        onSaved?.();
      }
      return result;
    },
    undefined,
  );
  /** Sends the form as it is now; for a form that first asks in a window. `extra` is a value no field carries. */
  const send = (form: HTMLFormElement, submitter?: HTMLElement | null, extra?: [name: string, value: string]) => {
    const data = new FormData(form, submitter ?? null);
    if (extra) data.set(...extra);
    startTransition(() => run({ form, data }));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    send(event.currentTarget, submitter);
  };
  return { state, submit, send, pending };
}
