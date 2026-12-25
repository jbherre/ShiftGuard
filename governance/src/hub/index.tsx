import '@shiftguard/design/styles.css';
import '../../../ui/src/host.css';
import '../ui/style.css';
import * as SDK from 'azure-devops-extension-sdk';
import type { ILocationService } from 'azure-devops-extension-api';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading, StateBox } from '@shiftguard/design';
import { loadHubData } from '../../../ui/src/hub/load.js';
import { asError, loaded, startView } from '../../../ui/src/shared/host.js';
import type { Backend } from '../ports.js';
import { restBackend } from '../rest.js';
import { App } from '../ui/App.js';

/** Resource area of the core API: its address is the one of the organization. */
const CORE_AREA = '79134c72-4a58-4b42-976c-04e7115f32bf';

async function connect(): Promise<Backend> {
  const locations = await SDK.getService<ILocationService>('ms.vss-features.location-service');
  const { project } = SDK.getWebContext();
  return restBackend({
    baseUrl: await locations.getResourceAreaLocation(CORE_AREA),
    organization: SDK.getHost().name,
    project: { id: project.id, name: project.name },
    token: () => SDK.getAccessToken(),
    runs: () => loadHubData(project.id),
  });
}

function Hub(): ReactElement {
  const { t } = useTranslation();
  const [backend, setBackend] = useState<Backend | Error>();
  useEffect(() => {
    void connect().then(setBackend, (error: unknown) => {
      setBackend(asError(error));
      loaded();
    });
  }, []);
  if (backend !== undefined && !(backend instanceof Error)) {
    return <App backend={backend} onReady={loaded} />;
  }
  return (
    <div className="host">
      <main>
        {backend === undefined ? (
          <Loading label={t('host.loading')} />
        ) : (
          <StateBox level={1} icon="warn" alert title={t('gov.failedTitle')}>
            {backend.message}
          </StateBox>
        )}
      </main>
    </div>
  );
}

void startView(() => <Hub />);
