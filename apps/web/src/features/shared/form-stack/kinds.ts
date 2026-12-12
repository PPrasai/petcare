import type { ComponentType } from 'react';
import type { FormKind, StackEntry, StackResult } from '../../../state/form-stack';

/** What the host gives a form body: its entry and the two ways out (SPEC-petcare-004 5.7.5). */
export interface StackBodyProps {
  entry: StackEntry;
  /** Cancel, the x: asks first when the form is dirty. */
  cancel: () => void;
  /** Save: closes the level and hands the new record to the parent field. */
  complete: (result: Pick<StackResult, 'id' | 'label'>) => void;
}

/** The registered bodies: stable components, registered once at start-up. */
export const kindBodies: Partial<Record<FormKind, ComponentType<StackBodyProps> | undefined>> = {};

/** Kinds are registered by the sprints that own the forms (contacts, health). */
export function registerKind(kind: FormKind, body: ComponentType<StackBodyProps>): void {
  kindBodies[kind] = body;
}

export const kindBody = (kind: FormKind): ComponentType<StackBodyProps> | undefined =>
  kindBodies[kind];

/** Test-only: forget every registered kind. */
export const resetKinds = (): void => {
  for (const kind of Object.keys(kindBodies) as FormKind[]) kindBodies[kind] = undefined;
};
