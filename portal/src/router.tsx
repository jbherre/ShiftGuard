import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { FindingsPage } from './pages/Findings.js';
import { OverviewPage } from './pages/Overview.js';
import { NotFound, PipelinePage } from './pages/Pipeline.js';
import { PipelinesPage } from './pages/Pipelines.js';
import { filterSearch, pipelineSearch, rootSearch } from './search.js';
import { Shell } from './Shell.js';

const root = createRootRoute({
  component: Shell,
  notFoundComponent: NotFound,
  validateSearch: rootSearch,
});
const overview = createRoute({
  getParentRoute: () => root,
  path: '/',
  component: OverviewPage,
});
const pipelines = createRoute({
  getParentRoute: () => root,
  path: '/pipelines',
  component: PipelinesPage,
});
// The id has slashes and may have dots, so it goes in the query: CloudFront treats a path with a
// dot at the end as a file.
const pipeline = createRoute({
  getParentRoute: () => root,
  path: '/pipeline',
  component: PipelinePage,
  validateSearch: pipelineSearch,
});
const findings = createRoute({
  getParentRoute: () => root,
  path: '/findings',
  component: FindingsPage,
  validateSearch: filterSearch,
});
const routeTree = root.addChildren([overview, pipelines, pipeline, findings]);

export const createPortalRouter = () => createRouter({ routeTree, scrollRestoration: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createPortalRouter>;
  }
}
