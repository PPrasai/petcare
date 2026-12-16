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
  const steps: Array<{ icon: IconName; text: string }> = apple
    ? [
        { icon: 'share', text: t('install.appleStep1') },
        { icon: 'addSquare', text: t('install.appleStep2') },
        { icon: 'check', text: t('install.appleStep3') },
      ]
    : [
        { icon: 'more', text: t('install.otherStep1') },
        { icon: 'addSquare', text: t('install.otherStep2') },
        { icon: 'check', text: t('install.otherStep3') },
      ];
  return (
    <Dialog
      open={open}
      title={t(apple ? 'install.howTitleApple' : 'install.howTitleOther')}
      onClose={onClose}
    >
      <ol className="steps howto">
        {steps.map((step) => (
          <li key={step.icon + step.text}>
            <span className="pic" aria-hidden="true">
              <Icon name={step.icon} />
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
