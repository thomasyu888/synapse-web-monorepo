import { index, layout, route } from '@react-router/dev/routes'
import type { RouteConfig } from '@react-router/dev/routes'

export default [
  layout('pages/PortalRoot.tsx', [
    route('/', 'pages/RootApp.tsx', [
      route('*', 'pages/ErrorPage.tsx'),
      route('Home', 'pages/HomeRedirect.tsx'),
      route('test-init-error', 'pages/TestInitError.tsx'),
      route('Ask', 'pages/AskPage.tsx'),
      route('Explore', 'pages/ExplorePage.tsx'),
      route('QueryExamples/:slug', 'pages/UseCasePage.tsx'),

      index('pages/HomePage.tsx'),
    ]),
  ]),
] satisfies RouteConfig
