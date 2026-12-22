import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { AdminPage } from './pages/Admin.js';
import { FindingsPage } from './pages/Findings.js';
import { OverviewPage } from './pages/Overview.js';
import { NotFound, PipelinePage } from './pages/Pipeline.js';
import { RepositoriesPage } from './pages/Repositories.js';
import { RepositoryPage } from './pages/Repository.js';
import { filterSearch, oneSearch, rootSearch } from './search.js';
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
const repositories = createRoute({
  getParentRoute: () => root,
  path: '/repositories',
  component: RepositoriesPage,
});
const admin = createRoute({
  getParentRoute: () => root,
  path: '/admin',
  component: AdminPage,
});
// The id has slashes and may have dots, so it goes in the query: CloudFront treats a path with a
// dot at the end as a file.
const repository = createRoute({
  getParentRoute: () => root,
  path: '/repository',
  component: RepositoryPage,
  validateSearch: oneSearch,
});
const pipeline = createRoute({
  getParentRoute: () => root,
  path: '/pipeline',
  component: PipelinePage,
  validateSearch: oneSearch,
});
const findings = createRoute({
  getParentRoute: () => root,
  path: '/findings',
  component: FindingsPage,
  validateSearch: filterSearch,
});
const routeTree = root.addChildren([overview, repositories, repository, pipeline, findings, admin]);

export const createPortalRouter = () =>
  createRouter({ routeTree, basepath: import.meta.env.BASE_URL, scrollRestoration: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createPortalRouter>;
  }
}
