"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useId } from "react";
import { useForm } from "@gorth-com/primitive/cores/tanstack/form";
import { Button } from "@gorth-com/primitive/custom/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@gorth-com/primitive/default/field";
import { Input } from "@gorth-com/primitive/default/input";
import { Checkbox } from "@gorth-com/primitive/default/checkbox";
import { createConversation, useUsersQuery } from "@/queries/chat";
import { useUser } from "@/hooks/use-user";
import { useNetworkErrorToast } from "@/hooks/use-network-error-toast";
import { newGroupFormSchema } from "@/schemas/group-form";

export function NewGroup() {
  const router = useRouter();
  const id = useId();
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const users = useUsersQuery(open).data ?? [];
  const networkError = useNetworkErrorToast(error);
  const form = useForm({
    defaultValues: { title: "", participantIds: [] as string[] },
    validators: { onSubmit: newGroupFormSchema },
    onSubmit: async ({ value }) => {
      setError(null);
      try {
        const conversation = await createConversation({
          ...value,
          type: "group",
        });
        router.push("/chat/" + conversation.id);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Unable to create group",
        );
      }
    },
  });

  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        New group
      </Button>
    );

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.Field name="title">
          {(field) => {
            const invalid =
              field.state.meta.isTouched && !field.state.meta.isValid;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor={id}>Group name</FieldLabel>
                <Input
                  id={id}
                  name={field.name}
                  value={field.state.value}
                  maxLength={200}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={invalid}
                />
                {invalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
        <form.Field name="participantIds" mode="array">
          {(field) => (
            <div className="max-h-60 overflow-auto">
              <FieldGroup>
                {users
                  .filter((candidate) => candidate.id !== user?.id)
                  .map((candidate) => {
                    const inputId = id + "-" + candidate.id;
                    return (
                      <Field key={candidate.id} orientation="horizontal">
                        <Checkbox
                          id={inputId}
                          checked={field.state.value.includes(candidate.id)}
                          onBlur={field.handleBlur}
                          onCheckedChange={(checked) =>
                            field.handleChange((selected) =>
                              checked
                                ? [...selected, candidate.id]
                                : selected.filter(
                                    (selectedId) => selectedId !== candidate.id,
                                  ),
                            )
                          }
                        />
                        <FieldLabel htmlFor={inputId}>
                          {candidate.name}
                        </FieldLabel>
                      </Field>
                    );
                  })}
              </FieldGroup>
              {field.state.meta.isTouched && !field.state.meta.isValid && (
                <FieldError errors={field.state.meta.errors} />
              )}
            </div>
          )}
        </form.Field>
      </FieldGroup>
      {error && !networkError && <FieldError>{error}</FieldError>}
      <div className="flex gap-2">
        <form.Subscribe
          selector={(state) => [state.values, state.isSubmitting] as const}
        >
          {([value, busy]) => (
            <Button
              type="submit"
              disabled={
                busy || !value.title.trim() || !value.participantIds.length
              }
            >
              Create group
            </Button>
          )}
        </form.Subscribe>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
