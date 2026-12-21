import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FilterBar,
  FindingsTable,
  FixGroups,
  Loading,
  NO_FILTERS,
  ResultCount,
  StateBox,
  isFiltered,
  type Filters,
} from '@shiftguard/design';
import { toGroups, toViews, type Names } from './adapt.js';
import { findingsQuery } from './api.js';
import { useFindingLinks } from './open.js';

const TYPING_MS = 250;

/** Filters, groups and pages of findings. The filters live in the address. */
export function Explorer(props: {
  filters: Filters;
  onChange: (filters: Filters) => void;
  names: Names;
  /** Inside a pipeline page: always that one. */
  pipeline?: string;
}): ReactElement {
  const { t } = useTranslation();
  const { filters, onChange, names, pipeline } = props;
  const query = useInfiniteQuery(
    findingsQuery(pipeline === undefined ? filters : { ...filters, pipeline }),
  );
  const pages = query.data?.pages ?? [];
  const groups = toGroups(pages, names);
  const single = toViews(pages, names);
  const open = useFindingLinks(groups.length > 0 ? groups.flatMap((g) => g.items) : single);

  // The latest filters, for a search that is still waiting for the person to stop typing.
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = filters;
  }, [filters]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const change = (patch: Partial<Filters>) => {
    clearTimeout(timer.current);
    const apply = () => {
      onChange({ ...latest.current, ...patch });
    };
    if (patch.q === undefined) apply();
    else timer.current = setTimeout(apply, TYPING_MS);
  };
  const clear = () => {
    clearTimeout(timer.current);
    onChange({ ...NO_FILTERS, group: filters.group });
  };

  const first = pages[0];
  let results: ReactElement;
  if (first === undefined) {
    results = query.isError ? (
      <StateBox
        icon="warn"
        alert
        title={t('state.failedTitle')}
        action={
          <button type="button" className="btn sm" onClick={() => void query.refetch()}>
            {t('state.retry')}
          </button>
        }
      >
        {t('state.failedText')}
      </StateBox>
    ) : (
      <Loading />
    );
  } else if (first.total === 0) {
    results = isFiltered(filters) ? (
      <StateBox
        icon="find"
        title={t('find.noneTitle')}
        action={
          <button type="button" className="btn sec sm" onClick={clear}>
            {t('find.clear')}
          </button>
        }
      >
        {t('find.noneText')}
      </StateBox>
    ) : (
      <StateBox icon="check" title={t('find.cleanTitle')}>
        {t('find.cleanText')}
      </StateBox>
    );
  } else {
    const options = { open, due: true, pipeline: pipeline === undefined };
    results = (
      <>
        <ResultCount
          total={first.total}
          blocking={first.blocking}
          filtered={isFiltered(filters)}
          onClear={clear}
        />
        {groups.length > 0 ? (
          <FixGroups {...options} groups={groups} />
        ) : (
          <FindingsTable {...options} findings={single} label={t('find.title')} />
        )}
        {query.hasNextPage && (
          <div className="more">
            <button
              type="button"
              className="btn sec"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t(query.isFetchingNextPage ? 'state.loading' : 'find.more')}
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <div>
      <FilterBar
        value={filters}
        onChange={change}
        tools={first?.tools ?? []}
        statuses={['active', 'suppressed', 'fixed', 'all']}
        {...(pipeline === undefined
          ? { pipelines: [...names].map(([id, name]) => ({ id, name })) }
          : {})}
      />
      <div aria-busy={query.isPlaceholderData}>{results}</div>
    </div>
  );
}
