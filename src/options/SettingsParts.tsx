import React from 'react';
import addANote from '../assets/illustrations/add-a-note.svg';
import aiDocumentAnalysis from '../assets/illustrations/ai-document-analysis.svg';
import checklist from '../assets/illustrations/checklist.svg';
import connectTheDots from '../assets/illustrations/connect-the-dots.svg';
import fileManager from '../assets/illustrations/file-manager.svg';
import generatingResponse from '../assets/illustrations/generating-response.svg';
import lookingForAnswers from '../assets/illustrations/looking-for-answers.svg';

const heroArt = {
  general: addANote,
  appearance: aiDocumentAnalysis,
  tags: connectTheDots,
  organize: checklist,
  ai: generatingResponse,
  backup: fileManager,
  feedback: addANote,
  history: checklist,
  diagnostics: lookingForAnswers,
} as const;

export type HeroArtKey = keyof typeof heroArt;
export type IconTint = 'blue' | 'indigo' | 'purple' | 'orange' | 'teal' | 'green' | 'pink' | 'neutral';

export function CategoryHero({
  art,
  title,
  description,
  children,
  tint = 'blue',
}: {
  art: HeroArtKey;
  title: string;
  description: string;
  children?: React.ReactNode;
  tint?: IconTint;
}) {
  return (
    <header className={`opt-cat-hero opt-tint-${tint}`}>
      <div className="opt-cat-hero-copy">
        <h2 className="opt-cat-hero-title">{title}</h2>
        <p className="opt-cat-hero-desc">{description}</p>
        {children}
      </div>
      <img
        className="opt-cat-hero-art"
        src={heroArt[art]}
        alt=""
        draggable={false}
      />
    </header>
  );
}

export function SettingRowLead({
  icon,
  tint = 'blue',
  title,
  description,
  titleId,
  descId,
  extra,
}: {
  icon: React.ReactNode;
  tint?: IconTint;
  title: React.ReactNode;
  description?: React.ReactNode;
  titleId?: string;
  descId?: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="opt-row-lead">
      <span className={`opt-row-icon opt-tint-${tint}`} aria-hidden="true">
        {icon}
      </span>
      <div className="opt-row-text">
        <div className="opt-row-title" id={titleId}>{title}</div>
        {description && (
          <div className="opt-row-desc" id={descId}>{description}</div>
        )}
        {extra}
      </div>
    </div>
  );
}
