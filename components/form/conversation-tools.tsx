"use client";

import { useId, type ReactNode } from "react";
import { useForm } from "@gorth-com/primitive/cores/tanstack/form";
import { Button } from "@gorth-com/primitive/custom/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@gorth-com/primitive/default/field";
import { Input } from "@gorth-com/primitive/default/input";
import { NativeSelect } from "@gorth-com/primitive/default/native-select";
import {
  conversationMemberFormSchema,
  conversationSearchFormSchema,
} from "@/schemas/conversation-forms";

export function ConversationSearchForm({
  initialQuery,
  pending,
  indexedSearch,
  onQueryChange,
  onSearch,
}: {
  initialQuery: string;
  pending: boolean;
  indexedSearch: ReactNode;
  onQueryChange: (query: string) => void;
  onSearch: () => Promise<void>;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { query: initialQuery },
    validators: { onSubmit: conversationSearchFormSchema },
    onSubmit: async () => {
      await onSearch();
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.Field name="query">
          {(field) => {
            const invalid =
              field.state.meta.isTouched && !field.state.meta.isValid;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor={id}>Search messages</FieldLabel>
                <Input
                  id={id}
                  name={field.name}
                  value={field.state.value}
                  maxLength={200}
                  placeholder="Search conversation…"
                  onBlur={field.handleBlur}
                  aria-invalid={invalid}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                    onQueryChange(event.target.value);
                  }}
                />
                {invalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
        <div className="flex flex-wrap gap-2">
          <form.Subscribe
            selector={(state) =>
              [state.values.query, state.isSubmitting] as const
            }
          >
            {([query, submitting]) => (
              <Button
                type="submit"
                variant="outline"
                disabled={pending || submitting || !query.trim()}
              >
                Search
              </Button>
            )}
          </form.Subscribe>
          {indexedSearch}
        </div>
      </FieldGroup>
    </form>
  );
}

export function AddConversationMemberForm({
  members,
  pending,
  onAdd,
}: {
  members: { id: string; name?: string | null }[];
  pending: boolean;
  onAdd: (id: string) => Promise<void>;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { userId: "" },
    validators: { onSubmit: conversationMemberFormSchema },
    onSubmit: async ({ value }) => {
      await onAdd(value.userId);
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.Field name="userId">
          {(field) => {
            const invalid =
              field.state.meta.isTouched && !field.state.meta.isValid;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor={id}>Member to add</FieldLabel>
                <NativeSelect
                  id={id}
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={invalid}
                >
                  <option value="">Select a member</option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </NativeSelect>
                {invalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
        <form.Subscribe
          selector={(state) =>
            [state.values.userId, state.isSubmitting] as const
          }
        >
          {([userId, submitting]) => (
            <Button
              className="self-start"
              type="submit"
              variant="outline"
              disabled={!userId || pending || submitting}
            >
              Add member
            </Button>
          )}
        </form.Subscribe>
      </FieldGroup>
    </form>
  );
}
