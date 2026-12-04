import { useForm } from '@tanstack/react-form';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { NetworkError } from '../../application/ports/remote-api';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { useSessionStore } from '../../state/session';
import { Banner, Button, PasswordField, TextField } from '../../ui';
import { useServices } from '../shared/services-context';
import { zodField } from '../shared/validators';
import { AuthFrame } from './AuthSide';

const emailRule = z.email('Enter a valid email address.');
const passwordRule = z.string().min(10, 'Use at least 10 characters.').max(128);
const nameRule = z.string().trim().min(1, 'Enter your name.').max(100);

const errorKey: Record<'invalid' | 'exists' | 'other', MessageKey> = {
  invalid: 'auth.error.invalid',
  exists: 'auth.error.exists',
  other: 'auth.error.generic',
};

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export function AuthPage({ mode }: { mode: 'signIn' | 'signUp' }) {
  const { session } = useServices();
  const navigate = useNavigate();
  const [demoBusy, setDemoBusy] = useState(false);
  const providers = useSessionStore((s) => s.config?.providers.join(',') ?? '');
  const startupProblem = useSessionStore((s) => s.startupProblem);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const signUp = mode === 'signUp';
  const problemRef = useRef<HTMLDivElement>(null);
  // A failed submit moves focus to the message, so a screen reader hears it.
  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);

  const form = useForm({
    defaultValues: { name: '', email: '', password: '', repeat: '' },
    onSubmit: async ({ value }) => {
      setProblem(null);
      try {
        const result = signUp
          ? await session.signUpEmail(value.name.trim(), value.email, value.password)
          : await session.signInEmail(value.email, value.password);
        if (result.ok) await navigate({ to: '/' });
        else setProblem(errorKey[result.reason]);
      } catch (error) {
        setProblem(error instanceof NetworkError ? 'auth.error.network' : 'auth.error.generic');
      }
    },
  });

  const social = async (provider: string) => {
    try {
      window.location.assign(await session.signInSocial(provider));
    } catch {
      setProblem('auth.error.network');
    }
  };

  const providerList = providers === '' ? [] : providers.split(',');

  return (
    <main className="authwrap">
      <AuthFrame tagline>
        <div className="card pad authcard">
          <h1>{signUp ? t('auth.signUp.title') : t('auth.signIn.title')}</h1>
          {providerList.map((provider) => (
            <Button key={provider} variant="secondary" onClick={() => void social(provider)}>
              {t('auth.social', { provider: capitalize(provider) })}
            </Button>
          ))}
          {providerList.length > 0 ? <div className="divider">{t('auth.or')}</div> : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void form.handleSubmit();
            }}
          >
            {signUp ? (
              <form.Field name="name" validators={{ onBlur: zodField(nameRule) }}>
                {(field) => (
                  <TextField
                    label={t('auth.name')}
                    autoComplete="name"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    error={field.state.meta.errors[0]}
                  />
                )}
              </form.Field>
            ) : null}
            <form.Field name="email" validators={{ onBlur: zodField(emailRule) }}>
              {(field) => (
                <TextField
                  label={t('auth.email')}
                  type="email"
                  autoComplete="email"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  error={field.state.meta.errors[0]}
                />
              )}
            </form.Field>
            <form.Field name="password" validators={{ onBlur: zodField(passwordRule) }}>
              {(field) => (
                <PasswordField
                  label={t('auth.password')}
                  showLabel={t('auth.showPassword')}
                  hideLabel={t('auth.hidePassword')}
                  autoComplete={signUp ? 'new-password' : 'current-password'}
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  error={field.state.meta.errors[0]}
                />
              )}
            </form.Field>
            {signUp ? (
              <form.Field
                name="repeat"
                validators={{
                  // One check, so the message goes the moment the two match: a message left over
                  // from blur would vanish on the button's press and move the button away.
                  // It runs on submit too, and waits for a blur or a submit before it speaks.
                  onChangeListenTo: ['password'],
                  onChange: ({ value, fieldApi }) =>
                    (fieldApi.state.meta.isBlurred || fieldApi.form.state.submissionAttempts > 0) &&
                    value !== fieldApi.form.getFieldValue('password')
                      ? t('auth.passwordMismatch')
                      : undefined,
                }}
              >
                {(field) => (
                  <PasswordField
                    label={t('auth.passwordRepeat')}
                    showLabel={t('auth.showPassword')}
                    hideLabel={t('auth.hidePassword')}
                    autoComplete="new-password"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={() => {
                      field.handleBlur();
                      void field.validate('change');
                    }}
                    error={field.state.meta.errors[0]}
                  />
                )}
              </form.Field>
            ) : null}
            {problem ? (
              <Banner tone="warn" ref={problemRef} tabIndex={-1}>
                {t(problem)}
              </Banner>
            ) : startupProblem ? (
              <Banner tone="warn">{t('auth.error.startup')}</Banner>
            ) : null}
            <form.Subscribe selector={(s) => s.isSubmitting}>
              {(submitting) => (
                <Button type="submit" disabled={submitting} aria-busy={submitting}>
                  {signUp ? t('auth.signUp.submit') : t('auth.signIn.submit')}
                </Button>
              )}
            </form.Subscribe>
          </form>
          <a
            className="authlink"
            href={signUp ? '/sign-in' : '/sign-up'}
            onClick={(e) => {
              e.preventDefault();
              void navigate({ to: signUp ? '/sign-in' : '/sign-up' });
            }}
          >
            {signUp ? t('auth.signUp.switch') : t('auth.signIn.switch')}
          </a>
        </div>
        {signUp ? null : (
          <div className="card pad authcard">
            <h2>{t('auth.demoTitle')}</h2>
            <p className="muted">{t('demo.tryHint')}</p>
            <Button
              variant="secondary"
              disabled={demoBusy}
              onClick={() => {
                setDemoBusy(true);
                void session.startDemo().then(() => navigate({ to: '/' }));
              }}
            >
              {t('demo.try')}
            </Button>
          </div>
        )}
      </AuthFrame>
    </main>
  );
}
