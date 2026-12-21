import 'azure-devops-ui/Core/override.css';
import './styles.css';
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as SDK from 'azure-devops-extension-sdk';
import type { Build } from 'azure-devops-extension-api/Build';
import { Spinner, SpinnerSize } from 'azure-devops-ui/Spinner';
import { Surface, SurfaceBackground } from 'azure-devops-ui/Surface';
import { ZeroData } from 'azure-devops-ui/ZeroData';
import { loadReports, type LoadResult } from './load.js';
import { ShiftGuardView } from './ShiftGuardView.js';

interface BuildTabConfiguration {
  onBuildChanged?: (handler: (build: Build) => void) => void;
}

function App(): React.ReactElement {
  const [state, setState] = React.useState<LoadResult | 'loading' | Error>('loading');
  const [active, setActive] = React.useState(0);

  React.useEffect(() => {
    const config = SDK.getConfiguration() as BuildTabConfiguration;
    const load = (build: Build): void => {
      void (async () => {
        try {
          setState(await loadReports(build.project.id, build.id));
        } catch (error) {
          setState(error instanceof Error ? error : new Error(String(error)));
        } finally {
          SDK.notifyLoadSucceeded().catch(() => undefined);
        }
      })();
    };
    config.onBuildChanged?.(load);
  }, []);

  if (state === 'loading') {
    return <Spinner size={SpinnerSize.large} label="Loading ShiftGuard results" />;
  }
  if (state instanceof Error) {
    return (
      <ZeroData
        imageAltText=""
        primaryText="Could not load ShiftGuard results"
        secondaryText={state.message}
      />
    );
  }
  const current = state.reports[active];
  if (current === undefined) {
    return (
      <ZeroData
        imageAltText=""
        primaryText="No ShiftGuard results in this run"
        secondaryText={
          state.errors.length > 0
            ? state.errors.join(' · ')
            : 'Add the ShiftGuard@1 task to the pipeline to see findings here.'
        }
      />
    );
  }
  return (
    <>
      {state.reports.length > 1 && (
        <nav className="sg-report-switch" aria-label="ShiftGuard steps in this run">
          {state.reports.map((r, i) => (
            <button
              key={r.recordId}
              type="button"
              className={i === active ? 'sg-switch-active' : ''}
              aria-pressed={i === active}
              onClick={() => {
                setActive(i);
              }}
            >
              Scan {i + 1} · {r.report.gate.status}
            </button>
          ))}
        </nav>
      )}
      <ShiftGuardView key={current.recordId} report={current.report} />
    </>
  );
}

SDK.init({ loaded: false, applyTheme: true })
  .then(() => {
    ReactDOM.render(
      <Surface background={SurfaceBackground.neutral}>
        <App />
      </Surface>,
      document.getElementById('root'),
    );
  })
  .catch((error: unknown) => {
    SDK.notifyLoadFailed(error instanceof Error ? error : String(error)).catch(() => undefined);
  });
