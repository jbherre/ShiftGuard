import '@shiftguard/design/fonts.css';
import '@shiftguard/design/styles.css';
import '../host.css';
import * as SDK from 'azure-devops-extension-sdk';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { HostFrame, Loading, PageBody, StateBox } from '@shiftguard/design';
import { asError, loaded, startHub } from '../shared/host.js';
import { groupByPipeline, type PipelineSummary } from '../shared/hub.js';
import { SectionMenu, sawGovernance, type SectionLinks } from '../shared/section.js';
import { HubView } from './HubView.js';
import { loadHubData, queuePipeline } from './load.js';

/** Scanner versions pinned in tools.lock.json, injected at build time (build.mjs). */
declare const __SHIFTGUARD_PINNED__: Record<string, string>;

type State = 'loading' | Error | { pipelines: PipelineSummary[]; errors: string[] };

function Hub(props: { project: string; links: SectionLinks | undefined }): ReactElement {
  const { project } = props;
  const { t } = useTranslation();
  const [state, setState] = useState<State>('loading');
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    void loadHubData(project)
      .then(({ runs, errors }): State => ({ pipelines: groupByPipeline(runs), errors }), asError)
      .then((next) => {
        if (current) setState(next);
      })
      .finally(loaded);
    return () => {
      current = false;
    };
  }, [project, round]);

  const refresh = () => {
    setState('loading');
    setRound((n) => n + 1);
  };
  // The other entries belong to Governance: they are shown when there is a sign of it.
  const governed =
    sawGovernance(SDK.getHost().name) ||
    (typeof state === 'object' &&
      'pipelines' in state &&
      state.pipelines.some((p) => p.latest.report.policy.governance === 'azure-devops'));
  const menu = props.links !== undefined && governed && (
    <SectionMenu links={props.links} current="overview" />
  );
  if (state !== 'loading' && !(state instanceof Error) && state.pipelines.length > 0) {
    return (
      <HubView
        pipelines={state.pipelines}
        errors={state.errors}
        pinned={__SHIFTGUARD_PINNED__}
        onQueue={(id) => queuePipeline(project, id)}
        onRefresh={refresh}
        menu={menu}
      />
    );
  }
  return (
    <HostFrame menu={menu}>
      <PageBody lead={<h1>{t('host.hubTitle')}</h1>}>
        {state === 'loading' && <Loading label={t('host.loading')} />}
        {state instanceof Error && (
          <StateBox
            icon="warn"
            alert
            title={t('host.failedTitle')}
            action={
              <button type="button" className="btn sm" onClick={refresh}>
                {t('state.retry')}
              </button>
            }
          >
            {state.message}
          </StateBox>
        )}
        {state !== 'loading' && !(state instanceof Error) && (
          <StateBox icon="pipe" title={t('host.noneProjectTitle')}>
            {state.errors.join(' ') || t('host.noneProjectText')}
          </StateBox>
        )}
      </PageBody>
    </HostFrame>
  );
}

void startHub((links) => <Hub project={SDK.getWebContext().project.id} links={links} />);
