import { NavbarConfig } from '@sage-bionetworks/synapse-portal-framework/components/navbar/Navbar'
import { USE_CASES } from '@/useCases/useCases'
import { ASK_PATH, getUseCasePath, USE_CASES_PATH } from './routeConstants'

export const navbarConfig: NavbarConfig = {
  routes: [
    { name: 'Home', path: '/' },
    {
      name: 'Query examples',
      path: USE_CASES_PATH,
      children: USE_CASES.map(useCase => ({
        name: useCase.title,
        path: getUseCasePath(useCase.slug),
      })),
    },
    { name: 'Ask', path: ASK_PATH },
  ],
  isPortalsDropdownEnabled: false,
  hideSearchBox: true,
}
