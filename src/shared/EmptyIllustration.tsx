import done from '../assets/illustrations/done.svg';
import analysis from '../assets/illustrations/ai-document-analysis.svg';
import missingPiece from '../assets/illustrations/missing-piece.svg';
import fileManager from '../assets/illustrations/file-manager.svg';
import lookingForAnswers from '../assets/illustrations/looking-for-answers.svg';

const scenes = {
  success: done,
  idle: analysis,
  failure: missingPiece,
  noContent: fileManager,
  noResult: lookingForAnswers,
};

export type EmptyIllustrationVariant = keyof typeof scenes;

interface EmptyIllustrationProps {
  variant: EmptyIllustrationVariant;
  size?: number;
  className?: string;
}

export function EmptyIllustration({ variant, size = 112, className }: EmptyIllustrationProps) {
  return (
    <img
      className={className ? `empty-illustration ${className}` : 'empty-illustration'}
      data-scene={variant}
      src={scenes[variant]}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
