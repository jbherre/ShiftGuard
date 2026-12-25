import '@shiftguard/design/fonts.css';
import '@shiftguard/design/styles.css';
import '../../../ui/src/host.css';
import '../ui/style.css';
import * as SDK from 'azure-devops-extension-sdk';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { HostFrame, Loading, PageBody, StateBox } from '@shiftguard/design';
import { loadHubData } from '../../../ui/src/hub/load.js';
import { asError, loaded, startHub } from '../../../ui/src/shared/host.js';
import {
  SectionMenu,
  entryOf,
  noteGovernance,
  organizationUrl,
  type SectionLinks,
} from '../../../ui/src/shared/section.js';
import type { Backend } from '../ports.js';
import { restBackend } from '../rest.js';
import { App, type Tab } from '../ui/App.js';

async function connect(): Promise<Backend> {
  const { project } = SDK.getWebContext();
  return restBackend({
    baseUrl: await organizationUrl(),
    organization: SDK.getHost().name,
    project: { id: project.id, name: project.name },
    token: () => SDK.getAccessToken(),
    runs: () => loadHubData(project.id),
  });
}

function Hub(props: { links: SectionLinks | undefined; opened: Tab }): ReactElement {
  const { t } = useTranslation();
  const [backend, setBackend] = useState<Backend | Error>();
  useEffect(() => {
    void connect().then(setBackend, (error: unknown) => {
      setBackend(asError(error));
      loaded();
    });
  }, []);
  if (backend !== undefined && !(backend instanceof Error)) {
    return <App backend={backend} onReady={loaded} section={props} />;
  }
  return (
    <HostFrame menu={<SectionMenu links={props.links} current={props.opened} />}>
      <PageBody lead={<h1>{t(`host.nav.${props.opened}`)}</h1>}>
        {backend === undefined ? (
          <Loading label={t('host.loading')} />
        ) : (
          <StateBox icon="warn" alert title={t('gov.failedTitle')}>
            {backend.message}
          </StateBox>
        )}
      </PageBody>
    </HostFrame>
  );
}

void startHub((links) => {
  noteGovernance(SDK.getHost().name);
  const entry = entryOf(SDK.getContributionId());
  const opened = entry === undefined || entry === 'overview' ? 'requests' : entry;
  return <Hub links={links} opened={opened} />;
});
