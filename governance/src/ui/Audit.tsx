import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AuditTable, Loading, StateBox } from '@shiftguard/design';
import { audit } from '../events.js';
import { Title, useErrorText, useHub, useOpenRequest } from './parts.js';

export function AuditPage(): ReactElement {
  const { t } = useTranslation();
  const say = useErrorText();
  const { backend, snapshot } = useHub();
  const open = useOpenRequest();
  const [state, setState] = useState<Awaited<ReturnType<typeof audit>> | { error: unknown }>();
  useEffect(() => {
    let current = true;
    audit(backend, snapshot)
      .catch((error: unknown) => ({ error }))
      .then((next) => {
        if (current) setState(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [backend, snapshot]);
  return (
    <>
      <div className="stackup">
        <Title>{t('audit.title')}</Title>
        <p className="g-lead">{t('gov.auditHelp')}</p>
        {state !== undefined && 'all' in state && state.requests < state.all && (
          <p className="muted">{t('gov.auditSome', { n: state.requests, total: state.all })}</p>
        )}
      </div>
      {state === undefined ? (
        <Loading />
      ) : 'error' in state ? (
        <StateBox icon="warn" alert title={t('audit.failedTitle')}>
          {say(state.error)}
        </StateBox>
      ) : state.events.length === 0 ? (
        <StateBox icon="doc" title={t('gov.auditNone')} />
      ) : (
        <AuditTable events={state.events} open={open} />
      )}
    </>
  );
}
