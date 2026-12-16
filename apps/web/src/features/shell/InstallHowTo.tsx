import type { ReactNode } from 'react';
import { t } from '../../i18n/t';
import { isApple } from '../../lib/platform';
import { Button, Dialog, Icon } from '../../ui';
import type { IconName } from '../../ui';

interface InstallHowToProps {
  open: boolean;
  onClose: () => void;
}

/**
 * The how-to card for a browser that gives no install button (INC-petcare-003 Q-F): three numbered
 * steps, each with a small picture of the button to tap. The pictures are PetCare's own glyphs and
 * hidden from assistive tech; the step text names the button.
 */
export function InstallHowTo({ open, onClose }: InstallHowToProps): ReactNode {
  const apple = isApple();
  // F-19: the Apple step 1 picture shows both buttons it names, Share and ⋯.
  const steps: Array<{ icons: IconName[]; text: string }> = apple
    ? [
        { icons: ['share', 'more'], text: t('install.appleStep1') },
        { icons: ['addSquare'], text: t('install.appleStep2') },
        { icons: ['check'], text: t('install.appleStep3') },
      ]
    : [
        { icons: ['more'], text: t('install.otherStep1') },
        { icons: ['addSquare'], text: t('install.otherStep2') },
        { icons: ['check'], text: t('install.otherStep3') },
      ];
  return (
    <Dialog
      open={open}
      title={t(apple ? 'install.howTitleApple' : 'install.howTitleOther')}
      onClose={onClose}
    >
      {/* role="list": Safari drops the list role when list-style is none (the numbers are drawn, as in WizardSteps). */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ol className="steps howto" role="list">
        {steps.map((step, i) => (
          <li key={step.text}>
            <i aria-hidden="true">{i + 1}</i>
            <span className="pic" aria-hidden="true">
              {step.icons.map((name) => (
                <Icon key={name} name={name} />
              ))}
            </span>
            <span>{step.text}</span>
          </li>
        ))}
      </ol>
      <div className="acts">
        <Button onClick={onClose}>{t('install.done')}</Button>
      </div>
    </Dialog>
  );
}
