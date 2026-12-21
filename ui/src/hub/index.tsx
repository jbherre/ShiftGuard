import 'azure-devops-ui/Core/override.css';
import '../build-tab/styles.css';
import './hub.css';
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as SDK from 'azure-devops-extension-sdk';
import { Spinner, SpinnerSize } from 'azure-devops-ui/Spinner';
import { Surface, SurfaceBackground } from 'azure-devops-ui/Surface';
import { ZeroData } from 'azure-devops-ui/ZeroData';
import { groupByPipeline, type PipelineSummary } from '../shared/hub.js';
import { HubView } from './HubView.js';
import { loadHubData, queuePipeline } from './load.js';

/** Scanner versions pinned in tools.lock.json, injected at build time (build.mjs). */
declare const __SHIFTGUARD_PINNED__: Record<string, string>;

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; pipelines: PipelineSummary[]; errors: string[] };

function App(props: { project: string }): React.ReactElement {
  const [state, setState] = React.useState<State>({ kind: 'loading' });
  const [reload, setReload] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    loadHubData(props.project)
      .then(({ runs, errors }) => {
        if (!cancelled) setState({ kind: 'ready', pipelines: groupByPipeline(runs), errors });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            kind: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        SDK.notifyLoadSucceeded().catch(() => undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [props.project, reload]);

  if (state.kind === 'loading') {
    return <Spinner size={SpinnerSize.large} label="Loading ShiftGuard results for this project" />;
  }
  if (state.kind === 'error') {
    return (
      <ZeroData
        imageAltText=""
        primaryText="Could not load ShiftGuard results"
        secondaryText={state.message}
      />
    );
  }
  if (state.pipelines.length === 0) {
    return (
      <ZeroData
        imageAltText=""
        primaryText="No ShiftGuard results in this project yet"
        secondaryText="Add the ShiftGuard@1 task to a pipeline and run it: its results appear here."
      />
    );
  }
  return (
    <HubView
      pipelines={state.pipelines}
      errors={state.errors}
      pinned={__SHIFTGUARD_PINNED__}
      onQueue={(id) => queuePipeline(props.project, id)}
      onRefresh={() => {
        setReload((n) => n + 1);
      }}
    />
  );
}

SDK.init({ loaded: false, applyTheme: true })
  .then(() => {
    const project = SDK.getWebContext().project.id;
    ReactDOM.render(
      <Surface background={SurfaceBackground.neutral}>
        <App project={project} />
      </Surface>,
      document.getElementById('root'),
    );
  })
  .catch((error: unknown) => {
    SDK.notifyLoadFailed(error instanceof Error ? error : String(error)).catch(() => undefined);
  });
