import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import {
  Badge,
  Done,
  Note,
  Section,
  SeverityLabel,
  shortTitle,
  useFormat,
} from '@shiftguard/design';
import {
  createRequest,
  isReadOnly,
  meQuery,
  problemOf,
  refreshRequests,
  repositoriesQuery,
  requestOptionsQuery,
  requestQuery,
  requestsQuery,
  type Me,
} from '../api.js';
import { LeadRow, Page } from '../Page.js';
import {
  MAX_FILE,
  isInForce,
  matchEntry,
  readExport,
  toExport,
  type Candidate,
} from '../transfer.js';

export function TransferPage(): ReactElement | null {
  const { t } = useTranslation();
  const { data: me } = useQuery(meQuery);
  if (me == null) return null;
  const title = t('transfer.title');
  return (
    <Page title={title} lead={<LeadRow title={title}>{t('transfer.help')}</LeadRow>}>
      <Export />
      {can(me.roles, 'requests:create') && <Import me={me} />}
    </Page>
  );
}

function save(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function Export(): ReactElement {
  const { t } = useTranslation();
  const client = useQueryClient();
  const query = useQuery(requestsQuery);
  const inForce = (query.data ?? []).filter(isInForce);
  const download = useMutation({
    mutationFn: async () => {
      // As they are now: one may have been revoked since the list was read.
      const all = await Promise.all(
        inForce.map(({ id }) => client.query({ ...requestQuery(id), staleTime: 0 })),
      );
      const now = new Date();
      const content = toExport(all, now);
      save(
        `shiftguard-exceptions-${now.toISOString().slice(0, 10)}.json`,
        JSON.stringify(content, null, 2),
      );
      return content.exceptions.length;
    },
  });
  return (
    <Section title={t('transfer.export')}>
      <div className="transfer">
        <p className="muted">{t('transfer.exportHelp')}</p>
        {(query.isError || download.isError) && (
          <Note tone="bad" alert>
            {t('transfer.exportFailed')}
          </Note>
        )}
        <p>
          <button
            type="button"
            className="btn"
            disabled={inForce.length === 0}
            aria-disabled={download.isPending}
            onClick={() => {
              if (!download.isPending) download.mutate();
            }}
          >
            {t('transfer.download', { count: inForce.length })}
          </button>
        </p>
        <p role="status">
          {download.isSuccess && t('transfer.downloaded', { count: download.data })}
          {query.isSuccess && inForce.length === 0 && t('transfer.nothing')}
        </p>
      </div>
    </Section>
  );
}

interface Row extends Candidate {
  /** The new request. */
  created?: string;
}

class NotAnExport extends Error {}

function Import(props: { me: Me }): ReactElement {
  const { me } = props;
  const { t } = useTranslation();
  const client = useQueryClient();
  const own = useId();
  const [rows, setRows] = useState<readonly Row[]>();
  const read = useMutation({
    mutationFn: async (file: File) => {
      const content = file.size > MAX_FILE ? undefined : readExport(await file.text());
      if (content === undefined) throw new NotAnExport();
      const repositories = await client.query(repositoriesQuery);
      const found: Row[] = [];
      for (const entry of content.exceptions) {
        found.push(
          await matchEntry(
            entry,
            repositories,
            (pipeline, fingerprint) =>
              client.query({ ...requestOptionsQuery(pipeline, fingerprint), staleTime: 0 }),
            new Date(),
          ),
        );
      }
      return found;
    },
    onMutate: () => {
      setRows(undefined);
      send.reset();
    },
    onSuccess: setRows,
  });
  const send = useMutation({
    mutationFn: async (all: readonly Row[]) => {
      // One by one: what one has created changes what the next may do.
      const result = [...all];
      let created = 0;
      for (const [i, row] of result.entries()) {
        const { pipeline, problem, entry } = row;
        if (pipeline === undefined || problem !== undefined || row.created !== undefined) continue;
        try {
          const { id } = await createRequest(me, {
            pipeline,
            fingerprint: entry.target.fingerprint,
            draft: entry.draft,
          });
          result[i] = { ...row, created: id };
          created += 1;
        } catch (error) {
          result[i] = { ...row, problem: problemOf(error) };
        }
        setRows([...result]);
      }
      await refreshRequests(client);
      return created;
    },
  });
  const ready = (rows ?? []).filter((r) => r.problem === undefined && r.created === undefined);
  const blocked = isReadOnly(me);
  return (
    <Section title={t('transfer.import')}>
      <div className="transfer">
        <p className="muted">{t('transfer.importHelp')}</p>
        {blocked && <Note>{t('req.sampleNote')}</Note>}
        <div className="f">
          <label htmlFor={own}>{t('transfer.file')}</label>
          <span className="hint" id={`${own}-hint`}>
            {t('transfer.fileHint')}
          </span>
          <input
            id={own}
            type="file"
            accept=".json,application/json"
            aria-describedby={`${own}-hint`}
            disabled={blocked || read.isPending || send.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file !== undefined) read.mutate(file);
            }}
            // The same file can be chosen again after correcting something.
            onClick={(e) => {
              e.currentTarget.value = '';
            }}
          />
        </div>
        {read.isError && (
          <Note tone="bad" alert>
            {t(read.error instanceof NotAnExport ? 'transfer.notAnExport' : 'transfer.readFailed')}
          </Note>
        )}
        <p role="status" className="vh">
          {read.isPending && t('transfer.reading')}
          {rows !== undefined && t('transfer.found', { count: ready.length, total: rows.length })}
        </p>
        {send.isSuccess && (
          <Done key={send.submittedAt}>{t('transfer.sent', { count: send.data })}</Done>
        )}
        {rows !== undefined && rows.length > 0 && (
          <>
            <Candidates rows={rows} />
            {ready.length > 0 && (
              <p>
                <button
                  type="button"
                  className="btn"
                  aria-disabled={send.isPending}
                  onClick={() => {
                    if (!send.isPending) send.mutate(rows);
                  }}
                >
                  {send.isPending ? t('req.sending') : t('transfer.send', { count: ready.length })}
                </button>
              </p>
            )}
          </>
        )}
        {rows?.length === 0 && <Note>{t('transfer.emptyFile')}</Note>}
      </div>
    </Section>
  );
}

