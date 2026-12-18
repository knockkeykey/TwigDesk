import connectTheDots from '../assets/illustrations/connect-the-dots.svg';
import addANote from '../assets/illustrations/add-a-note.svg';
import generatingResponse from '../assets/illustrations/generating-response.svg';
import checklist from '../assets/illustrations/checklist.svg';
import plant from '../assets/illustrations/plant.svg';
import missingPiece from '../assets/illustrations/missing-piece.svg';

const scenes = {
  sort: connectTheDots,
  look: addANote,
  think: generatingResponse,
  done: checklist,
  empty: plant,
  error: missingPiece,
};

export function TagIllustration({ mood = 'sort' }: { mood?: keyof typeof scenes }) {
  return <img className="tg-art" data-scene={mood} src={scenes[mood]} alt="" draggable={false} />;
}
