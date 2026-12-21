import '@shiftguard/design/styles.css';
import '../host.css';
import * as SDK from 'azure-devops-extension-sdk';
import type { Build } from 'azure-devops-extension-api/Build';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading, StateBox, statusOfGate } from '@shiftguard/design';
import { asError, loaded, startView } from '../shared/host.js';
import { BuildView } from './BuildView.js';
import { loadReports, type LoadResult } from './load.js';

interface BuildTabConfiguration {
  onBuildChanged?: (handler: (build: Build) => void) => void;
}

function BuildTab(): ReactElement {
  const { t } = useTranslation();
  const [state, setState] = useState<LoadResult | 'loading' | Error>('loading');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const config = SDK.getConfiguration() as BuildTabConfiguration;
    config.onBuildChanged?.((build) => {
      loadReports(build.project.id, build.id)
        .then(setState, (error: unknown) => {
          setState(asError(error));
        })
        .finally(loaded);
    });
  }, []);

  if (state === 'loading') {
    return (
      <div className="host">
        <main>
          <Loading label={t('host.loading')} />
        </main>
      </div>
    );
  }
  const current = state instanceof Error ? undefined : state.reports[active];
  if (state instanceof Error || current === undefined) {
    const failed = state instanceof Error;
    return (
      <div className="host">
        <main>
          <StateBox
            level={1}
            icon={failed ? 'warn' : 'find'}
            alert={failed}
            title={t(failed ? 'host.failedTitle' : 'host.noneTitle')}
          >
            {failed ? state.message : state.errors.join(' ') || t('host.noneText')}
          </StateBox>
        </main>
      </div>
    );
  }
  return (
    <>
      {state.reports.length > 1 && (
        <div className="host switch">
          <div className="togs" role="group" aria-label={t('host.scans')}>
            {state.reports.map((r, i) => (
              <button
                key={r.recordId}
                type="button"
                className={i === active ? 'btn sm' : 'btn sec sm'}
                aria-pressed={i === active}
                onClick={() => {
                  setActive(i);
                }}
              >
                {t('host.scan', { n: i + 1 })}, {t(`gate.${statusOfGate(r.report.gate.status)}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      <BuildView key={current.recordId} report={current.report} />
    </>
  );
}

void startView(() => <BuildTab />);
