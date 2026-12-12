import { lazy } from 'react';
import { registerKind } from './kinds';

// The form bodies live next to their screens and stay in those lazy chunks (QA-36); the registry
// holds thin lazy wrappers, so a restored stack can reopen a form on a screen that has not loaded.
registerKind(
  'contact',
  lazy(() => import('../../contacts/ContactForm').then((m) => ({ default: m.ContactFormBody }))),
);
registerKind(
  'vaccination',
  lazy(() =>
    import('../../health/VaccinationsPanel').then((m) => ({ default: m.VaccinationFormBody })),
  ),
);
registerKind(
  'visit',
  lazy(() => import('../../health/VisitsPanel').then((m) => ({ default: m.VisitFormBody }))),
);
registerKind(
  'medication',
  lazy(() =>
    import('../../health/MedicationsPanel').then((m) => ({ default: m.MedicationFormBody })),
  ),
);
registerKind(
  'symptom',
  lazy(() => import('../../health/ConditionsPanel').then((m) => ({ default: m.SymptomFormBody }))),
);
registerKind(
  'condition',
  lazy(() =>
    import('../../health/ConditionsPanel').then((m) => ({ default: m.ConditionFormBody })),
  ),
);
