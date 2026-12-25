import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import { Drawer, FindingBody, Loading, StateBox } from '@shiftguard/design';
import { parseFindingId, toView, type Names } from './adapt.js';
import { ApiError, findingQuery, meQuery, requestOptionsQuery } from './api.js';
import { useOpenFinding, useOrder } from './open.js';

export function FindingDrawer(props: { repositories: Names; pipelines: Names }): ReactElement {
  const { t } = useTranslation();
  const { finding: id } = useSearch({ strict: false });
  const navigate = useNavigate();
  const openFinding = useOpenFinding();
  const order = useOrder();
  const target = id === undefined ? undefined : parseFindingId(id);
  const query = useQuery({
    ...findingQuery(target?.pipeline ?? '', target?.fingerprint ?? ''),
    enabled: target !== undefined,
  });

  const close = () => {
    void navigate({
      to: '.',
      search: (now) => ({ ...now, finding: undefined }),
      resetScroll: false,
    });
  };
  const index = id === undefined ? -1 : order.indexOf(id);
  const position =
    index === -1
      ? undefined
      : {
          index,
          total: order.length,
          onMove: (step: 1 | -1) => {
            const next = order[index + step];
            if (next !== undefined) openFinding(next);
          },
        };

  let title = t('find.finding');
  let body: ReactElement;
  const missing = query.error instanceof ApiError && query.error.status === 404;
  if (query.data !== undefined) {
    const f = query.data;
    title = `${f.tool.charAt(0).toUpperCase()}${f.tool.slice(1)}, ${f.ruleId}`;
    body = (
      <FindingBody
        finding={toView(f, props.repositories)}
        details={{
          fix: f.fix,
          description: f.description,
          helpUri: f.helpUri,
          cwe: f.cwe,
          score: f.score,
        }}
        repository={
          <Link to="/repository" search={{ id: f.repository }}>
            {props.repositories.get(f.repository) ?? f.repository}
          </Link>
        }
        pipeline={f.pipelines.map((id) => (
          <Link key={id} className="each" to="/pipeline" search={{ id }}>
            {props.pipelines.get(id) ?? id}
          </Link>
        ))}
        actions={
          f.status === 'active' ? (
            <AskException pipeline={f.pipeline} fingerprint={f.fingerprint} />
          ) : undefined
        }
      >
        {f.status === 'suppressed' && (
          <section>
            <h3>{t('detail.exception')}</h3>
            <p>{f.suppressionNote}</p>
          </section>
        )}
      </FindingBody>
    );
  } else if (query.isError || (id !== undefined && target === undefined)) {
    body = (
      <StateBox
        icon="warn"
        alert
        title={missing || !query.isError ? t('state.notFoundTitle') : t('state.failedTitle')}
        action={
          query.isError &&
          !missing && (
            <button type="button" className="btn sm" onClick={() => void query.refetch()}>
              {t('state.retry')}
            </button>
          )
        }
      >
        {missing || !query.isError ? t('state.notFoundText') : t('state.failedText')}
      </StateBox>
    );
  } else {
    body = <Loading />;
  }
  return (
    <Drawer open={id !== undefined} label={title} title={title} position={position} onClose={close}>
      {body}
    </Drawer>
  );
}

/** To ask for an exception, or to see the one it already has. */
function AskException(props: { pipeline: string; fingerprint: string }): ReactElement | null {
  const { t } = useTranslation();
  const { data: me } = useQuery(meQuery);
  const allowed = me != null && can(me.roles, 'requests:create');
  const { data } = useQuery({
    ...requestOptionsQuery(props.pipeline, props.fingerprint),
    enabled: allowed,
  });
  if (!allowed) return null;
  if (data?.current !== undefined) {
    return (
      <Link className="btn sec" to="/request" search={{ id: data.current.id }}>
        {t('req.see', { id: data.current.id })}
      </Link>
    );
  }
  return (
    <Link className="btn sec" to="/request-new" search={{ ...props }}>
      {t('detail.request')}
    </Link>
  );
}
