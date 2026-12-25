// The hub outside Azure DevOps, over the fake in memory: nothing leaves the page.
// ?lang=es, ?theme=dark, ?as=marco|ines and ?empty choose what to see.
import '@shiftguard/design/fonts.css';
import '@shiftguard/design/styles.css';
import '../../../ui/src/host.css';
import '../ui/style.css';
import { createRoot } from 'react-dom/client';
import { startI18n } from '@shiftguard/design';
import { FullScreen, sampleLayout } from '../../../ui/src/shared/fullscreen.js';
import { parseReport } from '../../../ui/src/shared/report.js';
import { SAMPLE_LINKS } from '../../../ui/src/shared/section.js';
import { memoryBackend } from '../memory.js';
import { PEOPLE, TEAMS, sampleBackend } from '../sample.js';
import { App } from '../ui/App.js';

const query = new URLSearchParams(window.location.search);
document.documentElement.dataset['theme'] = query.get('theme') === 'dark' ? 'dark' : 'light';
await startI18n(query.get('lang') === 'es' ? 'es' : 'en');
const response = await fetch('sample-report.json');
const report = parseReport(await response.text());
const as = query.get('as');
const me = as === 'marco' ? PEOPLE.marco : as === 'ines' ? PEOPLE.ines : PEOPLE.laura;
const backend = query.has('empty')
  ? memoryBackend({ me, teams: TEAMS, repository: query.get('empty') !== 'repository' })
  : await sampleBackend(report, new Date());
backend.become(me);
const root = document.getElementById('root');
if (root !== null)
  createRoot(root).render(
    <FullScreen layout={sampleLayout()}>
      <App backend={backend} section={{ links: SAMPLE_LINKS, opened: 'requests' }} />
    </FullScreen>,
  );
