import React from 'react';
import successLight from '../assets/illustrations/success.svg';
import successDark from '../assets/illustrations/success-dark.svg';
import idleLight from '../assets/illustrations/idle.svg';
import idleDark from '../assets/illustrations/idle-dark.svg';
import failureLight from '../assets/illustrations/failure.svg';
import failureDark from '../assets/illustrations/failure-dark.svg';
import noContentLight from '../assets/illustrations/noContent.svg';
import noContentDark from '../assets/illustrations/noContent-dark.svg';
import noResultLight from '../assets/illustrations/noResult.svg';
import noResultDark from '../assets/illustrations/noResult-dark.svg';

/**
 * Open-source empty-state illustrations from Semi Design (@douyinfe/semi-illustrations, MIT License).
 * Renders paired light/dark SVGs switched purely via CSS theme tokens.
 */
export type EmptyIllustrationVariant = 'success' | 'idle' | 'failure' | 'noContent' | 'noResult';

const ASSETS: Record<EmptyIllustrationVariant, { light: string; dark: string }> = {
  success: { light: successLight, dark: successDark },
  idle: { light: idleLight, dark: idleDark },
  failure: { light: failureLight, dark: failureDark },
  noContent: { light: noContentLight, dark: noContentDark },
  noResult: { light: noResultLight, dark: noResultDark },
};

interface EmptyIllustrationProps {
  variant: EmptyIllustrationVariant;
  size?: number;
  className?: string;
}

export const EmptyIllustration: React.FC<EmptyIllustrationProps> = ({
  variant,
  size = 112,
  className,
}) => {
  const { light, dark } = ASSETS[variant];
  return (
    <span
      className={className ? `empty-illustration ${className}` : 'empty-illustration'}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img className="empty-illustration-img is-light" src={light} alt="" width={size} height={size} draggable={false} />
      <img className="empty-illustration-img is-dark" src={dark} alt="" width={size} height={size} draggable={false} />
    </span>
  );
};