function Candidates(props: { rows: readonly Row[] }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="wrap">
      <table className="stack t-req" aria-label={t('transfer.import')}>
        <thead>
          <tr>
            <th scope="col">{t('transfer.before')}</th>
            <th scope="col">{t('find.finding')}</th>
            <th scope="col">{t('sev.label')}</th>
            <th scope="col">{t('detail.exUntil')}</th>
            <th scope="col">{t('transfer.result')}</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, i) => {
            const { target, draft, id, approvals } = row.entry;
            return (
              // The file may repeat an id.
              <tr key={i}>
                <td>
                  {id}
                  <small>{format.list(approvals.map((a) => a.by))}</small>
                </td>
                <td>
                  {shortTitle(target.title)}
                  <small>
                    {target.repository}, {t(`detail.exTypes.${draft.type}`)}
                  </small>
                </td>
                <td>
                  <SeverityLabel severity={target.severity} />
                </td>
                <td data-l={t('detail.exUntil')}>{format.date(draft.expires)}</td>
                <td>
                  <Result row={row} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Result(props: { row: Row }): ReactElement {
  const { problem, created } = props.row;
  const { t } = useTranslation();
  if (created !== undefined) {
    return (
      <Link className="row" to="/request" search={{ id: created }}>
        {t('req.see', { id: created })}
      </Link>
    );
  }
  if (problem === undefined) {
    return (
      <Badge tone="ok" icon="check">
        {t('transfer.ready')}
      </Badge>
    );
  }
  return (
    <>
      <Badge tone="off" icon="x">
        {t('transfer.notReady')}
      </Badge>
      <small>{problem === 'not-found' ? t('transfer.noFinding') : t(`req.error.${problem}`)}</small>
    </>
  );
}
