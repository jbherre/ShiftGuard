import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Note, Section, SeverityLabel, shortTitle, useFormat } from '@shiftguard/design';
import { createRequest } from '../actions.js';
import { load, lastOver } from '../registry.js';
import { exportFile, readImport, type ImportItem } from '../transfer.js';
import { useErrorText, useHub } from './parts.js';

export function Transfer(): ReactElement {
  const { t } = useTranslation();
  return (
    <Section title={t('gov.moveTitle')}>
      <div className="two">
        <Export />
        <Import />
      </div>
    </Section>
  );
}

function Export(): ReactElement {
  const { t } = useTranslation();
  const { snapshot } = useHub();
  const download = () => {
    const now = new Date();
    const text = JSON.stringify(exportFile(snapshot, now), null, 2);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `shiftguard-exceptions-${now.toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="stackup">
      <h3>{t('gov.export')}</h3>
      <p>{t('gov.exportHelp')}</p>
      <div>
        <button type="button" className="btn sec" onClick={download}>
          {t('gov.exportButton')}
        </button>
      </div>
    </div>
  );
}

type Outcome = { id: string } | { error: unknown };

function Import(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const say = useErrorText();
  const { backend, snapshot, reload } = useHub();
  const [items, setItems] = useState<ImportItem[] | 'bad'>();
  const [results, setResults] = useState<ReadonlyMap<ImportItem, Outcome>>(new Map());
  const [busy, setBusy] = useState(false);

  const list = Array.isArray(items) ? items : [];
  const existing = (item: ImportItem) => {
    const last = item.finding && lastOver(snapshot.records, item.finding);
    return last !== undefined &&
      !['rejected', 'withdrawn', 'revoked', 'expired'].includes(last.phase)
      ? last.file.id
      : undefined;
  };
  const ready = list.filter(
    (i) => i.finding !== undefined && existing(i) === undefined && !results.has(i),
  );
  const send = async () => {
    setBusy(true);
    const next = new Map(results);
    for (const item of ready) {
      if (item.finding === undefined) continue;
      try {
        const now = new Date();
        // Read again each time: the file may have the same finding twice.
        const fresh = await load(backend, new Map(), now);
        next.set(item, { id: await createRequest(backend, fresh, item.finding, item.draft, now) });
      } catch (error) {
        next.set(item, { error });
      }
      setResults(new Map(next));
    }
    await reload();
    setBusy(false);
  };
  const status = (item: ImportItem): string => {
    const result = results.get(item);
    if (result !== undefined) {
      return 'id' in result ? t('gov.importSent', { id: result.id }) : say(result.error);
    }
    const has = existing(item);
    if (has !== undefined) return t('gov.importHas', { id: has });
    return t(item.finding === undefined ? 'gov.importNoFinding' : 'gov.importReady');
  };
  return (
    <div className="stackup">
      <h3>{t('gov.import')}</h3>
      <p>{t('gov.importHelp')}</p>
      <label className="f">
        {t('gov.importFile')}
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            setResults(new Map());
            if (file === undefined) {
              setItems(undefined);
              return;
            }
            file.text().then(
              (text) => {
                setItems(readImport(text, snapshot.findings) ?? 'bad');
              },
              () => {
                setItems('bad');
              },
            );
          }}
        />
      </label>
      {items === 'bad' && (
        <Note tone="bad" alert>
          {t('gov.importBad')}
        </Note>
      )}
      {Array.isArray(items) && (
        <>
          <p role="status">{t('gov.importCount', { count: list.length })}</p>
          <ul className="g-list">
            {list.map((item) => (
              <li key={item.id}>
                <b>{status(item)}</b>
                <span>
                  {shortTitle(item.target.title)} <SeverityLabel severity={item.target.severity} />
                  {item.approvals.length > 0 && (
                    <small className="muted">
                      {' '}
                      {t('gov.importBefore', {
                        list: format.list(item.approvals.map((a) => a.by)),
                      })}
                    </small>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {ready.length > 0 && (
            <div>
              <button
                type="button"
                className="btn"
                aria-disabled={busy}
                onClick={() => {
                  if (!busy) void send();
                }}
              >
                {busy ? t('req.sending') : t('gov.importSend', { count: ready.length })}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
