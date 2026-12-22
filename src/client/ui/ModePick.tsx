import { PROJECT_MODES, type ProjectMode } from '@shared/model.js';
import { tx } from '../../shared/i18n/index.js';

export const MODE_LABEL: Record<ProjectMode, string> = {
  both: tx('modePick.both'),
  tasks: tx('modePick.tasks'),
  notes: tx('modePick.notes'),
};

/** What a new project is for. Stands before the name field: Tab must not leave the filled field towards it. */
export function ModePick({ value, onChange }: { value: ProjectMode; onChange: (m: ProjectMode) => void }) {
  return (
    <div className="seg mode-pick" role="group" aria-label={tx('modePick.projectFor')}>
      {PROJECT_MODES.map((m) => (
        <button
          key={m}
          type="button"
          className={value === m ? 'on' : ''}
          aria-pressed={value === m}
          // The name field keeps the focus, so that Enter still creates.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(m)}
        >
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
  );
}
