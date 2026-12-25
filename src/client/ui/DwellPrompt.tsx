import { useEffect, useState } from 'react';
import { answerDwell, followDwell, giveFeedback } from '../dwell.js';
import { useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { Row } from './setParts.js';

/** How long somebody works before they are asked for an opinion. */
const SETTLED_MS = 2 * 60_000;

/** The two questions, each asked once in a corner: may usage be counted, and later how one likes it. Never both in one visit. */
export function DwellPrompt({ me }: { me: string }) {
  const dwell = useStore((s) => s.boot?.dwell);
  const free = useStore((s) => s.dialog === 'none');
  const say = useStore((s) => s.say);
  const [settled, setSettled] = useState(false);
  /** Stays although the server already knows that it was asked. */
  const [rating, setRating] = useState(false);
  const [answered, setAnswered] = useState(false);

  const setup = dwell && `${dwell.url} ${dwell.appKey} ${dwell.analytics} ${dwell.agreed} ${dwell.linked}`;
  useEffect(() => {
    if (setup !== undefined) void followDwell(useStore.getState().boot?.dwell, me).catch(() => undefined);
  }, [setup, me]);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), SETTLED_MS);
    return () => clearTimeout(t);
  }, []);

  const wantsConsent = !!dwell?.analytics && dwell.agreed === null;
  const wantsRating = !!dwell?.askFeedback && settled && !wantsConsent && !answered && free;
  useEffect(() => {
    // Only once the server has noted it: else the next visit would ask again.
    if (wantsRating) void answerDwell({ feedbackAsked: true }).then(setRating);
  }, [wantsRating]);

  if (wantsConsent && free) {
    const answer = async (agreed: boolean): Promise<void> => {
      setAnswered(true);
      if (!(await answerDwell({ agreed }))) say(tx('store.changeFailed'));
    };
    return (
      <Card title={tx('dwell.consentTitle')} text={tx('dwell.consentText')}>
        <button className="btn" onClick={() => void answer(false)}>
          {tx('dwell.no')}
        </button>
        <button className="btn primary" onClick={() => void answer(true)}>
          {tx('dwell.yes')}
        </button>
      </Card>
    );
  }
  if (rating) {
    return (
      <Card title={tx('dwell.rateTitle')} text={tx('dwell.rateText')}>
        <button className="btn" onClick={() => setRating(false)}>
          {tx('dwell.noThanks')}
        </button>
        <button
          className="btn primary"
          onClick={() => {
            setRating(false);
            void giveFeedback('rating').catch(() => say(tx('dwell.failed')));
          }}
        >
          {tx('dwell.rate')}
        </button>
      </Card>
    );
  }
  return null;
}

const Card = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <section className="dwell-card" role="region" aria-label={title}>
    <b>{title}</b>
    <p>{text}</p>
    <div>{children}</div>
  </section>
);

/** The same in the settings, where the answer can be changed. */
export function DwellSettings() {
  const dwell = useStore((s) => s.boot?.dwell);
  const say = useStore((s) => s.say);
  if (!dwell) return null;
  return (
    <>
      {dwell.analytics && (
        <Row label={tx('dwell.share')} hint={tx('dwell.consentText')}>
          <input
            type="checkbox"
            role="switch"
            className="set-switch"
            aria-label={tx('dwell.share')}
            checked={dwell.agreed === true}
            onChange={(e) => void answerDwell({ agreed: e.target.checked }).then((ok) => ok || say(tx('store.changeFailed')))}
          />
        </Row>
      )}
      {dwell.feedback && (
        <Row label={tx('dwell.send')} hint={tx('dwell.sendHint')}>
          <button className="btn" onClick={() => void giveFeedback().catch(() => say(tx('dwell.failed')))}>
            {tx('dwell.write')}
          </button>
        </Row>
      )}
    </>
  );
}
